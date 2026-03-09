#!/usr/bin/env python3
"""
Inspect a Wapiti text model and derive an ONNX-compilable intermediate view.

This does not export ONNX yet. It proves whether the model can be decomposed into:
- concrete observation features
- template arity (unary vs bigram)
- sparse parameter blocks

The intended next step is:
1. JS/TS reproduces Grobid feature extraction.
2. ONNX gathers active feature blocks and sums scores.
3. ONNX Loop/Scan performs Viterbi decoding for the linear-chain CRF.
"""

from __future__ import annotations

import argparse
import json
import re
from dataclasses import asdict, dataclass
from pathlib import Path


MARKER_RE = re.compile(r"^#([a-z]+)#(.+)$")
VALUE_RE = re.compile(r"^(?P<len>\d+):(?P<body>.*)$")
WEIGHT_RE = re.compile(r"^(?P<id>\d+)=(?P<weight>[-+a-zA-Z0-9.xp]+)$")


@dataclass
class TemplateDef:
    key: str
    raw: str
    order: int


@dataclass
class FeatureEntry:
    index: int
    key: str
    raw: str
    order: int
    offset_start: int
    offset_end: int


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Inspect a Wapiti model file")
    parser.add_argument("model", help="Path to model.wapiti")
    parser.add_argument("--json", action="store_true", help="Emit JSON instead of text")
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


def parse_model(path: Path) -> dict:
    lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
    if len(lines) < 4:
        raise ValueError("Unexpectedly short Wapiti model")

    header_marker = MARKER_RE.match(lines[0].strip())
    reader_marker = MARKER_RE.match(lines[1].strip())
    if not header_marker or not reader_marker:
        raise ValueError("Invalid Wapiti header markers")

    marker_positions = [i for i, line in enumerate(lines) if line.startswith("#")]
    if len(marker_positions) < 4:
        raise ValueError("Expected at least 4 section markers")

    template_start = 2
    labels_marker = marker_positions[2]
    features_marker = marker_positions[3]

    template_lines = lines[template_start:labels_marker]
    label_lines = lines[labels_marker + 1:features_marker]
    tail_lines = lines[features_marker + 1:]

    templates: list[TemplateDef] = []
    for raw_line in template_lines:
        body = parse_value_line(raw_line)
        key = body.split(":", 1)[0]
        templates.append(TemplateDef(key=key, raw=body, order=template_order(key)))

    labels = [parse_value_line(line) for line in label_lines]
    num_labels = len(labels)

    features: list[FeatureEntry] = []
    weights: dict[int, str] = {}
    offset = 0
    for raw_line in tail_lines:
        weight_match = WEIGHT_RE.match(raw_line)
        if weight_match:
            weights[int(weight_match.group("id"))] = weight_match.group("weight")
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

    max_weight_id = max(weights) if weights else -1
    active_weight_count = len(weights)
    total_dense_params = offset
    bigram_feature_count = sum(1 for feat in features if feat.order == 2)

    feature_examples = [asdict(feat) for feat in features[:10]]
    label_examples = labels[:10]

    return {
        "path": str(path),
        "header": lines[0],
        "reader": lines[1],
        "template_count": len(templates),
        "label_count": num_labels,
        "feature_count": len(features),
        "bigram_feature_count": bigram_feature_count,
        "weight_count": active_weight_count,
        "max_weight_id": max_weight_id,
        "total_dense_params": total_dense_params,
        "weights_fit_dense_layout": max_weight_id < total_dense_params,
        "labels": labels,
        "template_examples": [asdict(t) for t in templates[:10]],
        "feature_examples": feature_examples,
        "label_examples": label_examples,
    }


def render_text(summary: dict) -> str:
    return "\n".join(
        [
            f"path: {summary['path']}",
            f"header: {summary['header']}",
            f"reader: {summary['reader']}",
            f"template_count: {summary['template_count']}",
            f"label_count: {summary['label_count']}",
            f"feature_count: {summary['feature_count']}",
            f"bigram_feature_count: {summary['bigram_feature_count']}",
            f"weight_count: {summary['weight_count']}",
            f"max_weight_id: {summary['max_weight_id']}",
            f"total_dense_params: {summary['total_dense_params']}",
            f"weights_fit_dense_layout: {summary['weights_fit_dense_layout']}",
            f"label_examples: {summary['label_examples']}",
            f"template_examples: {summary['template_examples']}",
            f"feature_examples: {summary['feature_examples']}",
        ]
    )


def main() -> int:
    args = parse_args()
    summary = parse_model(Path(args.model))
    if args.json:
        print(json.dumps(summary, ensure_ascii=False, indent=2))
    else:
        print(render_text(summary))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
