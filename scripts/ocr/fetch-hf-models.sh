#!/usr/bin/env bash
# Manual-only: download the pinned PaddlePaddle PP-OCRv6 model repos used for
# provenance inspection into gitignored prior-art/hf-models/. Never run in CI
# and never download models at application runtime.
#
# Set SKIP_DOWNLOAD=1 to verify already-downloaded local files offline.
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
HF_BIN="${HF_BIN:-$ROOT/.venv/bin/hf}"
OUT_DIR="${HF_MODELS_DIR:-$ROOT/prior-art/hf-models}"

fetch_repo() {
  local repo="$1" revision="$2" name="$3"
  local dir="$OUT_DIR/$name"
  if [ "${SKIP_DOWNLOAD:-0}" = "1" ]; then
    [ -d "$dir" ] || { echo "missing local model dir: $dir" >&2; exit 1; }
  else
    [ -x "$HF_BIN" ] || { echo "HF CLI not found/executable: $HF_BIN (set HF_BIN)" >&2; exit 1; }
    "$HF_BIN" download "$repo" --revision "$revision" --local-dir "$dir"
  fi
}

# Exact revisions verified 2026-12-25 (all Apache-2.0, public repos).
fetch_repo "PaddlePaddle/PP-OCRv6_small_det" \
  "106c97591b235f607453300d9fc8c1cad1b25488" "PP-OCRv6_small_det"
fetch_repo "PaddlePaddle/PP-OCRv6_small_rec_safetensors" \
  "fe049fb103f57443fe8840c54ed06b702f3c1de5" "PP-OCRv6_small_rec_safetensors"
fetch_repo "PaddlePaddle/PP-OCRv6_medium_det_safetensors" \
  "4236c2b61741a259c091fd879dcc4edc339e916c" "PP-OCRv6_medium_det_safetensors"
fetch_repo "PaddlePaddle/PP-OCRv6_medium_rec_safetensors" \
  "024cad6a831de75c2c3c26e711ba8c4a82ccd24b" "PP-OCRv6_medium_rec_safetensors"

verify() {
  local dir="$1" file="$2" expected="$3"
  local actual
  actual="$(sha256sum "$OUT_DIR/$dir/$file" | awk '{print $1}')"
  if [ "$actual" != "$expected" ]; then
    echo "sha256 mismatch: $dir/$file expected $expected got $actual" >&2
    exit 1
  fi
  echo "ok $dir/$file"
}

# Hashes recorded in fork_docs/ocr-inference-validation.md.
verify "PP-OCRv6_small_det" "inference.json" "89240f689a4a77aad75ef55a8df0a15c8e1d4980a327d17e58f24bbadde5aeab"
verify "PP-OCRv6_small_det" "inference.pdiparams" "5043d4ccc8d63402ccea8feefcee4db57077431a873e78d2191836a178a492da"
verify "PP-OCRv6_small_det" "inference.yml" "193f435274bf9f0b5f71a929bbfbcf148282df7e633b34e7c373e8f44741b516"
verify "PP-OCRv6_small_rec_safetensors" "config.json" "8693fd8485e8543e13d0f6dde3891a3f4af9a47fc4e3a391fbed71f8015c899e"
verify "PP-OCRv6_small_rec_safetensors" "model.safetensors" "f65a332afe5aa663f0b9d5706f4ae8457b5b4058a842d5c1eb22df505c27d642"
verify "PP-OCRv6_small_rec_safetensors" "preprocessor_config.json" "2b24fa36f548893f26a931cf44f1a1a6b2b14ed7e2f8f8e28e6848801a8278db"
verify "PP-OCRv6_small_rec_safetensors" "inference.yml" "ab078671bb49f06228eadccd34f1bb501e157f7a047095ffb943ba81512c77d1"
verify "PP-OCRv6_medium_det_safetensors" "config.json" "3ea7e760f64255c152ba139e2f5f798303f7189b87c923cf498e2b2e830cadd3"
verify "PP-OCRv6_medium_det_safetensors" "model.safetensors" "bd393266c02e1a680b1b34c301d5d0d81e6290440b7f8ab0f5d5032276b17eb1"
verify "PP-OCRv6_medium_det_safetensors" "preprocessor_config.json" "74421569a28a78d417db320f9bc039ce0997a1defe2b35f259dfc74299c9f1ed"
verify "PP-OCRv6_medium_det_safetensors" "inference.yml" "7298d5ead546584af2504d03355f881ac7a7bc0eb1e282d3e159277c1d0af871"
verify "PP-OCRv6_medium_rec_safetensors" "config.json" "aa5f351b4a7df95cc4953f013d53a6d44205f1bb0aee0ec7eb243d1d8fae1c27"
verify "PP-OCRv6_medium_rec_safetensors" "model.safetensors" "5f43c16f2a684b1d2284662178bdb604febd3d6bfdb5ca73828d08d0f7c0c3e9"
verify "PP-OCRv6_medium_rec_safetensors" "preprocessor_config.json" "2b24fa36f548893f26a931cf44f1a1a6b2b14ed7e2f8f8e28e6848801a8278db"
verify "PP-OCRv6_medium_rec_safetensors" "inference.yml" "991b700facf5b50a7de193468207d5f4255b538dde0d312ae3b7c7a9b6873129"

echo "HF model inspection files verified under $OUT_DIR"
