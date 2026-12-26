# Runtime dependency management, pinning, fetch/update UX and release-carried bumps

Status: **phases 1–5 basics + phase-3 consolidation implemented** on `feature/recording-engine-handoff`
(2026-12-26, built on `feature/runtime-dependency-ui`): the unified manifest, local-only
probe/store/manager layer, narrow `dependencies:*` IPC/preload surface, top-bar chips + Dependency
Center popover and Settings → Dependencies card are wired and validated locally. Next-phase additions
landed: the generic verified `builtin-download` executor (injected transport,
official-origin/pinned-URL/size/SHA-256 checks, safe zip/tar.gz/file extraction, atomic
staging/rollback, progress/error/busy guards), first-run dependency onboarding and post-app-update
manifest-diff consent dialogs (bundled vs downloadable, per-item confirmation, persisted
declined/opt-out/enable preferences, copy diagnostics, EN/HU copy), and the geometry hidden-download
gap is closed (analysis reads only a local cache; explicit first-use consent dialog/opt-in action with
pinned size/SHA-256/origin, decline/keep-local/progress/errors, manifest pin derived from the unified
manifest). **Phase-3 consolidation (2026-12-26)** adds centralized effective path resolution
(`src/lib/runtimePaths.js` shared by probes and all runtime consumers with visible override warnings),
a generic localized feature-preflight modal/API (`src/renderer/dependencies-preflight.js`, integrated
with Highlight recording, Live Economy, OBS capture, 3D replay, OCR stub and existing geometry
consent), popover keyboard focus trap/restore/aria + focus-preserving re-renders, and retirement of
the legacy `renderer/recording-assets.js` and `assets:*`/`hlae:*` renderer IPC (sidecar bridge stays
main-side only). The FragLight sidecar remains the only executor for HLAE/FFmpeg downloads; component
release artifact consumption (Gegenschlag/OBS/OCR model packs/FFmpeg Linux `tar.xz`), Windows
validation and sub-pin retirement remain staged follow-ups below.
The operational model for HLAE/FFmpeg/recording assets remains
[`dependency-maintenance.md`](dependency-maintenance.md) (now surfaced through the shared
Dependencies view); this document is the architecture/reference for everything required at runtime.

**Cross-repo CI hardening update (merged 2026-12-25, re-pinned 2026-12-26):** the unified manifest
exists at `vendor/runtime-dependencies/PIN.json` with offline drift validation
(`scripts/runtime-dependencies.js`, included in `pnpm check`), Gegenschlag is pinned for CI/contracts
via `vendor/gegenschlag/PIN.json` (`02a9b51`, iteration 3/4; originally `cb6eb3e`, slice5), FragLight via `vendor/fraglight/PIN.json`
(`8de9990`), and DemoLab has real pinned-checkout cross-repo CI checks plus upstream-watch
reporting. Both component mains export validated `contracts/demolab-contract.json` files and carry
the release-workflow scaffolds from `feature/ci-hardening`. See [`cross-repo-ci.md`](cross-repo-ci.md) and
[`artifacts/cross-repo/dependency-graph.json`](artifacts/cross-repo/dependency-graph.json) for the
detailed collaboration graph, checks added per repo, release-order constraints and what remains
manual/approval-gated.

Companion artifacts in this branch:

- [`artifacts/runtime-dependencies/inventory.json`](artifacts/runtime-dependencies/inventory.json) —
  machine-readable inventory of every component, pin, acquisition path, probe, UI visibility and gap.
- [`artifacts/runtime-dependencies/next-phase-validation.json`](artifacts/runtime-dependencies/next-phase-validation.json) —
  record of the next-phase landed scope (verified download executor, onboarding/release diff, geometry
  consent), test/smoke results and remaining gaps.
- [`cross-repo-ci.md`](cross-repo-ci.md) + [`artifacts/cross-repo/dependency-graph.json`](artifacts/cross-repo/dependency-graph.json) —
  cross-repo dependency/collaboration graph, CI hardening/checks, release artifact/pin consumption
  scaffold and findings.
- [`artifacts/runtime-dependencies/phase3-validation.json`](artifacts/runtime-dependencies/phase3-validation.json) —
  record of the phase-3 pass (central path resolution, generic feature preflight, legacy cleanup,
  popover a11y polish), test/smoke/CI results and remaining gaps.
- `vendor/runtime-dependencies/PIN.json` + `vendor/gegenschlag/PIN.json` — composed real manifest and
  pinned Gegenschlag contract metadata (validated offline; loaded by the runtime manager for local
  status/UI; non-sidecar entries remain external/stub until phase 6).
- `src/lib/runtimeDependencyManifest.js` + `src/lib/runtimeDependencyState.js` — pure manifest schema,
  platform resolution, manifest diff and dependency state/action derivation (wired through the
  probe/store/manager; no network/filesystem mutation in these modules).
- `src/lib/runtimeDependencyProbe.js` + `runtimeDependencyStore.js` + `runtimeDependencyManager.js` +
  `runtimeDependencyIpc.js` + `src/lib/runtimePaths.js` — local-only probes, records/preferences
  store, orchestrator, narrow IPC and centralized effective path resolution;
  `src/renderer/dependencies.js` + `dependencies-ui.js` + `dependencies-preflight.js` —
  chips/popover/settings view and shared feature preflight.
- `tests/runtime-dependency-manifest.test.js` + `runtime-dependency-state.test.js` +
  `runtime-dependency-probe.test.js` + `runtime-dependency-store.test.js` +
  `runtime-dependency-manager.test.js` + `runtime-dependency-ipc.test.js` +
  `runtime-dependencies.test.js` + `tests/dependencies-model.test.js` + `tests/dependencies-ui.test.js`
  + `tests/runtime-paths.test.js` + `tests/dependencies-a11y.test.js` +
  `tests/dependencies-preflight.test.js` + `tests/recording-preflight.test.js` +
  `tests/fixtures/runtime-dependencies/manifest.json` — validation, drift, path precedence,
  probes/store/manager, IPC whitelist, state model, preflight/a11y and renderer tests.

Related docs: [`dependency-maintenance.md`](dependency-maintenance.md) (current HLAE/FFmpeg/recording
asset model), [`packaging-release.md`](packaging-release.md) (release CI/OIDC), [`dependencies.md`](dependencies.md)
(npm/Rust pins/security), [`recording-engine.md`](recording-engine.md) (FragLight sidecar contract),
[`economy-live-integration.md`](economy-live-integration.md) (Gegenschlag integration),
[`ocr-inference-validation.md`](ocr-inference-validation.md) (OCR/MNN validation pointer),
[`linux-support.md`](linux-support.md), [`replay-and-maps.md`](replay-and-maps.md),
[`windows-runtime-validation.md`](windows-runtime-validation.md), [`TODO.md`](TODO.md).

## 0. Implementation status (phases 1–3 basics, 2026-12-26)

**Landed and wired**

- **Manifest (`vendor/runtime-dependencies/PIN.json`, 14 entries):** existing 9 entries kept
  unchanged plus additive `gegenschlag-engine` (pinned commit/version/protocol/features from
  `vendor/gegenschlag/PIN.json`), `obs` (external expectation `33.0.3`),
  `ocr-small`/`ocr-medium` (pin commit + model/charset layout from the Gegenschlag OCR pin) and
  `ocr-mnn` (static build-time stub). `scripts/runtime-dependencies.js --validate` now also mirrors
  these supplemental pins against `vendor/gegenschlag/PIN.json`; `loadEmbeddedManifest()` loads the
  embedded pin from the app root. Repair probe expectations for `replay3d` are per platform.
- **Local probe layer (`src/lib/runtimeDependencyProbe.js`):** injectable, local-only probes for all
  14 components — vendored demoparser size/SHA-256, FragLight staged binary/manifest hash (+
  optional bounded hello), POV hook hash, HLAE/FFmpeg via cached FragLight `assets.status` bridge
  (local file fallback/version probe), recording helper files/`hud.cjs` hash/Node size, replay
  binary, geometry cache marker/meshes, CS2/Steam `steam.inf`, Gegenschlag binary + cached
  status/hello (or injected local hello), OBS managed/system detection without launching OBS by
  default, OCR model file layout and explicit MNN stub. No network imports, downloads or mutations;
  hello/version spawns are injectable and bounded.
- **Store (`src/lib/runtimeDependencyStore.js`):** atomic `0600` JSON records/preferences under
  `<userData>/dependencies/` (private user fields only, malformed files ignored), safe
  `<userData>`-relative managed path normalization rejecting traversal/absolute paths, temp staging
  dirs and scoped cleanup, declined-component/last-seen-release preferences.
- **Manager (`src/lib/runtimeDependencyManager.js`):** derives the prototype state/action/summary
  model from cached probes + install records + operation/blocked state; explicit `check()` re-probes
  locally (including hello + sidecar status refresh); `update({ id?, ids?, force? })` delegates only
  `fraglight-assets` updates (HLAE/FFmpeg) to the existing verified sidecar bridge with the existing
  recording/CS2 busy guards, records provenance after success, normalizes sidecar
  progress/log/result/error events to `dependencies:update`, saves install records and refreshes
  state. `builtin-download` entries return an explicit `DOWNLOAD_EXECUTOR_UNAVAILABLE` error with no
  network/fake progress; bundled/external/prerequisite targets never get download actions.
- **IPC/preload:** `dependencies:state`, `dependencies:check`, `dependencies:update` (renderer input
  whitelisted to `{id, ids, force}` in `runtimeDependencyIpc.js`, max 32 ids) and event
  `dependencies:update`; `env:get.dependencies` carries a compact summary. `main.js` stays thin:
  manager created in `app.whenReady`, sidecar asset events ingested into the manager, legacy
  `assets:*`/`hlae:*` channels and the recording preflight `assets.update` flow unchanged.
- **Renderer UI (`src/renderer/dependencies.js` + `dependencies-ui.js`):** shared model/actions and
  keyed copy; top-bar dependency chips (`CS2`, `Parser`, `Rec`, `Eco`, `OBS`, `3D`, `Deps` with
  count/mini-dots) that collapse to a single `Deps` chip at ≤1180 px and stay visible with the
  update pill; Dependency Center popover (grouped rows with provenance, installed vs pinned
  version, size, license, feature impact, source/download URL, path/missing files, status pill,
  error/progress/log state, blocked/updating states, explicit per-row Install/Update for the sidecar
  path, disabled future-download note, bundled/external guidance, consent footer, combined
  confirmation modal); Settings → Dependencies card replaces the duplicated Recording/Output HLAE/
  FFmpeg rows; recording preflight errors now point there. The legacy `renderer/recording-assets.js`
  module/controls and `assets:*`/`hlae:*` renderer IPC were removed in phase 3 (sidecar bridge stays
  main-side only).
  `src/locales/en-hu.json` new `dependencies` group (133 keys, EN/HU parity).
- **Validation:** `node scripts/test.js` 684 tests / 680 pass / 4 skipped (new
  `runtime-dependency-store/probe/manager/ipc.test.js`, `dependencies-model/ui.test.js` plus
  manifest/topbar/settings/i18n updates); `node scripts/runtime-dependencies.js --validate`,
  `node scripts/check-cross-repo-contracts.js --fraglight ../FragLight --gegenschlag ../Gegenschlag`
  and `scripts/sync-gegenschlag-protocol.js --check` OK; headless Electron screenshots at
  1920×1080, 2560×1440 and 1100×680 (EN + HU), popover opened via a real chip click, plus
  update-pill-visible shots at 1920×1080 and 1100×680, no renderer/main errors. Local oxlint/oxfmt native binaries still crash (`SIGILL`, no AVX2) — CI must verify lint
  and the non-blocking format check.

**Landed in the next-phase pass (2026-12-26, `feature/recording-engine-handoff`)**

- **Generic verified `builtin-download` executor (`src/lib/runtimeDependencyDownload.js`):** injectable
  transport (`fetchImpl` passed from `main.js` as Electron `net.fetch`; never invoked on startup or by
  probes); exact official-origin allowlist + pinned tag URL prefix, manual redirect following limited
  to trusted GitHub CDN/nodejs hosts, exact size/SHA-256 streaming verification, safe zip/tar.gz/file
  extraction (path traversal/absolute/backslash/drive/device/reserved-name rejection, symlink/hardlink/
  special/encrypted entry rejection, CRC/header checks, entry count/entry size/total size/ratio limits,
  ZIP64/PAX/GNU long-name explicit rejection, `tar.xz` explicit `DOWNLOAD_ARCHIVE_UNSUPPORTED`), required
  layout/executable validation, root-prefix stripping, hidden `.demolab-install.json` provenance marker,
  atomic staging/swap with backup rollback and temp cleanup. Manager `update` runs it only for explicit
  user-selected ids with the existing busy/recording/CS2 guard, emits normalized progress/log/error
  events and saves install records; without a transport it returns `DOWNLOAD_EXECUTOR_UNAVAILABLE`
  with no network request. Geometry is the manifest entry wired to this executor; HLAE/FFmpeg remain
  `fraglight-assets` sidecar-owned and external/bundled entries keep guidance-only actions. Component
  downloads whose real release assets are not published yet remain external/stub guidance (no invented
  URLs).
- **Onboarding + post-app-update manifest diff (`runtimeDependencyManager.js`, `runtimeDependencyStore.js`,
  `runtimeDependencyIpc.js`, `preload.js`, renderer `dependencies*.js`):** manager state now derives
  `onboarding` (required/optional downloadable items with size/license/source/URL/SHA-256/availability,
  required preselected, optional unchecked) and `releaseUpdate` (diff of the stored previous seen
  manifest vs embedded manifest, bundled updates marked included in the app, downloadable updates with
  from→to versions and per-item checkboxes, external guidance, removed entries not deleted). Store
  persists private `manifest-seen.json` + preferences (`onboarded`, `lastSeenRelease`,
  `dismissedRelease`, `declined`). New whitelisted IPC `dependencies:setPreference` (`declined`/`enable`
  optional items, `onboarded`, `releaseSeen`, `dismissRelease`) with renderer dialogs using the shared
  focus-trapped `modal()` (Escape/restore focus), persisted Skip/Later/Don't-remind/Enable behavior,
  never auto-downloading. Dependency Center adds copy-diagnostics, release-notes reopen, decline/enable
  row actions, SHA-256 detail and 1100×680/1920×1080/2560×1440 EN/HU responsive dialog layouts.
- **Geometry hidden-download gap closed:** `src/lib/geometry.js` no longer contains a hardcoded pin or
  downloader (`ensureGeometry`/`GEOMETRY_RELEASE` removed); `demoService.geometryDir` reads only the
  local `<userData>/geometry/<map>.mesh` cache (legacy `manifest.json` local caches and new managed
  `.demolab-install.json` caches both accepted by the probe; never network during analysis). First use
  of geometry-dependent Integrity/Aim analysis opens an explicit consent dialog (pinned version, size,
  license, origin/source URL, SHA-256, later/don't-ask-again/download; live progress and retryable error
  inside the dialog; Escape/Not now proceeds with radar fallback). Declining persists via preferences;
  explicit Enable/Install remains available in the Dependency Center. Geometry manifest pin validation
  now checks the unified manifest entry's internal consistency (no duplicate pin in `geometry.js`).
- **Validation/fixtures:** new `tests/runtime-dependency-download.test.js` (fake transport, safe/tampered
  zip/tar.gz/file fixtures, redirects, traversal/symlink/bomb/encryption/layout rejection, atomic
  rollback, no-transport); extended manager/store/ipc/probe/geometry/demo-service tests (onboarding,
  release diff, preferences, marker/legacy geometry probe, no-analysis-network) and renderer
  model/UI tests (dialogs, EN/HU copy, progress/error/retry, diagnostics, decline/enable); new
  `scripts/smoke-dependencies-electron.js` (headless Electron/Xvfb screenshots at 1100×680/1920×1080/
  2560×1440 EN + 1100×680 HU; real fresh-userdata onboarding dialog and real previous-manifest diff
  dialog confirming no automatic download/preference mutation). Local `oxlint`/`oxfmt` still crash
  (`SIGILL`), CI must verify lint/format.

**Landed in the phase-3 pass (2026-12-26, `feature/recording-engine-handoff`)**

- **Centralized effective path resolution (`src/lib/runtimePaths.js`):** one local-only resolver
  used by probes and runtime consumers for FragLight, Gegenschlag, HLAE, FFmpeg, recording helper,
  demoparser, replay3d, geometry and OBS. Precedence: explicit env override (warned) → managed
  app-data install → legacy developer settings override for dev-only paths (warned, never silent) →
  packaged/bundled resource → dev repo build/tools/sibling → system/external fallback. Legacy
  `settings.hlae.path`/`settings.ffmpegPath` remain ignored+warned; missing env overrides fall back
  with a warning. Probe results carry `warnings`; the manager/state model/UI/diagnostics surface them.
  Wrappers (`recordingAssets`, `ffmpeg.resolveInfo`, `recordingEngine.resolveEnginePathInfo`,
  `recordingHelper.resolveRecordingHelperInfo`, `gegenschlagEngine.resolveEnginePathInfo`,
  `Replay3d.resolution()`, `parser.js`, geometry dir, OBS) delegate to the same resolver;
  Gegenschlag service passes the resolved OBS path to the engine (`GEGENSCHLAG_OBS_EXE`);
  `env:get.effectivePaths` exposes the compact effective resolution for diagnostics. New
  `tests/runtime-paths.test.js` covers precedence/missing/custom/legacy/wrapper agreement.
