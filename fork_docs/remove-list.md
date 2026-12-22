# Things to strip / remove

No code has been removed yet. This is the working scope list; confirm candidates before deleting.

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

## Candidates for removal (likely out of new direction)

- **Inventory / investments / marketplaces**
  - `inventory.js`, `investments.js`, `itemNames.js`, `storeHistory.js`, `marketHistory.js`, `siteCapture.js`, `avatars.js` (avatars may still be useful for friend profiles)
  - `renderer/inventory.js`, `renderer/investments.js`; Steam Community market/store history paths in `community.js`
  - This also lets us drop `steam-session`, `steam-user`, `globaloffensive` and their vulnerable transitive deps (`adm-zip`, nested `protobufjs 6.11.6`).
- **Steam storage-unit login** (`steamClient.js`, `steam-user`, `globaloffensive`, `steam-session`) — optional feature; removing it is the cleanest dependency win.
- **Training / scenarios / utility lineups**
  - `training.js`, `botBrains.js`, `drills.js`, `drillStats.js`, `scenarios.js`, `utility.js`, `lineupImages.js`
  - `renderer/training.js`, `renderer/scenarios.js`, lineup UI; GSI server and writes into CS2 `cfg/` and `scripts/ai/`; training demo handling.
- **Gallery / sharing**
  - `gallery.js`, `share.js` export? (`share.js` also used for export/share video; decide if clip export stays), `docs/share/`, `docs/index.html`, qu.ax/catbox/is.gd/tinyurl URLs.
- **HLTV / pro compare**
  - `hltv.js`, compare-page HLTV data; keep friend-lobby comparison if useful.
- **Rust 3D replay**
  - `replay/`, `replay3d.js`, `Start 3D Replay.bat`; upstream WIP/noncompiling and large dependency surface. Defer or remove unless it becomes a core review feature.
- **Themes / theme art**
  - `themeArt.js` and theme customization can stay if cheap, but are not core.

## Keep / likely keep

- Demo parsing pipeline (`parser`, `demo`, `parseWorker`, `store`), stats/highlights/deaths/rounds/economy/aim/integrity/track/2D replay as needed for review.
- HLAE + recorder + ffmpeg for clip generation (Windows-specific).
- Match downloads only if friendlies need Steam/Community ingestion; local `.dem` folders are the minimum.
- `settings.js`, `library.js`, basic output folder handling.

## Removal checklist per feature

- [ ] Delete module + its tests.
- [ ] Remove main-process imports/IPC handlers, preload methods, renderer pages/buttons/calls.
- [ ] Remove settings fields and persistent files/partitions.
- [ ] Remove unused npm/Cargo dependencies and exact pins.
- [ ] Remove docs/README references only where they would mislead.
- [ ] Check no dead require/network endpoint remains.
