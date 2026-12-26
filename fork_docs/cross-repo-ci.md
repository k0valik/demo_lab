# Cross-repo CI hardening and dependency/collaboration architecture

Status: **implemented and merged to component main (2026-12-25), re-pinned 2026-12-26** — DemoLab
`feature/recording-engine-handoff` (merged from `feature/runtime-dependency-manager`), FragLight main
`8de9990`, Gegenschlag main `73c770e` (economy iteration 3/4; originally `cb6eb3e` slice5). Nothing was tagged,
published or built as an installer. Companion files: [`artifacts/cross-repo/dependency-graph.json`](artifacts/cross-repo/dependency-graph.json)
(machine-readable graph), [`runtime-dependencies.md`](runtime-dependencies.md) (full runtime
dependency inventory/target architecture), [`dependency-maintenance.md`](dependency-maintenance.md).

## 1. Dependency and collaboration map

The graph below records every cross-project/upstream dependency edge with owner repo, pinned
version/commit/artifact, contract/interface, CI coverage and gaps. Machine-readable version:
[`artifacts/cross-repo/dependency-graph.json`](artifacts/cross-repo/dependency-graph.json).

| Edge | Owner repo / pin | Contract / interface | CI coverage (added/existing) | Gaps / risks |
| --- | --- | --- | --- | --- |
| **DemoLab → FragLight** | FragLight repo, pinned commit `8de9990…` (`vendor/fraglight/PIN.json`, version `0.28.0`, protocol `1`, features `record, autoStart, pov-target, assets, effects.v2, camera.v2, hud.none`, Rust `1.100.1`); main includes exported contract/checks/release scaffold (sidecar source/hud/POV unchanged from `2eea2c4`) | `sidecar/README.md` + `sidecar/src/{protocol,preset,camera,main}.rs`; exported `contracts/demolab-contract.json`; DemoLab `recordingPresets.js` whitelists/camera; `assets/PINS.json` POV hash/layout; hello `/shutdown`/record/assets methods | **DemoLab** `scripts/check-fraglight-contract.js` (source compare) + `scripts/check-cross-repo-contracts.js` (pinned checkout + exported contract snapshot, source constants, POV/hud hashes, HLAE-version lockstep) in `ci.yml` contracts job (pinned `_fraglight` checkout), `recording-engine.yml` and `release.yml`; **FragLight** `scripts/check-contracts.cjs` + `scripts/contracts.test.cjs` + `ci.yml` contracts job; existing FragLight `ci.yml` Windows build/stdout smoke | DemoLab release still builds sidecar from source (existing safe path) rather than consuming a pinned release asset; no runtime binary hash/version probe in app; Windows/CS2/HLAE runtime validation deferred; FragLight workspace Windows-only |
| **FragLight → HLAE** | FragLight `assets/PINS.json` `pov.version=hlae-v2.193.2-mirv_pov+clipforge-parts`, DLL SHA-256 `3f4bbbef…`; DemoLab HLAE pin `v2.193.2` (`vendor/recording-assets/PIN.json`) | Patched `res/pov/AfxHookSource2.dll` built from HLAE `v2.193.2` + #1174 + `clipforge-parts.patch`; sidecar hash-checks at runtime and falls back `hud:"game"` → `full` | DemoLab cross-repo check verifies POV file SHA-256 == `assets/PINS.json` == exported contract and that its version contains DemoLab HLAE pin; FragLight contracts job verifies same asset | **Hidden coupling:** bumping HLAE without rebuilding/revalidating POV (or vice versa) breaks `hud:"game"`; current checks catch version/hash drift, not functional compatibility; Windows runtime validation pending |
| **DemoLab → Gegenschlag** | Gegenschlag repo, pinned commit `73c770e…` (`vendor/gegenschlag/PIN.json`, version `0.1.0`, protocol `0`, ruleset `cs2-2025.12`, 18 features incl. `enemy-economy`, `obs-capture`, `economy-foundation/forecast/observations/adaptive`; calendar iteration 3/4 calibrated forecast + player-aware smoothing) | `contracts/demolab-contract.json` (engine/version/protocol/ruleset/features/modes/methods/events/fixtures/docs/obs/ocr/release asset metadata); 30 methods/6 events incl. `economy.estimate/forecast/observe/strategy/smooth` + `economy.observation`; protocol fixtures `slice1..5.jsonl`, GSI/parity mirrors; docs `protocol.md`/`rules.md` | **DemoLab** `scripts/check-cross-repo-contracts.js --gegenschlag` (pinned `_gegenschlag` checkout, source-vs-pin-vs-contract-snapshot incl. multiline event extraction, fixture/docs/OCR checks) + `scripts/sync-gegenschlag-protocol.js --check --engine _gegenschlag --require` in `ci.yml` contracts job; offline `scripts/runtime-dependencies.js --validate` verifies `vendor/gegenschlag/PIN.json` + `SYNC.json` + `tests/fixtures/gegenschlag-contract/demolab-contract.json`; **Gegenschlag** `scripts/check_contracts.py` (+ `--self-test`), Rust `contract_tests` in `cargo test`, `--selftest` CI step | Still **not staged/bundled/packaged in DemoLab installer or runtime manifest delivery entries** (runtime phase 6); DemoLab runtime client exposes/gates slice-5 estimate/forecast/observe/strategy/smooth and OBS capture UI/IPC (additive, legacy `enemyEconomy`/UI preserved; fake engine advertises the 18 features); protocol `0` unstable; `.github/workflows/ci.yml` owns fixtures but DemoLab mirror must be synced on every pin bump; Windows/CS2 GSI runtime validation pending |
| **Gegenschlag → OBS** | Gegenschlag constants `EXPECTED_OBS_VERSION=33.0.3`, `EXPECTED_OBS_WEBSOCKET_VERSION=5.7.6` (`gegenschlag-capture/src/config.rs`); snapshot in `vendor/gegenschlag/PIN.json` obs + `tests/fixtures/gegenschlag-contract/` | Managed OBS portable/X11 launch plan, isolated config, display-capture-only allowlist, authenticated loopback obs-websocket v5, HLAE preflight, no `SaveSourceScreenshot` | Gegenschlag `check_contracts.py` compares source constants ↔ contract ↔ `docs/obs-capture.md`; DemoLab cross-repo check compares checkout constants ↔ pin/contract snapshot; upstream watch reports newer OBS releases | OBS remains user-installed/external (no managed pin/download yet; probe/capture UI/IPC implemented behind `obs-capture` with ownership guards); official 33.0.3 Linux artifact `.deb` Ubuntu 26.04 only (validation used apt OBS 32.1.0); Windows/CS2/OBS 33.0.3 runtime validation pending |
| **Gegenschlag → OCR/MNN** | `scripts/ocr/MODEL_PINS.json` (ocr-rs commit `664a945…`; MNN 3.6.1 prebuilt `mnn-3.6.1-d407447e-r1` 4552825/f1cf3e50…; small/medium model+charset hashes); snapshot in `vendor/gegenschlag/PIN.json` ocr | `contracts/demolab-contract.json` `ocr`/`mnn` pins; `vision.status` stays stub; `gegenschlag-vision` CLI model-free | Gegenschlag `check_contracts.py` validates MODEL_PINS vs contract, committed baseline fixture/reference screenshot/captured manifests hashes; DemoLab cross-repo check compares checkout MODEL_PINS vs snapshot/pin | No runtime model packaging/fetch/consent/UI; model binaries live in ocr-rs fork/HF (not yet GitHub release assets); Windows MNN prebuilt not pinned/validated; OCR pipeline interfaces/stubs only |
| **DemoLab → demoparser2** | LaihoE/demoparser `857808f…`, npm `@laihoe/demoparser2 0.42.0`; `vendor/demoparser2/{BASE_COMMIT,SHA256SUMS,*.node}`, unified manifest entry | NAPI binary for demo header/events/ticks/player info; app-coupled; helper stages same binary | `tests/parser-pin.test.js`; `runtime-dependencies.js --validate` checks actual vendored binary size/SHA, sums, `BASE_COMMIT`, package version; new `runtime-dependencies.test.js`; **parser.yml now reads `BASE_COMMIT` dynamically instead of duplicating the SHA; parser build verifies commit; upload-artifact action SHA unified** | App does not verify vendored binary hash at startup; helper contains a staged duplicate checked at staging; parser break requires DemoLab release (intentional) |
| **DemoLab → HLAE / FFmpeg** | `vendor/recording-assets/PIN.json`: HLAE `v2.193.2` (9137061/44eec643…); FFmpeg-Builds `N-130505-g065ec55e1d` autobuild-2026-12-21-12-44 (win 92959975/81085b0f…, linux 65144148/097ae9eb…); mirrored in `vendor/runtime-dependencies/PIN.json` | DemoLab resolves exact target → FragLight sidecar `assets.check` (local-only)/`assets.update` (explicit download, official allowlist, size/SHA/layout validated, atomic install to `<userData>/hlae|ffmpeg`) | Existing tests + `runtime-dependencies.js --validate` compares recording-assets PIN fields/layout ↔ unified manifest; upstream watch runs read-only `check-recording-assets.js` | Real Windows download/install validation deferred; Linux manifest ffmpeg target has no Linux sidecar installer (dev system FFmpeg fallback unpinned); runtime post-install hash check/UI provenance pending |
| **DemoLab → awpy-data geometry** | `src/lib/geometry.js GEOMETRY_RELEASE` tag `2000955`, 47446596/d24bb0ec…; mirrored in unified manifest `geometry` | `geometry.zip` + manifest downloaded on demand into `<userData>/geometry`; `.mesh` AWMH collision geometry for line-of-sight/integrity/aim/community baseline | `runtime-dependencies.js --validate` compares geometry release ↔ manifest; `geometry.test.js`; upstream watch checks awpy-data latest | Still auto-downloads during analysis without consent/UI (runtime phase 5); representative required-file list in manifest; not a vendor manifest yet (only mirrored + drift checked) |
| **DemoLab → Node.js** | `vendor/node/PIN.json` `22.12.0` win-x64 node.exe 82818704/b3b117a0…; helper pin `vendor/recording-helper/PIN.json` | Recording helper runtime for FragLight `hud.cjs` (`hud:"match"`/`keys`) | `runtime-dependencies.js --validate` compares node pin ↔ helper pin ↔ manifest ↔ workflow `node-version`; upstream watch checks Node same-major/LTS candidates | win32-only pin; 82 MB bundled; no Linux Node pin; no runtime helper hash verification |
| **FragLight → helper/demoparser/Node** | FragLight `scripts/hud.cjs` hash `6061cf46…` pinned in DemoLab `vendor/recording-helper/PIN.json`; helper stages Node + parser shim | Sidecar invokes `node.path`/`parserDir`; helper `hud.cjs` uses `@laihoe/demoparser2` parseEvents/parseTicks; missing degrades `hud:"match"`/`keys` | FragLight contracts check validates `hud.cjs` hash; DemoLab cross-repo check compares `hud.cjs` hash ↔ helper pin; FragLight CI runs `scripts/hud.test.cjs`; DemoLab Windows workflows stage/verify helper and smoke-load parser shim | `hud.cjs` hardcodes 64-tick/1:55; FragLight source `package.json` still declares `^0.42.0` range while DemoLab stages exact 0.42.0; real demo/Windows validation deferred |
| **Cross-repo toolchains / mirrors / workflows** | All workflows actions pinned by full SHA; Node `22.12.0`, Rust `1.100.1`; DemoLab mirror `tests/fixtures/gegenschlag-protocol/SYNC.json` engineCommit `73c770e…`; unified manifest `vendor/runtime-dependencies/PIN.json` | Contract snapshots (`tests/fixtures/gegenschlag-contract/demolab-contract.json`, FragLight contract in owning repo); deterministic offline validation; `scripts/sync-gegenschlag-protocol.js` checks mirror files/SYNC/pin; release workflows tag-gated/dry-run capable | DemoLab `tests/runtime-dependencies.test.js`, `tests/cross-repo-ci.test.js`, `tests/check-upstream-dependencies.test.js`, `tests/cross-repo-contracts.test.js`; `pnpm check` runs `check:deps`; FragLight/Gegenschlag own contract jobs | Sub-pins still duplicated with drift checks instead of single-source retirement; component release workflows are scaffolds not yet exercised by tags/dry-runs; cross-repo CI fetches public repos by pinned merged-main commits (re-pin deliberately on future bumps) |

