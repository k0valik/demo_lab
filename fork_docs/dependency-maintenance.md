# Dependency, release and recording-asset maintenance (authoritative)

Status: **authoritative operational model** as of 2026-12-24; since 2026-12-26 the HLAE/FFmpeg status and explicit Install/Update actions are surfaced through the shared **Dependencies** top-bar popover / Settings → Dependencies card built on the unified manifest/probe/manager (see [`runtime-dependencies.md`](runtime-dependencies.md) §0; the sidecar contract, pins, managed folders and `assets.*` flow below are unchanged). **Phase-3 update (2026-12-26):** the legacy `renderer/recording-assets.js` controls and `assets:*`/`hlae:*` renderer IPC/preload are retired; path selection is centralized in `src/lib/runtimePaths.js` (probes and consumers agree; overrides are surfaced as warnings in probe/state/UI/diagnostics), and gated features use the shared `DependencyPreflight` modal. Read this first when doing a DemoLab release, bumping FragLight/demoparser/HLAE/FFmpeg pins, changing packaging, or touching the asset update flow. If code and this document disagree, fix them together; do not silently continue with two update paths.

> Planned successor (2026-12-25): [`runtime-dependencies.md`](runtime-dependencies.md) inventories every runtime dependency (including FragLight/Gegenschlag/OBS/OCR/geometry/Node/replay/parser) and proposes a unified manifest, generic manager/executor ownership, dependency state model and consent-first UI/update flow with a staged plan. The HLAE/FFmpeg/recording-asset model below remains authoritative until those phases land; keep both consistent meanwhile.
>
> Cross-repo CI hardening (2026-12-25, branches `feature/runtime-dependency-manager` / component `feature/ci-hardening`): see [`cross-repo-ci.md`](cross-repo-ci.md) for pinned cross-repo contract checks, exported contracts, release workflow scaffolds and the unified manifest drift tooling (`vendor/runtime-dependencies/PIN.json` + `scripts/runtime-dependencies.js`). Merged to component main and re-pinned 2026-12-26 (`FragLight` main `8de9990`, `Gegenschlag` main `cb6eb3e` slice5; current pin `02a9b51` iteration 3/4); the operational release/pin-bump workflow below still applies, while component release artifacts remain scaffolded/dry-run only until tagged/validated.

Related docs: [`packaging-release.md`](packaging-release.md) (release CI/OIDC details), [`dependencies.md`](dependencies.md) (npm/Rust pin + security policy), [`demoparser.md`](demoparser.md) (parser rebuild), [`recording-engine.md`](recording-engine.md) (sidecar contract), [`adr/0020-recording-engine-handoff.md`](adr/0020-recording-engine-handoff.md), [`windows-runtime-validation.md`](windows-runtime-validation.md).

## Product constraint and mental model

- The friend (end user) is **non-technical**. They install/update DemoLab through the normal DemoLab Windows release updater and click obvious in-app **Install/Update** buttons. They do not manage HLAE/FFmpeg/demoparser paths, download archives, or run git commands. Normal Settings UI must not require path overrides; any developer override is hidden/dev-only and must never shadow a managed update silently.
- **DemoLab is the single vetting/approval authority.** We inspect upstream releases, choose exact pins, and publish a DemoLab release that carries the new pins. The friend gets the update via the DemoLab updater/asset UI, not by chasing upstream repos.
- **What we ship in the DemoLab release** is app code plus small, app-coupled/engine build artifacts: Electron/renderer/main JS, FragLight sidecar binary, patched POV hook, helper script (`hud.cjs`), vendored demoparser binaries, helper runtime (Node + parser shim currently), and the **vetted asset manifest** for external binaries.
- **What we download at runtime** is limited to large, independently versioned external components — **HLAE** and **FFmpeg** via the FragLight sidecar (`assets.update` from the Dependencies UI / explicit setup prompt), plus the optional **map collision geometry** pack through DemoLab's verified `builtin-download` executor after explicit first-use consent — and only after an explicit user action. The sidecar owns HLAE/FFmpeg download/verification/extraction/atomic install; DemoLab owns pins, approval, status UI, effective-path resolution and geometry download/verification.
- **No hidden network or runtime self-update for engine artifacts**: the sidecar binary, POV hook, helper script/Node, and demoparser never auto-download or update themselves. A new FragLight build/demoparser/hook ships through a new DemoLab release. No git submodule; FragLight stays an exact pinned build input (`vendor/fraglight/PIN.json`) built by CI.
- **No duplicated external pins**: HLAE/FFmpeg vetted target versions/URLs/sizes/SHA-256 live in one DemoLab-owned manifest (`vendor/recording-assets/PIN.json`). The sidecar must not independently query/install floating upstream latest for normal updates; it receives the vetted target from DemoLab and only performs verified mechanics. A maintainer helper script may check upstream for newer candidates, but nothing auto-bumps pins.
- **Reduce installer size**: HLAE and FFmpeg archives are not bundled in the installer in the target state. On first use/Settings, if managed assets are missing or outdated, DemoLab shows a clear pinned install/update action; after install, the next recording run uses those managed paths immediately. Offline behavior is explicit (no silent fallback to stale bundled copies); local dev may use dev caches/PATH but packaged installs use managed assets.

