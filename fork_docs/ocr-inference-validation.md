# PP-OCRv6 OCR inference validation (Linux x86_64, CPU/MNN)

Status: **validated locally** (2026-12-25) for PP-OCRv6 **small** and **medium**
detection + recognition end-to-end with the `ocr-rs` fork and the published
`mnn-runtime`/`mnn-runtime-sys` crates (verified prebuilt MNN 3.6.1, static
link, CPU only). No sidecar/UI/vision integration code was added by this task.
Windows/real CS2 frame validation remains deferred.

## TL;DR / recommendation

- **Runtime path:** use published `mnn-runtime = "=0.1.0"` / `mnn-runtime-sys
  = "=0.1.0"` (Apache-2.0) with the `ocr-rs` fork at commit
  `664a945953e46186b37203fa4902a20d60a32809` (Apache-2.0, path/git pin until a
  newer crate is published). It downloads a **SHA-256-pinned** MNN 3.6.1
  prebuilt archive at **build time only**, statically links `libMNN.a`, needs no
  `bindgen`/libclang, and needs no local MNN source build. (The crates.io
  `ocr-rs =2.4.1` crate also works, but is older code and uses an unpinned
  mutable `dev` prebuilt archive; see below.)
- **Models:** both tiers consume the same converted `.mnn` pair + charset text
  file through `OcrEngine::new(det, rec, charset, config)`. Small/medium have
  identical preprocessing configs and byte-identical charsets; only weights
  differ. Models are loaded once and reused; no conversion or network at runtime.
- **Default = small**, optional **medium**:
  - small: `PP-OCRv6_small_det.mnn` + `PP-OCRv6_small_rec.mnn` (~15.7 MB total),
    ~0.58 s for a 660x130 two-line crop and ~1.56 s for a synthetic 1280x720 HUD
    on this 2-core/4-thread laptop, ~167-190 MB peak RSS.
  - medium: `PP-OCRv6_medium_det.mnn` + `PP-OCRv6_medium_rec.mnn` (~69.5 MB
    total), ~3.07 s for the same two-line crop (5.3x small), ~12.2 s for the
    synthetic HUD, ~380-510 MB peak RSS. Same pipeline/config/charset; useful as
    an accuracy-first option on faster Windows machines, not real-time for a
    full 720p frame on this old CPU.
- **Threads:** set a fixed small budget (`threads = 2` on this 2C/4T CPU);
  default 4 oversubscribes and was slower in every test. The MNN CPU thread
  pool is initialized by the first model; initialize with the largest budget
  first (later larger requests fail `ThreadCountLimited`).
- **Blockers/risks:** conversion from HF safetensors was not re-executed here
  (tools absent; fork `.mnn` artifacts were validated behaviorally); Linux
  prebuilt MNN requires glibc >= 2.39; no Windows/CS2 real-frame validation yet;
  `bbox.score` is always `1.0` (use recognition confidence); model artifacts are
  not committed to DemoLab.

## Environment

| Item | Value |
|---|---|
| Machine | `k0valiklaptop-aspirem5481pt`, x86_64 |
| CPU | Intel Core i5-3337U @ 1.80 GHz, 2 physical cores / 4 logical threads (Ivy Bridge; MNN reports `i8sdot:0, fp16:0, i8mm:0`) |
| RAM / swap | 5.6 GiB / 6.8 GiB |
| OS | Linux 7.0.0-56-generic (Ubuntu), glibc 2.43, GCC 15.2.0 |
| Rust | cargo/rustc 1.100.1 |
| Python | system 3.14.4 with Pillow 12.1.1 (synthetic fixtures); `.venv` 3.12.16 with Hugging Face CLI 2.8.0 (public repos, no auth) |
| Load caveat | Shared desktop with background Steam/Firefox/pi processes; observed load average varied ~1.6-4.8 during runs. Timings are indicative relative numbers on an old contended laptop, not clean benchmark scores; CPU user/sys times and `/proc/self/status` VmHWM corroborate them. |

## Hugging Face model repositories inspected

Downloaded for inspection into gitignored `prior-art/hf-models/` with
`scripts/ocr/fetch-hf-models.sh` (pinned revisions, SHA-256 verified). All four
repos are `PaddlePaddle/*`, license **Apache-2.0**, public.