- **Generic feature preflight modal/API (`src/renderer/dependencies-preflight.js`):** shared
  localized flow with features `recording`, `economy`, `capture`, `geometry`, `replay3d`, `ocr`;
  shows required/optional dependency rows with provenance/version/size/license/feature impact/
  source/URL/SHA-256/warnings/errors/progress, explicit actions (Install/Update required,
  per-row Install/Update, Enable, Use existing local re-check, Check again, Open Dependency Center,
  Close/Retry) and no automatic download. Gated via `DependencyPreflight.gate()` (resolves true when
  required deps are ready, true on cancel/no-state, continues automatically after explicit updates
  make required components ready) or `open()`; `openForError()` maps dependency error codes/messages
  to the right feature. Integrated into Highlight recording start/catch (replacing the old
  HLAE/FFmpeg install modal + legacy `assetsUpdate` call), Live Economy engine-missing/error banners,
  OBS capture card/capture dependencies button, 3D replay missing/error/open paths, OCR/vision
  foundation card (stub notice, no actions), Watch/Practice/Training HLAE error surfaces; geometry
  Integrity/Aim keeps its dedicated first-use consent dialog backed by the same dependency states.
  Shared `modal()` focus trap/Escape/restore; EN/HU copy.
- **Popover a11y/polish:** `aria-controls`/`aria-expanded` follow the actual opener chip; opening
  moves focus into the popover; Tab/Shift+Tab are trapped inside; Escape restores focus to the
  opening chip; outside click closes without stealing focus; re-renders preserve keyboard focus on
  the equivalent action button; popover keys are ignored while a modal is open; copy-diagnostics
  includes probe/path warnings and effective paths and reports success once (`copyText` sync/async).
- **Legacy cleanup:** retired `src/renderer/recording-assets.js` (and its `recordingAssets` locale
  group, heavy UI tests) and the old `assets:status|check|update` / `hlae:check|update` renderer IPC,
  preload methods, event subscription and bridge `hlaeCheck`/`hlaeUpdate` helpers; the sidecar bridge
  stays main-side for the dependency manager. `scripts/runtime-dependencies.js --validate` now emits
  `derivation` metadata documenting each authoring sub-pin, its unified entries, validator and
  consumers, and the warning clarifies composition/drift enforcement.
- **Validation:** full `node scripts/test.js` (773 tests / 765 pass / 8 skipped),
  `node scripts/runtime-dependencies.js --validate`, cross-repo check (only local sibling
  Gegenschlag HEAD drift noted), extended `scripts/smoke-dependencies-electron.js` covering
  preflight fixture pages at 1100×680/1920×1080/2560×1440 EN + 1100×680 HU, real fresh-state
  preflight dialog with no download/preference mutation, and existing onboarding/release/geometry
  flows; screenshots reviewed for 1100×680 popover/update pill and preflight layouts.

**Remaining / follow-ups**

- Phase 4 remainder: real Windows hello/packaged-binary validation; more detailed Gegenschlag/OBS/
  OCR rows (cached GSI/session detail is collected in probes but not yet rendered); optional
  copy-log action (copy-diagnostics is implemented); explicit path chooser for external OBS beyond
  local re-check of managed/PATH candidates (normal-user overrides remain intentionally absent for
  managed components).
- Phases 6–7: publish/consume component release artifacts (Gegenschlag/OBS/FFmpeg Linux/OCR model
  packs), replace external stubs with pinned `download` entries (real URLs/releases still not ready
  here; `builtin-download` rejects `tar.xz` so FFmpeg Linux remains sidecar/external until a vetted
  asset/decision exists), real end-to-end geometry download validation against the 47 MB awpy-data
  asset and Windows validation, and retiring duplicate sub-pin files (authoring sources documented
  in `scripts/runtime-dependencies.js` `DERIVATION_SOURCES`; retirement needs a coordinated release/
  pin-bump workflow change).

## 1. Goal and non-negotiable constraints

The friend (non-technical end user) installs/updates a `demo_lab` release from our GitHub releases.
Everything else needed at runtime should be **resolved from pinned binaries/releases** — our own
component releases (`k0vaclanker/FragLight`, `k0vaclanker/Gegenschlag`), official upstream releases
(HLAE, FFmpeg-Builds, OBS, nodejs.org, awpy-data, demoparser upstream commit) and the app-coupled
artifacts in the DemoLab release — with a clear, visible, user-consented update path:

- **DemoLab release carries the bumps.** When a new DemoLab release is installed, its embedded
  dependency manifest pins the new exact versions of everything else (FragLight, Gegenschlag, HLAE,
  demoparser, OBS, FFmpeg, OCR/MNN pieces, Node helper, replay binary, geometry, …). The user does
  not chase upstream repos.
- **Everything else is pulled/downloaded/resolved from pinned releases.** Large or independently
  released components are fetched from their exact pinned release assets (our repos or official
  upstream); app-coupled parser/native/replay artifacts may ship inside the DemoLab release as
  `bundled` entries, verified against the same manifest. Which components are bundled vs downloaded
  is an explicit per-component manifest decision (open decisions in §10).
- **Explicit user consent + provenance.** The user opts in to installs/updates/refreshes in the UI.
  The UI shows what will be downloaded, from where (exact URL/repository/tag), version, size,
  license, pinned-by release, and SHA-256; nothing is downloaded silently in the background.
- **Visible prerequisite presence.** The top bar shows dependency/prerequisite presence (`CS2`,
  `Parser`, recording components `HLAE`/`FFmpeg`/sidecar, `Economy`/Gegenschlag, `OBS`, `Replay3D`,
  optional helpers/models/geometry); the rest is reachable from a compact dependency center. The
  friend must not manage paths or download archives manually.
- **No hidden network.** Local status/probes never touch the network. There are no startup
  dependency checks, background downloads or upstream-latest lookups. Only explicit user actions
  (Install/Update/Repair/configure) trigger downloads of the exact manifest-pinned URLs. Upstream
  candidate checks are maintainer-only scripts, never automatic.
- **Exact pins, verified bytes.** Exact version/tag/commit/URL/size/SHA-256 everywhere; no ranges,
  no `latest`, no floating mirrors; official origin allowlists; size/SHA-256 verified before
  extraction/installation; no execution of unverified files; atomic install with rollback.
- **Hard rules inherited from `AGENTS.md`:** no backwards compatibility or migration layers; breaking
  schema changes are fine; keep `main.js`/`app.js` thin via focused modules/IPC/preload/renderer
  modules; no new runtime dependencies unless clearly justified; Windows 10/11 x64 release target,
  Linux local validation/dev; EN/HU UI catalog parity; no telemetry/credential exfiltration.
- **Ownership boundary with sidecars:** DemoLab is the single vetting/approval/consent/UI authority.
  Sidecars keep mechanics that require their own layout/busy guards where they already own them
  (FragLight `assets.*` for HLAE/FFmpeg), while other pinned downloads are handled by one generic
  DemoLab downloader/installer; sidecars never self-update or query upstream latest.

## 2. Current landscape (2026-12-25 inventory; why the manager was built)

> Historical inventory snapshot from before phases 1–5 landed; see §0 for the implemented state (unified manifest, probes/manager, Dependency Center, builtin-download/consent, runtimePaths). The fragmentation and hidden-download gaps below were the motivation for the staged plan.

At inventory time there were **five** partially overlapping dependency paths and several hardcoded pins:

| Path | What it handles | Where | Maturity |
| --- | --- | --- | --- |
| FragLight sidecar asset manager | HLAE + FFmpeg runtime download/verify/install into `<userData>/hlae` and `<userData>/ffmpeg` | `vendor/recording-assets/PIN.json`, `src/lib/recordingAssetPins.js`, `recordingAssetBridge.js`, `recordingAssets.js`, FragLight `sidecar/src/assets.rs` + `core/src/rec/asset_net.rs`; unified Dependency Center UI (`renderer/dependencies*.js`; legacy `renderer/recording-assets.js` retired) | Implemented end-to-end (Windows runtime validation deferred) |
| Build-time staging | FragLight sidecar + POV hook, Node.js `22.12.0` + `hud.cjs` + parser shim, parser `.node` builds, replay viewer | `scripts/recording-engine.js`, `recording-helper.js`, `node-vendor.js`, `.github/workflows/{release,recording-engine,parser,replay}.yml` | Implemented; no runtime update path for bundled artifacts (by design) |
| DemoLab app updater | The Electron app release itself | `src/lib/updater.js`, `src/renderer/update-ui.js`, `.github/workflows/release.yml` | Implemented; Windows-only; auto check/download unless opted out |
| Auto geometry download | awpy-data collision meshes (`geometry.zip`) | hardcoded `GEOMETRY_RELEASE` in `src/lib/geometry.js`, called from `main.js` analysis path (`geometryDir`) | Implemented but **hidden/automatic** during analysis, no UI/consent |
| Unmanaged / external | Gegenschlag sidecar, OBS Studio, OCR models/MNN, game files, maps3d cache | `gegenschlagEngine.js`/`gegenschlagService.js` (sibling/dev resolution), Gegenschlag `config.rs` (OBS path discovery), Gegenschlag `scripts/ocr/MODEL_PINS.json` | No pin/bundle/UI in DemoLab; OBS user-installed; OCR models validation-only |

Concrete problems found in the inventory (details per component in §3):

- **No single runtime manifest.** Pins live in `vendor/recording-assets/PIN.json`,
  `vendor/fraglight/PIN.json`, `vendor/recording-helper/PIN.json`, `vendor/node/PIN.json`,
  `vendor/demoparser2/SHA256SUMS`/`BASE_COMMIT`, `replay/Cargo.lock`, `src/lib/geometry.js`
  (`GEOMETRY_RELEASE`), FragLight `assets/PINS.json`, Gegenschlag `MODEL_PINS.json` and
  `gegenschlag-capture/src/config.rs` (`EXPECTED_OBS_VERSION`). Several are duplicated or only
  synchronized manually.
- **Gegenschlag is not staged/packaged or delivered at runtime yet.** `gegenschlagEngine.js` searches
  `DEMOLAB_GEGENSCHLAG_ENGINE`, `settings.gegenschlagEnginePath`, packaged
  `resources/gegenschlag-engine/`, dev `build/`/`tools/`, and sibling `../Gegenschlag/target/{release,debug}`.
  `package.json` has no `extraResources` entry for it and no runtime delivery entry. (Cross-repo CI
  hardening now pins the merged-main source/contract commit `02a9b51…` (iteration 3/4; originally `cb6eb3e…` slice5) in `vendor/gegenschlag/PIN.json` + mirror
  `SYNC.json` + contract snapshot for CI/contract checks; staging/bundling remains runtime phase 6.)
  The Economy page still only shows `Engine missing` with developer instructions.
- **Component release workflows are scaffolds only.** Originally `k0vaclanker/FragLight` and
  `k0vaclanker/Gegenschlag` had CI only (`ci.yml`; FragLight also `pages.yml`), so DemoLab release CI
  checked out the pinned FragLight commit and built `fraglight-engine.exe` from source every time.
  The merged `feature/ci-hardening` work now adds tag/dry-run release workflows with binaries, manifests,
  SHA256SUMS, OIDC attestations and release-pin candidates, but no tags/releases were created and the
  DemoLab release path still builds FragLight from source / does not bundle Gegenschlag yet.
- **OBS is a manual, non-obvious dependency.** Gegenschlag expects OBS Studio `33.0.3`
  (`obs-websocket 5.7.6`), recommends the official Windows portable ZIP extracted to a writable
  folder (installed under Program Files fails isolated config writing), and has no download/pin/UI
  in DemoLab. The engine's `capture.*` methods are not exposed through DemoLab IPC/UI yet.
- **OCR/MNN is build-time/validation-only.** Validated PP-OCRv6 small/medium models and charsets live
  in `k0vaclanker/ocr-rs` / Hugging Face, pinned in Gegenschlag `scripts/ocr/MODEL_PINS.json`;
  MNN 3.6.1 is a build-time SHA-verified prebuilt static link (`mnn-runtime` 0.1.0). The engine's
  `vision.status` is a stub (`available: false`); `gegenschlag-vision` CLI consumes external OCR JSON.
- **Geometry download is a hidden-network gap.** `geometry.js` automatically downloads a 47.4 MB
  `geometry.zip` during analysis (first integrity/aim/community-baseline pass), verifies pinned
  size/SHA-256, and is not visible in Settings/top bar or covered by a consent flow or `PIN.json`.
- **Top-bar/UI visibility is partial.** `renderStatus()` (`src/renderer/app.js`) draws only CS2,
  `ffmpeg`, and `Recorder` (HLAE installed) — or `Parser` instead of `Recorder` on Linux. There is
  no FragLight sidecar chip, no Gegenschlag chip, no OBS/Capture chip, no Replay3D/CS2-assets chip,
  no geometry/OCR/helper visibility. Settings has the HLAE/FFmpeg components card inside
  `Settings → Recording` and an `ffmpeg` row under `Output`; `recordingAssets` controls are
  duplicated across those rows. Parser health has its own top-bar pill/popover.
- **Resolved paths are spread across modules** with separate fallback chains (`hlaeDir`,
  `resolveFfmpegPath`, `resolveEnginePathInfo`, `resolveRecordingHelperInfo`, `Replay3d`,
  `gegenschlagEngine.resolveEnginePathInfo`, `geometry.ensureGeometry`). No common
  installed/outdated/incompatible state or shared provenance record exists.
- **Updater checks are auto-enabled by default.** `settings.updates.auto` defaults to `true`; the app
  checks `api.github.com/repos/k0valik/demo_lab/releases/latest` 15 s after launch and every 6 h, and
  auto-downloads the installer in the background (install still requires restart/quit). Dependency
  refreshes must not inherit this implicit behaviour.
- **Linux story is incomplete.** Linux has FFmpeg manifest targets but no Linux FragLight sidecar to
  install them; Linux dev falls back to system FFmpeg via PATH without version/hash pin checks.
  FragLight's workspace is Windows-only (`clipforge-core` imports `windows_sys`), Linux only runs
  pure sidecar library tests. OBS `33.0.3` official Linux artifacts are Ubuntu 26.04 `.deb` only (no
  official AppImage/tarball); validation used apt OBS 32.1.0. DemoLab updater is Windows-only.

## 3. Complete runtime dependency inventory

Full machine-readable detail: [`artifacts/runtime-dependencies/inventory.json`](artifacts/runtime-dependencies/inventory.json).
The tables below map every runtime component, prerequisite and relevant network surface.

### 3.1 Bundled / app-coupled artifacts

These ship inside the DemoLab release or are built from DemoLab/upstream-pinned sources. They never
self-update or runtime-download; a new DemoLab release carries any bump.

