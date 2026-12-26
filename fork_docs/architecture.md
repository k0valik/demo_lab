# Architecture (current baseline + intended direction)

Upstream baseline `0e860b4`: Electron desktop app for CS2 demo analysis, highlight detection, clip recording and surrounding "my CS2" features. The fork stays a centralized app (Steam login/inventory/comparison/etc. remain) but active development focuses on local demo review + highlight discovery/recording for a friend group; recorded clips land in the local clip library with optional metadata export (no specific external editor required).

## Runtime shape (current)

```
Electron main process (src/main.js, ~0.8k-line composition root; IPC registrars in src/lib/*Ipc.js, demoService.js, appWindow.js, trainingService.js, finishKey.js, autoProcess.js, downloadsService.js; decomposition plan in monolith-decomposition-plan.md; M3/M5 complete, remaining optional composition-root/perf/Windows validation)
  ├─ preload (src/preload.js) — contextBridge `window.api`
  ├─ renderer (src/renderer/index.html + app.js shell/boot + page modules) — contextIsolation, no nodeIntegration, strict CSP
  ├─ worker threads (src/lib/parseWorker.js, sight.js, integrity.js) — demo parsing/analysis off the UI thread
  ├─ local child processes — ffmpeg, HLAE/CS2, cargo (inherited 3D viewer), tasklist/taskkill
  └─ network — GitHub (k0valik/demo_lab updater/releases), Steam, marketplaces, HLTV, catbox/qu.ax, awpy-data, CSGO-API (CS.Money/FACEIT removed)
```

Persistent data lives under `%APPDATA%\cs2-demolab` (override with `DEMOLAB_USERDATA`): `settings.json`, `match-stacks.json` (per-match saved highlight stacks), `demo-data/`, `avatars/`, `inventory/`, `training/`, `geometry/`, `maps3d/` (optional local clip-preview `map.bin` cache), `theme-art/`, `utility/`, `gallery.json`, `matches.json`, `updates/`, `dependencies/` (runtime-dependency install records/preferences/temp; managed component folders remain `hlae/`, `ffmpeg/` and future `dependencies/<id>`), `hlae/`, `steam-client.json`, `demolab.log`. Electron persistent partitions hold Steam Community/marketplace/HLTV cookies. Clips default to `Videos\CS2 Clips`.

## Main modules (grouped)

### Demo pipeline (core)

