# CI and Windows validation

Status: implemented baseline (ADR-0007). Current dev machine is Linux; target friend machine is Windows 10/11.

## Constraints

- The app is Electron + native Windows addon (`demoparser2.win32-x64-msvc.node`), `koffi`/Steam GC (retained), HLAE/CS2/ffmpeg and Windows-specific paths (`%APPDATA%`, `tasklist/taskkill`, PowerShell). Linux cannot run the full recording path.
- Tests are `node:test` files in `tests/`; run with `pnpm test` (487 tests currently: 485 pass + 2 skipped; plus Rust viewer tests in `replay/`, see below).
- Dependencies are installed with pnpm; the Electron app is not packaged in the push CI yet (Windows NSIS is built in `release.yml`; the Rust viewer is built and validated on Linux + Windows by `replay.yml`).

## Implemented baseline

- `.github/workflows/ci.yml`: matrix `ubuntu-latest` + `windows-latest`, Node `22.12.0`, `ELECTRON_SKIP_BINARY_DOWNLOAD=1`.
- Actions pinned by commit SHA: `actions/checkout@v7.0.1`, `pnpm/action-setup@v6.1.1`, `actions/setup-node@v7.2.0`.
- Steps: `pnpm install --frozen-lockfile` (verifies lockfile against the 7-day release-age policy), then `pnpm run check` (oxlint, oxfmt check, `node:test` suite).
- Installer build is not in push CI; `pnpm run dist` needs the electron-builder toolchain and now requires a built `replay` release binary (see below). `release.yml` builds the Windows installer on tags/dry-run.
- Separate `audit` job runs `pnpm audit --audit-level high` (currently clean); Dependabot handles update/security PRs (npm, Cargo `/replay`, GitHub Actions).
- `CodeQL` workflow (JavaScript/TypeScript, public repo) and `Dependency review` workflow (blocks high-severity dependency changes on PRs) are also configured.

## Rust 3D replay viewer CI (`replay/`)

