#!/usr/bin/env bash
# Manual Linux OCR validation for PP-OCRv6 small + medium (CPU, MNN runtime).
# Not wired into DemoLab/CI; no runtime network; first cargo build downloads the
# pinned mnn-runtime prebuilt MNN 3.6.1 archive (see docs) and crates.
#
# Requirements:
#   - prior-art/ocr-rs @ 664a945953e46186b37203fa4902a20d60a32809 (models + crate)
#   - prior-art/ocr-rs/models/PP-OCRv6_{small,medium}_{det,rec}.mnn + charsets
#   - rust/cargo, python3 with Pillow (for deterministic fixtures)
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
OCR_RS="${OCR_RS:-$ROOT/prior-art/ocr-rs}"
MODELS_DIR="${MODELS_DIR:-$OCR_RS/models}"
FIXTURES_DIR="${FIXTURES_DIR:-$ROOT/eval/ocr/fixtures}"
RESULTS_DIR="${RESULTS_DIR:-$ROOT/eval/ocr/results}"
PROBE_DIR="${PROBE_DIR:-$ROOT/eval/ocr/probe}"
QUICK=0
for arg in "$@"; do
  case "$arg" in
    --quick) QUICK=1 ;;
    -h|--help)
      sed -n '2,12p' "$0"
      exit 0
      ;;
    *) echo "unknown argument: $arg (use --quick)" >&2; exit 2 ;;
  esac
done

if [ ! -d "$OCR_RS/models" ]; then
  echo "missing cloned fork at $OCR_RS (expected k0vaclanker/ocr-rs @ 664a945)" >&2
  exit 1
fi
if command -v git >/dev/null 2>&1 && [ -d "$OCR_RS/.git" ]; then
  actual_commit="$(git -C "$OCR_RS" rev-parse HEAD 2>/dev/null || true)"
  if [ "$actual_commit" != "664a945953e46186b37203fa4902a20d60a32809" ]; then
    echo "warning: ocr-rs is at ${actual_commit:-unknown}, validation recorded 664a945953e46186b37203fa4902a20d60a32809" >&2
  fi
fi

verify() {
  local rel="$1"
  local expected="$2"
  local path="$MODELS_DIR/$rel"
  [ -f "$path" ] || { echo "missing model artifact: $path" >&2; exit 1; }
  local actual
  actual="$(sha256sum "$path" | awk '{print $1}')"
  if [ "$actual" != "$expected" ]; then
    echo "sha256 mismatch: $path expected $expected got $actual" >&2
    exit 1
  fi
}
verify "PP-OCRv6_small_det.mnn" "2c6277abbbddb4c77a790f4650cdd7f8ab33512db38fac372ed5471538070619"
verify "PP-OCRv6_small_rec.mnn" "ed59cc294fe2d564bd64f929b5356b70abd0977f99e7e60e3b08cfeef4ef72be"
verify "ppocr_keys_v6_small.txt" "b5f2bfe2bdd9448429e3e82b51c789775d9b42f2403d082b00662eb77e401c5d"
verify "ppocr_keys_v6_medium.txt" "b5f2bfe2bdd9448429e3e82b51c789775d9b42f2403d082b00662eb77e401c5d"
if [ "$QUICK" = "0" ]; then
  verify "PP-OCRv6_medium_det.mnn" "a174009ef81dd84f29034047cd56e50b73ef624a3a409226418be63ffc46ca60"
  verify "PP-OCRv6_medium_rec.mnn" "11bbedb5af3a33cb7fee505de19223243d85b82c7b507af51e345ea1b4e68e72"
fi

if [ ! -f "$FIXTURES_DIR/cs2_labels_crop.png" ] || [ "${REGEN_FIXTURES:-0}" = "1" ]; then
  python3 "$ROOT/scripts/ocr/make_fixtures.py" --out "$FIXTURES_DIR"
fi