### 1.1 Findings: hidden coupling, duplicate/conflicting pins, silent skips, stale mirrors, release order

- **Silent-skip checks replaced.** Before this branch, `scripts/check-fraglight-contract.js` skipped
  cleanly whenever no sibling checkout existed, and `scripts/sync-gegenschlag-protocol.js --check`
  skipped when no engine repo was present. Normal CI had no sibling checkouts, so both cross-repo
  checks were effectively dormant in CI. Now:
  - DemoLab CI `contracts` job checks out the exact pinned FragLight and Gegenschlag commits into
    `_fraglight` / `_gegenschlag`, asserts `rev-parse HEAD` equals the pins, and runs required
    checks (`--require`).
  - `recording-engine.yml` and `release.yml` validate the pinned FragLight checkout's contract/source
    /POV/hud hashes before packaging.
  - Offline `scripts/sync-gegenschlag-protocol.js --check` verifies `SYNC.json` against the pin and
    actual mirror files when no engine checkout exists (used in release workflow and upstream watch),
    so a missing sibling never silently passes an unverified mirror.
- **Duplicate/conflicting pins.** External pins existed in `vendor/recording-assets/PIN.json`,
  `vendor/fraglight/PIN.json`, `vendor/recording-helper/PIN.json`, `vendor/node/PIN.json`,
  `vendor/demoparser2/{BASE_COMMIT,SHA256SUMS}`, `src/lib/geometry.js`, and (not yet pinned)
  Gegenschlag/OBS/OCR in engine repos. This branch adds `vendor/runtime-dependencies/PIN.json` as the
  composed unified manifest plus `scripts/runtime-dependencies.js --validate` drift checks against
  **all** those authoritative sources (including actual vendored parser binary hashes and workflows);
  duplicate authoring sources remain for now (documented warning; retirement is runtime phase 1+).
  `parser.yml` no longer duplicates the demoparser commit SHA (reads `BASE_COMMIT`); `upload-artifact`
  action pin unified to `cf430e…` (parser previously used a different version).
