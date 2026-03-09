#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO_ROOT="$(cd "${ROOT_DIR}/.." && pwd)"
OUT_DIR="${1:-${ROOT_DIR}/models/onnx}"
COMPILER="${ROOT_DIR}/scripts/compile_wapiti_to_onnx.py"
DELFT_COMPILER="${ROOT_DIR}/scripts/convert_delft_hdf5_to_onnx.py"

mkdir -p "${OUT_DIR}"
MODELS=(
  "affiliation-address:affiliation-address/model.wapiti"
  "citation:citation/model.wapiti"
  "date:date/model.wapiti"
  "figure:figure/model.wapiti"
  "fulltext:fulltext/model.wapiti"
  "fulltext-article-light:fulltext/article/light/model.wapiti"
  "fulltext-article-light-ref:fulltext/article/light-ref/model.wapiti"
  "funding-acknowledgement:funding-acknowledgement/model.wapiti"
  "header:header/model.wapiti"
  "header-article-light:header/article/light/model.wapiti"
  "header-article-light-ref:header/article/light-ref/model.wapiti"
  "header-sdo-ietf:header/sdo/ietf/model.wapiti"
  "name-citation:name/citation/model.wapiti"
  "name-header:name/header/model.wapiti"
  "patent-citation:patent/citation/model.wapiti"
  "reference-segmenter:reference-segmenter/model.wapiti"
  "segmentation:segmentation/model.wapiti"
  "segmentation-article-light:segmentation/article/light/model.wapiti"
  "segmentation-article-light-ref:segmentation/article/light-ref/model.wapiti"
  "segmentation-sdo-ietf:segmentation/sdo/ietf/model.wapiti"
  "table:table/model.wapiti"
)

compile_model() {
  local model_name="$1"
  local relative_source="$2"
  local source_model="${REPO_ROOT}/grobid-home/models/${relative_source}"
  local target_prefix="${OUT_DIR}/${model_name}"

  if [[ ! -f "${source_model}" ]]; then
    echo "[skip] ${model_name} (missing ${source_model})"
    return
  fi

  echo "[compile] ${model_name}"
  python3 "${COMPILER}" "${source_model}" --out "${target_prefix}.onnx" --vocab-out "${target_prefix}.features.tsv"
}

for spec in "${MODELS[@]}"; do
  IFS=":" read -r model_name relative_source <<< "${spec}"
  compile_model "${model_name}" "${relative_source}"
done

echo "[done] compiled Wapiti models in ${OUT_DIR}"

compile_gru_model() {
  local model_name="$1"
  local source_dir="${REPO_ROOT}/grobid-home/models/${model_name}"
  local weights="${source_dir}/model_weights.hdf5"
  local config="${source_dir}/config.json"
  local target_model="${OUT_DIR}/${model_name}.onnx"
  local target_config="${OUT_DIR}/${model_name}.config.json"

  if [[ ! -f "${weights}" || ! -f "${config}" ]]; then
    echo "[skip] ${model_name} (missing ${weights} or ${config})"
    return
  fi

  echo "[compile] ${model_name}"
  python3 "${DELFT_COMPILER}" "${weights}" --config "${config}" --out "${target_model}" --architecture gru
  cp "${config}" "${target_config}"
}

compile_gru_model "copyright_gru"
compile_gru_model "license_gru"

echo "[done] compiled neural models in ${OUT_DIR}"