- `parser.js` — loads vendored `vendor/demoparser2/demoparser2.win32-x64-msvc.node` if present, else npm `@laihoe/demoparser2`; `DEMOLAB_PARSER=npm` forces npm. `BASE_COMMIT` is `857808f`; built in Windows CI (`parser.yml`).
- `parserAdapter.js` — thin first slice of the parser seam: normalized header/version fingerprint, parser identity, and forwarded core parser calls for `demo.js`/worker header reads; remaining lazy passes still call `parser.js` directly until migrated.
- `parseHealth.js` — silent/partial parse-breakage checks and main-process health-state aggregation; warnings/failures feed the top-bar parser health UI.
- `demo.js` — one parser pass into `core` (map, players manifest, rounds, kills) and `events` (damage, shots, flashes, grenades, bomb/defuse events, compact `bulletDamage` rows), plus a `health` result. `core.players` keeps SteamID64, display-name aliases, `userId`/`userIds` from `parseTicks(['user_id'])`; each round roster keeps that round's `userId` for reconnect-safe resolution.
- `playerIdentity.js` — shared player manifest/resolver mapping SteamID64 ↔ Steam account id ↔ demo `user_id` ↔ 1-based controller/spec slot (`user_id + 1`) ↔ name aliases; sanitized console-name fallback only when no numeric slot exists.
- `parseWorker.js` — worker entry: default parse plus `track`, `integrity`, `rounds`, `moves`, `snapshots`, `meta`, `drill`, `ticks`, `flights` modes. Default parse also stores `rounds`, `moves`, `meta` and raw `snapshots` extras when available.
- `store.js` — content-fingerprinted demo cache (`demo-data/<id>*.json|bin`), derived-value cache, names/failures/health. Raw facts and derived caches are separate; pass versions invalidate stale extras. `<id>.snapshots.json` holds raw player state at kill ticks for highlight candidates.
- `highlightCandidates.js`, `highlightRanking.js`, `highlightAnalysis.js`, `highlightSnapshots.js`, `matchStacks.js` — the permanent candidate/ranker path: raw candidate pool for all participants, read-time lane scoring/tags, candidate view/recording adapter, per-match saved stack selection and raw snapshot extraction. The legacy single-player `highlights.js` builder has been removed. `clipTiming.js` holds shared before/after padding rules (1.5–5 s, default 2/2 s), recomputes clip segments from raw action windows/round limits without invalidating candidate pools, and flags same-demo clips that would make the recorder seek backwards.
- `weaponNames.js` — shared weapon id → display name/isKnife helper used by analysis and profile/economy/deaths/heat modules.
- `communityBaseline.js` — pure/read-time local-corpus baseline (pooled geometry-backed local demos, robust percentiles/MAD, sample gates, provenance), per-player/match/weapon-context comparison, deterministic multi-signal review flags and additive candidate merging; persisted in `store.derived('community-baseline', …)` with a demo/aim signature. `aim.js` AIM_VERSION 3 adds raw per-engagement snap/aim-lock kinematics (`kin`). IPC `baseline:get`/`baseline:compare`/`baseline:match`; renderer `community-baseline.js` (Matches stats cards, Compare cards, review-flag badge/evidence/replay helpers). See [`community-baseline.md`](community-baseline.md).
- `stats.js`, `profile.js`, `weapons.js`, `economy.js`, `rounds.js`, `deaths.js`, `heat.js`, `utilityStats.js`, `killMoves.js`, `playerMeta.js`, `crosshair.js`, `aim.js`, `aimValidation.js`, `integrity.js`, `track.js`, `sight.js`, `geometry.js` — analysis and derived facts. `aim.js` stores raw shot/engagement facts (AIM_VERSION 3: actual velocity, target SteamID, gun-strict first hit/TTD, visibility provenance, per-engagement snap/aim-lock kinematics) and computes reaction/TTD/crosshair/counter-strafe/first-bullet/spray read-time; radar fallback never raises warnings and is excluded from pooled overview timing (`fork_docs/aim-metrics.md`). `stats.js` computes the read-time HLTV Rating 2.0 reconstruction (`rating2`/`impact2`, flashed.gg coefficients) and calibrated KAST/ADR/trade stats; see [`hltv-rating.md`](hltv-rating.md).
- `geometry.js` — local map collision mesh loader (AWMH) for line-of-sight checks; static geometry only (no smokes/doors/penetration); analysis never downloads, optional awpy-data pack is installed explicitly via the dependency manager/consent UI into `<userData>/geometry`. Validation: `scripts/validate-aim-demo.js` + `src/lib/aimValidation.js` (opt-in; 7/7 local demos geometry-backed, radar fallback checked separately).
- `replay3d.js` — launches/builds `replay/` Rust 3D viewer (`dust-replay.exe` on Windows, `dust-replay` on Linux); upstream `feat/3d-replay` viewer vendored, Linux/Snap + X11/Wayland supported, map-generic descriptor loading for 18 radar maps (local geometry/cache validation on dust2/inferno/cache/ancient/nuke; complete-install GPU validation deferred); `pnpm run replay:shots` headless Xvfb capture.

### Recording / clips (core for highlights)