- **Stale mirrors/fixtures.** DemoLab's Gegenschlag mirror was already at `cb6eb3e…` for protocol/GSI/
  parity/docs, but `SYNC.json` was not cross-checked against a pin (no `vendor/gegenschlag` existed).
  Now `vendor/gegenschlag/PIN.json` pins the commit and `SYNC.json` `engineCommit` + exact file list
  are checked by `runtime-dependencies.js`, `sync-gegenschlag-protocol.js`, cross-repo script and
  tests. The fake Gegenschlag engine's default hello features were stale (10 features vs pinned 12:
  missing `enemy-economy`, `obs-capture`); updated and asserted against the pin. Contract snapshot
  `tests/fixtures/gegenschlag-contract/demolab-contract.json` exports OBS/OCR/engine pins/methods/
  fixtures for DemoLab checks.
- **Hidden couplings documented/checked:** FragLight POV hook is built from HLAE `v2.193.2` and must
  stay locked to DemoLab's HLAE asset pin (now checked by version/hash); `hud.cjs` hash is duplicated
  between FragLight source and DemoLab helper pin (now cross-checked); helper depends on the pinned
  Node/parser staging from DemoLab while FragLight source declares a `^0.42.0` parser range;
  Gegenschlag `obs-capture`/OCR pins live in engine source/MODEL_PINS and are exported/checked;
  `schema`/feature gates cross both protocols.
