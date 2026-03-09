#!/usr/bin/env python3
"""
Compile a Wapiti linear-chain CRF model into an ONNX scoring graph.

This first stage exports:
- emission score accumulation from active feature ids
- transition matrix as a constant output
- feature vocabulary needed by JS/TS feature extraction

Graph contract:
- input `active_feature_ids`: int64[seq, active]
- input `active_feature_mask`: float32[seq, active]
- output `emissions`: float32[seq, labels]
- output `transitions`: float32[labels, labels]

The next stage is to move Viterbi decoding into ONNX as well.
"""

from __future__ import annotations

import argparse
import json
import re
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import onnx
from onnx import TensorProto, checker, helper, numpy_helper


VALUE_RE = re.compile(r"^(?P<len>\d+):(?P<body>.*)$")
WEIGHT_RE = re.compile(r"^(?P<id>\d+)=(?P<weight>[-+a-zA-Z0-9.xp]+)$")


@dataclass
class FeatureEntry:
    index: int
    key: str
    raw: str
    order: int
    offset_start: int
    offset_end: int


@dataclass
class TemplateDef:
    key: str
    raw: str
    order: int


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Compile a Wapiti model into an ONNX scoring graph")
    parser.add_argument("model", help="Path to model.wapiti")
    parser.add_argument("--out", required=True, help="Output ONNX path")
    parser.add_argument(
        "--vocab-out",
        help="Optional output TSV for feature vocabulary; defaults next to the ONNX file",
    )
    return parser.parse_args()


def parse_value_line(line: str) -> str:
    match = VALUE_RE.match(line.strip())
    if not match:
        raise ValueError(f"Invalid value line: {line!r}")
    body = match.group("body")
    if body.endswith(","):
        body = body[:-1]
    return body


def template_order(template_key: str) -> int:
    return 2 if template_key == "b" else 1


def template_key_from_feature(body: str) -> str:
    if ":" not in body:
        return body
    return body.split(":", 1)[0]


def parse_wapiti_model(path: Path) -> tuple[list[TemplateDef], list[str], list[FeatureEntry], dict[int, float]]:
    lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
    marker_positions = [i for i, line in enumerate(lines) if line.startswith("#")]
    if len(marker_positions) < 4:
        raise ValueError("Expected at least four Wapiti marker sections")

    template_lines = lines[2:marker_positions[2]]
    labels_marker = marker_positions[2]
    features_marker = marker_positions[3]

    label_lines = lines[labels_marker + 1:features_marker]
    tail_lines = lines[features_marker + 1:]
    templates = [
        TemplateDef(
            key=parse_value_line(line).split(":", 1)[0],
            raw=parse_value_line(line),
            order=template_order(parse_value_line(line).split(":", 1)[0]),
        )
        for line in template_lines
    ]
    labels = [parse_value_line(line) for line in label_lines]
    num_labels = len(labels)

    features: list[FeatureEntry] = []
    weights: dict[int, float] = {}
    offset = 0
    for raw_line in tail_lines:
        weight_match = WEIGHT_RE.match(raw_line)
        if weight_match:
            weights[int(weight_match.group("id"))] = float.fromhex(weight_match.group("weight"))
            continue

        body = parse_value_line(raw_line)
        key = template_key_from_feature(body)
        order = template_order(key)
        block_size = num_labels if order == 1 else num_labels * num_labels
        features.append(
            FeatureEntry(
                index=len(features),
                key=key,
                raw=body,
                order=order,
                offset_start=offset,
                offset_end=offset + block_size,
            )
        )
        offset += block_size

    return templates, labels, features, weights


def materialize_parameters(
    labels: list[str],
    features: list[FeatureEntry],
    weights: dict[int, float],
) -> tuple[np.ndarray, np.ndarray]:
    num_labels = len(labels)
    unary_features = [feature for feature in features if feature.order == 1]
    bigram_features = [feature for feature in features if feature.order == 2]

    if len(bigram_features) != 1:
        raise ValueError(f"Expected exactly one bigram feature block, found {len(bigram_features)}")

    emission_table = np.zeros((len(unary_features), num_labels), dtype=np.float32)
    for unary_index, feature in enumerate(unary_features):
        for weight_id in range(feature.offset_start, feature.offset_end):
            if weight_id in weights:
                label_index = weight_id - feature.offset_start
                emission_table[unary_index, label_index] = np.float32(weights[weight_id])

    transition_feature = bigram_features[0]
    transition_matrix = np.zeros((num_labels, num_labels), dtype=np.float32)
    for weight_id in range(transition_feature.offset_start, transition_feature.offset_end):
        if weight_id in weights:
            relative_index = weight_id - transition_feature.offset_start
            prev_label = relative_index // num_labels
            cur_label = relative_index % num_labels
            transition_matrix[prev_label, cur_label] = np.float32(weights[weight_id])

    return emission_table, transition_matrix