- `hlae.js` — local HLAE file layout/version/missing-file and CS2 PID helpers only; HLAE/FFmpeg install/update is performed by the FragLight sidecar from vetted targets (`vendor/recording-assets/PIN.json`). Watch/Practice/scenario/training sessions live in `hlaeSession.js` (`-insecure`, localhost TCP console, kills CS2 on quit). Highlight recording no longer uses its session driver.
- `recordingEngine.js` / `recordingRun.js` — DemoLab side of the FragLight-fork recording sidecar (ADR-0020): builds the declarative `RecordingRequest` (jobs, player slot/name fallback, clip windows/kills, presets, paths/options), spawns `fraglight-engine` over newline-delimited JSON stdio, forwards progress/log events, maps terminal results/cancel, then finalizes rendered parts into `outputDir` (naming, target-MB/height/fps fit via `ffmpeg.encodeClip`, thumbnail, probe, library metadata including `candidateId`/`presetId`). The sidecar owns HLAE/CS2 launch, `mirv_cmd`/`mirv_streams`/camera config, POV targeting/locking, recording and ffmpeg effects; `src/lib/recorder.js` was removed. `recordingPresets.js` holds declarative built-in/custom look presets (`<userData>/camera-presets.json`). `demoRef.js` remains for Watch's `playdemo` path prep.
- `clipPreview.js`, `clipPreviewRender.js`, `clipPreviewMap.js`, `replayData.js` — local advisory clip-preview look-ahead: pure preview camera-pose/event timeline from cached replay track + recording job/anchors (`preview:plan` IPC, preview-only approximation), deterministic software-projected SVG 3D blockout frames (synthetic map fallback, optional local cached S3D2/S3D1 `map.bin` colored triangles, team proxies, tracers/kills/grenades, minimap/frustum); `clipPreviewMap.js` reads only `<userData>/maps3d/<map>/map.bin` with defensive validation/limits and localized fallback notices; no CS2/HLAE/recording launch, network or asset downloads. UI in `renderer/clip-preview.js`; local cache check `scripts/check-clip-preview-map.js`; manual export workflow in `fork_docs/clip-preview-map-export.md`.
- `ffmpeg.js`, `share.js` — ffmpeg wrappers, clip sizing, local export/re-encoding; resolution prefers sidecar-managed `<userData>/ffmpeg/bin` (dev/PATH fallback only; no packaged resources/ffmpeg, legacy path settings ignored with warning); inherited gallery/share paths remain.
- **Runtime dependencies (`runtimeDependencyManifest.js`, `runtimeDependencyState.js`, `runtimeDependencyProbe.js`, `runtimeDependencyStore.js`, `runtimeDependencyManager.js`, `runtimeDependencyIpc.js`, `runtimeDependencyDownload.js`, `runtimePaths.js`)** — unified embedded manifest (`vendor/runtime-dependencies/PIN.json`, 14 components) + local-only probes/records/state derivation + verified explicit `builtin-download` executor + centralized effective path resolution shared by probes/consumers. Manager created in `app.whenReady` with cached local state (no startup/background downloads/network), explicit `dependencies:check` local re-probe and `dependencies:update` (sidecar `fraglight-assets` for HLAE/FFmpeg, `builtin-download` for optional geometry; busy recording/CS2 guarded), onboarding/release-diff preferences, and warnings surfaced per component; `env:get.dependencies` exposes a compact summary and `env:get.effectivePaths` the resolved paths. Legacy renderer `recording-assets.js` and `assets:*`/`hlae:*` renderer IPC were retired in phase 3; sidecar asset events are ingested main-side into `dependencies:update`.
- `library.js` — clip/montage library JSON in the output folder.

### Ingestion / downloads (retained; CS.Money/FACEIT removal only)

- Main IPC handlers live in injectable registrars: `shellIpc.js` (`window:icon`/`dialog:*`/`shell:*`), `appIpc.js` (env/i18n/settings/inventory/storage/investments/avatars/updater), `downloadsIpc.js` (downloads/community/auto status), `demoIpc.js` (demos/analysis/queue/art/Replay3D/HLTV/baseline), `recordingIpc.js` (record/presets), `previewIpc.js` (`preview:plan`), `sessionIpc.js` (`demo:watch`/`practice:goto`), `trainingIpc.js` (training/scenario), `clipsIpc.js` (clips/share/gallery/montage/video size), `utilityIpc.js` (lineups/backup), and existing `economyLiveIpc.js`/`economyCaptureIpc.js`/`economyFoundationIpc.js`. `main.js` keeps the `handle` wrapper, boot/quit lifecycle, service construction and registrar wiring. `demoService.js` owns discovery/parsing/worker queues/candidate pools/startup warmup; `trainingService.js` owns training/scenario lifecycle, dirs/history/scenarios, angle/mesh caches and GSI; `finishKey.js` owns the F3 global shortcut; `autoProcess.js` owns new-match watchers/queue/notifications; `downloadsService.js` owns match checks/existing-demo matching/scheduled update+download timers; `appWindow.js` owns BrowserWindow + `DEMOLAB_*` dev aids.
- `demoService.js` local scanning: `demoFolders()` uses CS2's `replays` folder + `settings.demoFolders`; `scanDemos()` lists `.dem` files; `parseDemo()` parses each demo at most once via worker queue; `store.js` fingerprints by content.
- `matches.js` + `gcWorker.js` — Steam GC recent matches via `koffi` + CS2 `steam_api64.dll`; downloads `.dem` (+ `.info`) into CS2 replays folder; also Steam Community links. **Retained** inherited feature (local folder scanning is the friend workflow path; app-managed demo archive is out of scope).
- `community.js` — hidden BrowserWindow on persistent Steam partition; match history, market history, store purchase history; persists Steam cookies 60 days. **Retained**; remove only FACEIT/CS.Money capture paths.

- `steamClient.js` — optional Steam username/password/Guard login via `steam-session`; encrypted refresh token via Electron `safeStorage`; reads storage units via `steam-user` + `globaloffensive`; **retained** (real login/storage smoke test pending).
- `steam.js` — locates Steam/CS2 via registry + VDF files; reads current Steam user.