- **Concurrent upstream work reconciled (2026-12-26):** the slice5 economy workstream landed on
  Gegenschlag main (`cb6eb3e`); DemoLab re-pinned to it and synced mirror (`slice5.jsonl`,
  `protocol.md`/README), contract snapshot, fake engine feature list, release-pin fixtures and docs
  additively. Legacy `enemyEconomy`/UI remain unchanged; local tests now run the sibling mirror check
  against the pinned checkout instead of skipping.
- **Release-order constraints:** component repo feature branches must merge → component release
  workflows can tag/publish (build-only dry-run on `workflow_dispatch`) → DemoLab re-pins
  `vendor/fraglight/PIN.json`, `vendor/gegenschlag/PIN.json`, contract snapshot, mirror `SYNC.json`
  and unified manifest → DemoLab release build validates pins/contracts and publishes installer →
  end-user app update → runtime dependency manager (future phases) prompts for dependency
  downloads. DemoLab release currently keeps building FragLight from the pinned source commit and
  building replay from `replay/`; FragLight/Gegenschlag release-asset consumption is scaffolded
  (release workflows emit `*-release-pin.json` + SHA256SUMS + attestation) but **not enabled** in the
  DemoLab release path yet, preserving the working release pipeline until releases are validated.
  No branch/pull request can publish: release publish steps are gated by tag push + official
  repository; `workflow_dispatch` uploads dry-run artifacts only.

## 2. What was added per repo

### 2.1 DemoLab (`feature/runtime-dependency-manager`)

New files:

- `vendor/runtime-dependencies/PIN.json` — composed unified manifest (9 current entries:
  demoparser2, fraglight-engine, pov-hook, hlae, ffmpeg, recording-helper, replay3d, geometry,
  cs2 prerequisite) valid against `src/lib/runtimeDependencyManifest.js`.
- `vendor/gegenschlag/PIN.json` — pinned Gegenschlag contract/commit metadata (currently `73c770e…`,
  implemented economy iteration 3/4; originally `cb6eb3e…`, version `0.1.0`, protocol `0`,
  ruleset/features/modes, OBS `33.0.3`/`5.7.6`, OCR/MNN pins, mirror paths, release asset names).
- `tests/fixtures/gegenschlag-contract/demolab-contract.json` — exported Gegenschlag contract
  snapshot (currently from pinned `73c770e`; matches pinned source values incl. slice5 + iteration 3/4).
- `scripts/runtime-dependencies.js` — offline validation/drift CLI (`--validate`, `--diff`,
  `--json`), pure comparators for FragLight/helper/Node, recording-assets HLAE/FFmpeg, demoparser
  binaries/sums/workflow, geometry, Gegenschlag pin/mirror/contract, license files, package metadata
  and workflow pins; included in `pnpm check` as `check:deps`.