## Dependency layers (authoritative matrix)

| Artifact | Where it lives / who owns it | Pin location | Update channel | Runtime location | Notes |
| --- | --- | --- | --- | --- | --- |
| DemoLab app (Electron, renderer/main/lib/tests) | `demo_lab` repo | `package.json`/lockfile, `vendor/demoparser2/SHA256SUMS`, etc. | Dependabot/pnpm audit, normal release | Installed app | Friend updates via existing DemoLab updater; GitHub OIDC attested installer. |
| FragLight sidecar (`fraglight-engine`) | `k0vaclanker/FragLight` fork (MIT), built in CI from exact commit | `vendor/fraglight/PIN.json` (repo, commit, version, protocol, features, Rust toolchain, target) | FragLight main commit → DemoLab pin bump → Windows CI build/stage/verify → DemoLab release | Bundled `resources/recording-engine/fraglight-engine.exe` | Never runtime self-updated. Sidecar speaks protocol v1 over stdio and owns recording/HLAE/FFmpeg orchestration. `scripts/check-fraglight-contract.js` compares contract basics with the pinned checkout. |
| Patched POV hook (`res/pov/AfxHookSource2.dll` + LICENSE/README/patch) | FragLight repo; staged into DemoLab package | FragLight commit + `assets/PINS.json` POV SHA-256 + DemoLab manifest/staging verify | Same as FragLight sidecar (app release) | Bundled `resources/recording-engine/pov/` | Engine artifact, never downloaded from third parties. Runtime sidecar verifies SHA-256; mismatch warns and falls back `hud:"game"` → `full`. |
| `hud.cjs` helper script | FragLight `scripts/hud.cjs` | `vendor/recording-helper/PIN.json` (`fraglightCommit` + `hudSha256`) | Same as FragLight sidecar / app release | Bundled `resources/recording-helper/scripts/hud.cjs` | LF-normalized hash; bump helper hash explicitly when file changes. Hardcodes 64-tick/1:55 assumptions (documented limitation). |
| Recording helper runtime (Node + parser shim) | DemoLab staging from `vendor/node/PIN.json` + `vendor/demoparser2/SHA256SUMS` | `vendor/node/PIN.json`, `vendor/demoparser2/SHA256SUMS` | DemoLab release | Bundled `resources/recording-helper/` | Optional for `hud:"match"`/`keys`; missing helper warns/falls back. Electron-as-Node was evaluated 2026-12-25 and rejected on runtime metrics (+5–8 % CPU, ~+45 MB RSS, +20 ms startup, disk size out of scope); keep pinned Node 22.12.0. See [`runtime-performance.md`](runtime-performance.md). Not an external user-managed asset. |
| Demoparser NAPI binaries | `LaihoE/demoparser` pinned commit + patch, rebuilt in `.github/workflows/parser.yml` | `vendor/demoparser2/SHA256SUMS` + parser pin docs/tests | DemoLab release (parser/data-version compatibility is app-coupled; do not independently runtime-update) | Vendored in app and staged into helper | A CS2 break that requires a new parser is fixed by rebuilding/bumping demoparser + releasing DemoLab. `parseHealth`/`DATA_VERSION` must be checked with the new parser. |
| HLAE (Windows recording injector) | Official `advancedfx/advancedfx` release, vetted by maintainer; **not bundled in target state** | One DemoLab manifest `vendor/recording-assets/PIN.json` (version, official URL, size, SHA-256) | Maintainer checks upstream → bumps manifest pin → DemoLab release; friend clicks Install/Update in DemoLab; sidecar downloads exact pinned URL, verifies size/SHA-256, extracts/validates files, atomically installs | Managed `<userData>/hlae/` | CS2 compatibility updates are frequent; surface pinned update in UI immediately when the release bumps the pin. Sidecar must reject non-official URLs/checksum mismatches and never install an unverified build. |
| FFmpeg (mux/concat/post-process) | Official `FFmpeg-Builds/FFmpeg-Builds` exact release, vetted; **not bundled in target state** | Same DemoLab manifest `vendor/recording-assets/PIN.json` (per-platform URL, size, SHA-256, files/layout metadata) | Rarely bumped by maintainer → DemoLab release; friend clicks Install/Update; sidecar downloads exact pinned archive and installs | Managed `<userData>/ffmpeg/bin/ffmpeg(.exe)` (FFmpeg-Builds layout; legacy flat path detection only as status fallback) | FFmpeg is stable; keep exact pin. No floating latest URL. Sidecar/helper still embed structural layout expectations (required files, `ffmpeg -version` validation, `clipforge_version.txt`). |
| Map geometry (awpy-data collision meshes, optional) | Official `pnxenopoulos/awpy-data` release `2000955`, vetted; **not bundled** | Unified manifest `vendor/runtime-dependencies/PIN.json` geometry entry (version, exact URL, size, SHA-256, required files); drift-checked by `scripts/runtime-dependencies.js` | Explicit first-use consent dialog / Settings → Dependencies Install/Update; DemoLab `builtin-download` verifies size/SHA-256 and atomically installs | Managed `<userData>/geometry/` (legacy local cache markers accepted by the probe) | Analysis reads only the local cache; skip/decline keeps radar fallback; no hidden network download. |
| Other pinned assets (Node, radars, etc.) | DemoLab vendor pins | e.g. `vendor/node/PIN.json`; see `dependencies.md` | DemoLab release/build-time verified as today | App resources/build caches | Not part of the runtime download flow. |