| Component | Pin / version / manifest | Acquisition & staging | Platforms | Size / SHA-256 / license | Features gated | Probe / resolution | Owner / UI / gaps |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **DemoLab app** (Electron main/preload/renderer/lib) | `package.json` `1.0.1`, `pnpm-lock.yaml` (exact deps: electron `44.9.1`, electron-builder `26.18.0`, pnpm `12.30.1`); release tag `v<version>` | GitHub Releases `k0valik/demo_lab`: `CS2-DemoLab-Setup-<v>.exe` + `SHA256SUMS` + `.intoto.jsonl`; updater `src/lib/updater.js` requires GitHub asset `sha256:` digest | win32-x64 NSIS (release); linux-x64 AppImage/`--dir` (local) | Installer size varies; OIDC attested; app code + notices | All | Updater `update:check/download/install`; top-bar update pill + Settings→Updates; auto check/download when `updates.auto` (default true); Linux updater disabled | DemoLab maintainer. Gap: no dependency manifest embedded yet; auto-update default; Linux no self-update. |
| **Demoparser NAPI** (`@laihoe/demoparser2`) | `vendor/demoparser2/SHA256SUMS` + `BASE_COMMIT` = `LaihoE/demoparser@857808f32a57e5d4b3ecc9e2ff3fa308cfdc3a17`; npm package `0.42.0` | Bundled in `files: vendor/demoparser2/**`; built in `.github/workflows/parser.yml` (win+linux, Rust `1.100.1`); staged into helper | win32-x64 `4,448,768 B` sha `fd33b675…`; linux-x64 `4,973,136 B` sha `3cdf19a5…`; MIT (`vendor/demoparser2/LICENSE`) | Parsing, matches, 2D replay, candidates, recording helper | `src/lib/parser.js` (vendored per platform/arch → npm fallback; `DEMOLAB_PARSER=npm`); `parserAdapter.js` build from `BASE_COMMIT`; `parseHealth` warnings + top-bar pill; no runtime SHA check | DemoLab maintainer. Gaps: runtime hash not checked; top bar hides Parser on Windows (shows Recorder instead); parser break needs app release (correct); no patch compatibility probe beyond parse health. |
| **FragLight recording sidecar** (`fraglight-engine`) | `vendor/fraglight/PIN.json`: `k0vaclanker/FragLight` commit `8de9990bfd3c14c33771028feb99509e2a8f7e96`, version `0.28.0`, protocol `1`, features `record, autoStart, pov-target, assets, effects.v2, camera.v2, hud.none`, Rust `1.100.1` | DemoLab release CI checks out pinned fork commit (`_fraglight`), builds `cargo build --release -p fraglight-engine`, stages `build/recording-engine/` → `resources/recording-engine/` with `manifest.json` (commit/version/size/sha256/pov hashes); `.github/workflows/recording-engine.yml` validates; main includes exported contract + release workflow scaffold (no release artifact consumed yet) | win32-x64 packaged; linux-x64 optional staging (full workspace Windows-only due `clipforge-core` windows imports) | Binary size recorded at staging; MIT (`vendor/fraglight/LICENSE`) | Highlight recording, camera/effects/HUD presets, asset manager | `resolveEnginePathInfo`: settings → env → resources → build/tools; hello gating for `effects.v2`/`camera.v2`/`hud.none`; no runtime hash/version check vs pin | FragLight repo owns source; DemoLab pins/stages. Gaps: no own release artifacts/tag consumed; no top-bar/Settings sidecar status; no integrity verification at runtime; Windows runtime deferred. |
| **Patched POV hook** (`AfxHookSource2.dll` + `LICENSE-HLAE.txt`, `README.md`, `clipforge-parts.patch`) | FragLight `assets/PINS.json` schema 2 `pov.sha256=3f4bbbef…`; version `hlae-v2.193.2-mirv_pov+clipforge-parts` | Staged from FragLight `res/pov` into `resources/recording-engine/pov/` by `scripts/recording-engine.js`; verified against FragLight pin at staging; sidecar checks hash at runtime and falls back `hud:"game"`→`full` with warning | win32-x64 | `5,622,784 B` sha `3f4bbbefcfb429608bf4fcaebd1e890a0ceb3833c202faf425078567db0f9a10`; MIT / HLAE | Recording `hud:"game"` | `assets.status` `pov` field + Settings Recording POV row; sidecar runtime hash check | FragLight owns artifact; bundled with sidecar. Gap: not individually listed in unified manifest; runtime validation pending. |
| **Recording helper** (Node `22.12.0` + `hud.cjs` + demoparser2 shim) | `vendor/node/PIN.json` (Node `22.12.0` win-x64); `vendor/recording-helper/PIN.json` (FragLight commit `8de9990b…`, `hudSha256=6061cf46…`, parser `0.42.0`); `vendor/demoparser2/SHA256SUMS` | `scripts/node-vendor.js` build-time downloads/verifies `https://nodejs.org/dist/v22.12.0/win-x64/node.exe` into gitignored `build/node/`; `scripts/recording-helper.js --stage/--verify/--ensure` stages `build/recording-helper/` → `resources/recording-helper/` with licenses + manifest; Linux optional staging uses `NODE_EXE`/`process.execPath`; optional for `hud:"match"`/`keys`, missing warns/falls back | win32-x64 packaged; linux-x64 optional dev | `node.exe` `82,818,704 B` sha `b3b117a0…`; `hud.cjs` sha `6061cf46…`; Node MIT (`vendor/node/LICENSE`), hud MIT, demoparser MIT; 3 license files in bundle | Optional `hud:"match"`, `keys` | `resolveRecordingHelperInfo`: settings → env → resources → build; existence checks only; `env:get.recordingHelper`; no Settings/top-bar row; no runtime hash check | DemoLab pins Node/hud/parser; FragLight owns `hud.cjs`. Gaps: 82 MB payload; Linux Node not pinned; `hud.cjs` hardcodes 64-tick/1:55; no runtime verification; visibility/gating limited to sidecar warning. |
| **3D replay viewer** (`dust-replay`) | `replay/Cargo.toml` + committed `replay/Cargo.lock` (Rust `1.100.1`; exact crate pins); version `0.1.0`; built by `.github/workflows/replay.yml` and `release.yml` | Packaged into `resources/replay/dust-replay(.exe)`; `scripts/dist.js` requires the binary; dev fallback `replay/target/release`; `replay3d.build()` can `cargo build --locked --release` from source (dev aid) | win32-x64, linux-x64 | Binary size in release; crates licenses in notices; project license | 3D replay/preview (Dust II only currently) | `Replay3d` resolves resources then dev build; `status()` maps `maps/platformSupported/supported/ready/buildable/building/running`; needs installed CS2 assets (`maps/de_dust2.vpk`, `pak01_dir.vpk`, HUD/radar/fonts/avatars) + GPU/display; no top-bar chip | DemoLab repo (first-party intended, unfrozen). Gaps: multi-map hardcoded Dust II; CS2 asset/GPU preflight not surfaced; dev cargo fallback may use network; no dependency status. |
| **2D radars / map metadata** | `src/renderer/radar/maps.json` (18 maps) + PNGs; regenerated by `scripts/extract-radars.js` (Source2Viewer-CLI + CS2 VPK) | Committed/bundled; offline regeneration (Windows CS2) | all | Committed asset sizes; extracted Valve assets (existing inherited approach) | 2D radar replay, Maps | Renderer direct; missing map shows text notice; no download | DemoLab maintainer. Gaps: map coverage vs group corpus unvalidated; no status entry needed. |
| **Local cached 3D map geometry** (`maps3d/<map>/map.bin`) | S3D2/S3D1 local format; `scripts/map-export` helper (maintainer-only, pinned `heatel 0.2.0`) + FragLight `scripts/slim-map.cjs` | Local manual export from CS2 VPKs; **never downloaded or bundled** (no Valve assets committed) | all (loader cross-platform; export depends on CS2 VPK) | 108–269 MB per validated map; no Valve assets in repo | Clip preview real-map blockout | `src/lib/clipPreviewMap.js` reads only `<userData>/maps3d`; missing/invalid falls back to synthetic blockout with localized notice; `scripts/check-clip-preview-map.js` | User/maintainer. Not a fetch dependency; optional local entry in dependency status only. |
| **Vendored recording-assets manifest + licenses** | `vendor/recording-assets/PIN.json` schema 1 + `README.md` + `LICENSE-HLAE.txt` + `LICENSE-FFMPEG.txt` | Bundled via `files: vendor/recording-assets/**` | n/a | Data files; licenses included | Drives HLAE/FFmpeg installs | `src/lib/recordingAssetPins.js` validates schema/origins/hashes/layout; `env:get.assetPins` summary | DemoLab maintainer; planned to become a slice of/validate against the unified manifest. |

### 3.2 Runtime-downloaded / externally resolved components

| Component | Current pin / location | Acquisition / staging path | Platforms | Size / SHA-256 / license | Features gated | Probe / resolution / UI | Owner / offline / gaps |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **HLAE** (`HLAE.exe` + `x64/AfxHookSource2.dll`) | `vendor/recording-assets/PIN.json` `hlae`: `v2.193.2`, `https://github.com/advancedfx/advancedfx/releases/download/v2.193.2/hlae_2_193_2.zip` | Explicit user Install/Update only (`assets.update` via FragLight sidecar) → managed `<userData>/hlae`; sidecar validates official origin, size/SHA before extract, required files, atomic swap/rollback, preserves `ffmpeg/bin` + `ffmpeg.ini`, writes `clipforge_version.txt`; refuses while recording/CS2 busy | win32-x64 only | `9,137,061 B` sha `44eec643c4abbe2965b17a0b5e0a9afce5cb77f437b1907a5dd359c021e0dd86`; MIT | Recording, Watch/Practice, live training/scenario | `assets.status` local-only; `assets.check` local-only vs manifest target (no network); Settings→Recording card installed vs pinned + Check/Install/Update + combined components action; recording preflight `HLAE_MISSING` modal one-click; top-bar `Recorder` dot only shows installed/missing (no version/update badge); managed path primary, dev env `DEMOLAB_HLAE_DIR` warned, `settings.hlae.path` ignored+warned | DemoLab pins/UI; sidecar mechanics. Offline: explicit error, no bundled fallback. Gaps: no onboarding prompt/update badge; no provenance/license panel; only HLAE/FFmpeg in this manager. |
| **FFmpeg** (FFmpeg-Builds) | `vendor/recording-assets/PIN.json` `ffmpeg`: version/commit `N-130505-g065ec55e1d`, release `autobuild-2026-12-21-12-44`, source tag URL, per-platform archive/url/size/sha/root/executable/files | Same sidecar flow → `<userData>/ffmpeg` (FFmpeg-Builds layout `bin/ffmpeg(.exe)` + DLLs + `LICENSE.txt`, `clipforge_version.txt`); not bundled or build-downloaded; Linux target exists in manifest but no Linux sidecar to install it (dev uses system) | win32-x64 + linux-x64 manifest; packaged runtime Windows only | win zip `92,959,975 B` sha `81085b0f…`; linux tar.xz `65,144,148 B` sha `097ae9eb…`; GPLv3 (`LICENSE-FFMPEG.txt`) | Highlight recording/finalization, clip export/size fit, thumbnails, montage, gallery/share thumbnails | `assets.status/check/update` as above; `ffmpeg.resolve`: `DEMOLAB_FFMPEG_PATH` dev override → `<userData>/ffmpeg/bin` → legacy flattened → dev `build/ffmpeg` → PATH (`where`, `C:\ffmpeg`, `/usr/bin`, `/usr/local/bin`); `pickEncoder` probes nvenc/amf/qsv/x264; top-bar `ffmpeg` dot shows encoder/Missing; Settings Output `ffmpeg` row shares asset control; `env:get` has path/encoder | DemoLab pins/UI; sidecar mechanics. Offline: `FFMPEG_MISSING` preflight modal one-click install. Gaps: Linux PATH fallback can silently use unpinned FFmpeg; no version check against pin at runtime; top bar lacks pinned/update state; no post-install hash check. |
| **Map geometry** (awpy-data `geometry.zip` + manifest) | Hardcoded `GEOMETRY_RELEASE` in `src/lib/geometry.js`: tag `2000955`, manifest/geometry URLs, `geometrySize=47446596`, `geometrySha256=d24bb0ec…`; not in vendor manifest | **Automatic on-demand** during analysis (`main.js geometryDir(map)` → `ensureGeometry`) into `<userData>/geometry`; downloads manifest then zip, verifies pinned size/SHA, unzips `.mesh` files + done marker; no prompt/opt-in | win32-x64, linux-x64 | `47,446,596 B` sha `d24bb0ec592bf188eaedbe8d6d370f034a0bf489b4648e3d4f597c5263659db1`; MIT/awpy-data | Optional line-of-sight/integrity/aim/community-baseline accuracy; optional `geometryPath` readability for camera planner | `loadGeometry` checks `<map>.mesh`; missing falls back to radar visibility with warnings; **no UI/dependency status** | DemoLab maintainer pin. Gaps: hidden auto network during analysis; duplicate hardcoded pin; not visible/consent/decline; 47 MB. Planned: optional `download` entry + explicit first-use consent + status. |
| **Gegenschlag live economy engine** (`gegenschlag-engine`) | Pinned for CI/contracts in `vendor/gegenschlag/PIN.json` at commit `02a9b5136f2c6a3f0dec79ae5854fe5079bb183d` (version `0.1.0`, protocol `0`, ruleset `cs2-2025.12`, 16 features incl. `enemy-economy`, `obs-capture`, slice5 `economy-foundation/forecast/observations/adaptive`; 27 methods/6 events; OBS/OCR pins; mirror incl. `slice5.jsonl` + contract snapshot) — **not yet in package `extraResources`/runtime delivery manifest**; main includes `contracts/demolab-contract.json`, `scripts/check_contracts.py`, Rust contract test and release workflow scaffold | Dev-only resolution: `DEMOLAB_GEGENSCHLAG_ENGINE` → `settings.gegenschlagEnginePath` → `resources/gegenschlag-engine/` → `build/`/`tools/` → sibling `../Gegenschlag/target/release|debug`; service lazily starts on Economy open/connect, keeps alive, crash restart/backoff, stops on quit; args `--stdio --data-dir <userData>/gegenschlag [--port --cs2-dir --csgo-dir]`; data dir stores `gsi.json` token, sessions raw payloads/events/overrides/capture; Gegenschlag has CI only (Ubuntu+Windows), no release workflow | win32-x64 + linux-x64 (CI builds both; Windows runtime not validated) | Binary size/hash not pinned; MIT | Live Economy tab/pop-out, GSI sessions, suggestions/overrides/replay; `obs-capture`/vision future | `gegenschlagService` status: phase/engineMissing/enginePath/source/hello/engineInfo; Economy page pill `Engine missing`/`Starting`/`Live`/`Waiting`/`Error`; **no top-bar chip, no install/update path, no version/protocol check vs DemoLab, no hash check** | Gegenschlag maintainer; DemoLab must pin/bundle. Gaps: no pin/staging/release/bundle; protocol 0 unstable; missing UI/status; data dir/token not in diagnostics UI. |
| **OBS Studio** (display capture) | Not pinned in DemoLab; Gegenschlag constants `EXPECTED_OBS_VERSION=33.0.3`, `EXPECTED_OBS_WEBSOCKET_VERSION=5.7.6` in `crates/gegenschlag-capture/src/config.rs`; official `obsproject/obs-studio` tag `33.0.3` commit `f2aa9ce`; obs-websocket submodule `e28f849` RPC v1 | Currently **user-installed/external**: engine `resolve_obs_executable` checks `capture.json` `obsExecutable` → env `GEGENSCHLAG_OBS_EXE` → Windows `Program Files`/`Program Files (x86)` `obs-studio/bin/64bit/obs64.exe` → `<dataDir>/obs/bin/64bit/obs64.exe`; Linux `<dataDir>/obs/bin/obs` → `/usr/local/bin/obs` → `/usr/bin/obs` → `PATH`; managed launch uses isolated config: Windows `--portable --multi --minimize-to-tray --disable-missing-files-check --disable-updater --websocket_port <p> --websocket_ipv4_only` with `<obsRoot>/config` (needs writable portable root — installed under Program Files fails `CAPTURE_OBS_CONFIG_FAILED`); Linux `XDG_CONFIG_HOME=<dataDir>/obs/config` with apt `obs` binary; display-capture kinds allowlist (`monitor_capture`, `xshm_input_v2`/legacy, macOS screen/pipewire), rejects game/window capture, best-effort HLAE preflight, auth required, loopback, no SaveSourceScreenshot | win32-x64 official installer/ZIP; linux-x64 official `33.0.3` only Ubuntu 26.04 `.deb` (no official AppImage/tarball); Linux validation used apt OBS 32.1.0 (33.0.3 blocked on host CPU) | No pinned download size/SHA yet; GPL-2.0-or-later; Windows ZIP ~? (official asset to vet); Linux `.deb` package | Economy `obs-capture` (future/engine-only; DemoLab IPC/UI does not expose `capture.*` yet) | Engine exposes capture status/OBS version; version mismatch warnings `OBS_VERSION_UNEXPECTED`/`OBS_WEBSOCKET_VERSION_UNEXPECTED`; DemoLab has no OBS dependency status/UI/top-bar chip | OBS upstream; Gegenschlag owns launch/config/safety; DemoLab should pin/consent/status. Gaps: manual portable-folder setup; no download/install/UI; Linux official artifact gap; capture runtime not wired in DemoLab; installed-Program-Files unsupported. |
| **PP-OCRv6 models + charsets** (small default / medium optional) | `k0vaclanker/Gegenschlag` `scripts/ocr/MODEL_PINS.json` (schema 1; not in DemoLab): `ocr-rs` fork commit `664a945953e46186b37203fa4902a20d60a32809` (Apache-2.0); small det `4,965,224 B` sha `2c6277ab…`, rec `10,646,760 B` sha `ed59cc29…`, charset `74,947 B` sha `b5f2bfe2…` (18,708 chars); medium det `31,078,716 B` sha `a174009e…`, rec `38,382,108 B` sha `11bbedb5…`, same charset; models pre-converted MNN committed in fork, source PaddlePaddle/PP-OCRv6_* HF repos | Validation-only: `scripts/ocr/validate-ocr.sh` sparse-fetches pinned `ocr-rs` fork into gitignored `prior-art/ocr-rs` and verifies files/hashes; `fetch-hf-models.sh` optional HF provenance; no runtime fetch/bundling/UI | Models Linux validation now; Windows future; model pack not a GitHub release asset yet | ~15.7 MB small / ~69.5 MB medium models; Apache-2.0 | Economy vision/OCR (future; `gegenschlag-core::vision` pure helpers + stub `DisabledVisionProvider`; `gegenschlag-vision` CLI consumes external OCR JSON, model-free) | No runtime probe/status; engine `vision.status` reports stub/false; no UI | Gegenschlag/ocr-rs maintainers; future DemoLab pin/UI. Gaps: no runtime packaging/fetch/consent/provenance; no Windows models; not published as pinned release asset; OCR pipeline not integrated (per user direction interfaces only now). |
| **MNN 3.6.1 runtime** | `MODEL_PINS.json` `mnn_prebuilt`: `zibo-chen/mnn-native-prebuilds` tag `mnn-3.6.1-d407447e-r1`, archive `mnn-3.6.1-d407447e-r1-linux-x86_64.tar.gz`, `4,552,825 B`, sha `f1cf3e50…`, static `libMNN.a`; crates `mnn-runtime`/`mnn-runtime-sys` `0.1.0` (exact sha256 pins); MNN source `alibaba/MNN@3.6.1` commit `d407447…`; Apache-2.0 + bundled third-party notices; Linux x86_64 gnu, glibc ≥ 2.39 | **Build-time only**: crate downloads/verifies prebuilt archive during probe build and statically links it; runtime local/offline; no MNN source build/cmake/bindgen/libclang | linux-x64 validation only; Windows future | `4.5 MB` archive build-time; static link in vision-enabled binary; see above | Future OCR/vision inference | No runtime resolution/status (statically linked) | Gegenschlag/ocr validation; upstream mnn-runtime-rs. Gaps: Windows prebuilt/MNN not pinned/validated; glibc floor; decide static link in shipped Gegenschlag vs runtime library. |
| **CS2 / Steam game files** (prerequisite) | User-installed via Steam; no pin; discovered via registry/VDF (Windows) or Steam roots (`~/.steam/steam`, `~/.steam/root`, `~/.local/share/Steam`, Flatpak, Snap), `DEMOLAB_STEAM_DIR`, `settings.cs2Dir`; needs `game/bin/win64/cs2.exe`, `game/csgo`, `game/csgo/steam.inf`, `replays/`, `maps/*.vpk`/`pak01_dir.vpk` (replay3d/theme art), HUD/radar/fonts/assets | User installs via Steam; DemoLab never downloads game files; demos from `replays/`, configured folders, Steam Community download | win32-x64 primary; linux-x64 path discovery validated | n/a; Valve license | Almost all features (analysis needs demos, recording needs CS2, replay3d needs map/asset VPKs, theme art, training) | `src/lib/steam.js` discovery; top bar CS2 dot Installed/Running/Not found; Settings→CS2 folder; `capabilities`; partial VPK check script `scripts/check-clip-preview-map-source.js` exists but not wired to status | User/Valve. Gaps: no CS2 patch/version compatibility indicator vs parser/HLAE; partial downloads/missing map VPK or `pak01_dir.vpk` not surfaced; no per-feature game-file readiness (replay3d assets, theme art). |
| **OS/runtime/hardware prerequisites** | Windows 10/11 x64 (release target), Linux x64 dev/validation; VC++ Redistributable x64 documented; GPU/OpenGL/Vulkan for `replay3d`; NVENC/AMF/QSV optional hardware encoders; interactive desktop/display for capture/replay windows; Linux ALSA/X11/Wayland libs | User/OS-provided; `ffmpeg.pickEncoder` probes hardware encoders; capabilities flags gate Windows-only features | win32-x64, linux-x64 | n/a | App, recording, replay3d, capture | Partial capability flags; no VC++/GPU/display diagnostic in dependency UI | User/OS. Gaps: no prerequisite diagnostics in dependency center; Linux runtime libs not probed. |
| **Dev toolchain** (not end-user runtime) | Node `22.12.0`, pnpm `12.30.1`, Rust `1.100.1`, electron `44.9.1`, electron-builder `26.18.0`, full-SHA-pinned Actions | Developer/CI only (`pnpm install`, `rustup`, `cargo`); `replay3d.build()` cargo fallback is a dev aid; release CI builds FragLight/replay from pinned checkouts | linux+windows dev/CI | n/a | Development/release | `pnpm check`/CI; not part of runtime manager | Developer/CI; keep out of user dependency center; document dev-only overrides. |