def build_scoring_model(
    emission_table: np.ndarray,
    transition_matrix: np.ndarray,
    graph_name: str,
) -> onnx.ModelProto:
    active_feature_ids = helper.make_tensor_value_info(
        "active_feature_ids",
        TensorProto.INT64,
        ["seq", "active"],
    )
    active_feature_mask = helper.make_tensor_value_info(
        "active_feature_mask",
        TensorProto.FLOAT,
        ["seq", "active"],
    )
    emissions = helper.make_tensor_value_info(
        "emissions",
        TensorProto.FLOAT,
        ["seq", transition_matrix.shape[0]],
    )
    transitions = helper.make_tensor_value_info(
        "transitions",
        TensorProto.FLOAT,
        [transition_matrix.shape[0], transition_matrix.shape[1]],
    )

    emission_init = numpy_helper.from_array(emission_table, name="emission_table")
    transition_init = numpy_helper.from_array(transition_matrix, name="transition_matrix")
    unsqueeze_axes = numpy_helper.from_array(np.asarray([2], dtype=np.int64), name="unsqueeze_axes")
    reduce_axes = numpy_helper.from_array(np.asarray([1], dtype=np.int64), name="reduce_axes")

    nodes = [
        helper.make_node("Gather", ["emission_table", "active_feature_ids"], ["gathered_scores"], axis=0),
        helper.make_node("Unsqueeze", ["active_feature_mask", "unsqueeze_axes"], ["mask_expanded"]),
        helper.make_node("Mul", ["gathered_scores", "mask_expanded"], ["masked_scores"]),
        helper.make_node("ReduceSum", ["masked_scores", "reduce_axes"], ["emissions"], keepdims=0),
        helper.make_node("Identity", ["transition_matrix"], ["transitions"]),
    ]

    graph = helper.make_graph(
        nodes,
        graph_name,
        [active_feature_ids, active_feature_mask],
        [emissions, transitions],
        initializer=[emission_init, transition_init, unsqueeze_axes, reduce_axes],
    )
    opset = [helper.make_operatorsetid("", 17)]
    model = helper.make_model(
        graph,
        opset_imports=opset,
        producer_name="grobid-wapiti-compiler",
        producer_version="0.1.0",
    )
    model.ir_version = onnx.IR_VERSION
    checker.check_model(model)
    return model


def export_feature_vocab(path: Path, features: list[FeatureEntry]) -> None:
    unary_features = [feature for feature in features if feature.order == 1]
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as handle:
        handle.write("feature_id\toriginal_index\tkey\traw\n")
        for feature_id, feature in enumerate(unary_features):
            handle.write(f"{feature_id}\t{feature.index}\t{feature.key}\t{feature.raw}\n")


def export_metadata(path: Path, templates: list[TemplateDef], labels: list[str], features: list[FeatureEntry]) -> None:
    unary_count = sum(1 for feature in features if feature.order == 1)
    bigram = next(feature for feature in features if feature.order == 2)
    payload = {
        "labels": labels,
        "templates": [template.__dict__ for template in templates if template.order == 1],
        "unary_feature_count": unary_count,
        "bigram_feature_raw": bigram.raw,
        "bigram_feature_key": bigram.key,
    }
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")


def main() -> int:
    args = parse_args()
    model_path = Path(args.model)
    onnx_out = Path(args.out)
    vocab_out = Path(args.vocab_out) if args.vocab_out else onnx_out.with_suffix(".features.tsv")
    metadata_out = onnx_out.with_suffix(".metadata.json")

    templates, labels, features, weights = parse_wapiti_model(model_path)
    emission_table, transition_matrix = materialize_parameters(labels, features, weights)
    model = build_scoring_model(emission_table, transition_matrix, model_path.stem)

    onnx_out.parent.mkdir(parents=True, exist_ok=True)
    onnx.save(model, onnx_out)
    export_feature_vocab(vocab_out, features)
    export_metadata(metadata_out, templates, labels, features)

    print(
        json.dumps(
            {
                "onnx": str(onnx_out),
                "feature_vocab": str(vocab_out),
                "metadata": str(metadata_out),
                "unary_shape": list(emission_table.shape),
                "transition_shape": list(transition_matrix.shape),
            },
            ensure_ascii=False,
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
