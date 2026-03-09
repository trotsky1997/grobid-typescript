#!/usr/bin/env python3
"""
Batch conversion helper for migrating Grobid models toward ONNX.

What this script does:
- Scans Grobid model directories under grobid-home/models
- Detects model families:
  - Wapiti CRF models (model.wapiti) -> not directly tf2onnx-convertible, but potentially compilable to ONNX
  - Keras/DeLFT models (model_weights.hdf5 + config.json)
- Attempts ONNX export for directly-loadable Keras models (typically classifier architectures like *_gru)
- Produces a JSON report with per-model status and reasons

Usage:
  python scripts/convert_grobid_models_to_onnx.py \
      --models-dir /path/to/grobid-home/models \
      --out-dir /path/to/onnx-out

  # analysis only
  python scripts/convert_grobid_models_to_onnx.py --dry-run
"""

from __future__ import annotations

import argparse
import json
import os
import traceback
from dataclasses import dataclass, asdict
from pathlib import Path
from typing import Any


@dataclass
class ModelReport:
    name: str
    path: str
    kind: str
    architecture: str | None
    status: str
    reason: str
    hdf5_path: str | None = None
    wapiti_path: str | None = None
    onnx_path: str | None = None
    error: str | None = None


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Convert Grobid models to ONNX where feasible")
    parser.add_argument(
        "--models-dir",
        default="/home/aka/pdf-parse/grobid/grobid-home/models",
        help="Path to grobid-home/models",
    )
    parser.add_argument(
        "--out-dir",
        default="/home/aka/pdf-parse/grobid/grobid-home/models-onnx",
        help="Output directory for ONNX files and report",
    )
    parser.add_argument("--dry-run", action="store_true", help="Do not perform actual conversion")
    parser.add_argument(
        "--force-attempt-crf",
        action="store_true",
        help="Try converting CRF/ChainCRF Keras models too (usually fails without custom layers)",
    )
    return parser.parse_args()


def safe_load_json(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {}


def classify_model_dir(model_dir: Path) -> ModelReport:
    name = model_dir.name
    config = safe_load_json(model_dir / "config.json")
    arch = config.get("architecture")

    wapiti_file = model_dir / "model.wapiti"
    h5_file = model_dir / "model_weights.hdf5"

    if wapiti_file.exists():
        return ModelReport(
            name=name,
            path=str(model_dir),
            kind="wapiti-crf",
            architecture=arch,
            status="not_convertible_directly",
            reason=(
                "Wapiti CRF model format is not directly accepted by tf2onnx. "
                "Use inspect_wapiti_model.py and compile the linear-chain CRF into ONNX."
            ),
            wapiti_path=str(wapiti_file),
        )

    if h5_file.exists():
        use_crf = bool(config.get("use_crf", False))
        use_chain_crf = bool(config.get("use_chain_crf", False))
        if use_crf or use_chain_crf:
            return ModelReport(
                name=name,
                path=str(model_dir),
                kind="keras-hdf5-seqtag",
                architecture=arch,
                status="needs_custom_conversion",
                reason=(
                    "Keras model with CRF/ChainCRF decoding. Direct tf2onnx export usually fails without "
                    "custom layer handlers or re-export from training code."
                ),
                hdf5_path=str(h5_file),
            )

        return ModelReport(
            name=name,
            path=str(model_dir),
            kind="keras-hdf5",
            architecture=arch,
            status="ready_to_attempt",
            reason="Direct Keras -> ONNX conversion candidate.",
            hdf5_path=str(h5_file),
        )

    return ModelReport(
        name=name,
        path=str(model_dir),
        kind="unknown",
        architecture=arch,
        status="skipped",
        reason="No model.wapiti or model_weights.hdf5 found.",
    )


def convert_keras_h5_to_onnx(h5_path: Path, onnx_path: Path) -> None:
    import tensorflow as tf  # type: ignore
    import tf2onnx  # type: ignore

    model = tf.keras.models.load_model(str(h5_path), compile=False)

    input_signature = []
    for inp in model.inputs:
        name = inp.name.split(":")[0]
        dtype = inp.dtype if inp.dtype is not None else tf.float32
        input_signature.append(tf.TensorSpec(inp.shape, dtype=dtype, name=name))

    onnx_path.parent.mkdir(parents=True, exist_ok=True)
    tf2onnx.convert.from_keras(
        model,
        input_signature=tuple(input_signature),
        opset=17,
        output_path=str(onnx_path),
    )


def write_report(out_dir: Path, reports: list[ModelReport]) -> Path:
    out_dir.mkdir(parents=True, exist_ok=True)
    report_path = out_dir / "conversion_report.json"
    payload = {
        "summary": {
            "total": len(reports),
            "converted": sum(1 for r in reports if r.status == "converted"),
            "ready_to_attempt": sum(1 for r in reports if r.status == "ready_to_attempt"),
            "not_convertible_directly": sum(1 for r in reports if r.status == "not_convertible_directly"),
            "needs_custom_conversion": sum(1 for r in reports if r.status == "needs_custom_conversion"),
            "failed": sum(1 for r in reports if r.status == "failed"),
            "skipped": sum(1 for r in reports if r.status == "skipped"),
        },
        "models": [asdict(r) for r in reports],
    }
    report_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    return report_path


def main() -> int:
    args = parse_args()
    models_dir = Path(args.models_dir)
    out_dir = Path(args.out_dir)

    if not models_dir.exists():
        raise SystemExit(f"models dir not found: {models_dir}")

    model_dirs = sorted([p for p in models_dir.iterdir() if p.is_dir()])
    reports: list[ModelReport] = []

    for model_dir in model_dirs:
        report = classify_model_dir(model_dir)
        reports.append(report)

    if not args.dry_run:
        for report in reports:
            can_attempt = report.status == "ready_to_attempt"
            if args.force_attempt_crf and report.status == "needs_custom_conversion":
                can_attempt = True

            if not can_attempt or not report.hdf5_path:
                continue

            model_out_dir = out_dir / report.name
            onnx_path = model_out_dir / "model.onnx"
            report.onnx_path = str(onnx_path)

            try:
                convert_keras_h5_to_onnx(Path(report.hdf5_path), onnx_path)
                report.status = "converted"
                report.reason = "Exported with tf2onnx"
            except Exception as exc:  # pylint: disable=broad-except
                report.status = "failed"
                report.reason = "Conversion failed"
                report.error = "".join(traceback.format_exception_only(type(exc), exc)).strip()

    report_path = write_report(out_dir, reports)

    print(f"Wrote report: {report_path}")
    summary = {
        "total": len(reports),
        "converted": sum(1 for r in reports if r.status == "converted"),
        "ready_to_attempt": sum(1 for r in reports if r.status == "ready_to_attempt"),
        "not_convertible_directly": sum(1 for r in reports if r.status == "not_convertible_directly"),
        "needs_custom_conversion": sum(1 for r in reports if r.status == "needs_custom_conversion"),
        "failed": sum(1 for r in reports if r.status == "failed"),
    }
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