### 3.3 Current network surface relevant to dependency management

- **Dependency-related:**
  - `api.github.com/repos/k0valik/demo_lab/releases/latest` + installer download from GitHub release (app updater; auto when `updates.auto`).
  - `github.com/advancedfx/advancedfx/releases/download/...` (HLAE, only explicit `assets.update`).
  - `github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/...` (FFmpeg, only explicit `assets.update`).
  - `github.com/pnxenopoulos/awpy-data/releases/download/2000955/...` (geometry; **currently automatic on-demand** during analysis).
  - `nodejs.org/dist/v22.12.0/win-x64/node.exe` (build-time only, `scripts/node-vendor.js`).
  - GitHub clone of `k0vaclanker/FragLight` at pinned commit (build-time release/recording-engine CI only).
  - Planned: `k0vaclanker/FragLight` releases, `k0vaclanker/Gegenschlag` releases, `k0vaclanker/ocr-rs` releases, `obsproject/obs-studio` releases, `zibo-chen/mnn-native-prebuilds` (build-time).
- **Inherited non-dependency network (out of scope for the dependency manager; do not unify or trigger from it):** Steam Community/Store/CDN, Steam GC/`steam_api64.dll`, HLTV scraping, CSGO-API/prices.csgotrader.app/Skinport/CSFloat, catbox/qu.ax/is.gd/tinyurl gallery/share, Steam profile avatars (`<userData>/avatars` cached 7 days). Local loopback listeners: training GSI 3790, Gegenschlag GSI 3791, HLAE console 2121, OBS WebSocket.

### 3.4 Component detail notes and gaps

- **FragLight sidecar / POV hook:** the sidecar contract (`recording-engine.md`) is mature: protocol v1 handshake with feature gating, `assets.status/check/update`, static source test enforcing no network outside explicit asset module, busy guards, atomic installs. What is missing for the dependency model is not the sidecar mechanics; it is the **release artifact layer** (FragLight own tagged releases/attestations consumed/pinned by DemoLab), a **runtime integrity/version probe** for the sidecar binary + POV hook, and **visible dependency status/update UX**. Linux sidecar is pure-lib only; do not claim Linux recording support.
- **Recording helper:** the Node `22.12.0` pin is win32-only (`vendor/node/PIN.json` has no `linux` target) and `node.exe` is 82.8 MB; `scripts/recording-helper.js` uses `NODE_EXE`/`process.execPath` for Linux dev staging. `hud.cjs` hash must be bumped with each FragLight change; `hud.cjs` still hardcodes 64-tick and 1:55 round timer. Missing/invalid helper degrades `hud:"match"`/`keys` with warnings; POV recordings never require it. No runtime file hash verification and no UI status row today.
- **Demoparser:** app-coupled and rebuilt from pinned upstream commit; keep bundled. Duplicate binary exists inside the staged helper as a copy of `vendor/demoparser2`; both should be covered by the same manifest pin. Runtime hash verification is currently absent (only `pnpm check`/tests/CI).
- **Replay viewer:** first-party/unfrozen; packaged binary is built before installer, so no runtime download is needed today. Its real prerequisites are CS2 map/asset VPKs, GPU/display and (Linux) system libs; these are invisible in status today. `replay3d.build()` is a dev convenience and should not be an end-user dependency path.
- **Geometry:** the only **hidden network during normal app use**; must be converted to an explicit optional dependency with first-use consent or a user setting. Pin should move out of `geometry.js` into the unified manifest (single source of truth); keep local cache compatibility (`.mesh` + marker).
- **Gegenschlag:** currently a local sibling binary in dev; the validated smoke scripts (`scripts/smoke-gegenschlag.js`) let us test with a real Linux release binary. Needs a `vendor/gegenschlag/PIN.json`, own release workflow, staging/delivery, version/protocol/hello-feature compatibility probe, top-bar/Settings/Economy status and an install/update action. Protocol is `0` and intentionally malleable; pin the engine commit/tag and check `hello.features`/`protocol` compatibility.
- **OBS:** engine-side capture is implemented behind `hello.features` `obs-capture`, with security-positive constraints (display capture only; rejects game/window capture and HLAE markers; isolated config; loopback authenticated WebSocket; no `SaveSourceScreenshot`). DemoLab has not wired `capture.*`/OBS UI yet. For the dependency manager, target Windows is an official portable ZIP extracted into a writable managed folder (e.g. `<userData>/dependencies/obs`), passed via `GEGENSCHLAG_OBS_EXE` or `capture.configure`; Linux must remain external/distro package until a suitable official artifact is pinned, with clear `configure-external` status.
- **OCR/MNN:** interfaces/stubs only per user direction. Keep the validation tree canonical in Gegenschlag; do not duplicate in DemoLab. When vision goes live, model files/charsets should become pinned release assets under a SHA-256-pinned small/medium pack; MNN should stay statically linked in the shipping Gegenschlag build (or be explicitly pinned as runtime DLL/so per platform with license notices).
- **App updater:** keep `k0valik/demo_lab` only, mandatory GitHub asset `sha256:` digest, OIDC-attested installer. Do not let dependency updates piggyback on `updates.auto` auto-download; dependency installs always require explicit consent.
- **Inherited features:** the dependency manager must not touch Steam/inventory/HLTV/gallery/marketplace network calls. Node/npm/Rust lockfile/Dependabot/audit policies stay in `dependencies.md`.

## 4. Existing machinery, flows, scripts and UI

### 4.1 Pin files

| File | Holds | Validation / consumers |
| --- | --- | --- |
| `vendor/recording-assets/PIN.json` (schema 1) | Exact HLAE + FFmpeg release/url/size/sha256/platform layout/files | `src/lib/recordingAssetPins.js` (`validateManifest`, `targetForAsset`, `targetsForAsset`, `pinsSummary`); `recordingAssetBridge.js`; `env:get.assetPins`; `scripts/check-recording-assets.js`; tests `recording-asset-pins.test.js`, `check-recording-assets.test.js`, `ffmpeg-pin.test.js`, `hlae-pin.test.js` |
| `vendor/fraglight/PIN.json` | `k0vaclanker/FragLight` repo, commit `8de9990b…`, version `0.28.0`, license, crate/workspace/binary, protocol `1`, features, Rust `1.100.1`, build command, win32/linux targets | `scripts/recording-engine.js` (`verifyPin`, `verifyForkCheckout`, stage/verify); `scripts/recording-helper.js`; `tests/recording-engine-packaging.test.js`; `scripts/check-fraglight-contract.js` cross-repo contract check |
| `vendor/recording-helper/PIN.json` | FragLight repo/commit `8de9990b…`, `hud.cjs` source/license/SHA-256 `6061cf46…`, node pin path, parser package version/targets | `scripts/recording-helper.js` (`verifyHelperPin`, stage/verify); `tests/recording-helper.test.js`, `recording-engine-packaging.test.js` |
| `vendor/node/PIN.json` | Node `22.12.0`, license, source/SHASUMS URL, win32-x64 target URL/fileName/size `82818704`/sha256 `b3b117a0…` (no linux target) | `scripts/node-vendor.js` (`verifyPin`, `ensureNodeExe` at build time); `scripts/recording-helper.js`; tests |
| `vendor/demoparser2/SHA256SUMS` + `BASE_COMMIT` + `LICENSE` | LaihoE/demoparser commit `857808f…`; win/linux `.node` hashes; license | `src/lib/parserAdapter.js` (`parserBuild`); `tests/parser-pin.test.js`; `pnpm check`; parser build workflow |
| `src/lib/geometry.js` `GEOMETRY_RELEASE` | awpy-data tag `2000955`, manifest/geometry URLs, size `47446596`, sha `d24bb0ec…` | `tests/geometry.test.js`; `main.js geometryDir`; `ensureGeometry` |
| FragLight `assets/PINS.json` (schema 2) | Engine-owned `pov.sha256`, layout expectations (`hlae.requiredFiles`, `ffmpeg.requiredFiles/executables`) — no external version URLs | `scripts/recording-engine.js` staging verify; FragLight sidecar runtime POV check; `core/src/rec/asset_net.rs` allowlist |
| Gegenschlag `scripts/ocr/MODEL_PINS.json` + `gegenschlag-capture/src/config.rs` | OCR fork/models/MNN pins; `EXPECTED_OBS_VERSION=33.0.3`, `EXPECTED_OBS_WEBSOCKET_VERSION=5.7.6` | Gegenschlag validation scripts/engine; not in DemoLab |
| `replay/Cargo.lock` + `replay/Cargo.toml` + `replay/rust-toolchain.toml` | Exact Rust crate pins and toolchain `1.100.1` | Cargo CI (`replay.yml`) / release.yml build; Dependabot Cargo |

### 4.2 Scripts and workflows

| Script / workflow | Role |
| --- | --- |
| `scripts/recording-engine.js` | `--stage/--verify/--ensure` FragLight sidecar + `pov/` from pinned checkout into `build/recording-engine/` with `manifest.json` (commit/version/size/sha256, pov hashes, pinned SHA) and `LICENSE`; fails clearly when missing; no download |
| `scripts/recording-helper.js` | `--stage/--verify/--ensure` `build/recording-helper/` Node + `hud.cjs` + parser shim + licenses + `manifest.json`; verifies FragLight HEAD, `hud.cjs` hash, parser `SHA256SUMS`, Node pin; Linux optional with `NODE_EXE`/`process.execPath` |
| `scripts/node-vendor.js` + `scripts/pinned-download.js` | Build-time Node download/verify into gitignored `build/node/` cache; `downloadFile` temp `.part` + rename; no runtime use |
| `scripts/check-recording-assets.js` | Read-only maintainer helper: compares manifest pins with official HLAE/FFmpeg GitHub releases (fixtures `--hlae-json`/`--ffmpeg-json`, `--json`, `--help`), never edits pins/downloads assets; network only on explicit CLI run |
| `scripts/dist.js` | Requires built `replay/target/release/dust-replay(.exe)`, stages/ensures sidecar/helper, runs electron-builder; portable files `src/**`, `vendor/demoparser2/**`, `vendor/recording-assets/**`, notices, package.json; `extraResources` Windows: replay, recording-engine, recording-helper; Linux: recording-engine/helper optional dirs, replay |
| `scripts/release.js` | Checks clean/main sync/tag absent, tags `v<package.version>`, pushes tag; release workflow builds/attests/publishes |
| `.github/workflows/release.yml` | Tag/dispatch: validate tag/version, pnpm install/check/audit, read FragLight pin → checkout `_fraglight` → Rust `1.100.1` + cache → build/stage/verify sidecar + POV + helper + smoke, build replay, `pnpm run dist`, SHA256SUMS, OIDC attest installer, verify attestation, publish on `k0valik/demo_lab` (dry-run artifact otherwise); no HLAE/FFmpeg staging |
| `.github/workflows/recording-engine.yml` | Builds/verifies/stages pinned FragLight sidecar on Windows (hello/shutdown smoke, expects features incl. `assets`/effects/camera/hud), Ubuntu pure sidecar library + helper tests; artifact only, no release |
| `.github/workflows/parser.yml` | Builds demoparser N-API binaries on win+ubuntu from `BASE_COMMIT` (Rust 1.100.1), artifacts + hashes |
| `.github/workflows/replay.yml` | Linux+Windows fmt/clippy/test/release build for `replay/`, artifacts |
| `.github/workflows/ci.yml` | Linux+Windows `pnpm check`/audit baseline |
| FragLight `.github/workflows/ci.yml` | Ubuntu fmt/pure lib tests + helper script tests; Windows clippy/tests/release sidecar build/stdio smoke + artifact; **no release workflow** (also `pages.yml`) |
| Gegenschlag `.github/workflows/ci.yml` | Ubuntu+Windows fmt/clippy/test/capture tests/release build; **no release workflow** |

### 4.3 Runtime modules and data flow

- **Parser:** `src/lib/parser.js` chooses vendored `.node` (if exists, else npm package) → `parserAdapter.js` → workers/analysis; `parseHealth.js` collects failures/warnings → top-bar pill/popover (`renderer/parserHealth.js`).
- **Recording assets (HLAE/FFmpeg):** `src/main.js` creates `assetsBridge = createAssetBridge({...})` main-side only (legacy `assets:*`/`hlae:*` renderer IPC, preload methods and `src/renderer/recording-assets.js` were retired in phase 3; the unified Dependency Center drives the manager). `recordingAssetBridge.assertUpdateAllowed()` refuses while recording/CS2 running; `claimUpdateOwner()` claims `cs2Ownership` `assetUpdate` (throws if CS2 pids); main resolves `assetsDir`, `hlaeDir`, `ffmpegPath` and manifest target(s); `recordingAssets.runAssetStatus/Check/Update` spawns a short-lived `RecordingEngineClient` on the centrally resolved sidecar (`runtimePaths`), `hello` checks the `assets` feature, calls sidecar `assets.*`, forwards `assets.progress`/`assets.log` events to the dependency manager for normalized `dependencies:update` progress/log/error state; on update success `refreshFfmpeg()` re-resolves FFmpeg and re-picks encoder, refreshes status; `env:get` includes `assetPins`, `assets` cached status, `assetOverrideWarning`, `effectivePaths`, `hlae` dir/installed/version. All runtime path resolution (HLAE/FFmpeg/FragLight/helper/Gegenschlag/replay3d/parser/geometry/OBS) now goes through `src/lib/runtimePaths.js`; probes and consumers share it and developer/legacy overrides surface as visible warnings in probe state/UI/diagnostics.
- **Sidecar staging:** `scripts/recording-engine.js` stages `build/recording-engine/{fraglight-engine(.exe), LICENSE, manifest.json, pov/*}` from pinned checkout; `scripts/dist.js` packages via `extraResources`; `resolveEnginePathInfo` finds `resources/recording-engine/fraglight-engine(.exe)` or dev fallbacks (settings/env override first); `env:get` has no engine status field; settings has `recordingEnginePath`.
- **Recording helper:** `src/lib/recordingHelper.js` `resolveRecordingHelperInfo` delegates candidate ordering to `runtimePaths.helperCandidates` (env override → managed app-data → dev settings override (warned) → packaged resources → dev build) and validates node/hud/parser files; `main.js record:start` passes `node: { path, parserDir }` or logs missing helper fallback; `env:get.recordingHelper` exposes available/source/paths or error; no download/hash verification; settings `recordingHelperPath` stays a warned dev override.
- **FFmpeg:** `src/lib/ffmpeg.js` `resolve`/`resolveInfo` delegate to `runtimePaths` (warned env override → managed `<userData>/ffmpeg/bin` → legacy flattened managed → dev `build/ffmpeg` → system PATH/known locations; no packaged resources); `main.js` sets `ffmpegFound`, `encoderReady = ffmpeg.pickEncoder(settings.encoder)`; `env:get` exposes `ffmpeg` path, `encoder`; top bar `ffmpeg` chip; `FFMPEG_MISSING` errors route to the generic recording preflight, gallery/share/montage paths; `overrideWarning` for env/legacy settings.
- **HLAE:** `src/lib/hlae.js` only local layout/version/missing-file/process helpers (`HLAE.exe`, `x64/AfxHookSource2.dll`, `ffmpeg/ffmpeg.ini`, `changelog.xml` version, `tasklist` `cs2.exe` PIDs); `recordingAssets.resolveHlaeDir` delegates to `runtimePaths` (env override → managed userData/hlae → dev tools/build; managed folder returned as install target when missing); legacy `settings.hlae.path` ignored/warned.
- **Watch/Practice/training/scenario:** `hlaeSession.js` + `cs2Ownership.js` launch `HLAE.exe`/CS2 themselves (not sidecar) and gate on `hlae.missingFiles`/capabilities; they are another consumer of HLAE.
- **App updater:** `src/lib/updater.js` `Updater` fetches `api.github.com/repos/k0valik/demo_lab/releases/latest`, finds `CS2-DemoLab-Setup-*.exe`, requires `asset.digest` `sha256:…`, downloads to `<userData>/updates` with size+SHA verification, `install({relaunch})` spawns silent installer `/S --updated [--force-run]`; `main.js` schedules check 15 s after startup then every 6 h when `settings.updates.auto`, auto-downloads if `installed`; renderer `update-ui.js` shows top-bar `#updatePill` (available/downloading/ready) + confirmation modal + Settings `#updateCard` with `updates.auto` toggle.
- **Gegenschlag:** `src/lib/gegenschlagEngine.js` `GegenschlagEngineClient` NDJSON + `resolveEnginePathInfo` (env → settings → resources/gegenschlag-engine → dev build/tools → sibling repo release/debug); `src/lib/gegenschlagService.js` `createGegenschlagService`: lazy start, lifecycle/restart/stop, resolves `<userData>/gegenschlag`, builds args, `hello`, caches sanitized status/engine/GsiStatus/snapshot, forwards `economyLive:update`, `visionStatus` exists; `economyLiveIpc.js` whitelists IPC; `economyPopout.js` singleton always-on-top window; renderer `economy-live*.js` shows `Engine missing` with build/stage path instructions; `env:get` does not include Gegenschlag status; no capture/vision UI.
- **Replay3D:** `Replay3d` in `replay3d.js` resolves `resources/replay/dust-replay(.exe)` then `replay/target/release`; IPC `replay3d:status/open/build`; capabilities `replay3d: win32||linux`; renderer gates on capabilities; `replay3d.build()` optional dev cargo build.
- **Geometry:** analysis reads only the local `<userData>/geometry/<map>.mesh` cache via `runtimePaths.geometryDirFor` (integrity/aim/community-baseline/recording preview paths; never network); downloading/updating is the explicit optional manifest `builtin-download` action with first-use consent in `DependencyUI.showGeometryConsent`/`DependencyActions.geometryGate`, accepted legacy `manifest.json` or managed `.demolab-install.json` markers; `clipPreviewMap.js` unrelated local `maps3d` cache.
- **Top bar/status/top-level UI:** `index.html` has `.topbar` with `#status` div; `app.js renderStatus()` builds rows `CS2` (`cs2Dir` / `cs2Running`), `ffmpeg` (`ffmpegFound`, encoder), `Recorder` (`hlae.installed`/version) on Windows or `Parser` (`capabilities.parser`) on non-recording platforms; `refreshEnv()` calls `env:get` every 30 s (visible) plus focus/visibility triggers; `renderStatus` signature-gated. Separate `parserHealth` top-bar pill inserted before `.me-wrap`. `#updatePill` button before GitHub button. Responsive CSS: labels hidden ≤1650 px; status hidden ≤1410 px when update pill visible; topnav labels hidden ≤1220 px/hide `.brand-name` ≤1400; update pill collapses to icon ≤1535 px.
- **Preload/IPC:** `window.api` exposes `env`, `getSettings`/`setSettings`, `dependenciesState/Check/Update/SetPreference` + `onDependenciesUpdate`, `updateState/Check/Download/Install/Page/onUpdate`, `replay3d*`, parser health, economyLive*/capture/foundation APIs, etc. Legacy `assetsStatus/Check/Update`/`hlaeCheck/Update` renderer APIs were retired in phase 3. `main.js registerIpc()` handles all `handle(...)` channels with capability checks and input whitelisting.