| Repo @ revision | Format / files (size, sha256 prefix) | Notes |
|---|---|---|
| `PaddlePaddle/PP-OCRv6_small_det` @ `106c97591b235f607453300d9fc8c1cad1b25488` | Paddle static: `inference.json` 229,307 B `89240f68…`; `inference.pdiparams` 9,817,888 B `5043d4cc…`; `inference.yml` 885 B `193f4352…` | **Paddle-only** repo (no `config.json`/`preprocessor_config.json`/safetensors). README uses PaddleOCR 3.x static inference. A separate `PP-OCRv6_small_det_safetensors` (and `_onnx`) repo exists on HF but was not fetched. |
| `PaddlePaddle/PP-OCRv6_small_rec_safetensors` @ `fe049fb103f57443fe8840c54ed06b702f3c1de5` | safetensors: `model.safetensors` 21,204,736 B `f65a332a…`; `config.json` 1,083 B `8693fd84…`; `preprocessor_config.json` 206,177 B `2b24fa36…`; `inference.yml` 150,579 B `ab078671…` | F32 weights, 250 tensors, `model_type: pp_ocrv6_small_rec`, `hidden_size: 120`, `head_out_channels: 18710`; rec preprocessing 48 px high / dynamic width padded (`max_image_width 3200`). |
| `PaddlePaddle/PP-OCRv6_medium_det_safetensors` @ `4236c2b61741a259c091fd879dcc4edc339e916c` | safetensors: `model.safetensors` 88,020,412 B `bd393266…`; `config.json` 2,134 B `3ea7e760…`; `preprocessor_config.json` 838 B `74421569…`; `inference.yml` 886 B `7298d5ea…` | F32 weights, 350 tensors, `model_type: pp_ocrv6_medium_det`, `mode: large`; same preprocessing/postprocess config as small det. |
| `PaddlePaddle/PP-OCRv6_medium_rec_safetensors` @ `024cad6a831de75c2c3c26e711ba8c4a82ccd24b` | safetensors: `model.safetensors` 76,741,720 B `5f43c16f…`; `config.json` 1,131 B `aa5f351b…`; `preprocessor_config.json` 206,177 B `2b24fa36…`; `inference.yml` 150,580 B `991b700f…` | F32 weights, 269 tensors; README declares medium rec (5.2M params). Upstream metadata quirk: `config.json`/tags say `pp_ocrv6_small_rec` (copy-paste), but file size, `hidden_size: 192`, and README are medium. `preprocessor_config.json` is byte-identical to small rec. |

Key observations:

- **Formats differ:** the fetched `small_det` repo is Paddle static only; small
  rec and both medium models are HF Transformers safetensors (requires
  PaddleOCR/PaddlePaddle or Transformers export to run without conversion).
  MNN (`ocr-rs`) requires `.mnn` model files, not Paddle/safetensors/ONNX.
- **Shared small/medium contract:** small and medium `inference.yml` differ only
  in `model_name`; small/medium rec `preprocessor_config.json` are byte-identical
  (same SHA-256), including the character list. Det preprocessing
  (BGR, ImageNet mean/std, resize) and postprocess (`box_thresh`/`thresh`/
  `unclip_ratio`) are identical between tiers.
- **Charset:** `inference.yml` `PostProcess.character_dict` has 18,708 entries
  for both small and medium; the fork charset files
  `ppocr_keys_v6_small.txt` / `ppocr_keys_v6_medium.txt` (74,947 B, SHA-256
  `b5f2bfe2…`) are byte-identical to each other and exactly equal that list.
  HF `preprocessor_config.character_list` has 18,710 entries:
  `["blank", <18,708 chars>, " "]`; `ocr-rs`'s `RecModel::parse_charset` builds
  its own internal `[blank(space), chars…, pad(space)]` (18,710 classes). **Feed
  the `.txt`/`inference.yml` dictionary to `RecModel`, not
  `preprocessor_config.character_list`.**