- `.github/workflows/replay.yml` runs on relevant `replay/**`, `src/lib/replay3d.js`, `scripts/replay-shots.js`, `scripts/dist.js`, `tests/replay*.test.js`, `package.json` and workflow changes (push/PR) plus manual `workflow_dispatch`. Matrix: `ubuntu-latest` and `windows-latest`, `fail-fast: false`.
- Exact Rust toolchain pin `1.100.1` in both `env.RUST_TOOLCHAIN` and `replay/rust-toolchain.toml` (components `rustfmt`, `clippy`), installed explicitly with rustup like `parser.yml`/`recording-engine.yml`; build cached with pinned `Swatinem/rust-cache@e9d7b9f...` (`workspaces: 'replay -> target'`).
- Linux runner installs system libs: `pkg-config`, `libasound2-dev` (cpal/ALSA compile-time dependency), `libx11-dev`, `libxkbcommon-dev`, `libwayland-dev`. Windows uses the preinstalled MSVC toolchain and builds `dust-replay.exe`. No CS2 install, GPU/display, HLAE or real demo is needed in CI.
- Steps from `replay/`: `cargo fmt --check`, `cargo clippy --locked --all-targets -- -D warnings`, `cargo test --locked` (non-ignored unit tests), `cargo build --locked --release`, binary presence check, and optional release artifact upload (`dust-replay-linux-x64` / `dust-replay-windows-x64`, 7-day retention).
- GPU/CS2-asset/real-demo tests remain opt-in `#[ignore]` tests (run manually with `DUST_TEST_DEMO`, `CS2_GAME_DIR`, optional `CS2_MAP`, `DUST_MUTE`, `cargo test --locked --release -- --ignored`); headless screenshot comparison (`pnpm run replay:shots`) needs installed CS2 files and Xvfb/hidden desktop and is not part of CI.
- **Multi-map local validation (2026-12-26, `feature/replay-multimap`):** non-ignored tests now cover descriptor parsing/name normalization/cache keys/overview transforms/lit paths/missing-asset diagnostics/cache roundtrip (52 passed, 7 ignored locally on Linux); `--check-map <map> --csgo <partial csgo dir>` validated geometry/cache/entities/lightmaps/skybox entries for `de_dust2`, `de_inferno`, `de_cache`, `de_ancient`, `de_nuke` without `pak01_dir.vpk` (Inferno forced cache limit 16M vertices/64M indices). Missing `pak01_dir.vpk` produces warnings/fallbacks and geometry-only validation; full textured/GPU playback, radar/HUD asset loading and Windows validation remain deferred.
- Release packaging: `.github/workflows/release.yml` builds the Windows viewer (`cargo build --locked --release` in `replay/`, Rust `1.100.1`, cached with the sidecar workspace) and verifies `replay/target/release/dust-replay.exe` before `pnpm run dist`; `scripts/dist.js` fails clearly if the platform viewer binary is missing. `package.json` packages `dust-replay.exe` on Windows and `dust-replay` on Linux under `resources/replay/`.
- Local Linux validation on 2026-12-25: `cargo test --locked` passed 42 tests (6 ignored) using temporary/extracted `pkg-config` + `libasound2-dev` headers because this laptop lacks the system dev packages. Pushed CI run [51702420952](https://github.com/k0valik/demo_lab/actions/runs/51702420952) (commit `d77a278`) passed `ubuntu-latest` and `windows-latest`: format, Clippy (`-D warnings`), tests, release build and artifact uploads (`dust-replay-linux-x64`, `dust-replay-windows-x64`). The first run exposed 15 Clippy lints, fixed in `d77a278`. `release.yml` replay wiring is statically checked by tests; no release/tag/dry-run was executed in this change.

## Windows build CI and tagged releases (implemented, ADR-0018; `v1.0.0` released)

- `.github/workflows/release.yml` on `v*` tags (and build-only `workflow_dispatch`) on `windows-latest`: verify tag/version, run `pnpm check` + audit, build the pinned FragLight sidecar and recording helper, build the first-party Rust 3D viewer (`replay/target/release/dust-replay.exe`, pinned Rust `1.100.1`), build NSIS installer with exact-pinned `electron-builder`, generate `SHA256SUMS`, publish GitHub Release on `k0valik/demo_lab`.
- FFmpeg and HLAE are runtime-managed from the vetted manifest (`vendor/recording-assets/PIN.json`); they are not bundled/downloaded at build time. The demoparser `.node` hashes are checked against `vendor/demoparser2/SHA256SUMS`; `dust-replay.exe`/`dust-replay` packaging is wired for Windows and Linux.
- Artifacts are attested with GitHub OIDC build provenance (`id-token: write`, `attestations: write`, `contents: write` scoped to release job) tying them to repo/workflow/commit/tag on GitHub runners; verification uses `gh attestation verify`. The updater requires GitHub's SHA-256 asset digest.
- No Authenticode requirement for the initial goal (optional/deferred; OIDC provenance does not remove SmartScreen warnings).
- `scripts/release.js` tags/pushes `v<version>`; no local build/publish. Version `1.0.0` was released as [v1.0.0](https://github.com/k0valik/demo_lab/releases/tag/v1.0.0) on 2026-12-22 (after a successful dry run); release asset checksum and `gh attestation verify` passed.
- See [`packaging-release.md`](packaging-release.md).

## Windows Docker / Windows host validation

- Linux cannot run Windows containers. A Windows Docker container requires a Windows host/runner with Windows containers enabled.
- GitHub-hosted `windows-latest` runners can run Windows processes directly; the friend/target app is Windows-oriented, and this machine has CS2 installed under Windows.
- **Demo corpus validation path:** user provides real CS2 demos in gitignored `/demos/`; a Windows Docker image/container (or Windows host) can parse the corpus and inspect normalized `demo-data`/analysis output. This validates parser/analysis without committing real demos.
- **Full real-life validation:** Electron app, Steam login/storage, HLAE/CS2 recording and DaVinci handoff need the Windows host with CS2/Steam installed; a minimal Windows container may not cover GPU/Steam/HLAE. Keep these separate from deterministic parse/analysis container checks.
- Start with `windows-latest` CI; add the Windows Docker/demo-corpus harness when real demos are available and static-first work needs runtime confirmation (ADR-0017).

## Validation scope for the fork

- Core parser/analysis tests (pure JS + native addon).
- Electron smoke/start test if feasible.
- Installer packaging once release/rebranding is ready.
- Keep CI fast; this is a small friend tool, not a production matrix.
- **Static-first phase (ADR-0017):** real Steam login/storage, real friendly-demo parsing/analysis, HLAE/CS2 recording and DaVinci handoff validation are deferred. Until then, rely on source study/references, unit tests/fixtures and CI; label runtime assumptions as unverified.
- **Local demo corpus:** `/demos/` is gitignored (`*.dem`/`*.dem.info` also ignored); user supplies real demos for Windows/host or Windows-container parse/analysis inspection. Never commit real demos.
- **Windows real-life validation:** depends on running under Windows with CS2 installed (this machine has it; friend's build is Windows-oriented). Parse/analysis inspection can use a Windows Docker image; full app/Steam/HLAE validation uses the Windows host.

## Local 12-demo corpus validation harness (2026-12-26, `feature/local-corpus-validation`)

- **Harness:** `node scripts/validate-local-corpus.js --demo-dir <demos> [--geometry-dir <dir>] [--cache-dir <dir>] [--aim] [--baseline] [--track] [--preview] [--json] [--out <file>]`
  (`src/lib` modules + optional gitignored cache). It runs header/radar resolution + position bounds,
  `extractDemo`/`parseHealth`, stats/rating/KAST, rounds/economy/callouts, player meta, snapshots, kill
  moves, candidates/ranking, the existing `validateRealDemo` recording job/request+camera-anchor pipeline,
  an editor-handoff manifest/renderer check from top candidates, and optional AIM/community-baseline,
  track/replay-payload and deterministic clip-preview checks. Reports are sanitized (demo labels, counts,
  timings/status; no player names, SteamIDs, demo filenames or local paths). Opt-in summary test:
  `tests/local-corpus-real-demo.test.js` (skips cleanly without `DEMOLAB_REAL_DEMO(S)`).
- **12-demo local results (gitignored reports under `eval/local-corpus/`):**
  - `validate-recording-demo.js --demo-dir <demos> --json`: 12/12 pass, 0 failed, ~127.7 s; health ok,
    snapshots/moves/candidates/POV+orbit anchors present for every demo (fires `fire_bullets` rows, 0
    `blinds`). `--json` output is pure JSON (fixed).
  - `validate-aim-demo.js --demo-dir <demos> --geometry-dir /tmp/demolab-geometry --cache-dir ... --json`:
    12/12 geometry-backed, 0 invariant issues, ~535.5 s (cached aim facts reused by later runs).
  - `validate-community-baseline.js --demo-dir <demos> --geometry-dir ... --cache-dir ... --json --out`:
    12/12 geometry demos, 120 player-matches, reaction n=3,161 / TTD n=1,983 / crosshair n=8,437,
    37 review flags all merged, ~86.9 s (reusing aim cache).
  - `validate-clip-preview.js --demo-dir <demos> --json` (now supports `--cache-dir`): 12/12 pass, all 6
    built-in presets × 48 deterministic SVG frames per demo (camera modes pov/orbit/pan/zoom/static/chase,
    no POV fallbacks), ~972 s cold (track extraction dominates; cache makes reruns fast); `--json` pure.
  - `audit-radars.js --demo-dir <demos> --positions --json`: 7 demo maps exact-resolved, 0 missing
    maps/images, 0/10,060 sampled positions out of overview bounds, Nuke lower level exercised
    (72/880 below -495), 18 maps/42 PNGs consistent with Rust/launcher descriptors; warnings only for
    `rush_001_room401.png` (1024×1025) and `convoy` room bounds (see [`replay-and-maps.md`](replay-and-maps.md)).
  - `audit-parser-contract.js --demo-dir <demos> --json`: 0 errors, 44/44 properties found in pinned
    source and present locally, 29 events classified, 8 absent-local events confirmed by source/tests/
    reference; fixture/discrepancies in [`demoparser.md`](demoparser.md).
  - `validate-local-corpus.js --demo-dir <demos> --geometry-dir /tmp/demolab-geometry --cache-dir eval/local-corpus/cache --aim --baseline --json`: 12/12 pass, 0 errors/warnings,
    1,358 candidates, stats/rounds/meta/editor-handoff checks pass, baseline 12/12 geometry/120 player-matches/37 flags,
    ~212 s cold / ~71 s with cache. Track/preview path smoke-tested on one demo (48 deterministic frames,
    247 nade paths, 1,492 shots); full 12-demo all-preset preview is covered by `validate-clip-preview.js`.
  - Opt-in Node tests: `tests/recording-real-demo.test.js` + `tests/local-corpus-real-demo.test.js` pass on
    the 12-demo corpus (~162 s; timeout raised to 15 min for recording/1 h for clip preview); local
    `oxlint`/`oxfmt` crash SIGILL on this host, CI/pnpm check remains the lint/format gate.
- **Corpus fixes landed:** pure JSON CLI output (`validate-recording-demo.js`, `validate-clip-preview.js`);
  `--cache-dir` for clip-preview core/snapshots/moves/track; shared-cache corpus harness; opt-in test
  timeouts scaled for 12 demos; `parseHealth` missing roster tick-property warning; replay bomb-event
  deduplication. Existing gaps outside local scope remain: no Windows/HLAE/CS2 recording runtime,
  no real Electron/GPU validation, no Rush demo in the corpus, and radar regeneration needs
  `pak01_dir.vpk` + Source2Viewer-CLI.

## Open questions

- Windows installer build is planned in GitHub Actions on tagged releases (ADR-0018); exact signing/attestation/artifact details are open (GitHub OIDC provenance is the baseline).
- How do we validate HLAE/CS2 recording in CI? (Probably not automatable; manual smoke test on Windows host, deferred per ADR-0017.)
- What Windows Docker image/harness should parse `/demos/` and output inspectable normalized facts? (Needs Windows host/runner with Windows containers enabled.)
- Real 3D viewer GPU/CS2-asset playback and screenshot comparison remain manual/opt-in (needs installed CS2 and GPU/display/Xvfb with llvmpipe); map-generic loading is implemented/locally geometry-validated on five maps, while textured per-map GPU validation remains open.