- `scripts/check-cross-repo-contracts.js` — pinned checkout checker for FragLight/Gegenschlag
  (source-constants contract, exported contract snapshot if present, POV/hud hashes, HLAE version
  lockstep, Gegenschlag source/methods/events/fixtures/docs/OCR vs pin/contract snapshot, mirror
  sync); `--require`, `--allow-pin-mismatch`, `--json`.
- `scripts/check-release-pins.js` — validates FragLight/Gegenschlag `*-release-pin.json` candidates
  from component release workflows against DemoLab pins/contract snapshot/manifest (asset size/SHA-256,
  contract/pov/hud/OBS/OCR pins; `--allow-pin-mismatch` for review candidates) with fixtures under
  `tests/fixtures/release-pins/` and `tests/check-release-pins.test.js`.
- `scripts/check-upstream-dependencies.js` — read-only upstream candidate tracker for
  FragLight/Gegenschlag/OBS/awpy-data/Node (GitHub releases/nodejs index; deterministic
  `--*-json` fixtures; explicit CLI/CI network only; report-only, never edits pins).
- `tests/fixtures/upstream/*` — upstream release/index fixtures.
- Tests: `tests/runtime-dependencies.test.js`, `tests/cross-repo-contracts.test.js`,
  `tests/check-upstream-dependencies.test.js`, `tests/cross-repo-ci.test.js`; updated
  `tests/parser-pin.test.js`, `tests/gegenschlag-contract.test.js`,
  `tests/fixtures/fake-gegenschlag-engine.js`.
- `.github/workflows/upstream-watch.yml` — weekly/manual read-only report workflow
  (HLAE/FFmpeg + component/upstream + pin validation + mirror check) uploading an artifact; no write
  permissions/publication.

Workflow hardening / changes:

- `.github/workflows/ci.yml`: new `contracts` job (Ubuntu, Node `22.12.0`, pinned action SHAs,
  `contents: read`): validates unified manifest/pins offline, reads FragLight/Gegenschlag pins from
  files, checks out pinned commits (public repos, `fetch-depth: 1`, `persist-credentials: false`),
  verifies `rev-parse HEAD`, runs cross-repo contract check + fixture mirror check with `--require`.
- `.github/workflows/recording-engine.yml`: path filters watch new scripts/pins/fixtures; runs
  `check-cross-repo-contracts.js --fraglight _fraglight --require` after verifying pinned revision
  and before building/staging.
- `.github/workflows/release.yml`: validates `runtime-dependencies.js --validate` and
  `sync-gegenschlag-protocol.js --check` in the validation job; validates pinned FragLight contract
  after `_fraglight` checkout; existing tag/dry-run/OIDC/attestation/publish gating preserved.
- `.github/workflows/parser.yml`: reads `vendor/demoparser2/BASE_COMMIT` into step output instead of
  duplicating the commit; checks out exactly that commit with `persist-credentials: false`; verifies
  the pin; unified `upload-artifact` pinned SHA.
- `package.json`: `check:deps` script included in `check`; app `files` includes
  `vendor/runtime-dependencies/**` and `vendor/gegenschlag/**` (metadata only; runtime not wired).
- `scripts/sync-gegenschlag-protocol.js`: pin/engine-commit enforcement, `SYNC.json` engineCommit
  and complete file-list validation, offline mirror check without engine checkout, `--require`,
  `--allow-pin-mismatch`, explicit invalid `--engine` error.

### 2.2 FragLight (`feature/ci-hardening`, commit `8de9990`)

- `contracts/demolab-contract.json` — exported DemoLab contract schema 1: protocol/engine/version,
  features/methods/events, preset effect keys/fields/enums/bounds, camera fields/enums/bounds/speed/
  maxPhases, POV hook hash/companions, `hud.cjs` hash, `assets/PINS.json` schema/layout, release asset
  metadata.
- `scripts/check-contracts.cjs` + `scripts/contracts.test.cjs` — owning-repo validation of contract
  vs Rust source constants (`protocol.rs`, `preset.rs`, `camera.rs`, `main.rs` dispatch), README,
  `assets/PINS.json`, `res/pov` hash, `scripts/hud.cjs` LF-normalized hash, package/sidecar versions;
  mutation tests + CLI JSON; `.github/workflows/ci.yml` new `contracts` job (Ubuntu Node 22.12).
- `scripts/build-release-manifest.cjs` — staged `manifest.json` (file size/SHA list, contract/pov/hud
  pins, commit) and optional `--pin-out` release-pin candidate JSON with archive size/SHA.