## 5. Target architecture

### 5.1 Principles and ownership boundaries

| Concern | Owner |
| --- | --- |
| Unified manifest schema, validation, official origin allowlist, exact pins/composition, platform resolution | **DemoLab** (maintainer + release CI; pure `runtimeDependencyManifest.js`) |
| Consent/opt-in policy, first-run onboarding, post-app-update manifest diff prompt, per-item install/update actions, feature preflight gating, opt-out/declined optional state | **DemoLab** main manager + renderer dependency center |
| Local probes (files/version/hash/hello features/executable), install records, managed dirs, atomic install/rollback, temporary cleanup | **DemoLab** `dependencyProbe`/`dependencyStore`/`dependencyManager` (pure/injectable; no network in probes) |
| Download/verify/extract mechanics for pinned release assets | **Pluggable executors:** `fraglight-assets` (existing FragLight sidecar `assets.update` for HLAE/FFmpeg), `builtin-download` (one generic DemoLab Node downloader/verifier/installer for other release assets; safe extraction, no shell), `bundled-verify` (verify app-bundled file/hello), `external-probe` (OBS Linux/system, CS2 game files, OS prerequisites) |
| Sidecar binary/engine behavior, protocol/feature handshake, recording/engine-specific validation | **FragLight** and **Gegenschlag** repos; never self-update, never query upstream latest; they consume explicit paths/targets supplied by DemoLab |
| Component releases, tags, build artifacts, attestations, SHA256SUMS, release notes | **Component repos** (`k0vaclanker/FragLight`, `k0vaclanker/Gegenschlag`) CI/release workflows; OBS/FFmpeg/HLAE/awpy-data upstream releases vetted by maintainer |
| Maintainer upstream candidate checks and pin bumps | **DemoLab** maintainer scripts (read-only checks; never auto-bump) |
| Game files / Steam / OS / GPU / display / VC++ | **User/environment**; DemoLab only probes and guides (`prerequisite`), never downloads |
| App itself | **DemoLab** updater/release workflow (kept separate `app-updater` entry or app section; no dependency manifest download without consent) |

This resolves the "single generic manager vs sidecar-owned downloads" tension:

- **One DemoLab orchestrator owns all policy, manifest, consent, status, path resolution and UI** —
  including HLAE/FFmpeg, so there is exactly one dependency center and one release manifest.
- **Mechanics stay where they are strongest.** FragLight already implements HLAE/FFmpeg download,
  official-origin allowlist, size/SHA verification, safe extraction, layout validation, atomic swap
  with rollback, `busy`/recording guard, and `clipforge_version.txt` writes. Keep those behind a
  `fraglight-assets` executor rather than rewriting/duplicating them in Node (the sidecar also
  needs them at its managed layouts). New non-sidecar downloads (geometry, OBS portable ZIP,
  Gegenschlag/FragLight release assets if chosen `download`, OCR model packs) use one generic
  `builtin-download` executor with equivalent validation/atomicity; no arbitrary scripts/commands
  from the manifest.
- **Sidecars never manage policy or update themselves:** they receive exact target/paths from
  DemoLab; `record.start` and normal gameplay never download. FragLight `assets.check` remains
  local-only; `assets.update` remains explicit user action with supplied target.
- **No duplicated external pins:** the unified manifest is the single runtime source of truth.
  Component repo pins (`vendor/fraglight/PIN.json`, `vendor/gegenschlag/PIN.json`, `vendor/node/PIN.json`,
  `vendor/recording-assets/PIN.json`, etc.) are either folded into the unified manifest or validated
  slices composed into it at build time by a script/tests (transition: compose + drift tests first,
  then retire duplicate files; breaking changes allowed, no compat/migration layers).

### 5.2 Unified runtime-dependency manifest

Proposed location: `vendor/runtime-dependencies/PIN.json` (repo source of truth, exact pins only),
embedded in the packaged app (`files: vendor/runtime-dependencies/**`) and optionally attached to the
GitHub release as `runtime-dependencies.json` for transparency. A build script
`scripts/runtime-dependencies.js` will validate/compose/diff; release CI runs it before packaging.

Top-level shape (prototype: `src/lib/runtimeDependencyManifest.js`):

```jsonc
{
  "schema": 1,
  "release": { "name": "CS2 DemoLab", "version": "1.0.1" },
  "dependencies": [
    {
      "id": "hlae",
      "title": "HLAE",
      "kind": "asset", // app | parser | sidecar | helper | tool | runtime | model | asset | prerequisite
      "delivery": "download", // bundled | download | external | prerequisite
      "executor": "fraglight-assets", // bundled-verify | fraglight-assets | builtin-download | external-probe | app-updater
      "origin": "hlae", // allowlist key (required for download)
      "pin": { "version": "v2.193.2", "tag": "v2.193.2", "repository": "advancedfx/advancedfx" },
      "source": "https://github.com/advancedfx/advancedfx/releases/tag/v2.193.2",
      "license": "MIT",
      "licenseFiles": ["vendor/recording-assets/LICENSE-HLAE.txt"],
      "featureGates": ["recording.hlae"],
      "optional": false,
      "requires": [],
      "managedDir": "hlae",
      "targets": {
        "win32-x64": {
          "url": "https://github.com/advancedfx/advancedfx/releases/download/v2.193.2/hlae_2_193_2.zip",
          "size": 9137061,
          "sha256": "44eec643c4abbe2965b17a0b5e0a9afce5cb77f437b1907a5dd359c021e0dd86",
          "archive": "zip", // zip | tar.xz | tar.gz | file
          "files": ["HLAE.exe", "x64/AfxHookSource2.dll"],
          "executable": "HLAE.exe"
          // optional "root" for archive root folder
        }
      },
      "probe": { "type": "executable", "executable": "HLAE.exe", "requiredFiles": ["HLAE.exe", "x64/AfxHookSource2.dll"] }
    }
  ]
}
```

Field rules (validated by prototype; exact error semantics tested):

- `schema === 1`; `release.name` non-empty; `release.version` exact `x.y.z` semver-ish.
- Dependencies have unique `id` (`^[a-z0-9][a-z0-9._-]*$`), title, kind, delivery, executor, non-empty
  license, exact `pin.version` (no placeholders), optional `pin.commit` 40-char hex, `source` https
  without `releases/latest`, `featureGates`, optional `optional` boolean, optional `requires`
  referencing existing ids (no self), optional `managedDir` safe relative under userData.
- `targets` keyed by platform-arch (`win32-x64`, `linux-x64`, `darwin-arm64`, …). Each platform target
  may override `delivery`/`executor`/`probe` (e.g. OBS: `download` on `win32-x64`, `external` on
  `linux-x64`). Absent platform target = `unsupported` state.
- **Download targets** require known `origin` allowlist key, `pin.tag` (release tag/version
  directory), exact `pin.repository` matching the allowlist repository, `url` starting with
  `ORIGINS[origin].downloadPrefix + pin.tag + '/'` (https, no placeholders, no `releases/latest`),
  positive integer `size`, valid non-zero lowercase 64-hex `sha256`, `archive` in
  `zip|tar.xz|tar.gz|file`, and non-empty `files` list of safe relative paths. For archives:
  optional safe relative `root`, optional `executable` that must be in `files`. For `file`:
  required safe plain `fileName` (no path separators), `files` optional but must include
  `fileName`, `root`/`executable` forbidden. Executor must be `fraglight-assets` or
  `builtin-download`; entry-level download requires `managedDir`.
- **Bundled targets** require safe relative `path` inside app/resources, no `url`, optional positive
  `size` and valid `sha256`; executor `bundled-verify` or `app-updater`.
- **External / prerequisite targets** require executor `external-probe`, no download url/size/sha256;
  optional probe expectations (`expectVersion`, `expectProtocol`, `expectFeatures`, required files).
- **Probes** (`type`: `files|executable|hello|external|bundled|prerequisite`): safe relative
  `requiredFiles`, safe relative `executable`, non-empty string `expectFeatures`, non-negative
  integer `expectProtocol`, non-empty `expectVersion`. Probes never contain commands/shell strings.
- **Official origin allowlist** (`ORIGINS` in `runtimeDependencyManifest.js`): `hlae`
  (`advancedfx/advancedfx`), `ffmpeg` (`FFmpeg-Builds/FFmpeg-Builds`), `fraglight`
  (`k0vaclanker/FragLight`), `gegenschlag` (`k0vaclanker/Gegenschlag`), `obs`
  (`obsproject/obs-studio`), `node` (`nodejs/node`, `nodejs.org/dist/`), `awpy-data`
  (`pnxenopoulos/awpy-data`), `ocr-rs` (`k0vaclanker/ocr-rs`). Adding a new origin is a code change
  with review, not manifest-only.
- **Manifest diff** (`diffManifests(prev, next, platformKey?)`) reports `added`, `removed`, `changed`
  (with version/from/to and target differences), `unchanged`, `releaseChanged` for the post-app-update
  prompt and generated release notes.

Anticipated component mapping (final decisions in §10):

| Component | Delivery / executor | Notes |
| --- | --- | --- |
| DemoLab app | `app-updater` (or app section) | Existing updater; not downloaded by dependency manager |
| Demoparser NAPI | `bundled` / `bundled-verify` | App-coupled; win/linux hashes verified locally at startup |
| FragLight sidecar + POV hook | `bundled` now → `download` / `fraglight-assets` or `builtin-download` from FragLight release once release workflow exists (decision) | Manifest records tag/commit/asset/url/size/sha256, pov hash/layout, protocol/features |
| Recording helper | `bundled` now (option: `download` from nodejs.org pin + bundled `hud.cjs`) | Decision open; optional feature gate `hud:match`/`keys` |
| Replay viewer | `bundled` / `bundled-verify` | Built by DemoLab release; verify binary hash; CS2 assets/GPU are prerequisite |
| Radars 2D | `bundled` (or omitted) | Committed assets; no runtime download |
| HLAE | `download` / `fraglight-assets` | Existing mechanism; win32-x64 only; `<userData>/hlae` |
| FFmpeg | `download` / `fraglight-assets` (Windows); Linux decision: `download` via `builtin-download` or `external` dev | Existing mechanism; `<userData>/ffmpeg` |
| Geometry | `download` / `builtin-download`, optional | Explicit first-use consent; `<userData>/dependencies/geometry` or keep `<userData>/geometry` cache |
| Gegenschlag engine | `bundled` or `download` / `builtin-download` from our own release (decision) | Pin tag/commit/asset/sha; protocol/features probe; `<userData>/dependencies/gegenschlag-engine` or resources |
| OBS Studio | `download` / `builtin-download` on win32-x64; `external` / `external-probe` on linux-x64; optional | Official portable ZIP into managed folder; pass path to engine; Linux system package |
| OCR models small/medium | `download` / `builtin-download`, optional | Future vision runtime; model pack release asset with hashes/license |
| MNN 3.6.1 | Build-time static link (no runtime entry) or bundled entry if dynamic | Document per-platform build pin; no runtime download if statically linked |
| CS2/Steam game files, OS/GPU/display/VC++ | `prerequisite` / `external-probe` | Guidance only; never downloaded |

**Unifying pins without duplication:** phase 1 adds the unified manifest composed from the existing
sub-pins by a script, with a test asserting exact equality between each unified entry and its
sub-pin (and existing `recordingAssetPins` compatibility slice). Subsequent phases move each pin's
source into `vendor/runtime-dependencies/PIN.json` (scripts/tests/`recordingAssetPins` read slices
from it) and retire duplicate files. `vendor/fraglight/PIN.json` etc. can remain as thin derived views
or be deleted once all consumers read the unified manifest; no compatibility layer needed.

### 5.3 Dependency state model

Pure derivation: `deriveDependencyState({ manifest, id, platformKey, installed, probe, operation,
blockedReason, declined })` and `deriveAllStates({ manifest, platformKey, records, probes,
operations, blockedReason, declined })` → `{ platformKey, release, states, summary }`.
`summarizeDependencyStates(states)` supplies top-bar/panel counts.

Canonical states (prototype `STATES`):

| State | Meaning | Provenance | Action | `needsAction` |
| --- | --- | --- | --- | --- |
| `ready` | Installed/available and compatible with the pinned version/sha/features | `bundled`, `managed`, `external`, `prerequisite` | `null` | false |
| `missing` | Required/optional component not present (probe failed/not found; no install record) | `bundled` for missing bundled | `install` (download), `configure-external`, `resolve-prerequisite`, `reinstall-app` (bundled) | required: true; optional: false |
| `outdated` | Installed but version/sha differs from manifest target (includes downgrade when pinned older than installed; `downgrade: true`) | `managed`/`external` | `update` | true |
| `incompatible` | Present but unusable/wrong: corrupt/incomplete files, protocol/feature mismatch, sha mismatch, wrong external version, wrong bundled version/hash | `bundled`/`managed`/`external` | `update` (repair/force), `reinstall-app` (bundled), `configure-external` | true |
| `unsupported` | No target for this platform (e.g. HLAE/FragLight on Linux, POV hook on Linux) | null | `null` | false |
| `declined` | Optional download component user opted out of / skipped and not installed | null | `enable` | false |
| `blocked` | Underlying `missing`/`outdated`/`incompatible` cannot be acted on right now (`blockedReason`, e.g. recording active / CS2 running); `underlyingState` retains base; action marked `blocked: true` | as base | base action, blocked | as base |
| `updating` | Operation underway (`checking`, `downloading`, `verifying`, `extracting`, `installing`) with `underlyingState`, `operation.progress` 0..1, `operation.step` | as prior | `wait` | false |
| `error` | Last operation/probe failed (`error`, `underlyingState`); retry action derived | as prior | retry (`install`/`update`/`verify`) | true unless optional missing |
| `unknown` | Not probed yet, or presence evidenced without verifiable version/sha; action `check` or `verify` | null | `check`/`verify` | false |

Action types: `install`, `update` (includes repair via `force`/reason), `verify`, `check` (local
probe), `reinstall-app` (bundled artifact mismatch/missing → reinstall/repair DemoLab release),
`configure-external` (OBS Linux/system path), `resolve-prerequisite` (CS2/OS), `enable` (re-enable
declined optional), `wait`, `null`.

Summary fields (prototype): `counts` per state, `byId`, `required`, `optional`,
`attentionRequired` (required in `missing/outdated/incompatible/blocked/error`), `attentionOptional`
(optional in `outdated/incompatible/blocked/error`; optional `missing` does not nag), `attentionCount`,
`missingRequired`, `missingOptional`, `updatesAvailable` (action `update`), `installable` (action
`install`), `errors`, `blocked`, `updating`, `declined`, `unknown`, `unsupported`, and `overall` =
`updating` if any `updating`, else `attention` if `attentionCount > 0 || errors > 0`, else `ready`.

Operation normalization: progress clamped 0..1; error phase overrides base state to `error` while
keeping `underlyingState` and retry action. Probe semantics:
- `{ ok: true, version?, sha256?, protocol?, features?, path? }` ready/verified; `sha256`/version
  checks derive `outdated`/`incompatible`.
- `{ ok: false, missingFiles?, error?, incompatible?, reason? }` missing (or incompatible repair when
  an install record exists or `incompatible: true`).
- For download entries, presence without verifiable version/sha is `unknown` (`verify`), never
  false confidence.
- `declined` applies to missing optional downloads only; installed outdated optional items still
  surface updates.
- `blockedReason` can be a string or map keyed by id, applied only when base state needs action.

### 5.4 Proposed module layout and data flow

New focused modules (thin `main.js`/`app.js` wiring):