### Inventory / investments / marketplaces (retained; remove CS.Money only)

- `inventory.js`, `investments.js`, `itemNames.js`, `storeHistory.js`, `marketHistory.js`, `siteCapture.js`, `avatars.js`.
- Prices from prices.csgotrader.app / Skinport; Steam Market/inventory APIs; CSFloat/Skinport site capture. **Inventory/investments/marketplaces retained; CS.Money removed.**

### Training / utility / scenarios (retained inherited features; frozen)

- `training.js`, `botBrains.js`, `drills.js`, `drillStats.js`, `scenarios.js`, `utility.js`, `lineupImages.js`; main-process lifecycle/IPC in `trainingService.js`/`trainingIpc.js`/`finishKey.js`.
- Local GSI HTTP server on `127.0.0.1` with random token; writes CS2 `cfg/gamestate_integration_demolab.cfg` and `scripts/ai/demolab/*.kv3`; records training demos. **Retained; not active development.**

### UI / social / misc

- `gallery.js` + `docs/share/` — publishes highlights page (qu.ax/catbox, optional Steam identity/stats), short links via is.gd/TinyURL. **Retained inherited feature; not active iteration.**
- `themeArt.js` — extracts map/team/weapon art from CS2 VPK.
- `hltv.js` — scrapes hltv.org in a window for compare page. **Retained inherited feature.**
- `updater.js` — downloads the GitHub release installer from `k0valik/demo_lab`, requires the GitHub asset `sha256:` digest, verifies it, and runs the installer silently on quit/restart.
- `settings.js`, `outputPipes.js`, `lineupImages.js`, `share.js`.
- Renderer modules: `dependencies.js` + `dependencies-ui.js` + `dependencies-preflight.js` (Dependency Center model/actions, top-bar chips, popover, Settings → Dependencies card, shared localized feature preflight modal; `dependencies` EN/HU catalog group), foundation `ui-kit.js` (DOM builders/icons/scroll-preserving renderContent/toasts/modals/form controls/clipboard), `format.js` (locale date/number/duration formatting, map labels, stars, warning marks, relative time; `setFormatLanguage`), `state.js` (shared root state), `pages.js` (page registry); shell `app.js` (~167 lines: language/scale/boot/page dispatch), `navigation.js` (top-bar wiring + history), `topbar.js`, `themes.js`, `settings-ui.js`, `downloads-ui.js`, `demos-ui.js`, `player-search.js`, `match-detail.js`, `recording-ui.js`, `clips-ui.js`, `overview-stats.js`/`overview.js`, pre-app `map-art.js`/`radar-images.js`/`zoom-pan.js`, and page modules `heatmap.js`, `replay.js`/`replay-draw.js`, `match-stats.js`/`integrity-ui.js`, `maps-ui.js`, `highlights-match.js`, `utility-ui.js`. Existing feature modules stay: `profile.js`, `party.js`, `highlights.js`, `community-baseline.js`, `recording-director.js`, `clip-preview.js`, `insights.js`, `review.js`, `parserHealth.js`, `inventory.js`, `investments.js`, `training.js`, `scenarios.js`, `gallery.js`, `overview-modules.js`/`overview-customize.js`/`overview-layout.js`, `scene.js`, `weapons.js`, `update-ui.js`, `economy-*.js`, `editor-handoff.js`, `perf.js` (opt-in renderer perf recorder, enabled by `DEMOLAB_PERF=1`). Main has matching opt-in `src/lib/perfLog.js`; `scripts/perf-bench.js` drives reproducible CDP measurements (see [`runtime-performance.md`](runtime-performance.md)).

## Intended analysis/review pipeline

See [`highlight-pipeline.md`](highlight-pipeline.md), [`review-workflow.md`](review-workflow.md) and ADR-0010–0014.

```
.dem files (CS2 replays folder + configured folders, archive)
  → parse once (worker) → raw facts in demo-data/
  → derived signals (moves/aim/integrity/rounds/deaths/etc., recomputable)
  → moment candidates + sequence candidates + clip suggestions
  → review queue (existing Electron UI, manual approval, 2D replay/timestamps)
  → recording jobs (segments + metadata) → HLAE/CS2 + ffmpeg → clip library
  → local manifest for DaVinci Resolve
```

Key implications:

- Keep `store.js`/`parseWorker.js`; add candidate/scoring layer rather than rewrite parsing/storage.
- Candidate/ranker path is the app's canonical highlight path: shared `highlightAnalysis.js` builds one candidate pool per demo from cached raw facts and ranks per selected stack; `highlights:queue`/`stacks:set` expose the team-wide queue and per-match saved stacks (default single-player fallback); `analysis()` and the match page use candidate views; recording/clips use candidate IDs.
- Per-match stack selection is the tracking mechanism for now (no separate global roster UI): local `match-stacks.json` keyed by demo id; Party size's `renderer/party.js` heuristic is reused as a one-click suggested stack. Configurable scoring/weights, feedback and optional clip manifest remain open (ADR-0016).
- Keep the standard 2D radar replay (`src/renderer/radar/maps.json` 18 entries + `scripts/extract-radars.js`); the map-generic 3D viewer (`replay/src/map.rs` descriptors mirroring those maps) is vendored/revived for Windows+Linux, with textured/GPU validation for other maps still to complete.
- Recording stays Windows-specific; parsing/analysis should stay headless-friendly for Linux dev/testing.

## Build / release / tests

- `scripts/dist.js` — electron-builder Windows/Linux package; requires the built `replay/target/release/dust-replay(.exe)`; stages/ensures the pinned FragLight sidecar and recording helper and packages `vendor/recording-assets/**` (manifest/licenses). HLAE/FFmpeg are not bundled or downloaded at build time; they are runtime-installed by the sidecar on explicit user action into managed `<userData>` folders. `scripts/check-recording-assets.js` is a read-only maintainer pin check.
- `scripts/release.js` — creates and pushes tag `v<version>`; `.github/workflows/release.yml` builds the installer on `windows-latest`, attests it with GitHub OIDC, and publishes the GitHub Release on `k0valik/demo_lab` (first release `v1.0.0` published 2026-12-22).
- Tooling baseline: pnpm lockfile (7-day release-age policy), Dependabot, oxlint/oxfmt, lint-staged pre-commit hook, GitHub Actions CI (Ubuntu + Windows), CodeQL, Dependency Review. See [`tooling.md`](tooling.md).
- `scripts/extract-radars.js` — regenerates radar images/metadata from CS2 VPK via Source2Viewer-CLI.
- `scripts/audit-radars.js` — read-only radar map/asset/demo-coverage audit (see `replay-and-maps.md`).
- `scripts/audit-parser-contract.js` — read-only parser event/property contract audit (fixture + pinned source + optional real demos; see `demoparser.md`).
- `scripts/validate-local-corpus.js` — opt-in 12-demo corpus regression harness with sanitized reports and shared cache (see `ci-validation.md`).
- `Start DemoLab.bat` — dev launcher; installs pnpm deps/Electron if missing.
- `tests/` — `node:test` suite (`node scripts/test.js`; latest local counts in `TODO.md`/plan log); source-slice tests for moved code were migrated to module contracts/vm loaders; run with `pnpm test`.
- `replay/` — standalone Rust viewer (`eframe`/`glow`/`awpy`/`heatel`/`rodio`/`egui_extras`) vendored from upstream `origin/feat/linux-3d-replay`; separate `Start 3D Replay.bat` / Linux `dust-replay`; **unfrozen/first-party intended work** (not inherited/frozen) and primitive base for first-party 3D preview integration; map-generic descriptors (`src/map.rs`) for 18 radar maps with demo-header/`--map` resolution, per-map lightmaps/skybox/radar/cache, `--check-map`/`--list-maps` geometry validation, headless screenshots via `pnpm run replay:shots`; Linux/Windows Cargo CI (`.github/workflows/replay.yml`), packaging (`resources/replay/`), and launcher seams (`replay3d.js`) in place; preview integration seams documented in `replay-and-maps.md`.

## Network surface

Current upstream endpoints include Steam/Steam Community/store, CSFloat/Skinport, qu.ax/catbox/is.gd/tinyurl, GitHub API/raw/GitHub Pages (plus explicit sidecar HLAE/FFmpeg target downloads from `advancedfx/advancedfx`/`FFmpeg-Builds/FFmpeg-Builds` only on user Install/Update), HLTV, prices.csgotrader.app, api.skinport.com, awpy-data releases, ByMykel CSGO-API, Steam CDN, local `127.0.0.1` GSI/HLAE console. (CS.Money/FACEIT removed.)

Runtime dependency probes/status/UI add no network calls: local probes read files/records/cached sidecar status and use bounded local hello/version checks only; explicit verified downloads remain limited to the FragLight sidecar `assets.update` flow (HLAE/FFmpeg).

Intended fork direction: keep retained inherited features/endpoints; remove CS.Money and FACEIT endpoints; disable/repoint upstream updater; add explicit/cached awpy-data geometry download hardening (pin/hash TODO); no hidden calls or uploads.