- `.github/workflows/release.yml` — tag `v*` + `workflow_dispatch` dry run; least-privilege
  permissions (`contents: read` top-level; release job `contents: write`, `id-token: write`,
  `attestations: write`); pinned Rust `1.100.1`, cache, pure sidecar tests, `cargo build --release
  --locked -p fraglight-engine`, contract check, stage `fraglight-engine-windows-x64.zip` (binary,
  LICENSE, POV files, contract, `PINS.json`, `manifest.json`), `SHA256SUMS`,
  `fraglight-release-pin.json`, OIDC attestation bundle + verification, dry-run artifact upload,
  publish only on tag push in `k0vaclanker/FragLight`.
- `sidecar/README.md` contract/release section; existing CI unchanged otherwise.

### 2.3 Gegenschlag (merged main; current pin `73c770e`, initial hardening commit `1749064`)

- `contracts/demolab-contract.json` — exported contract schema 1: engine `gegenschlag-engine`
  `0.1.0`, protocol `0`, ruleset `cs2-2025.12`, license/repository, modes `live`, initially 12 pinned
  features / 22 methods / 5 events; `cb6eb3e` added slice5 (18 features, 26 methods/6 events,
  fixture `slice5.jsonl`) and current pinned main `73c770e` adds economy iteration 3/4
  (calibrated forecasts, interval calibration, player-aware smoothing; 18 features / 30 methods /
  6 events), protocol fixture list, docs list, OBS `33.0.3`/`5.7.6`, OCR/MNN pins
  (validatedAt, ocr-rs commit, MNN archive size/SHA, small/medium model/charset paths/sizes/SHAs),
  release asset names/roots/binaries for `win32-x64` and `linux-x64`.
- `scripts/check_contracts.py` (+ `--self-test`) — stdlib offline check of contract vs engine source
  constants (`cli.rs`, `engine.rs` hello, `protocol.rs` dispatch, `rules.rs`, capture config),
  docs, fixtures/hello feature subset, committed OCR fixture/reference/captured file hashes,
  Cargo metadata and release metadata; runs on Ubuntu CI. `crates/gegenschlag-engine/src/contract_tests.rs`
  (`#[cfg(test)] mod contract_tests;` in `main.rs`) — Rust unit test asserting contract matches
  compiled `Engine::hello_result()`/constants; runs in `cargo test --locked` on Ubuntu+Windows.
- `.github/workflows/ci.yml` — adds Python contract check + self-test and `cargo run --locked
  -p gegenschlag-engine -- --selftest` on Ubuntu; existing matrix/format/clippy/test/capture/build
  unchanged.
- `scripts/build-release-manifest.cjs` — per-platform staged `manifest.json` and combined
  `gegenschlag-release-pin.json` (`releaseAssets` for both platforms, contract/obs/ocr pins).
- `.github/workflows/release.yml` — tag `v*` + `workflow_dispatch` dry run; build matrix
  Ubuntu/Windows (pinned Rust/toolchain/cache, `cargo build --locked --release --bin
  gegenschlag-engine`, stage per-platform bundle with LICENSE/NOTICE/third-party notices/contract/
  `manifest.json`, `tar.gz`/`.zip`); publish job on Ubuntu (`actions: read` for artifact download via
  `gh run download`, `contents: write`, `id-token: write`, `attestations: write`) builds combined
  pin/SHA256SUMS, attests both archives separately, verifies, uploads dry-run artifact, publishes only
  on tag push in `k0vaclanker/Gegenschlag`.
- `README.md` contract/release section.

## 3. Automated vs manual / approval-gated

**Automated in CI now**

- DemoLab `pnpm check` / CI `check` job: lint/format/tests + `check:deps` (unified manifest vs
  authoritative pins, vendored parser hashes, package/workflow consistency, Gegenschlag pin/mirror
  contract snapshot).
- DemoLab CI `contracts` job: pinned FragLight+Gegenschlag checkouts, exact revision assertions,
  source/contract/POV/hud/fixture-mirror checks required.
- DemoLab `recording-engine.yml` and `release.yml`: FragLight contract checks on pinned checkout;
  release workflow also offline manifest + mirror checks before build/attest.
- DemoLab `upstream-watch.yml` (weekly schedule/manual dispatch): read-only upstream candidate JSON
  reports uploaded as artifact (HLAE/FFmpeg + FragLight/Gegenschlag/OBS/awpy/Node); never edits pins.
- FragLight CI: contract/asset-hash checks + tests (Ubuntu), sidecar format/lib tests/helper tests,
  Windows clippy/tests/build/stdio smoke.
- Gegenschlag CI: Python contract/self-test + selftest (Ubuntu), Rust contract tests (both OS),
  fmt/clippy/tests/capture tests/build.