- **Model files:** the fork carries pre-converted MNN models (see table below).
  Their sizes are ~0.35-0.5x the F32 safetensors, consistent with the fork
  converter's default FP16 MNN output. They load and run correctly with MNN
  3.6.1; charsets match the official HF dictionaries and the preprocessing
  configs match. They were added upstream in commit
  `de823d33a76eb2123038be27319da74168bdc069` (2026-06-22, "feat: add PP-OCRv6
  model support") and are present in the fork snapshot
  `k0vaclanker/ocr-rs@664a945`.
- **Provenance gap:** the fork models have no embedded conversion manifest
  (exact `mnnconvert` invocation/checksums of source weights). Do not assume
  byte-identical weights without an offline conversion check; treat them as
  validated pinned artifacts by SHA-256, or reproduce conversion offline before
  sidecar release.

### Validated MNN artifacts (in `prior-art/ocr-rs/models/`)

| Artifact | Bytes | SHA-256 |
|---|---:|---|
| `PP-OCRv6_small_det.mnn` | 4,965,224 | `2c6277abbbddb4c77a790f4650cdd7f8ab33512db38fac372ed5471538070619` |
| `PP-OCRv6_small_rec.mnn` | 10,646,760 | `ed59cc294fe2d564bd64f929b5356b70abd0977f99e7e60e3b08cfeef4ef72be` |
| `PP-OCRv6_medium_det.mnn` | 31,078,716 | `a174009ef81dd84f29034047cd56e50b73ef624a3a409226418be63ffc46ca60` |
| `PP-OCRv6_medium_rec.mnn` | 38,382,108 | `11bbedb5af3a33cb7fee505de19223243d85b82c7b507af51e345ea1b4e68e72` |
| `ppocr_keys_v6_small.txt` | 74,947 | `b5f2bfe2bdd9448429e3e82b51c789775d9b42f2403d082b00662eb77e401c5d` |
| `ppocr_keys_v6_medium.txt` | 74,947 | `b5f2bfe2bdd9448429e3e82b51c789775d9b42f2403d082b00662eb77e401c5d` |

(Tiny v6 models/charset are also present in the fork but were not validated in
this task. Models/artifacts stay outside DemoLab git.)

### Conversion pipeline (offline only; not executed here)

The fork converter (`prior-art/ocr-rs/script/convert_paddle_to_mnn.py`) handles
Paddle inference directories: `paddle2onnx` (`inference.json`+`pdiparams` →
`model.onnx`) → `mnnconvert -f ONNX --modelFile model.onnx --MNNModel model.mnn
--bizCode mnn [--fp16]` → extract `PostProcess.character_dict` from
`inference.yml`; defaults to FP16 (`--no-fp16` for full precision). For the HF
safetensors repos, first export/obtain Paddle inference or ONNX weights (e.g.
via PaddleOCR/Transformers, or the published `PaddlePaddle/PP-OCRv6_*_onnx`
repos; not fetched/validated here), then run MNN conversion. `paddle2onnx`,
`mnnconvert`, PaddlePaddle and Transformers are not installed on this machine
and installing/building them was out of scope; conversion should happen offline
(build/release pipeline), never in the app/sidecar at runtime.

## Runtime path comparison

Versions inspected on crates.io and via downloaded crate tarballs:

| Path | Crates / native | Build / provenance | Verdict |
|---|---|---|---|
| A. crates.io `ocr-rs =2.4.1` | `ocr-rs 2.4.1` (checksum `e1df6571…`), no `mnn-runtime` dependency; `build.rs` downloads `mnn-dev-<target>.tar.gz` from `zibo-chen/MNN-Prebuilds` **tag `dev`** (mutable, no checksum), compiles C++ wrapper with `cc`, generates bindings with `bindgen 0.69` (needs libclang) | Built in 6m51s; downloaded `mnn-dev-linux-x86_64.tar.gz`; linked static `libMNN.a`; binary 11 MB, no `libMNN.so`; runs PP-OCRv6 small/medium and reports MNN **3.6.0**. Note: crates.io 2.4.1 is **older** than fork `next` HEAD (`664a945`, still version 2.4.1 in Cargo.toml, unpublished). | Works for basic OCR, but mutable unpinned native download + bindgen/libclang make it a poorer pinned/sidecar baseline; fork + `mnn-runtime` is newer and simpler. |
| B. **Recommended:** fork `ocr-rs@664a945` + crates.io `mnn-runtime 0.1.0` / `mnn-runtime-sys 0.1.0` | `ocr-rs` commit `664a945953e46186b37203fa4902a20d60a32809` (Apache-2.0), `mnn-runtime 0.1.0` checksum `4f2710f3…`, `mnn-runtime-sys 0.1.0` checksum `d46c397d…` (both Apache-2.0) | Built in 6m16s; downloaded verified `mnn-3.6.1-d407447e-r1-linux-x86_64.tar.gz` (4,552,825 B, SHA-256 `f1cf3e509deb82769db038f55af7eb63aeab1c5ffd8d4ba80efbf9af38b17474`) from `zibo-chen/mnn-native-prebuilds`; no bindgen/libclang; static `libMNN.a`; binary 11 MB; MNN reports **3.6.1**; supports newer API (alignment, GPU/thread-pool fixes, `mnn-runtime` ownership). | **Use this.** Note `ocr-rs` itself is not published at fork HEAD; pin git commit/vendor until a new crate version is published. |

`mnn-runtime` details relevant to future sidecar packaging:

- MNN source pinned to upstream tag `3.6.1` @ commit
  `d407447ed56c4121a11ccbd266dc184ca1ead0c2`, release
  `mnn-3.6.1-d407447e-r1`; archive contains headers, `libMNN.a` (10.1 MB),
  `libMNN.so` (4.5 MB), `LICENSE-MNN.txt` (Apache-2.0), source-lock/patches and
  bundled third-party license texts (rapidjson, protobuf, flatbuffers, half).
  `mnn-runtime-sys` selects the CPU static profile, verifies archive SHA-256,
  compiles a small C++ bridge, and statically links `MNN`; resulting probe
  binary links only `libstdc++`, `libm`, `libgcc_s`, `libc` (no MNN shared
  library at runtime).
- Linux prebuilt manifest: `linux-x86_64`, CPU/static+shared builds validated
  upstream, `MNN_USE_SSE=ON`, runtime `libstdc++`, **minimum glibc 2.39**
  (built on Ubuntu 24.04). Current machine glibc 2.43 works; older Linux distros
  would need a compatible source build/custom `MNN_INCLUDE_DIR`/`MNN_LIB_DIR`.
- CPU is enough; optional prebuilt profiles exist for Vulkan/OpenCL
  (`linux-x86_64-vulkan-opencl`), CUDA 12 (`linux-x86_64-cuda12`), and Windows
  (see below). No GPU feature was enabled here.
- **Windows:** `mnn-runtime-sys` prebuilt selection covers `windows-x86_64`,
  `windows-i686`, `windows-aarch64` **MSVC targets**, requiring static CRT
  (`RUSTFLAGS='-C target-feature=+crt-static'`, plus `mnn-runtime` feature
  `crt-static` recommended so Rust/C++ CRT flags agree; upstream prebuilt
  manifest requires static CRT). `x86_64-pc-windows-gnu` has no prebuilt and
  falls back to building MNN from source (MinGW toolchain; `static-cpp-runtime`
  to avoid MinGW DLLs). Plan the future sidecar build on
  `x86_64-pc-windows-msvc`. Windows prebuilt hash is pinned in
  `mnn-runtime-sys-0.1.0/prebuilt.rs`; no Windows validation was run here.
- **Licensing/notices:** crates and MNN are Apache-2.0; if the sidecar bundles
  the static MNN runtime, include `LICENSE-MNN.txt` and the MNN archive's
  third-party license texts in `THIRD-PARTY-NOTICES`/release notices. Models are
  Apache-2.0 per HF cards; record model source/revision/license in the model
  manifest.
- **Build/network:** Cargo needs build-time network (crates + pinned GitHub
  release asset, ~4.5 MB Linux) unless cached via `MNN_PREBUILT_CACHE_DIR` or a
  local prebuilt mirror; future CI should cache it. Runtime has **no network
  calls**; all model/session loads are local files/bytes.

## Model loading / engine constraints observed

- `OcrEngine::new` reads det/rec model files into memory and creates MNN
  sessions; load is fast (small ~46 ms, medium ~188-394 ms on this machine).
  Missing model file returns `MnnError::ModelLoadFailed(...)` cleanly.
- Model interface verified via `mnn-runtime` (`Model::info`):
  - det: input `x` shape `[1, 3, -1, -1]` (dynamic H/W), output `fetch_name_0`
    shape `[-1]`;
  - rec: input `x` shape `[1, 3, 48, -1]` (48 px high, dynamic width), output
    `fetch_name_0` shape `[-1]`.
  Both small and medium pairs have identical input/output names and dynamic
  shapes, so they share the same `ocr-rs` pipeline/config/charset contract.
- **Process-wide MNN thread pool:** the first runtime/model initializes the
  MNN CPU worker pool; a later engine requesting more threads fails with
  `MnnError::ModelLoadFailed("requested 4 CPU threads, but MNN provides 2;
  initialize the largest thread budget first")`. Loading with the same/largest
  budget first works; later equal/smaller requests worked. Use one fixed thread
  setting for all OCR models (or initialize with the maximum first).
- `mnn-runtime` puts each model on a dedicated worker thread and serializes
  cross-model execution through a process-wide gate by default; engine config
  accepts 1-32 threads (`0`/`>32` rejected). Keep a single OCR worker/queue in
  the sidecar; do not run concurrent OCR engines.
- OCR config defaults in the fork: `thread_count = 4`, CPU backend, precision
  Normal, detection max side 960 (padding to multiples of 32), rec target
  height 48, `min_result_confidence = 0.5`, `RecOptions.min_score = 0.3`,
  parallel recognition enabled for >=5 regions (uses Rayon; explains higher OS
  thread counts on full HUDs). `fast` preset (Low precision/det fast) was not
  faster or more accurate in our synthetic test (see below); keep Normal.
- **Detection box `score` is constant `1.0`** in this `ocr-rs` postprocess path
  (hard-coded in `postprocess.rs` box extraction). Use recognition
  `confidence` (and `min_result_confidence` filtering) for confidence gates, not
  `bbox.score`. Low-confidence recognition noise (e.g. decorative vertical
  bars) produced extra boxes at `min_conf=0`, filtered partially at default 0.5.
- Blank/no-text image returns an empty `Vec` without error. RGBA input and
  tight single-line crops work. No orientation model is required for normal
  horizontal CS2 UI text (optional `RecognizeOptions` rotated modes exist but
  were not needed).

## Validation setup

Committed scripts (manual validation only; not wired into DemoLab/CI):

- `scripts/ocr/make_fixtures.py` — generates deterministic synthetic CS2-like
  HUD crops with Pillow (player names/numbers/money/weapon-ish text; no real
  players/SteamIDs/demos).
- `scripts/ocr/fetch-hf-models.sh` — pinned HF downloads/checksum verification
  into gitignored `prior-art/hf-models/` (`SKIP_DOWNLOAD=1` verifies offline).
- `scripts/ocr/probe/` — small Rust probe CLI (`ocr-probe`) linking fork
  `ocr-rs`; reports load/cold/warm latency, peak RSS (`VmHWM`), thread count,
  CPU time, and JSON OCR results/boxes.
- `scripts/ocr/validate-ocr.sh` — checks model SHA-256s, generates fixtures if
  needed, builds the probe into gitignored `eval/ocr/...`, runs small/medium and
  edge assertions, writes JSON results to `eval/ocr/results/`.

Reproduce (on this machine, after fork/HF files are present):

```bash
cd /home/k0valik/projects/demo_lab-ocr
scripts/ocr/validate-ocr.sh          # full small+medium+edge checks
scripts/ocr/validate-ocr.sh --quick  # small only
# optional offline HF file verification:
SKIP_DOWNLOAD=1 scripts/ocr/fetch-hf-models.sh
```

Manual probe examples (after building via script):

```bash
BIN=eval/ocr/probe/target/release/ocr-probe
M=prior-art/ocr-rs/models
$BIN $M/PP-OCRv6_small_det.mnn $M/PP-OCRv6_small_rec.mnn \
     $M/ppocr_keys_v6_small.txt eval/ocr/fixtures/cs2_labels_crop.png \
     --threads 2 --min-conf 0.0 --warmup 1 --runs 3 \
     --json-out eval/ocr/results/small_labels_t2.json
```

Raw result JSONs from the validation runs are kept locally in gitignored
`eval/ocr/results/` (not committed); the summary below records the measured
numbers and recognized texts.

## Results

### Accuracy / behavior on synthetic CS2-like crops

Fixtures generated by `scripts/ocr/make_fixtures.py`:
`cs2_labels_crop.png` (660x130, two lines: money/HP/ammo/weapon and
map/round/timer), `killfeed_crop.png` (480x96, two killfeed rows),
`killfeed_rgba.png` (RGBA variant), `scoreboard_crop.png` (600x290, header + 5
rows), `cs2_hud_720p.png` (1280x720 HUD-like composition), plus `blank_400x100`
and a tight 604x52 line crop.

- Small and medium **both recognized the core labels exactly**:
  - `$1,250 100% 30/90 AK-47 HP 73` (conf small 0.988 / medium 0.970)
  - `de_dust2 ROUND 21 1:47` (conf small 0.997 / medium 0.997)
  - `FragLight [AK-47] k0valik`, `n0scope [AWP] Wissler` (killfeed; conf
    ~0.98-0.998; RGBA alpha variant same results)
  - 720p HUD: all intended elements recovered — `1:47`, `13`, `7`, the three
    killfeed rows (including `[M4A1-S]`), `B SITE`, `BUY`, `[B]`, `$4750`,
    `100`, `30/90`, `73 armor`, `5/2`, `FragLight`, `AK-47` (16 boxes small,
    14 medium; visual spacing caused natural line splits, e.g. `5 / 2` → `5/2`).
  - Scoreboard: headers/names/numbers/money all recognized (e.g. `NAME`, `K`,
    `D`, `MONEY`, `FragLight`, `$4750`, `KomaHawk`, `$800`, `Wissler`, `$6150`,
    `n0scope`, `$3400`); the two decorative colored side bars produced
    spurious low-confidence `I`/`1` boxes (5/28 extra boxes at `min_conf=0`;
    default `min_conf=0.5` left 27; confidence/gating should be used in CS2 ROI
    parsing).
- `ocr-rs` reference fixture `res/1.png` (1730x874, 15 lines, English
  Transformer abstract) was read accurately line-by-line; `res/2.png`
  (2354x1112, 25 lines) also read accurately — confirms compatibility with the
  fork's fixtures beyond synthetic images.
- Edge cases: blank image → 0 results, no crash (68.8 ms cold small, ~59 MB
  RSS); tight 604x52 single line → exact text (361.6 ms cold, ~116 MB RSS);
  missing model path → clear load error; no crashes observed across all runs.

### Latency, memory, threads (CPU only)

Representative values; each inference is a full detect+recognize call on the
named image. Warm = repeated calls in the same process after model load. Shared
machine load varied; use ranges/medians for relative sizing.

| Case | Tier | Threads | Load | Cold / warm | Peak RSS | OS threads |
|---|---|---:|---:|---:|---:|---:|
| 660x130 two-line labels | small | 2 | 46.5 ms | 663 / **583.5 ms** (3 warm) | 166.7 MB | 4 |
| 660x130 two-line labels | small | 1 / 4 | ~50 ms | warm ~1064 ms (t1); ~800-1040 ms (t4, noisy) | 167 MB | 3 / 6 |
| 604x52 one line | small | 2 | 48.9 ms | 361.6 ms | 116 MB | — |
| 480x96 killfeed RGBA | small | 2 | 46.5 ms | 432.4 ms | 127.7 MB | 4 |
| 600x290 scoreboard (28 boxes at min_conf 0) | small | 4* | 48.4 ms | 1334 / 1310 ms | 119 MB | 10 |
| 1280x720 HUD | small | 2 | 46.6 ms | 1556.9 ms (1 warm) | 183.2 MB | 8 |
| 1280x720 HUD | small | 4 | 51.2 ms | 3051-3380 ms | 192.7 MB | 10 |
| 1730x874 res/1 (15 lines) | small | 4 | 49.5 ms | 8529 ms | 272.2 MB | 10 |
| 2354x1112 res/2 (25 lines) | small | 4 | 51.2 ms | 19724 ms | 410.4 MB | 10 |
| 660x130 two-line labels | medium | 2 | 187.7 ms | 3072.6 ms | 420.1 MB | 4 |
| 660x130 two-line labels | medium | 4 | 226-394 ms | 5272 ms (earlier run 3390 ms cold) | 406.5 MB | 6 |
| 480x96 killfeed | medium | 4 | 282.5 ms | 2493.4 ms | 378.4 MB | 6 |
| 600x290 scoreboard | medium | 4 | 208.8 ms | 6179 ms | 377.2 MB | 10 |
| 1280x720 HUD | medium | 4 | 288.3 ms | 12182.4 ms | 509.9 MB | 10 |

`*` scoreboard medium/stages earlier ran with 4 threads; small stage split on
the two-line labels (4 threads) measured det ~135 ms + rec ~480 ms warm
(recognition dominates ~78% of inference time). Cold vs warm difference is
modest (~10-25% for small labels: 663 vs 583 ms); model load itself is only
tens of ms (small) to a few hundred ms (medium). CPU utilization was ~3.5-4.4
cores at 4 threads and ~2 cores at 2 threads; MNN `threads=2` was consistently
fastest on this 2-physical-core machine (4 threads oversubscribed). Peak RSS
from `/proc/self/status` matched `/usr/bin/time -v` (e.g. medium labels
406,528 kB vs 406,504 kB). Published old-crate path on labels: small 1042-1073
ms (4 threads), medium 6254 ms (4 threads), i.e. slower in these single-run
comparisons; fork path MNN 3.6.1 was preferred for reasons above independent of
speed.

## Two-option configuration contract for next phase

Both tiers share:

- CPU backend, precision Normal, single fixed MNN thread budget (recommend 2 on
  this 2C/4T laptop; on modern Windows CPUs use physical cores capped ~4, and
  never initialize smaller then request larger).
- `OcrEngine::new(det_mnn, rec_mnn, charset_txt, Some(config))` with
  `min_result_confidence` (default 0.5; 0.0 only for diagnostics), optional
  `DetOptions` tuning; no orientation model required; keep engine alive and
  serialize calls through one worker.
- Same input preprocessing/output conventions and identical charsets (keep
  per-tier filenames even though content currently matches).

| Option | Artifacts | Total size | Role | Observed footprint |
|---|---|---:|---|---|
| **small** (default) | `PP-OCRv6_small_det.mnn` + `PP-OCRv6_small_rec.mnn` + `ppocr_keys_v6_small.txt` | ~15.7 MB | Default local OCR for CS2 crops/HUD | ~0.43-1.56 s typical crops/HUD; ~116-183 MB peak RSS (up to ~410 MB for huge 25-line page) |
| **medium** (optional) | `PP-OCRv6_medium_det.mnn` + `PP-OCRv6_medium_rec.mnn` + `ppocr_keys_v6_medium.txt` | ~69.5 MB | Accuracy-first option / faster machines; same pipeline | ~3.1-12.2 s on this machine; ~377-510 MB peak RSS |

Only load the selected tier (loading both tiers simultaneously roughly doubles
model memory plus MNN sessions). Ship/pin pre-converted `.mnn` + `.txt`
artifacts with SHA-256 manifests and Apache-2.0 notices; do not bundle model
files in DemoLab git. Decide packaging later (e.g. small bundled, medium
optional managed asset; no runtime auto-download/network).

## Interface expectations for feeding CS2 crops later

- Input: decoded RGB/RGBA `image::DynamicImage` (file/decoded frame crop);
  `OcrEngine::recognize(&image)` returns `Vec<OcrResult_>` in input-image pixel
  coordinates (`bbox.rect` x/y/w/h, optional 4 corner points). Preserve crop
  origin/scale in the vision layer to map back to screen/ROI coordinates.
- Output: `text`, recognition `confidence` (0..1), `bbox`; `bbox.score` is
  hard-coded `1.0`, do not use it as confidence. Low-level/alignment APIs
  (`recognize_with_options_and_alignment`, `RecModel`) exist for per-character
  geometry if needed later.
- Preprocess/ROI: the engine resizes internally (det max side 960 default;
  rec height 48); small crops (single killfeed row ~480x96 or tighter) are much
  faster than full 720p frames and should be preferred. UI spacing can split
  one visual row into multiple boxes; group boxes by Y rows similarly to the
  planned CS2 ROI parser. Use confidence + ROI geometry gating to suppress
  low-confidence spurious boxes.
- No text/blank crop is normal and returns empty results (not an error). No
  runtime network; models must be local pinned files. Language scope: v6
  small/medium covers the official ~50 Latin/Chinese/Japanese languages;
  Cyrillic/Korean/Arabic/etc. are covered by the fork's PP-OCRv5 script models
  if CS2 names require them (not validated here).

## Remaining open items / handoff

1. Real Windows/CS2 frame/ROI validation and ROI calibration remain deferred
   (only synthetic/static fixtures and upstream fixtures validated here).
2. Resolve model conversion provenance before shipping: either record the fork
   `.mnn` files as pinned artifacts (hashes above) with license/provenance, or
   rerun offline conversion from pinned HF/ONNX/Paddle sources and store a
   conversion manifest/checksums. Do not convert or download at runtime.
3. Sidecar crate pin: currently requires fork `ocr-rs@664a945` (not on
   crates.io); publish/vendor or pin git commit, with `mnn-runtime 0.1.0`
   exact pin and `Cargo.lock` committed.
4. Validate Windows MSVC build/prebuilt (`crt-static`) and packaging notices;
   Linux prebuilt MNN needs glibc >= 2.39.
5. Keep `threads=2`-style fixed small budget and single OCR worker; avoid
   mixing thread counts across engines/models; keep medium optional.
