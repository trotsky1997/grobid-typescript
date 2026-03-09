#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="${1:-${ROOT_DIR}/models/embeddings}"
URL="${GROBID_TS_GLOVE_URL:-https://nlp.stanford.edu/data/glove.6B.zip}"
ARCHIVE="${OUT_DIR}/glove.6B.zip"
TARGET="${OUT_DIR}/glove.6B.300d.txt"
mkdir -p "${OUT_DIR}"
if [[ -f "${TARGET}" ]]; then
  echo "[skip] ${TARGET} already exists"
  exit 0
fi
if [[ ! -f "${ARCHIVE}" ]]; then
  echo "[download] ${URL}"
  curl -L --fail --retry 3 -o "${ARCHIVE}" "${URL}"
fi
echo "[extract] ${TARGET}"
unzip -j -o "${ARCHIVE}" 'glove.6B.300d.txt' -d "${OUT_DIR}" >/dev/null
echo "[done] ${TARGET}"