- Static workflow hardening tests (`tests/cross-repo-ci.test.js`, `tests/runtime-dependencies.test.js`,
  `tests/parser-pin.test.js`): all `uses:` pinned by full SHA, no `pull_request_target`/`write-all`,
  upload-artifact pin unified, release publish gated by tag+repo, dry-run artifact on dispatch,
  read-only upstream watch.

**Manual / approval-gated**

- Merging component hardening branches and re-pinning DemoLab `vendor/fraglight/PIN.json` /
  `vendor/gegenschlag/PIN.json` to merged `main` commits; refreshing mirror `SYNC.json` and contract
  snapshot via `node scripts/sync-gegenschlag-protocol.js`.
- Tagging/publishing FragLight/Gegenschlag/DemoLab (`workflow_dispatch` is build-only dry run; real
  publish requires tag push in the official repository). No tags/releases/installers were created in
  this work.
- Vetting upstream releases and choosing exact pins (HLAE/FFmpeg/OBS/demoparser/Node/awpy/ocr);
  upstream watch only reports candidates.
- Consuming FragLight/Gegenschlag release artifacts in DemoLab release: still deferred; `release.yml`
  keeps building FragLight from pinned source and replay from `replay/`. Component release workflows
  emit `*-release-pin.json` candidates for future maintainer pin bumps.
- Real Windows/CS2/HLAE/Gegenschlag/OBS/OCR runtime validation and smoke checks
  ([`windows-runtime-validation.md`](windows-runtime-validation.md)).

## 4. Release artifact + pin consumption workflow (scaffolded, dry-run/validated only)

1. **Component release:** merge `feature/ci-hardening` into component main; update version/contract in
   the owning repo; push tag `vX.Y.Z` (or run `workflow_dispatch` for build-only dry run). Workflow
   builds binaries, writes `manifest.json` inside archive + `SHA256SUMS` + `<component>-release-pin.json`
   + OIDC attestations, uploads dry-run artifact (branch/dispatch) or publishes GitHub Release (tag in
   official repo only).
   - FragLight asset: `fraglight-engine-windows-x64.zip`; release pin schema fields `repository`,
     `tag`, `commit`, `version`, `engine`, `protocol`, `features`, `releaseAsset{name, archiveRoot,
     size, sha256}`, `pov`, `hud`, `manifest`, `contract`.
   - Gegenschlag assets: `gegenschlag-engine-windows-x64.zip`,
     `gegenschlag-engine-linux-x64.tar.gz`; release pin `releaseAssets` map per platform, contract/obs/
     ocr pins.
2. **DemoLab pin bump (future/finalization):** run
   `node scripts/check-release-pins.js --file <component-release-pin.json> --allow-pin-mismatch` to
   validate the candidate's asset size/SHA/contract/pov/hud/OBS/OCR pins before editing; then copy
   release pin values into `vendor/fraglight/PIN.json` / `vendor/gegenschlag/PIN.json` (and future
   `delivery: "download"` entries in `vendor/runtime-dependencies/PIN.json` if release-artifact
   delivery is chosen) + mirror contract snapshot/mirror; re-run `check-release-pins.js` without
   `--allow-pin-mismatch`; run `node scripts/runtime-dependencies.js --validate`,
   `node scripts/sync-gegenschlag-protocol.js --check`, `node scripts/check-cross-repo-contracts.js`,
   `pnpm check`; dry-run DemoLab `release.yml` on branch if needed.
3. **DemoLab release:** bump `package.json` version, commit/push main, `pnpm run release`; release
   workflow validates manifest/contracts, builds/stages pinned FragLight + helper + replay, builds
   NSIS installer, attests/publishes; dependency bumps are embedded in the release manifest (and
   future runtime manager prompts users before downloading non-bundled items).
4. **End user:** updater installs new DemoLab release; runtime dependency manager (future phases)
   compares embedded manifest, presents consented installs/updates, downloads only pinned URLs with
   size/SHA-256 verification. No hidden network/no self-updating sidecars.

**Resolved 2026-12-26:** component hardening branches merged to main; DemoLab re-pinned FragLight
`8de9990` and Gegenschlag `cb6eb3e` (slice5), later re-pinned to `73c770e` for economy iteration 3/4
(2026-12-27). Both pinned checkouts include exported
`contracts/demolab-contract.json`, so the cross-repo check validates the exported contract files as
well as source constants/hashes/mirror snapshots (no longer optional notices). Future component bumps
must sync the mirror/contract snapshot and release-pin fixtures deliberately.

## 5. Validation performed