### Parser / helper ownership distinction (important)

- **DemoLab npm/Native parser pin:** `@laihoe/demoparser2` (`0.42.0`) / `vendor/demoparser2/{BASE_COMMIT,SHA256SUMS}` with the vendored `demoparser2.win32-x64-msvc.node` and `demoparser2.linux-x64-gnu.node` is required by **all DemoLab UI analysis** (Matches/AIM/2D replay/candidates/anchor extraction) and by the recording helper's `scripts/hud.cjs`. It stays app-bundled (in app files) and staged into `resources/recording-helper/node_modules/@laihoe/demoparser2...` on every DemoLab release. It is **not** part of the managed HLAE/FFmpeg download manifest and must not be removed by the runtime-asset model.
- **FragLight core internals:** the FragLight sidecar links its own Rust `source2-demo` crate for demo rewrite/skins/voice primitives; that is not a Rust binding of `@laihoe/demoparser2` and has no Node dependency. Its optional Node helper (`scripts/hud.cjs`) invokes the DemoLab-supplied Node runtime + `node_modules/@laihoe/demoparser2` shim/binary via `node.path`/`node.parserDir`. One DemoLab parser pin (`vendor/demoparser2/SHA256SUMS` + `BASE_COMMIT`) remains the single source for both app analysis and helper staging (`scripts/recording-helper.js`), verified by tests/CI.

### Curated asset manifest contract (implemented)

- **Single source of truth:** `vendor/recording-assets/PIN.json` (exact schema documented there and tested). Contains the vetted HLAE and FFmpeg targets: exact `version`, official HTTPS `url`, exact `size`, exact `sha256`, and FFmpeg platform layout/required file metadata as needed. `vendor/ffmpeg/PIN.json` (and HLAE duplicate pin in code) are removed/merged so external asset pins do not live in two repos.
- **Request contract:** DemoLab main resolves/validates the manifest entry and passes the target to sidecar `assets.check` / `assets.update` (for one asset, or `all` via explicit combined target payloads). Sidecar returns status/check/update responses as today plus the target version/hash metadata; no upstream latest network check in normal `assets.check`/`assets.update`. Explicit `assets.status` stays local-only.
- **Sidecar responsibilities:** validate supplied target fields/origin allowlist, check installed version against target, download to temporary sibling, verify exact size/SHA-256 before extraction, validate required files/executable/version, preserve HLAE `ffmpeg/bin` + `ffmpeg.ini`, atomically swap with rollback (`.old`), write `clipforge_version.txt`, emit progress/log events, refuse update while recording/CS2 active (`busy`), keep stdin responsive/abortable, and never touch files outside managed root. Sidecar `assets/PINS.json` keeps only engine-owned pins/layout metadata (notably `pov.sha256` + required-file/layout expectations), not floating external version URLs.
- **DemoLab responsibilities:** manifest validation/tests, UI status (installed vs pinned target; Install/Update/Update all buttons; progress/errors; localized EN/HU), one-time/first-use install prompt when assets are missing, clear record-preflight error if assets missing, re-resolve paths after update, and pass explicit resolved paths in the next `record:start`. Managed paths win; no normal-user override UI. Refuse updates during active recording/CS2 and `busy` errors surface clearly.
- **Maintainer helper:** `scripts/check-recording-assets.js` (or equivalent) queries upstream releases and reports newer HLAE/FFmpeg candidates relative to the manifest, and demoparser/FragLight status if observable; it only reports/prints suggested changes and never writes pins or downloads/installs assets.