mkdir -p "$PROBE_DIR/src"
cp "$ROOT/scripts/ocr/probe/Cargo.toml" "$PROBE_DIR/Cargo.toml"
cp "$ROOT/scripts/ocr/probe/src/main.rs" "$PROBE_DIR/src/main.rs"
cargo build --release --manifest-path "$PROBE_DIR/Cargo.toml" --target-dir "$PROBE_DIR/target"
BIN="$PROBE_DIR/target/release/ocr-probe"
mkdir -p "$RESULTS_DIR"

run_case() {
  local name="$1" tier="$2" image="$3"; shift 3
  "$BIN" \
    "$MODELS_DIR/PP-OCRv6_${tier}_det.mnn" \
    "$MODELS_DIR/PP-OCRv6_${tier}_rec.mnn" \
    "$MODELS_DIR/ppocr_keys_v6_${tier}.txt" \
    "$image" \
    --json-out "$RESULTS_DIR/$name.json" >/dev/null "$@"
}

run_case "small_labels_t2" small "$FIXTURES_DIR/cs2_labels_crop.png" --threads 2 --min-conf 0.0 --warmup 1 --runs 3
run_case "small_rgba_killfeed" small "$FIXTURES_DIR/killfeed_rgba.png" --threads 2 --min-conf 0.5 --warmup 0 --runs 1
run_case "small_blank" small "$FIXTURES_DIR/blank_400x100.png" --threads 2 --min-conf 0.5 --warmup 0 --runs 1
if [ "$QUICK" = "0" ]; then
  run_case "small_hud_t2" small "$FIXTURES_DIR/cs2_hud_720p.png" --threads 2 --min-conf 0.0 --warmup 0 --runs 1
  run_case "medium_labels_t2" medium "$FIXTURES_DIR/cs2_labels_crop.png" --threads 2 --min-conf 0.0 --warmup 0 --runs 1
fi

python3 - "$RESULTS_DIR" "$QUICK" <<'PY'
import json, pathlib, sys
root = pathlib.Path(sys.argv[1])
quick = sys.argv[2] == "1"

def load(name):
    return json.loads((root / f"{name}.json").read_text())

def texts(d):
    return [r["text"] for r in d["results"]]

expected_labels = {
    "$1,250 100% 30/90 AK-47 HP 73",
    "de_dust2 ROUND 21 1:47",
}
for name in ["small_labels_t2"] + ([] if quick else ["medium_labels_t2"]):
    d = load(name)
    assert d["mnn_version"] == "3.6.1", (name, d["mnn_version"])
    assert d["result_count"] == 2, (name, d["result_count"], texts(d))
    assert set(texts(d)) == expected_labels, (name, texts(d))
    assert all(r["confidence"] >= 0.9 for r in d["results"]), (name, d["results"])

rgba = load("small_rgba_killfeed")
assert set(texts(rgba)) == {"FragLight [AK-47] k0valik", "n0scope [AWP] Wissler"}, texts(rgba)
assert all(r["confidence"] >= 0.9 for r in rgba["results"])

blank = load("small_blank")
assert blank["result_count"] == 0, blank["results"]

if not quick:
    hud = load("small_hud_t2")
    hud_texts = set(texts(hud))
    for expected in ["1:47", "$4750", "100", "30/90", "AK-47", "FragLight",
                     "FragLight [AK-47] k0valik", "KomaHawk [AWP] Wissler",
                     "n0scope [M4A1-S] Rytis"]:
        assert expected in hud_texts, (expected, sorted(hud_texts))

print("validation assertions passed")
for path in sorted(root.glob("*.json")):
    d = json.loads(path.read_text())
    if "warm_median_ms" not in d:
        continue
    print(f"{path.stem}: load={d['load_ms']:.1f}ms cold={d['cold_run_ms']:.1f}ms "
          f"warm_median={d['warm_median_ms']:.1f}ms rss={d['proc_stats_after']['peak_rss_kb']}kB "
          f"results={d['result_count']}")
PY