- **FragLight:** `node scripts/check-contracts.cjs`, `node --test scripts/contracts.test.cjs` (5 tests),
  release manifest script temp-dir test, YAML parse of both workflows. Branch `origin/feature/ci-hardening`
  pushed (`8de9990`); GitHub Actions CI run 51902684620 **success** (Ubuntu sidecar/contracts/helper
  jobs + Windows clippy/tests/build/stdio smoke). Release workflow not triggered (no tags/dispatch).
- **Gegenschlag:** `python3 scripts/check_contracts.py` + `--self-test` (8 mutations), release manifest
  script temp-dir test, YAML parse. Branch `origin/feature/ci-hardening` pushed (`1749064`); GitHub
  Actions CI run 51905209246 **success** (Ubuntu contract/self-test/selftest/format/clippy/tests/build
  + Windows contract test/cargo test/clippy/build). Release workflow not triggered (no tags/dispatch).
- **DemoLab:** full `node scripts/test.js` passed (630 tests: 625 pass, 5 skipped including the
  sibling-checkout skip when the sibling HEAD is not the pin); targeted new tests
  (`runtime-dependencies`, `cross-repo-contracts`, `cross-repo-ci`, `check-upstream-dependencies`,
  `check-release-pins`, `parser-pin`, `gegenschlag-contract`) passed; `node scripts/runtime-dependencies.js --validate`
  OK; cross-repo check against pinned local checkouts (`FragLight` main `2eea2c4` + isolated `/tmp/geg-pin`
  `cb6eb3e`) OK; branch checkouts with exported contracts (`FragLight-ci` `8de9990`, `Gegenschlag-ci`
  `1749064`) OK with `--allow-pin-mismatch`. GitHub Actions on
  `origin/feature/runtime-dependency-manager`: CI run 51904997732 and 51905485150 **success** (including
  the real `Cross-repo contracts and dependency manifest` job), Recording engine sidecar run 51904997786
  **success**; 3D replay run 51904997780 was still in progress at report time (paths triggered by
  `package.json`, no replay code changed). Branch pushed to `origin/feature/runtime-dependency-manager`.
- **Local tooling limitation:** `oxlint`/`oxfmt` native binaries crash with `Illegal instruction` on this
  host CPU (no AVX2); format/lint checks rely on CI (format is non-blocking in DemoLab CI, lint blocking).
  No network was used in tests; upstream checks ran in fixture mode only.
- **2026-12-26 re-pin validation:** `runtime-dependencies.js --validate` OK (supplemental Gegenschlag
  pin `cb6eb3e`, 18 features); `check-cross-repo-contracts.js --fraglight ../FragLight --gegenschlag
  ../Gegenschlag` OK (FragLight `8de9990` head; Gegenschlag `cb6eb3e` head, 18 features/30 methods/6
  events, mirror in sync); full local suite (with new `demo-ipc` regression test) 646 tests / 642
  pass / 4 skipped; headless smoke and 12-demo perf startup/interactive sanity completed. Review pass
  also fixed two decomposition regressions (`practice:goto` watching guard, `demo:integrityCached`
  `readCache` binding). Local `steam-client` test needed a local `node_modules` symlink for
  `binarykvparser` bundled `long` (install artifact only, not committed).

## 6. Open decisions / next steps

1. ~~Merge FragLight/Gegenschlag `feature/ci-hardening` branches, then re-pin DemoLab ...~~ Done
   (2026-12-26): FragLight `8de9990`, Gegenschlag `cb6eb3e` (slice5), mirror/contract snapshot synced; re-pinned 2026-12-27 to Gegenschlag `73c770e` (iteration 3/4).
2. Decide whether/when DemoLab release consumes FragLight/Gegenschlag release assets instead of
   source builds (currently source builds preserved; release workflows emit release-pin candidates).
3. ~~Watch for the concurrent Gegenschlag slice5 economy workstream landing on `main` ...~~ Done
   (2026-12-26): mirror/contract snapshot/fake features re-pinned to `cb6eb3e`; legacy UI unchanged.
   Slice-5 foundation UI/IPC and iteration 3/4 calibrated forecast/player smoothing are implemented
   additively on `feature/recording-engine-handoff`; current pin `73c770e`.
4. Runtime manager phases: phases 0–5 basics are wired (manifest/probes/store/downloader/Dependency
   Center/onboarding/preflight/paths, geometry consent); remaining work is component release-artifact
   delivery (Gegenschlag/OBS/OCR/FFmpeg Linux), retiring duplicate authoring sub-pins and Windows
   validation (see [`runtime-dependencies.md`](runtime-dependencies.md) §9–§10).
5. Optional follow-ups: DemoLab runtime protocol/feature assertion at Gegenschlag hello; FragLight
   helper-source dependency pin `^0.42.0` → exact/0.42.0 alignment or documented tolerance; OBS
   official Windows asset pin + managed download; Windows/manual runtime validation checklist.