## Release / pin-bump workflow (maintainer)

1. **Detect:** run the maintainer upstream check script; review upstream release notes/breaking changes for HLAE, FFmpeg, demoparser, FragLight. For CS2-breaking HLAE updates, prioritize checking official `advancedfx/advancedfx` release + SHA/digest.
2. **Vet and bump the right layer:**
   - **HLAE/FFmpeg:** update only `vendor/recording-assets/PIN.json` (version/URL/size/SHA-256/platform layout as applicable). No FragLight rebuild needed for an asset pin bump.
   - **FragLight engine/POV/`hud.cjs`:** change/test on FragLight `main` first (Windows CI green; Ubuntu pure lib/hud CI green), then bump `vendor/fraglight/PIN.json`; if `hud.cjs` changed, update `vendor/recording-helper/PIN.json` `hudSha256`; if POV changed, update sidecar POV pin/staging checks. Run DemoLab cross-repo contract check.
   - **Demoparser:** bump upstream commit in the parser pin workflow/build, rebuild both NAPI binaries in `parser.yml`, update `vendor/demoparser2/SHA256SUMS`, bump `DATA_VERSION`/parse health expectations if extraction changes, and run the opt-in real-demo harness against the local corpus.
   - **Helper Node:** bump `vendor/node/PIN.json` (exact size/SHA-256), update notices/tests.
   - **Electron/npm/Rust deps:** Dependabot/pnpm audit/Cargo lock as documented in `dependencies.md`/`tooling.md`.
3. **Verify locally:** `node scripts/test.js`; `node scripts/check-fraglight-contract.js`; optional `node scripts/validate-recording-demo.js --local-demos`; synthetic FFmpeg tests; relevant packaging tests. No demos or build caches committed.
4. **CI:** normal CI (Ubuntu + Windows), recording-engine workflow (Windows sidecar build/stage/verify + helper stage/verify/smoke; Ubuntu pure sidecar + helper tests). Do not publish releases unless explicitly intended.
5. **Release DemoLab:** bump `package.json` version, commit/push, tag via `scripts/release.js`/`workflow_dispatch` as documented in `packaging-release.md`; release workflow builds pinned FragLight/helper, bundles small engine/helper/demoparser artifacts + manifest (not HLAE/FFmpeg archives), attests installer with OIDC, publishes on `k0valik/demo_lab`.
6. **Friend flow:** DemoLab app updater installs the new release (least friction, same GitHub updater). On launch/Settings/Recording, the new manifest shows pinned HLAE/FFmpeg Install/Update buttons if changed/missing; friend clicks once; sidecar downloads/verifies/installs into managed userData; next recording run uses those paths immediately. No manual paths, no reinstall for asset bumps, no hidden downloads.

## Release bundle contents (implemented)

Bundle in the DemoLab installer / `extraResources`:

- `resources/recording-engine/` — `fraglight-engine.exe`, `LICENSE`, `manifest.json`, `pov/AfxHookSource2.dll` + `pov/LICENSE-HLAE.txt` + provenance/patch.
- `resources/recording-helper/` — Node runtime (currently), `scripts/hud.cjs`, `@laihoe/demoparser2` shim + parser binary, licenses, manifest.
- `vendor/demoparser2` inside app files (app parser binary).
- `vendor/recording-assets/PIN.json` inside app files (vetted manifest; not a binary).
- 3D replay (`replay/`) is unfrozen/first-party intended work (2026-12-25): keep its Rust/Cargo dependencies pinned/audited and buildable via Linux+Windows Cargo CI; no longer part of the inherited freeze.