| Module | Responsibility |
| --- | --- |
| `src/lib/runtimeDependencyManifest.js` **(prototype committed)** | Pure loader/validator/origin allowlist/platform resolver/manifest diff; no network/mutation |
| `src/lib/runtimeDependencyState.js` **(prototype committed)** | Pure state/action/summary derivation; no network/mutation |
| `src/lib/dependencyProbe.js` (new) | Local-only probe registry per component: file existence/hash, executable `--version`/`hello` with bounded timeout, bundled manifest checks, CS2/Steam path discovery, OBS executable candidates/version, replay CS2 asset checks, Gegenschlag hello/protocol/features; injectable fs/spawn/clock for tests |
| `src/lib/dependencyStore.js` (new) | Managed roots + install records (`<userData>/dependencies/records.json`), version dirs/`current` pointer, temp staging dirs, atomic swap/rollback, file locks/cleanup, restrictive state writes; injectable fs |
| `src/lib/dependencyDownload.js` (new) | Generic `builtin-download`: allowlisted redirect-following fetch (injectable), exact size/SHA-256 streaming to `.part`, safe archive extraction (zip/tar.xz/tar.gz with entry/path/symlink/bomb checks) or single-file copy, required-files/executable layout validation, atomic install via `dependencyStore`; no execution before verify |
| `src/lib/dependencyExecutors.js` (new) | Executor registry: `fraglight-assets` delegates to existing `recordingAssets.runAssetUpdate`/`RecordingEngineClient.assetsUpdate` with target mapping; `builtin-download`; `bundled-verify`; `external-probe`; emits normalized progress/log/result events |
| `src/lib/dependencyManager.js` (new) | Main-process orchestrator: holds manifest/probes/records/operations/declined/onboarding state; local-only status discovery; `check` (re-probe), `update({ids, force})`/`updateAll` sequentially with progress events, busy guard via `cs2Ownership` `assetUpdate` + recording/CS2 PIDs, refresh paths/services after install (FFmpeg encoder re-pick, sidecar/recording engine caches, Gegenschlag restart if engine/obs path changed, replay/OBS), release-change detection (`lastSeenRelease` vs manifest), IPC event emission, cached state for `env:get`; never downloads on construction/startup |
| `src/lib/dependencyIpc.js` (new) | Thin IPC registration/whitelisting: `dependencies:state`, `dependencies:check`, `dependencies:update` (whitelist `{ids?, id?, force?}`), maybe `dependencies:setPreference` (`disabled`/`declined`, `onboarded`, `useExternalObsPath`), `dependencies:openFolder` (or existing shell), events `dependencies:update`; renderer never passes URLs/paths/targets |
| `src/renderer/dependencies.js` + `dependencies-ui.js` (new) | Shared dependency store/actions + top-bar chips/popover + Settings dependency center; progress/log/error/provenance rendering; EN/HU catalog; replaces `recording-assets.js` controls (or wraps it as the HLAE/FFmpeg detail rows) |
| Existing adapters | `recordingAssetPins.js` becomes unified-manifest slice/validator (or compatibility wrapper); `recordingAssetBridge.js` remains sidecar target/event adapter used by `dependencyExecutors`; `recordingEngine.js`/`recordingHelper.js`/`ffmpeg.js`/`hlae.js`/`replay3d.js`/`gegenschlagEngine.js`/`gegenschlagService.js` receive resolved managed paths from a shared resolver/probe and expose readiness; `geometry.js` loses its embedded pin/download and `main.js geometryDir` goes through the manager/consent flow; `main.js` wires manager next to `assetsBridge`/`gegenschlagService`/`updater`; `preload.js` adds `dependencies*` API; `app.js renderStatus` delegates to the dependency UI (status chips) with minimal seam |

Data flow:

```text
app start (main): load embedded manifest → local probes/records (no network) → deriveAllStates
  → cache state; emit to renderer when window ready; env:get includes dependency summary
renderer top bar: chips from summary (counts/attention) → click opens Dependency Center
user action (Install/Update/Repair/Enable): renderer → IPC whitelist → dependencyManager
  → assert not busy (cs2Ownership assetUpdate / recording / cs2 PIDs)
  → executor:
      fraglight-assets → recordingAssetBridge/recordingAssets → sidecar assets.update (exact manifest targets)
      builtin-download → downloadTemp → size/SHA verify → safe extract → layout validate → atomic swap
      bundled-verify → hash/hello verify only
      external-probe → configure/check external path only
  → progress/log events (dependencies:update) → renderer progress/log
  → success/error → refresh paths/services → re-probe → re-derive states → emit state
app release change (updater installs new version / manifest release differs from lastSeenRelease):
  → diffManifests(previous, new) + state summary → pending-change prompt (no download)
  → user selects/confirms → update flow
feature preflight: check states for required ids → modal listing missing/outdated with sizes;
  confirm → update flow → refresh paths → feature retries/continues
```

Managed layout & atomicity:

- Existing FragLight layout stays: `<userData>/hlae` and `<userData>/ffmpeg` (sidecar `assetsDir`).
- Generic downloads: `<userData>/dependencies/<id>/<version-or-pin-tag>/...` with
  `<userData>/dependencies/records.json` storing per-id `{version, tag, sha256, size, url, source,
  license, installedAt, manifestRelease, executor, path}`; optional `current` record pointer or
  deterministic version dir lookup. Temp staging under `<userData>/dependencies/.tmp/<id>-<random>/`;
  download `.part` verified before extraction; extract into temp dir; validate required files /
  executable bits; atomic rename version dir into place; keep previous version dir until record
  switch succeeds, remove old after success; failure preserves previous working install and removes
  temp; refuse symlink escapes/path traversal; never write outside managed root; no overwrite of
  developer env overrides.
- `bundled` entries verified by reading the file path in app resources (or packaged manifest) and
  comparing size/sha/hello; `app-updater` entry reports app version/update state from `Updater`.
- `external` entries: probe configured path (e.g. OBS managed `obsExecutable`/env/system candidates);
  optional "Use existing installation…" chooser writes a user-data setting path; never overwritten.
- `prerequisite` entries: Steam/CS2 path discovery, CS2 files/patch, GPU/display checks; no writes
  except existing settings (CS2 folder).

Resolution/override priority (per component, resolved in one place):

Implemented centrally in `src/lib/runtimePaths.js` (probes and consumers share it):

1. Explicit developer env override (`DEMOLAB_HLAE_DIR`, `DEMOLAB_FFMPEG_PATH`,
   `DEMOLAB_RECORDING_ENGINE`, `DEMOLAB_RECORDING_HELPER_DIR`, `DEMOLAB_GEGENSCHLAG_ENGINE`,
   `GEGENSCHLAG_OBS_EXE`, `DEMOLAB_PARSER=npm`) — honored, visibly warned in probe/state/UI/
   diagnostics, never silently shadowing a managed install. A missing file/env override falls back
   with the warning retained (HLAE env dir remains the install target; legacy settings warned).
2. Managed downloaded install (`<userData>/dependencies/<id>/...`, `<userData>/hlae`,
   `<userData>/ffmpeg`, `<userData>/geometry`).
3. Legacy developer settings overrides for dev-only paths (`settings.recordingEnginePath`,
   `settings.recordingHelperPath`, `settings.gegenschlagEnginePath`) — honored when present with a
   visible warning, below managed installs so they never silently shadow a managed update. Legacy
   saved path settings for managed downloads (`settings.hlae.path`, `settings.ffmpegPath`) remain
   ignored + warned only.
4. Bundled app resource (`resources/recording-engine`, `resources/recording-helper`,
   `resources/replay`, `resources/gegenschlag-engine`, `vendor/demoparser2`).
5. Dev fallbacks (`build/...`, `tools/...`, sibling repo for Gegenschlag, `replay/target/release`)
   when not packaged; labeled source `dev` (warning when a packaged resource was expected).
6. System/PATH fallback only for dev validation (FFmpeg Linux/Windows) and external prerequisites
   (OBS system install); surfaced with `external` provenance and warnings.

Normal users get no path override UI for download-managed components (only external prerequisites
like CS2 folder or external OBS "Use existing" re-check; explicit external path chooser remains a
future follow-up).

Offline / partial / custom / mismatch behavior:

- Offline: local probes/status and bundled components still work; `setting`/missing items show
  `missing`/`outdated` with install/update actions that fail with a clear offline error and retry;
  no background retries/network waits; optional declined items don't block features.
- Partial/corrupt download: `.part` removed; previous installation preserved; error recorded; retry
  action; no half-installed layout used.
- Version mismatch: installed != pinned → `outdated` (update available, explicit action); installed
  newer than pinned → `outdated` + `downgrade: true` (explicit "Install pinned vX" action, no silent
  downgrade); sidecar protocol/feature mismatch or external version mismatch → `incompatible` with
  reason and repair/configure action.
- Busy: updates refused while recording is active, CS2 is running (`hlae.cs2Pids()` + ownership),
  or another update is in progress; state `blocked` with reason; no partial update.
- App release without new manifest / same pins: no prompt; bundled components already match.
- Removed component from manifest: item no longer in state list; optional cleanup action/notice
  (do not delete automatically without a prompt).

### 5.5 Consent, provenance and network policy

- **Local-only by default:** startup, env polling, dependency center open, `check`, feature
  preflight, and probes perform no network calls. Only explicit `install`/`update`/`repair` actions
  trigger downloads; `check` only re-probes local files or calls sidecar `assets.check` (local-only).
- **Consent mechanics:** first-run onboarding and post-release manifest diff both present an explicit
  list with checkboxes (required items preselected, optional unchecked or clearly marked), source
  URLs/repos/tags, versions, sizes, licenses, total size, and a single confirm button (`Install
  selected` / `Update selected`). Per-item action buttons in the dependency center are also explicit
  consent. Cancel/skip leaves state `missing`/`declined`; optional items can be disabled/declined
  and re-enabled later. No automatic download on app update, launch, idle, HMR/refresh, or feature
  navigation.
- **Provenance shown in UI and stored in install records/log:** dependency id/title, pinned version/
  tag/commit, exact source/release URL, asset filename/size/SHA-256, license (link/file), feature
  gates/impact, pinned-by DemoLab release version, executor (sidecar-managed/bundled/external),
  install time/path, previous version for updates, error details. Sidecar-reported logs remain
  usable but are labeled/structured; no secrets (GSI token/OBS password never shown).
- **Network allowlist and redirects:** manifest target URL must be https under the official
  origin/tag prefix for its allowlist; no mirrors/`releases/latest`; generic downloader must follow
  redirects only from trusted GitHub release hosts to GitHub CDN hosts (final URL allowlist) and
  still verify exact size/SHA-256. No custom headers/credentials; fixed `User-Agent` style existing
  code. Maintainer candidate-check scripts are explicit CLI runs and read-only.
- **No telemetry/analytics; no hidden update checks for dependencies; no self-update in sidecars.**
  App self-update remains its existing separate flow (`k0valik/demo_lab`, mandatory digest); its
  default `updates.auto` can remain, but dependency downloads never happen as part of it.

## 6. UI/UX design

### 6.1 Top bar

Goal: show presence of every dependency/prerequisite in the top bar and keep a compact access point
to the dependency center, usable at 1920×1080, 1440×900 and 1100×680 (also with the update pill
visible). Current `.status` has a row per item (dot + label; labels hidden ≤1650 px; whole status
hidden ≤1410 px when update pill visible).

Proposed top-bar status model:

- Replace the 3-row `.status` with compact **dependency chips** driven by the unified summary:
  - `CS2` (prerequisite): green installed/running, gray not found/red missing, tooltip path/patch.
  - `Parser` (bundled demoparser + parse health): green vendored build ok, amber npm/dev fallback,
    red error; shown on Windows and Linux (currently hidden on Windows); parser health pill stays
    separate for affected-demo details.
  - `Rec` (recording group: FragLight sidecar + POV hook + HLAE + FFmpeg + optional helper):
    green when sidecar/HLAE/FFmpeg ready (helper optional indicator); amber outdated/optional helper
    missing; red missing required/error/blocked; click focuses recording group.
  - `Eco` (Gegenschlag engine + GSI status): green engine ready (tooltip GSI connected/restart
    needed), amber engine starting/GSI unconfigured, red engine missing/incompatible.
  - `OBS` / `Capture` (OBS Studio): green ready expected version, amber unexpected version/external
    not configured, red missing when capture feature is enabled/used; shown as optional/gray if
    feature disabled? Keep visible as a prerequisite chip per user request; red only when action
    needed? Define: missing optional external shows gray "optional" unless user enables capture,
    then amber/red with configure/install action.
  - `3D` (replay3d binary + CS2 map/GPU assets): green binary + CS2 assets present, amber CS2
    assets/GPU unverified or missing, red binary missing.
  - `Deps` button/badge for the full list + optional assets (geometry, OCR models, helper, radials):
    shows a count badge when `attentionCount > 0` (required missing/outdated/incompatible/error/blocked,
    optional update/incompatible/error) and progress spinner when `overall === 'updating'`. Could
    alternatively be individual tiny dots for Geometry/OCR; to satisfy "cram the rest of the
    dependencies and sidecars in there too", show individual chips where width permits (`CS2`,
    `Parser`, `Rec`, `Eco`, `OBS`, `3D`, `Deps`) and a `Deps` summary for the rest; at 1100 px,
    collapse to a single `Deps` chip with colored status dots + count badge (tooltip lists all).
- Clicking any chip opens the **Dependency Center popover** anchored under the top bar (pattern like
  `parserHealth` panel: outside click/Escape closes, `aria-haspopup="dialog"`, keyboard accessible)
  scrolled/focused to that group; clicking `Deps` opens the full list. `Deps` chip/button is always
  visible even at 1100 px and even with `#updatePill` visible; adjust/override the existing
  `@media (max-width: 1410px) { .topbar:has(.update-pill:not(.hidden)) .status { display: none } }`
  rule so dependency access is not hidden when an app update is available.
- Visual state semantics: green = ready/bundled/external/prerequisite; amber = outdated, missing
  optional, blocked-by-busy, unknown; blue/pulse = updating; red = missing required, incompatible,
  error; gray = unsupported/declined/not applicable. Dot + optional short label at wide widths; labels
  collapse first, dots+tooltips remain; no raw version strings in the top bar (details in popover).
- Keep existing update pill and parser health pill; make sure their space sharing does not hide
  dependency chips (e.g. compact chip padding, hide brand name first, keep `Deps` button; screenshot
  checks at all three widths with/without update pill and EN/HU long labels).

### 6.2 Dependency Center (popover + Settings)

One shared renderer component (`renderer/dependencies.js` + `dependencies-ui.js`) used by the
top-bar popover and a Settings `Dependencies` card (replacing the duplicated Recording/Output asset
controls or embedding them as the recording group). No second update path.

Layout/content:

- Header: overall status pill (`Dependencies ready`, `3 need attention`, `Updating…`), current
  DemoLab release (`DemoLab 1.0.1 — pinned components`), last local check time, buttons:
  `Check again (local)` (no network), `Install missing`, `Update all` (if updates), search/filter by
  group optional.
- Groups by feature area: `Demos & analysis` (demoparser, CS2, radars, geometry), `Recording`
  (FragLight sidecar, POV hook, HLAE, FFmpeg, recording helper), `Live economy` (Gegenschlag, OBS,
  OCR models), `3D & previews` (replay3d, CS2 map assets, maps3d cache note), `System` (OS/GPU/display/
  VC++/Steam notes).
- Row content: title + status pill (mapped state/provenance: `Ready`, `Bundled`, `Installed
  externally`, `Missing`, `Update available: X → Y`, `Incompatible: reason`, `Updating…`, `Blocked:
  reason`, `Not needed on this OS`, `Disabled`), installed vs pinned version, path/source label,
  size, license link (`license` + `licenseFiles` bundled/notices), feature impact/`featureGates`,
  provenance (bundled with DemoLab / managed by sidecar / downloaded from pinned release / external /
  prerequisite), action buttons (`Install`, `Update`, `Repair`, `Check`, `Use existing…` for
  external, `Enable` for declined, `Disable/Skip` for optional, `Retry` on error), progress bar +
  step + last log line while updating, inline error message. Expandable details: exact source URL/
  repo/tag/commit, SHA-256, pinned-by DemoLab release, install record time, required files/layout.
- Combined actions: `Install missing (N items, X MB)` / `Update all (X MB)` show a confirmation
  summary (per-item checkbox list, source URLs/licenses, total size) before starting; required items
  preselected, optional unchecked; no automatic start without confirm. Updates sequential or bounded
  (avoid contention), progress per item and overall; failures report per-item and keep successful
  ones; partial failures clearly surfaced; `busy`/recording/CS2 blocks with reason.
- External prerequisite rows: CS2 (`Installed/Running/Not found`, patch/steam.inf, required VPKs
  status, `Open Settings → CS2 folder` / path browse), OBS Linux (`System package detected vX`,
  `Use existing installation…` path chooser if needed; guidance for installing via distro/OBS
  official; never downloaded), GPU/display/VC++ diagnostics (passive checks with guidance).
- Optional items (geometry, OCR small/medium, helper, replay3d/OBS): show optional badge; allow
  `Don't install`/disable (persisted in `settings.dependencies.disabled`/declined), re-enable from
  the same row; feature UI explains why the feature is limited/disabled and offers install.
- Provenance/consent text: a short footer/permission line on download actions: "Downloads go only to
  DemoLab's managed app-data folder from the exact pinned release URLs shown above, are verified by
  SHA-256 before use, and are never started automatically." Show install log/copy diagnostics.

### 6.3 First-run onboarding and post-release update prompt

