# Things to strip / remove

No feature code has been removed yet. This is the working scope list; confirm candidates before deleting. See ADR-0004 and ADR-0013.

## Confirmed removals (user stated)

- **CS.Money integration**
  - `src/lib/csmoneyHistory.js`, `tests/csmoney-history.test.js`
  - CS.Money path in `src/lib/siteCapture.js` (shared capture module also serves CSFloat/Skinport; decide whether the whole marketplace-capture feature goes away with inventory/investments)
  - `main.js`: `investments:csmoneyPreview`, `investments:csmoneyImport`, `readCsmoneyCaptures`/`parseCsmoneyCaptures` imports
  - `investments.js`: `CSMONEY_WHERE` and CS.Money receipt path; renderer investments references
- **FACEIT integration**
  - `src/lib/faceit.js`
  - `main.js`: FACEIT imports, settings (`faceit`), IPC handlers (`faceit:player`, `faceit:signIn`, `faceit:signOut`), downloader source, notifications, startup `me()`
  - `preload.js` FACEIT methods; renderer downloads/profile references; settings defaults
- **Upstream auto-updater**
  - `src/lib/updater.js` and `main.js` update IPC/auto-check/`will-quit` install path; `scripts/release.js` repo/title
  - Either delete the feature (simplest for a few friends) or repoint to `k0valik/demo_lab` with exact-pinned/hashed releases. Never leave `Ze-Chr0ME/demo_lab` in packaged builds.

## Conversation-scope removals (recommended; confirm before deleting)

- **Inventory / investments / marketplaces**
  - `inventory.js`, `investments.js`, `itemNames.js`, `storeHistory.js`, `marketHistory.js`, `siteCapture.js`, `avatars.js` (avatars may still be useful for friend profiles; keep only if used by review UI)
  - `renderer/inventory.js`, `renderer/investments.js`; Steam Community market/store history paths in `community.js`
  - Drops marketplace network endpoints, cookie partitions and related tests.
- **Steam storage-unit login and Steam GC/Community match discovery/downloading**
  - `steamClient.js`, `gcWorker.js`, `matches.js`, `community.js`; `steam-session`, `steam-user`, `globaloffensive`, `koffi`, `unbzip2-stream` and related exact overrides (`adm-zip`, `protobufjs`, `steam-appticket`) once shared usage is checked.
  - Friend downloads demos in CS2; local folder scanning/archive remains (ADR-0013). Removing this is the cleanest dependency and credential-surface win.
- **Training / scenarios / utility lineups**
  - `training.js`, `botBrains.js`, `drills.js`, `drillStats.js`, `scenarios.js`, `utility.js`, `lineupImages.js`
  - `renderer/training.js`, `renderer/scenarios.js`, lineup UI; GSI server and writes into CS2 `cfg/` and `scripts/ai/`; training demo handling.
- **Gallery / public sharing**
  - `gallery.js`, public upload/short-link paths (`catbox/qu.ax/is.gd/TinyURL`), `docs/share/`, `docs/index.html`; remove gallery page/IPC/settings.
  - Keep local clip export/re-encode only if useful for the friend (`share.js` also powers export/share video; decide which parts stay). No public hosting required.
- **HLTV / pro compare**
  - `hltv.js`, compare-page HLTV data; keep friend-lobby comparison if useful for review.
- **Rust 3D replay**
  - `replay/`, `replay3d.js`, `Start 3D Replay.bat`, `extraResources` packaging entry; upstream WIP/noncompiling and Dust II-specific. Current preference: remove/defer (ADR-0012).
- **Themes / theme art**
  - `themeArt.js` and theme customization can stay if cheap, but are not core.

## Keep / likely keep

- Demo parsing pipeline (`parser`, `demo`, `parseWorker`, `store`) and normalized parser adapter.
- Stats/review/analysis: `stats`, `profile`, `weapons`, `economy`, `rounds`, `deaths`, `heat`, `utilityStats`, `highlights`, `killMoves`, `playerMeta`, `crosshair`, `aim`, `integrity`, `track`, `sight`, `geometry`.
- Standard 2D radar replay (`src/renderer/radar/`, `scripts/extract-radars.js`, replay renderer).
- HLAE + recorder + ffmpeg + local clip library for clip generation (Windows-specific).
- Local demo folder scanning + archive; settings; basic output folder handling.
- Local DaVinci handoff manifest/export (new; ADR-0014).

## Removal checklist per feature

- [ ] Delete module + its tests.
- [ ] Remove main-process imports/IPC handlers, preload methods, renderer pages/buttons/calls.
- [ ] Remove settings fields and persistent files/partitions.
- [ ] Remove unused npm/Cargo dependencies and exact pins/overrides.
- [ ] Remove docs/README references only where they would mislead.
- [ ] Check no dead require/network endpoint remains.
- [ ] Re-run `pnpm run check` and `pnpm audit --audit-level high`; verify no hidden network call or credential path remains.