Do **not** bundle in the target state:

- HLAE archive/`resources/hlae/`
- FFmpeg archive/binaries/`resources/ffmpeg/`
- Build-time FFmpeg/HLAE caches/archives in git/installer; no archive committed.

This cuts the largest installer payloads (FFmpeg extracted binary, HLAE archive) and removes the duplicate storage of bundled baseline + managed update. The Node helper runtime was evaluated for Electron-as-Node on 2026-12-25 and is kept on pinned Node 22.12.0 because Electron-as-node was slower/heavier at runtime and disk size is not a goal; see [`runtime-performance.md`](runtime-performance.md).

## What must never happen

- Sidecar binary/POV hook/helper/demoparser/`hud.cjs` self-updating or downloading at runtime; runtime sidecar updater bypassing DemoLab release.
- A second recording engine/duplicate HLAE recording implementation in DemoLab JS.
- Normal update button installing unvetted upstream latest; upstream pins in two unsynchronized files; floating `latest` URLs in code.
- Normal-user path overrides silently beating managed updates; managed asset update writing outside `<userData>/hlae` / `<userData>/ffmpeg`.
- Hidden network during launch/status/recording; background asset checks/downloads; updating while recording/CS2 is active.
- Committing real demos (`/demos/`), caches, archives, staged binaries, `.pi/`, or build artifacts.
- Re-investing in dropped Watch/Practice/training/scenario sidecar `session.*` migration (out of scope; see ADR-0020 addendum).

## Current implementation status (implemented 2026-12-24)

The single curated manifest + managed runtime-download model is implemented end-to-end:

- **Manifest / pins:** `vendor/recording-assets/PIN.json` (schema 1, HLAE `v2.193.2` + FFmpeg-Builds
  `autobuild-2026-12-21-12-44`/`N-130505-g065ec55e1d` with per-platform archive/url/size/sha256/
  root/executable/files) is the single external-asset source of truth. Pure loader/validator/target
  mapper: `src/lib/recordingAssetPins.js` (`validateManifest`, `loadManifest`, `targetForAsset`,
  `targetsForAsset`, `pinsSummary`). Duplicate pins were retired: `vendor/ffmpeg/PIN.json`,
  `vendor/ffmpeg/SHA256SUMS`, `vendor/hlae/README.md` and `src/lib/hlae.js` download/install/PIN code
  are gone; licenses moved to `vendor/recording-assets/LICENSE-FFMPEG.txt` and
  `LICENSE-HLAE.txt` with `vendor/recording-assets/README.md`.
- **FragLight sidecar (pinned `8de9990bfd3c14c33771028feb99509e2a8f7e96`):** `assets.check` takes
  `target` (single asset) or `targets` (`hlae`/`ffmpeg`, both required for `all`) carrying
  `version`/`url`/`size`/`sha256`/layout fields; it compares installed vs target **locally** (no
  GitHub/upstream latest lookup, no network) and returns `latest` (= target version),
  `updateAvailable`, `url`, `sha256`, `size`, `verifiedBy: "vetted_target"`. `assets.update`
  validates the official origin allowlist (`advancedfx/advancedfx` / `FFmpeg-Builds/FFmpeg-Builds`
  release download prefixes), non-placeholder version/URL/hash, positive size, platform and required
  layout files, downloads only the supplied target URL, verifies size/SHA-256 before extraction,
  validates files/executable/version metadata, preserves HLAE `ffmpeg/bin` + `ffmpeg.ini`, atomically
  swaps managed dirs and keeps the busy/worker/abort/partial-failed/log/progress semantics.
  FragLight `assets/PINS.json` now carries only engine-owned metadata (`schema: 2`, `pov.sha256`,
  `layout.hlae.requiredFiles`, `layout.ffmpeg.{requiredFiles,executables}`); `sidecar/README.md`
  documents the explicit target contract. The current `8de9990` pin retains Slice 5
  per-clip look effects (`potato`, `motionBlur`, `viewmodelFov`) gated by `hello.features`
  `effects.v2` and adds Slice 6 bounded `camera.phases`/per-insert `speed` (`camera.v2`) and
  `hud:"none"` clean plate (`hud.none`) (protocol stays 1, no new HLAE/asset/network surface;
  helper commit updated with unchanged `scripts/hud.cjs` hash).