- **First run** (no `settings.dependencies.onboarded`/no manifest release seen): after the main window
  appears, show a non-blocking Dependencies panel or dismissible banner:
  - Bundled/required components show ready.
  - Downloadable missing components: required ones listed with sizes (HLAE/FFmpeg on Windows,
    Gegenschlag if download, etc.) and optional ones unchecked (OBS, geometry, OCR models, helper if
    optional); total size; `Install selected` and `Skip for now/Later`.
  - Confirm button downloads/verifies/installs with progress; features that need skipped items remain
    gated with one-click install prompts when opened. App is usable without installing optional items.
- **Post-app-update prompt:** when DemoLab starts with a new manifest release (store
  `settings.dependencies.lastSeenRelease`/manifest release id after showing/resolving), compute
  `diffManifests(previousManifest?, newManifest)` + current states:
  - Show dismissible top-bar pill (`Deps` badge / `Dependency updates`) and a Dependency Center
    summary: "DemoLab 1.2.0 updates pinned components" with rows:
    - `bundled` changes: "Included in DemoLab 1.2.0 — updated automatically (no download)" (verify
      hash/probe; report `incompatible` if app package drift).
    - `download` items installed with changed pin: `Update available: old → new (size, source)`,
      checkbox/action; not installed items: `New/Install required`.
    - added/removed entries; optional new items unchecked.
  - User selects and confirms `Update selected`; nothing downloads automatically. `Later` leaves badge
    until handled or `Don't remind for this release` (optional); disabled optional items remain
    disabled.
  - If a component is already `ready`/bundled at new pin (e.g. bundled sidecar updated with app),
    no download action is shown, only a transparent "Updated with DemoLab x.y.z" note.

### 6.4 Feature preflight and error flows

| Feature | Required dependencies | Optional/helper | Preflight/UX |
| --- | --- | --- | --- |
| Demo analysis / matches / 2D replay | demoparser (bundled), CS2 demo files | geometry (for line-of-sight accuracy), radars (bundled) | Parser status chip; missing geometry → explicit one-time consent prompt (`Download map geometry (47 MB)` / `Not now`), radar fallback continues |
| Highlight studio recording | FragLight sidecar, HLAE, FFmpeg, CS2 | recording helper (`hud:"match"`/`keys`), POV hook (`hud:"game"`), geometry (`cameraPlan` readability) | Existing `HLAE_MISSING`/`FFMPEG_MISSING` modals become generic dependency preflight listing sidecar/HLAE/FFmpeg (and missing POV/helper warnings) with `Install required (size)` / `Update required` then continue/retry; blocks update while CS2/recording active |
| Watch / Practice / training / scenario recording | HLAE, CS2 | — | HLAE missing error links to dependency center/preflight install |
| Live Economy | Gegenschlag engine, CS2 + GSI cfg (engine configure) | OBS (capture), OCR models (future vision) | Economy `Engine missing` card gets `Install/Update Gegenschlag` action; top-bar `Eco` chip; OBS/OCR rows in dependency center; GSI restart guidance remains |
| 3D replay / preview | replay binary, CS2 map/asset VPKs, GPU/display | maps3d local cache | `3D` chip/tooltip; missing binary `reinstall-app` guidance; missing CS2 assets/GPU prerequisite message with required paths; no download of Valve assets |
| Clip export / thumbnails / montage / gallery share | FFmpeg | — | `FFMPEG_MISSING` error links to one-click components/install |
| OCR/vision (future) | OCR model pack (small/medium), MNN linked runtime | — | Optional model download prompt in economy/vision card; `vision.status` stub until integrated |

Error flows: offline/network failure shows actionable error, keeps existing install; checksum/size
mismatch shows security-style error + retry, removes temp; corrupt layout/verify failure same; busy
shows "Close CS2 / wait for recording to finish"; unknown probe shows "Check again"; incompatible
sidecar shows protocol/feature details and update action; unsupported platform shows "Not available
on this OS" with no action.

### 6.5 Localization and accessibility

- New bilingual catalog group `dependencies` (EN/HU) for chips, groups, states, actions, consent
  summaries, errors, provenance/license labels; reuse existing `recordingAssets` keys where still
  applicable or migrate them; keep `{placeholder}` parity and add i18n catalog tests; English-first is
  acceptable per user decision but plan EN/HU parity for all new copy.
- Accessible buttons/labels/aria-expanded/aria-haspopup, keyboard Escape/outside-click for popover,
  focus ring, tooltips with status summary, no color-only meaning (dot + text label/pill), progress
  has text + bar, errors copyable.
- Layout tests/screenshot targets: 1920×1080, 1440×900, 1100×680, EN and HU, with and without
  update pill, popover open/closed, updating/error/declined states; verify no top-bar overlap/overflow
  and that the `Deps` chip remains reachable at 1100 px.

## 7. Release and update path

#| **Gegenschlag live economy engine** (`gegenschlag-engine`) | Pinned for CI/contracts in `vendor/gegenschlag/PIN.json` at commit `02a9b5136f2c6a3f0dec79ae5854fe5079bb183d` (version `0.1.0`, protocol `0`, ruleset `cs2-2025.12`, 16 features incl. `enemy-economy`, `obs-capture`, slice5 `economy-foundation/forecast/observations/adaptive`; 27 methods/6 events; OBS/OCR pins; mirror incl. `slice5.jsonl` + contract snapshot) — **not yet in package `extraResources`/runtime delivery manifest**; main includes `contracts/demolab-contract.json`, `scripts/check_contracts.py`, Rust contract test and release workflow scaffold | Dev-only resolution:

- Trigger `push` tags `v*` plus `workflow_dispatch` (build-only dry run); least-privilege permissions
  (`contents: write`, `id-token: write`, `attestations: write` only on release job).
- Windows job: pinned Rust `1.100.1`, `cargo build --release -p fraglight-engine`, run sidecar
  tests/smoke, stage `fraglight-engine.exe` + `LICENSE` + `pov/AfxHookSource2.dll` +
  `LICENSE-HLAE.txt` + `README.md`/`clipforge-parts.patch` + `manifest.json`/`SHA256SUMS` matching
  `vendor/fraglight/PIN.json`/`assets/PINS.json`, create attestation (`.intoto.jsonl`), publish
  GitHub Release on `k0vaclanker/FragLight` with asset e.g. `fraglight-engine-windows-x64.zip` (+
  checksums/attestation). Keep Ubuntu pure-lib/helper CI green.
- DemoLab pins the release tag + commit + asset URL/size/SHA-256 + POV hash/layout + protocol/features
  in the unified manifest. Whether the DemoLab installer still builds from source or consumes this
  release asset is an explicit decision (§10).

**Gegenschlag (`k0vaclanker/Gegenschlag`)** — add a release workflow (currently CI only):

- Trigger tag `v*` + `workflow_dispatch`; Ubuntu+Windows matrix build `cargo build --locked --release`;
  publish `gegenschlag-engine-windows-x64.zip` and `gegenschlag-engine-linux-x64.tar.gz` containing
  binary + `LICENSE` + `NOTICE`/third-party notices + version/features manifest, `SHA256SUMS`,
  attestation bundle; GitHub Release on `k0vaclanker/Gegenschlag`. Optionally later publish OCR
  model packs (`ppocrv6-small-models.zip` / medium) as release assets with SHA-256/license/provenance.
- DemoLab adds `vendor/gegenschlag/PIN.json` (or unified manifest entry) pinning tag/commit/asset/
  size/SHA per platform + expected protocol/features; adds staging/bundling or runtime-download
  delivery; contract tests (`scripts/sync-gegenschlag-protocol.js` mirror stays in sync).

**OBS Studio (official upstream):**

- Maintainer vets official `obsproject/obs-studio` release `33.0.3` (obs-websocket `5.7.6`), pins
  exact Windows x64 asset URL/size/SHA-256 (portable ZIP recommended for writable managed folder)
  and license/notices in unified manifest. Windows: generic downloader downloads/extracts to
  `<userData>/dependencies/obs` and DemoLab passes `GEGENSCHLAG_OBS_EXE` (or configures capture
  `obsExecutable` via `capture.configure` once DemoLab exposes capture IPC). Linux: `external` mode
  (system/distro package; official 33.0.3 has no AppImage/tarball; document Ubuntu `.deb`/distro
  requirements). Never bundle OBS in the DemoLab installer by default (large; independently updated);
  optional profile later.

**HLAE / FFmpeg (official upstream):** keep existing manifest pins and `scripts/check-recording-assets.js`
read-only maintainer checks; update unified manifest pin; sidecar executor continues to handle
download/verify/install. FFmpeg Linux decision in §10 (generic downloader vs external dev).

**Demoparser:** upstream commit pin + DemoLab `.github/workflows/parser.yml` build (win+linux) remains
the source; bundled `demoparser2.*.node` hashes recorded in unified manifest, verified locally at
startup. App release carries parser bumps.

**Node/recording helper:** `vendor/node/PIN.json`/unified entry pins official Node `22.12.0`
URL/size/SHA from nodejs.org (currently win32-x64 only; add linux-x64 if needed);
`vendor/recording-helper/PIN.json` pins FragLight commit + `hud.cjs` SHA-256; build-time staging via
`scripts/node-vendor.js`/`recording-helper.js`; optional move to runtime download on consent (§10)
to shrink the installer.

**Replay viewer:** built from `replay/` (exact `Cargo.lock`, Rust `1.100.1`) in DemoLab release/replay
CI; packaged `bundled` entry with binary size/SHA-256 recorded; no runtime download needed now (if
later moved to release asset, add `download` entry with local release URL/size/SHA).

**OCR/MNN (future vision):** keep canonical pin tree in Gegenschlag `scripts/ocr/MODEL_PINS.json`.
Before wiring inference: publish pinned model pack release assets (SHA-256/size/license) and pin
Windows MNN prebuilt (or statically link into the shipping Gegenschlag vision-enabled build);
DemoLab adds optional model entries (`small` default, `medium` optional) with explicit consent, status
and feature gating. No models bundled in DemoLab.

**Geometry:** move `GEOMETRY_RELEASE` into unified manifest `download` entry (awpy-data
`2000955`/url/size/sha256, optional); remove hardcoded auto-download from `geometry.js`/`main.js`.

### 7.2 DemoLab release manifest composition and CI

1. `scripts/runtime-dependencies.js` (implemented offline `--validate`/`--diff`, wired into
   `pnpm check`/CI/release; `--compose` remains planned) — validates `vendor/runtime-dependencies/PIN.json`
   against component pins/slices,
   enforces the same validator as `runtimeDependencyManifest.js`, checks no placeholders/latest/
   unofficial origins/unsafe layout, checks all `requires` ids exist, outputs release notes diff
   (`FragLight 0.28.0 → 0.29.0`, etc.).
2. Pre-commit / `pnpm run check` runs manifest validator + drift tests to existing sub-pins +
   prototype state tests.
3. `.github/workflows/release.yml`: after pinned builds/staging, validate unified manifest and ensure
   each bundled entry's staged binary size/SHA-256 matches the manifest (staging scripts write
   hashes; release composer/validator fills/checks them), then run `pnpm run dist`; optionally upload
   `runtime-dependencies.json` as a release companion artifact alongside `SHA256SUMS`/attestation;
   release notes include the manifest diff vs previous tag (from git/tag if available or generated
   notes section).
4. `package.json` embeds manifest (`files: vendor/runtime-dependencies/**`); app reads manifest from
   resources/app path; updater keeps GitHub digest verification.
5. No downloading/installing of HLAE/FFmpeg/OBS/OCR models at build time (existing constraint);
   only small app-coupled artifacts staged (`bundled` entries), plus optional build-time Node pin cache
   as today.

### 7.3 Maintainer bump workflow

1. **Detect:** run read-only maintainer checks (`node scripts/check-recording-assets.js` for
   HLAE/FFmpeg; proposed `node scripts/check-runtime-dependencies.js` for component releases/OBS/
   node/awpy/OCR candidates) and review upstream/component release notes. Nothing auto-bumps.
2. **Bump component repo:** merge/test on `k0vaclanker/FragLight` or `k0vaclanker/Gegenschlag`, tag
   `vX.Y.Z` so its release workflow publishes attested artifacts; for demoparser bump
   `BASE_COMMIT`/run `parser.yml` and update `SHA256SUMS`/`DATA_VERSION`; for OBS/HLAE/FFmpeg/node/
   awpy-data choose exact release URL/hash/size/license and record.
3. **Bump DemoLab manifest:** update the unified manifest entry (tag/commit/url/size/sha256/layout/
   license/protocol/features), plus sidecar contract expectations/`vendor/recording-helper` `hudSha256`
   when `hud.cjs` changes, POV hash/layout when POV changes, `parseHealth`/`DATA_VERSION` when
   demoparser extraction changes.
4. **Verify locally:** `node scripts/runtime-dependencies.js --validate`, `node scripts/test.js`,
   `node scripts/check-fraglight-contract.js`, optional real-demo/local Linux smoke
   (`scripts/smoke-gegenschlag.js`, `--dir` dist). No demos/caches committed.
5. **Release app:** bump `package.json` version, commit/push main, `pnpm run release` (tag push) or
   dispatch dry run; release workflow builds/attests/publishes installer + manifest companion; notes
   list dependency bumps.
6. **Friend flow:** app updater installs new release (existing); first launch with new manifest shows
   dependency changes and asks consent; user clicks Update/Install; manager downloads/verifies/installs
   pinned targets; features use them immediately. No manual paths/reinstall.

### 7.4 End-user dependency update sequence

1. App starts new version → manager loads embedded manifest, runs local probes/records (no network),
   compares manifest `release.version`/pins to stored `lastSeenRelease`/installed records.
2. `diffManifests` + `deriveAllStates` computes pending changes:
   - bundled changed: report active from new release (verify hashes; `incompatible` if mismatch).
   - download installed & pin changed: `outdated` update-available.
   - download not installed: `missing` (required highlighted; optional listed).
   - added/removed entries handled explicitly.
3. Top-bar `Deps` badge/panel summary appears. User opens Dependency Center or post-release prompt:
   selects/updates required/optional items (prechecked required; optional unchecked), sees source/
   version/size/license/SHA/pinned-by release, confirms `Install/Update selected`.
4. Manager checks busy (recording/CS2/other update), then for each item runs executor:
   `fraglight-assets` → sidecar `assets.update` with exact targets (progress/log forwarded);
   `builtin-download` → download `.part`, verify size/SHA-256, safe extract, validate layout, atomic
   install, record; `bundled-verify`/`external-probe` have no download. Progress/log/error events
   update UI; failures don't block other items (or stop-on-first for required? show per-item
   results).
5. After success, manager re-probes, re-resolves paths (FFmpeg encoder, sidecar path, helper,
   Gegenschlag restart with new engine/OBS path, replay/OBS, geometry cache), emits new state;
   feature preflight/queued recording uses new paths on next action. Previous version preserved on
   failure; temp cleaned.
6. Offline/partial/failure: error in row/dialog, retry; state remains missing/outdated/incompatible;
   optional skipped/declined items never block app launch.

### 7.5 Windows vs Linux

| Aspect | Windows (friend/release target) | Linux (dev/validation) |
| --- | --- | --- |
| App update | Existing NSIS updater + OIDC installer | Updater capability disabled; local builds (`pnpm start`, `dist --dir`/AppImage) only |
| Bundled components | FragLight sidecar + POV, helper Node, demoparser, replay binary, radars | demoparser, replays, radars; FragLight/helper optional dev staging; no Windows HLAE/POV |
| HLAE | Pinned download via sidecar (`fraglight-assets`), required for recording/watch/practice/training/scenario | `unsupported` (no action) |
| FFmpeg | Pinned download via sidecar; managed `<userData>/ffmpeg`; required for recording/clip export | Manifest target exists; current dev uses system FFmpeg; decide managed generic download vs external-only; never silently hide mismatch in packaged builds |
| FragLight recording | Bundled or pinned release asset; Windows runtime validation deferred | Pure sidecar library tests only; recording unsupported (capabilities) |
| Gegenschlag | Windows binary from release/staging; GSI/economy validated only Linux synthetic smoke so far; Windows runtime validation pending | Linux binary validated with smoke (`scripts/smoke-gegenschlag.js`); dev sibling build |
| OBS | Download official portable ZIP → managed folder (planned), pass executable to engine; display capture | External/system package (`external`), official 33.0.3 `.deb` Ubuntu 26.04 only; validated with apt OBS 32.1.0 X11; status/guidance |
| OCR/MNN | Future: Windows MNN prebuilt/static + model files | Linux validation-only (static MNN glibc ≥ 2.39); model files future runtime |
| CS2/Steam | Registry/VDF discovery; game files prerequisite | Steam roots/Flatpak/Snap + `DEMOLAB_STEAM_DIR`/`cs2Dir` discovery; game files prerequisite |
| Geometry | Optional download from awpy-data pinned release | Same; explicit consent |

## 8. Threat model, security and failure modes

### 8.1 Threats and mitigations

