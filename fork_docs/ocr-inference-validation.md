# PP-OCRv6 OCR validation baseline (moved to Gegenschlag)

Status: **canonical runbook and reproducible OCR validation tree now live in
the Gegenschlag sidecar repo** (`k0vaclanker/Gegenschlag`, MIT):
- Runbook: <https://github.com/k0vaclanker/Gegenschlag/blob/main/docs/ocr-inference-validation.md>
- Scripts/pins/fixtures/goldens: `scripts/ocr/` in that repo
  (`MODEL_PINS.json`, `validate-ocr.sh`, `fetch-hf-models.sh`,
  `make_fixtures.py`, `requirements*`, `probe/`, `baselines/`)

The validated baseline is unchanged: PP-OCRv6 **small** (default) and
**medium** (optional) detection+recognition via the clean-room
`k0vaclanker/ocr-rs` fork at `664a945953e46186b37203fa4902a20d60a32809` plus
published `mnn-runtime`/`mnn-runtime-sys` `0.1.0` with its SHA-256-pinned
prebuilt **MNN 3.6.1** archive (static `libMNN.a`; no MNN source build,
`cmake`, `bindgen`, or `libclang`; build-time network only, runtime local/offline).
Models/charsets live in the `k0vaclanker/ocr-rs` fork and referenced Hugging
Face `PaddlePaddle/PP-OCRv6_*` repos; no model binaries are committed to
DemoLab. The old crates.io `ocr-rs=2.4.1` bindgen/unpinned-`dev` path was
rejected and dropped.

OCR is directly relevant to the Rust economy engine sidecar, so this tree is
kept in one canonical repo (Gegenschlag) rather than duplicated in a separate
DemoLab worktree/branch. To reproduce on another Ubuntu host (glibc >= 2.39,
Rust 1.100.1, git/curl/cc): follow the Gegenschlag runbook; the one-command
validation is `scripts/ocr/validate-ocr.sh --quick` (or full without
`--quick`), which auto-clones the pinned fork into gitignored
`prior-art/ocr-rs`, verifies locks/models/charsets, builds the probe, runs the
committed fixtures/goldens, and prints `validation assertions passed`.
The canonical tree also includes 3 user-provided static 1366×768 CS2 HUD
reference screenshots (`scripts/ocr/baselines/screenshots/`) with hashes in
`MODEL_PINS.json` for quick OCR/vision smoke checks until real local Windows/CS2
captures are available (`scripts/ocr/validate-ocr.sh --quick --with-screenshots`).

Windows/real CS2 frame validation and sidecar integration remain deferred.
