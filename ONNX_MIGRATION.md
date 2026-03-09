# Grobid -> ONNX Migration Notes

## Current model landscape

Grobid currently contains two incompatible model families:

1. `model.wapiti` (Wapiti linear-chain CRF sequence models)
2. `model_weights.hdf5` + `config.json` (DeLFT/Keras models)

## Practical migration path

1. Run analyzer/converter script:

```bash
python3 scripts/convert_grobid_models_to_onnx.py --dry-run
```

2. For direct Keras candidates (usually non-CRF): install conversion deps and run:

```bash
pip install tensorflow tf2onnx
python3 scripts/convert_grobid_models_to_onnx.py
```

3. For CRF/ChainCRF Keras models:
- require custom-layer conversion or export logits-only model and implement decoding separately.

4. For Wapiti models:
- they are not directly loadable by `tf2onnx` or standard Keras exporters.
- they can still be compiled to ONNX by treating the file as a sparse linear-chain CRF program:
  - reproduce Grobid feature extraction in JS/TS
  - parse `model.wapiti` into concrete feature blocks
  - map unary blocks to emission scores
  - map the single `b` block to the transition matrix
  - emit an ONNX graph that performs score accumulation and Viterbi decoding via `Loop` or `Scan`
- use [inspect_wapiti_model.py](/home/aka/pdf-parse/grobid/typescript/scripts/inspect_wapiti_model.py) to verify a model is decomposable into this form.

## Output

The script writes:
- `conversion_report.json` with per-model status and reasons.
- Converted ONNX files under `--out-dir/<model-name>/model.onnx`.
