# Architecture (current baseline)

Upstream baseline `0e860b4`: Electron desktop app for CS2 demo analysis, highlight detection, clip recording and a lot of surrounding features. The fork will shrink this around demo review + highlights.

## Runtime shape

```
Electron main process (src/main.js, ~2.4k lines)
  ├─ preload (src/preload.js) — contextBridge `window.api`
  ├─ renderer (src/renderer/index.html + app.js + page modules) — contextIsolation, no nodeIntegration, strict CSP
  ├─ worker threads (src/lib/parseWorker.js, sight.js) — demo parsing/analysis off the UI thread
  ├─ local child processes — ffmpeg, HLAE/CS2, cargo (3D viewer), PowerShell (HLAE zip), tasklist/taskkill
  └─ network — GitHub, Steam, FACEIT, marketplaces, HLTV, catbox/qu.ax, awpy-data, CSGO-API
```

Persistent data lives under `%APPDATA%\cs2-demolab` (override with `DEMOLAB_USERDATA`): `settings.json`, `demo-data/`, `avatars/`, `inventory/`, `training/`, `geometry/`, `theme-art/`, `utility/`, `gallery.json`, `matches.json`, `updates/`, `hlae/`, `steam-client.json`, `demolab.log`. Electron persistent partitions hold Steam Community/FACEIT/marketplace/HLTV cookies. Clips default to `Videos\CS2 Clips`.

## Main modules (grouped)

### Demo pipeline (core)

- `parser.js` — loads vendored `vendor/demoparser2/demoparser2.win32-x64-msvc.node` if present, else npm `@laihoe/demoparser2`; `DEMOLAB_PARSER=npm` forces npm.
- `demo.js` — one parser pass into `core` (map, players, rounds, kills) and `events` (damage, shots, flashes, grenades, bomb).
- `parseWorker.js` — worker entry: default parse plus `track`, `integrity`, `rounds`, `moves`, `meta`, `drill`, `ticks`, `flights` modes.
- `store.js` — content-fingerprinted demo cache (`demo-data/<id>*.json|bin`), derived-value cache, names/failures.
- `stats.js`, `profile.js`, `weapons.js`, `economy.js`, `rounds.js`, `deaths.js`, `heat.js`, `utilityStats.js`, `highlights.js`, `killMoves.js`, `playerMeta.js`, `crosshair.js`, `aim.js`, `integrity.js`, `track.js`, `sight.js`, `geometry.js` — analysis and derived facts.
- `geometry.js` — downloads awpy-data map meshes (sha256-checked when manifest provides it) for line-of-sight checks.
- `replay3d.js` — launches/builds `replay/` Rust Dust II viewer (`dust-replay.exe`); upstream WIP, `models.rs` does not compile per commit message.

### Recording / clips (core for highlights)

- `hlae.js` — locates/downloads HLAE, launches CS2 via HLAE `-insecure`, drives console over localhost TCP, kills CS2 on quit.
- `recorder.js` — schedules `mirv_streams` recording on demo ticks, muxes segments.
- `ffmpeg.js`, `share.js` — ffmpeg wrappers, clip sizing, export/share re-encoding.
- `library.js` — clip/montage library JSON in the output folder.

### Ingestion / downloads

- `matches.js` + `gcWorker.js` — Steam GC recent matches via `koffi` + CS2 `steam_api64.dll`; downloads `.dem` (+ `.info`) into CS2 replays folder; also Steam Community links.
- `community.js` — hidden BrowserWindow on persistent Steam partition; match history, market history, store purchase history; persists Steam cookies 60 days.
- `faceit.js` — FACEIT match history + persistent partition + browser download capture; **to remove**.
- `steamClient.js` — optional Steam username/password/Guard login via `steam-session`; encrypted refresh token via Electron `safeStorage`; reads storage units via `steam-user` + `globaloffensive`; **candidate to remove**.
- `steam.js` — locates Steam/CS2 via registry + VDF files; reads current Steam user.

### Inventory / investments / marketplaces

- `inventory.js`, `investments.js`, `itemNames.js`, `storeHistory.js`, `marketHistory.js`, `csmoneyHistory.js`, `siteCapture.js`, `avatars.js`.
- Prices from prices.csgotrader.app / Skinport; Steam Market/inventory APIs; CS.Money capture via debugger-attached BrowserWindow; **mostly out of new direction / remove candidates**.

### Training / utility / scenarios

- `training.js`, `botBrains.js`, `drills.js`, `drillStats.js`, `scenarios.js`, `utility.js`, `lineupImages.js`.
- Local GSI HTTP server on `127.0.0.1` with random token; writes CS2 `cfg/gamestate_integration_demolab.cfg` and `scripts/ai/demolab/*.kv3`; records training demos. **Likely out of new direction**.

### UI / social / misc

- `gallery.js` + `docs/share/` — publishes highlights page (qu.ax/catbox, optional Steam identity/stats), short links via is.gd/TinyURL.
- `themeArt.js` — extracts map/team/weapon art from CS2 VPK.
- `hltv.js` — scrapes hltv.org in a window for compare page.
- `updater.js` — downloads GitHub release installer from upstream `Ze-Chr0ME/demo_lab`, sha256 if provided, runs installer silently on quit/restart. **Must repoint or disable**.
- `settings.js`, `outputPipes.js`, `lineupImages.js`, `share.js`.
- Renderer modules: `app.js` (large overview/matches/replay/clips shell), `profile.js`, `highlights.js`, `insights.js`, `review.js`, `inventory.js`, `investments.js`, `training.js`, `scenarios.js`, `gallery.js`, `overview-*`, `scene.js`, `weapons.js`.

## Build / release / tests

- `scripts/dist.js` — electron-builder NSIS Windows installer; copies local `ffmpeg.exe` into `build/ffmpeg`.
- `scripts/release.js` — builds and publishes a GitHub release via `gh` to updater `REPO`.
- Tooling baseline: pnpm lockfile (7-day release-age policy), Dependabot, oxlint/oxfmt, lint-staged pre-commit hook, GitHub Actions CI (Ubuntu + Windows). See [`tooling.md`](tooling.md).
- `scripts/extract-radars.js` — regenerates radar images from CS2 VPK via Source2Viewer-CLI.
- `Start DemoLab.bat` — dev launcher; installs npm deps/Electron if missing.
- `tests/` — 182 `node:test` tests; many load renderer source slices with `vm`; run with `pnpm test`.
- `replay/` — standalone Rust viewer (`eframe`/`glow`/`awpy`/`heatel`); separate `Start 3D Replay.bat`.

## External endpoints currently present

Steam/Steam Community/store, FACEIT, CSFloat/Skinport/CS.Money, qu.ax/catbox/is.gd/tinyurl, GitHub API/raw/GitHub Pages, HLTV, prices.csgotrader.app, api.skinport.com, awpy-data releases, ByMykel CSGO-API, Steam CDN, local `127.0.0.1` GSI/HLAE console.

## Fork implications

- The core demo pipeline (`parser` → `demo`/`parseWorker` → `store` → `stats`/`highlights`) is the part to preserve and center the fork around.
- `main.js` and `renderer/app.js` are the main coupling points: everything is registered in one huge IPC surface and one big renderer shell. Removing features means pruning IPC/preload/renderer code together.
- Recording is Windows-specific (HLAE/CS2/ffmpeg). Parsing/analysis can be made headless, which is relevant to the Linux/Docker review idea.