- **DemoLab asset flow/UI:** `src/lib/recordingAssetBridge.js` resolves manifest `target`/`targets`
  main-side for `assets.check`/`assets.update` (used by the dependency manager; legacy
  `hlae:check`/`hlae:update` bridge helpers and `assets:*`/`hlae:*` renderer IPC/preload were retired
  in phase 3; no bundled archive fallback/download). Path selection for all runtime components is
  centralized in `src/lib/runtimePaths.js` (see `runtime-dependencies.md` §0/§5.4): explicit env
  overrides (warned) → managed app-data → warned legacy dev settings overrides → packaged/bundled →
  dev fallbacks → system/external. `src/lib/recordingAssets.js`/`ffmpeg.js` wrappers delegate to it
  (managed `<userData>/hlae`, `<userData>/ffmpeg/bin` primary, legacy flattened FFmpeg fallback, dev
  `build/ffmpeg`/PATH only, no packaged FFmpeg; saved `settings.hlae.path`/`ffmpegPath` ignored +
  warned). `src/lib/hlae.js` keeps only `hlaeFiles`/`hlaeVersion`/`missingFiles`/`isInstalled`/
  `cs2Pids`. The unified Dependency Center renders HLAE/FFmpeg/recording-helper status, per-row and
  combined Install/Update, progress/log/partial-failure/error states, override warnings and POV hook
  status through `dependencies:*` IPC; normal UI has no HLAE/FFmpeg path browsing. `env:get` exposes
  `assetPins`, `assets` cached status, `effectivePaths` and `assetOverrideWarning`. Recording
  preflight errors use `HLAE_MISSING`/`FFMPEG_MISSING` and open the generic `DependencyPreflight`
  recording modal, which installs/updates the required pinned components explicitly and then
  continues; after update DemoLab re-resolves paths and the next recording run uses them
  immediately.
- **Packaging/build:** `package.json` bundles only app files + `vendor/recording-assets/**` + sidecar/
  helper `extraResources` (and inherited replay config); `build/ffmpeg` and `build/hlae` are removed
  from both win/linux `extraResources`. `scripts/dist.js` only stages/ensures the sidecar/helper and
  runs electron-builder; `scripts/ffmpeg-vendor.js` and `scripts/hlae-vendor.js` were deleted;
  `.github/workflows/recording-engine.yml` watches the manifest/new script/tests; CI/release comments
  no longer assume build-time HLAE/FFmpeg downloads. `THIRD-PARTY-NOTICES.md`, `AGENTS.md`,
  `packaging-release.md`, `recording-engine.md`, `dependencies.md`, `architecture.md`, `TODO.md`,
  `windows-runtime-validation.md` and `README.md` reflect runtime-downloaded, non-bundled HLAE/FFmpeg.
- **Maintainer helper:** `node scripts/check-recording-assets.js` (read-only; never writes pins or
  downloads/installs assets; network only on explicit CLI run) queries official HLAE/FFmpeg-Builds
  GitHub releases and compares against `vendor/recording-assets/PIN.json`, printing newer candidates,
  local pin info (FragLight/helper/demoparser/Node) and commands. Fixture/test modes:
  `--json`, `--hlae-json <file>`, `--ffmpeg-json <file>`, `--help`; robust rate-limit/HTTP error
  handling; exit 1 when a query/validation fails, 2 on CLI usage errors. Pure helpers exported for
  fixtures; tests in `tests/check-recording-assets.test.js`.
- **Tests / validation:** `node scripts/test.js` (481 tests: 479 pass + 2 environment-skipped after merging preview/editor-handoff `17a1c48`),
  `node scripts/check-fraglight-contract.js` (matches pinned `8de9990b`, protocol 1, 18 effects,
  15 camera fields, features `record, autoStart, pov-target, assets, effects.v2, camera.v2, hud.none`),
  `node scripts/check-recording-assets.js --fixtures`
  behavior covered by tests, and FragLight Ubuntu pure-library CI + Windows CI. New/updated tests:
  `tests/recording-asset-pins.test.js`, `tests/check-recording-assets.test.js`,
  `tests/ffmpeg-pin.test.js`, `tests/hlae-pin.test.js`, `tests/recording-assets.test.js`,
  `tests/recording-engine-packaging.test.js`, `tests/settings-render.test.js`.
  Real Windows CS2/HLAE/FFmpeg runtime validation (4D) and real network download/install remain
  deferred/manual per ADR-0017; no release/tag was published for this change.