| Threat | Mitigation |
| --- | --- |
| Tampered/malicious manifest embedded in app | Manifest ships inside OIDC-attested DemoLab installer/release; maintainer code review; strict validator; runtime never accepts manifest URLs/paths from renderer; release CI validates manifest and staged hashes |
| Compromised/tampered upstream release asset | Exact version/URL/size/SHA-256 vetted by maintainer; official origin allowlist per component; GitHub release `sha256:` digest or maintainer-computed hash; release CI test; no `latest`; optional GitHub OIDC attestation verification for our own component releases |
| MITM / redirected download / mirror substitution | HTTPS only; URL must match allowlisted origin/tag prefix; redirects restricted to trusted GitHub release/CDN hosts; final bytes always verified exact size+SHA-256 before install/execute; reject mismatch and delete partial |
| Malicious archive (zip-slip, absolute paths, symlink escape, decompression bomb) | Safe extraction adapters reject `..`/absolute/empty/drive paths, symlinks/links, unexpected entry types; enforce archive/entry size caps and required-files list; extract into fresh temp dir under managed root; never overwrite outside managed root |
| Unverified executable execution | Verify size/SHA-256 before extraction/install; validate required files/executable bits/layout after extract; only then update record and allow spawn; sidecar hello/protocol/features checked; sidecar asset manager already validates allowlist/size/SHA/layout |
| Downgrade/replay/rollback attack | Manifest pins exact versions/hashes; install records store version/sha/source; mismatches surfaced as `outdated` (`downgrade` flag) and require explicit user action; no silent downgrade |
| Update while recording/CS2 running / corrupt active files | Busy guard via `cs2Ownership` `assetUpdate` + recording state + CS2 PIDs; temp staging + atomic rename; keep previous version/rollback; sidecar preserves HLAE `ffmpeg/bin`/`ffmpeg.ini`; failure preserves working install |
| Renderer compromise / IPC abuse | Sandboxed contextIsolation renderer, strict CSP; preload exposes narrow `dependencies*` API; main whitelists `{id, ids, force}` only; URLs/targets/paths resolved main-side from manifest; no arbitrary URL/path/command from renderer; no `shell` execution of downloaded files |
| Privilege/path escape/managed root pollution | Write only under `<userData>/hlae`, `<userData>/ffmpeg`, `<userData>/dependencies`; resolve/validate relative paths; reject symlink targets in managed root; state/records JSON atomic writes; restrictive permissions for state/secret files (GSI token/OBS password never in dependency logs/UI) |
| Hidden network / telemetry / secret exfiltration | Local probes only; downloads only explicit user action; fixed allowlisted origins; no telemetry; inherited network calls remain separate and untouched; logs exclude tokens/credentials; app updater separate |
| Sidecar self-update / duplicate update path | Sidecars never self-update or query upstream latest; manifest/version pins in DemoLab; sidecar `assets.update` only explicit with supplied target; generic manager replaces duplicated UI/update paths; sidecar static tests continue enforcing no network in record path |
| Supply-chain / CI compromise | Actions pinned by full SHA; least-privilege jobs; OIDC attestation; component release workflows scoped; Dependabot/audit/CodeQL/dependency-review retained; lockfiles committed; exact pins |
| License/noncompliance | Manifest license + licenseFiles; licenses staged/bundled (HLAE/FFmpeg/FragLight/Node/demoparser/OBS/OCR/MNN); `THIRD-PARTY-NOTICES.md` updated; provenance links in dependency center |
| Disk/resource exhaustion | Size caps before download (manifest size known), temp directory under same volume for atomic rename, cleanup `.part`/temp/old versions, refuse if insufficient space (future check), bounded concurrency |
| Privilege abuse via OBS/capture | Engine already enforces display-capture-only allowlist, rejects game/window capture and HLAE markers, requires WebSocket auth/loopback, no SaveSourceScreenshot, isolated config; dependency manager only launches/points engine at vetted OBS path |

### 8.2 Failure modes and behavior

| Failure | State/UX | Data safety |
| --- | --- | --- |
| Offline / DNS / HTTP error | `error` with message + retry; existing `ready` remains if installed; optional stays optional | No temp left; old install intact |
| Size/SHA mismatch or truncated download | `error` "checksum mismatch/incomplete"; retry action; security-style message | `.part`/temp removed; old install intact |
| Corrupt archive/invalid layout/missing required file | `error`/`incompatible` reason; retry/repair; no install switch | Temp removed; old install intact |
| Wrong version/protocol/feature mismatch (sidecar/OBS/bundled) | `incompatible` with reason; update/repair/configure action; feature preflight explains | No overwrite until successful update |
| Recording active / CS2 running / another update in progress | `blocked` with reason (`Close CS2…`/`Wait until recording finishes…`); action disabled/explained | No writes; busy guard claims/releases ownership |
| Disk full / permission denied / antivirus quarantine (HLAE) | `error` with OS error; retry/guidance ("antivirus may have removed/locked it"); `incompatible` if files missing after install | Cleanup temp; previous version preserved; no partial use |
| Crash/quit during download/install | On next start temp cleaned; installed record untouched; component remains missing/outdated until successful update | Atomic rename/record write order ensures no half-valid record |
| User skips/declines | `missing` (required continues showing attention/badge; optional `declined` if opted out); features gated with install prompt | No background retry; setting persisted |
| App updated before dependencies updated | Bundled entries active from app; download entries `outdated` with update prompt; app runs with existing older dependencies (unless incompatible) | No automatic download; user controls timing |
| Removed/renamed component | Removed silently from state; optional cleanup notice (manual confirmation) | No auto-delete of user data unless confirmed |
| Probe failure/unknown (permission, malformed output, timeout) | `unknown`/`error` with copyable diagnostics; check again; never false ready | Read-only probe; bounded timeout/kill child |
| External OBS wrong version/not found/Linux package only | `incompatible`/`missing` with `configure-external`; link guidance; capture disabled with explanation | No writes to system OBS; only managed config when engine launches |
| CS2 missing/partial download/old patch | `prerequisite` missing/unknown guidance; parser health pill for parse failures; replay3d reports asset errors | Never download game files |
| Declined optional geometry/OCR then feature used | Feature continues degraded/disabled with prompt to enable/install | No silent download |

## 9. Staged implementation plan

Each phase is small, verifiable, and keeps `main.js`/`app.js` thin. Do not wire broad UI/updater
changes before manifest/state are solid. CI/local tests use fixtures/fake transports; no real network
in tests. Effort estimates are indicative.

| Phase | Scope / commits | Verification | Effort / risk |
| --- | --- | --- | --- |
| **0 — Docs + prototype (this branch)** | `fork_docs/runtime-dependencies.md`, inventory JSON, `runtimeDependencyManifest.js`, `runtimeDependencyState.js`, tests/fixture; README/TODO pointers | `node --test tests/runtime-dependency-*.test.js`, `pnpm run check` | Done; low risk (unwired) |
| **1 — Unified manifest + validator/composer + release embedding** | Add `vendor/runtime-dependencies/PIN.json` composed from existing pins (HLAE/FFmpeg/parser/bundled sidecar+pov/helper/replay/geometry/OBS/Gegenschlag/OCR placeholders as appropriate); `scripts/runtime-dependencies.js --validate/--compose/--diff/--json`; drift tests vs existing sub-pins; embed in `package.json` `files`; release workflow runs validator, optionally uploads manifest companion + notes diff; update `dependency-maintenance`/`packaging-release` cross-links. No runtime behavior change. | `pnpm check`, fixture tests, release workflow static tests, manifest diff golden test; release dry-run later | Small–medium; low risk |
| **2 — Pure probe/store/downloader core** | `dependencyProbe.js` (local probes injectable), `dependencyStore.js` (records/temp/atomic/rollback), `dependencyDownload.js` (injected fetch/extractor; size/SHA/allowlisted redirect/safe extract), `fraglight-assets`/`bundled-verify`/`external-probe` executor seams, keep `recordingAssetBridge` adapter; tests with temp dirs/fake transport/fake sidecar; no network, no UI wiring | Unit tests for verification, tamper, path traversal, `.part` cleanup, rollback, busy, state transitions; existing tests green | Medium; low–medium risk (isolated) |
| **3 — Manager + IPC/preload + Dependency Center + top-bar chips (HLAE/FFmpeg migrated)** | `dependencyManager.js`/`dependencyIpc.js`; preload `dependencies*`; `renderer/dependencies.js`+`dependencies-ui.js`; top-bar status chips and popover; Settings Dependencies card replacing duplicated `recording-assets.js` controls (same sidecar behavior); EN/HU `dependencies` group; screenshot/test harness at 1920/1440/1100 EN+HU, with update pill; local-only startup refresh; env:get summary; legacy `hlae:check`/`hlae:update` delegate/removed | Existing recording-asset tests adapted; fake sidecar + fixture manifest tests; new state/renderer/ipc tests; screenshots reviewed; `pnpm run screenshots` / recording screenshot harness; no behavior regression for HLAE/FFmpeg install/update | Medium–large; medium risk (UI migration) — keep sidecar contract untouched |
| **4 — Remaining probes, onboarding, post-release diff prompt, preflight modals** | Probes for demoparser/replay/helper/Gegenschlag/OBS/CS2; show chips for Parser/Rec/Eco/OBS/3D/Deps; first-run onboarding panel; release-change prompt from `diffManifests`; generic preflight modal (replace HLAE/FFmpeg-specific wording); path resolution centralization for sidecar/helper/ffmpeg/replay/gegenschlag; busy guards across services; `env:get`/Economy page updates | Fixture/fake probe tests for all states; renderer tests/screenshots of onboarding + diff prompt + gating; real Linux `smoke-gegenschlag.js` unaffected; Windows validation checklist updated | Medium–large; medium risk |
| **5 — Geometry consent + optional opt-out** | Remove hardcoded `GEOMETRY_RELEASE`/auto-download from `geometry.js`/`main.js`; read unified manifest; first-use consent prompt (download/not now) or optional disabled setting; status/declined/offline fallback; update geometry tests | Unit tests for consent/declined/cache/offline; existing `geometry.test.js` adapted; no network in tests | Small–medium; medium risk (user-visible analysis flow change) — feature gating keeps radar fallback |
| **6 — Component releases + pin/stage Gegenschlag & OBS/FragLight release path** | Add FragLight release workflow + Gegenschlag release workflow (tags, binaries, manifests/SHA256SUMS/attestations); add `vendor/gegenschlag/PIN.json`/unified entries; stage/bundle or runtime-download Gegenschlag; OBS Windows official ZIP pin/download/install + pass path to Gegenschlag (`GEGENSCHLAG_OBS_EXE`/capture config), Linux `external` OBS; demoLab release CI verifies bundled hashes; Node helper decision implementation; FFmpeg Linux delivery decision | Contract tests (FragLight protocol/features, Gegenschlag protocol mirror), release workflow static tests, fixture download tests, Linux real-engine smoke with staged binary, OBS mock/preflight tests; no release/tag until asked | Large; medium–high risk (cross-repo + CI + engine env wiring) |
| **7 — OCR/MNN runtime integration (when vision lands)** | Publish pinned OCR model packs in Gegenschlag release; pin Windows MNN prebuilt/static build; add optional small/medium model entries to unified manifest; download/consent/status/provenance UI; link vision status/capture UI | Model hash/size validation tests, mock vision provider tests, OCR validation runbook remains in Gegenschlag; no inference pipeline built here | Medium (deferred; depends on vision engine work) |
| **8 — Hardening, cleanup, validation** | Remove duplicate pins/legacy resolution fallbacks/legacy HLAE IPC; update notices/docs/TODO; security review of generic downloader/redirects/extraction; manual Windows checklist (update/rollback/offline/tamper/busy/OBS/Gegenschlag/audio/geometry); Linux local full verification; `pnpm check`, contract scripts, screenshots | Full suite, static tests, manual Windows validation checklist; no hidden network audit (grep for new network calls, confirm only explicit actions) | Medium; final gate |

Suggested commit discipline per phase: one commit per focused module/test group; update docs in the
same commit; run `pnpm run format`/`oxlint`/`pnpm run check`; keep new modules under `src/lib/` and
`src/renderer/` with matching tests; no temp/download artifacts committed.

## 10. Open decisions needing user input

1. **FragLight / Gegenschlag delivery:** should they be **bundled in the DemoLab installer** (verified
   against manifest; simplest, works offline/immediately after install) or **downloaded on explicit
   consent from their own GitHub releases** (matches "everything else pulled/downloaded/resolved from
   pinned releases" more literally, smaller installer, but first-use requires network)? Recommended
   hybrid: keep app-coupled FragLight sidecar/POV and replay bundled for reliability, distribute
   Gegenschlag (and optionally FragLight) as pinned release downloads; revisit once their release
   workflows exist. Need explicit choice per component.
2. **OBS Studio delivery:** approve downloading the official OBS 33.0.3 Windows x64 **portable ZIP**
   into a managed writable folder and launching it for display capture (recommended), versus
   requiring the user to install OBS externally and only showing probe/configure guidance? Linux OBS
   will remain external/system (official 33.0.3 has no AppImage/tarball, Ubuntu 26.04 `.deb` only)
   unless we choose to support only Linux distro packages/dev validation.
3. **Recording helper Node.js size:** keep `node.exe` (`82.8 MB`) bundled in the installer, or make
   the helper an optional pinned download from `nodejs.org` on first use of `hud:"match"`/`keys`
   (smaller installer, explicit consent, needs Linux Node pin if desired)? Recommended: move to
   optional download after the generic downloader exists, or keep bundled if offline-first is
   preferred.
4. **OCR/MNN packaging when vision goes live:** publish model packs as pinned Gegenschlag release
   assets and download on consent (small default, medium optional), with MNN statically linked into a
   vision-enabled Gegenschlag build? Or bundle models with Gegenschlag? Also approve adding the
   Windows MNN prebuilt/static build pin and the ~15.7 MB/69.5 MB download sizes.
5. **Geometry download consent:** replace the current automatic on-demand download with an explicit
   first-use prompt in analysis (recommended, with radar fallback + "Not now"/"Don't ask again")
   versus a global "download optional assets automatically after one-time onboarding consent"
   setting? Should geometry remain optional default-off/on?
6. **Consent model details:** always confirm each dependency update batch after app update (recommended),
   or offer an explicit persistent setting "install dependency updates automatically when the app
   updates" that the user may opt into once? Also should required vs optional items be preselected as
   described?
7. **DemoLab app updater behavior:** keep existing `updates.auto` default-on background check/download
   for the app itself, or change it to explicit opt-in during onboarding too? The user asked for
   explicit consent for dependency refreshes; confirm whether app self-update should stay as is.
8. **Linux scope:** keep Linux as dev/validation only (no updater; FFmpeg via system/external or
   generic download; OBS external; FragLight recording unsupported) or invest in Linux release
   packaging/updates? Confirm whether Linux FFmpeg should be a managed `download` via the generic
   downloader for consistency with the manifest.
9. **Where the unified manifest lives / pin ownership:** approve making `vendor/runtime-dependencies/PIN.json`
   the single source of truth and retiring `vendor/recording-assets/PIN.json`,
   `vendor/fraglight/PIN.json`, `vendor/recording-helper/PIN.json`, `vendor/node/PIN.json`,
   `vendor/demoparser2/SHA256SUMS`/`BASE_COMMIT` as derived/thin slices (no backwards compatibility
   needed)? Or keep sub-pins as authoring sources composed by script indefinitely?
10. **FragLight/Gegenschlag release asset verification:** approve adding GitHub OIDC attestation
    (`.intoto.jsonl`) to their release workflows and whether DemoLab should verify attestations
    automatically in the generic downloader or only pin SHA-256 (attestation verification via `gh` is
    not available in-app without a token/CLI; likely maintainer/release-time + SHA-256 at runtime).
11. **External path overrides:** confirm normal-user path override UI remains absent for HLAE/FFmpeg/
    FragLight/Gegenschlag (managed only), with only "Use existing OBS installation" and CS2 folder
    browsing for external prerequisites; keep dev env overrides warned.
12. **Component release naming/versioning:** confirm release tag conventions (`vX.Y.Z`) and asset
    names for FragLight (`fraglight-engine-windows-x64.zip`) and Gegenschlag
    (`gegenschlag-engine-windows-x64.zip`, `gegenschlag-engine-linux-x64.tar.gz`) and whether to also
    publish companion `manifest.json`/`SHA256SUMS`/attestation; confirm whether DemoLab installer
    should still build FragLight from source or consume its release artifact.

## 11. References / prototype notes

- Prototype manifest module: `src/lib/runtimeDependencyManifest.js` — `validateManifest`,
  `assertManifest`, `loadManifest`, `resolvePlatform`, `resolveAll`,
  `diffManifests(previous, next, platformKey?)`, `ORIGINS`, `platformKey`, path/hash/url validators.
  Test fixture: `tests/fixtures/runtime-dependencies/manifest.json` (covers bundled parser/sidecar/
  POV/helper/replay, download HLAE/FFmpeg/geometry/OBS, per-platform OBS external override, Gegenschlag
  and OCR model download entries, prerequisite CS2). Tests: `tests/runtime-dependency-manifest.test.js`.
- Prototype state module: `src/lib/runtimeDependencyState.js` — `deriveDependencyState`,
  `deriveAllStates`, `summarizeDependencyStates`, `compatibilityProblems`, version helpers. Tests:
  `tests/runtime-dependency-state.test.js` cover all states, provenance, optional/declined, blocked,
  updating/error, unsupported, summary counts, cross-platform unsupported targets.
- Inventory: `fork_docs/artifacts/runtime-dependencies/inventory.json`.
- Key existing code/docs inspected: `src/lib/{recordingAssetPins,recordingAssetBridge,recordingAssets,recordingEngine,recordingHelper,recordingRun,ffmpeg,hlae,updater,gegenschlagEngine,gegenschlagService,economyLiveIpc,replay3d,geometry,parser,parserAdapter,capabilities,settings,avatars}.js`,
  `src/main.js` (`env:get`, assets/updater/gegenschlag wiring, record preflight), `src/preload.js`,
  `src/renderer/{app.js,recording-assets.js,update-ui.js,parserHealth.js,economy-live*.js,styles.css,index.html}`,
  `src/locales/en-hu.json`, `scripts/{recording-engine,recording-helper,node-vendor,check-recording-assets,pinned-download,dist,release}.js`,
  `.github/workflows/{release,recording-engine,parser,replay,ci}.yml`,
  FragLight `sidecar/src/assets.rs`, `core/src/rec/asset_net.rs`, `sidecar/README.md`, `assets/PINS.json`, `Cargo.toml`, `.github/workflows/ci.yml`,
  Gegenschlag `docs/obs-capture.md`, `scripts/ocr/MODEL_PINS.json`, `crates/gegenschlag-capture/src/{config,obs}.rs`,
  `crates/gegenschlag-engine/src/{engine,capture_runtime}.rs`, `Cargo.toml`, `.github/workflows/ci.yml`,
  and `fork_docs/{dependency-maintenance,packaging-release,recording-engine,economy-live-integration,ocr-inference-validation,linux-support,replay-and-maps,architecture,TODO}.md`.
