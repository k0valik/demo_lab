# Things to strip / remove

Removal scope is intentionally narrow (ADR-0004/0015). CS.Money/FACEIT code and UI were removed in `49e01b7`; updater points at `k0valik/demo_lab`. Do not strip unrelated inherited features.

## Confirmed removals

- **CS.Money integration** (not used)
  - `src/lib/csmoneyHistory.js`, `tests/csmoney-history.test.js`
  - CS.Money path in `src/lib/siteCapture.js` (keep other marketplace captures if used)
  - `main.js`: `investments:csmoneyPreview`, `investments:csmoneyImport`, `readCsmoneyCaptures`/`parseCsmoneyCaptures` imports
  - `investments.js`: `CSMONEY_WHERE` and CS.Money receipt path; renderer investments references
  - Remove CS.Money settings/endpoints/capture partitions; keep inventory/investments generally.
- **FACEIT integration** (not used)
  - `src/lib/faceit.js`
  - `main.js`: FACEIT imports, settings (`faceit`), IPC handlers (`faceit:player`, `faceit:signIn`, `faceit:signOut`), downloader source, notifications, startup `me()`
  - `preload.js` FACEIT methods; renderer downloads/profile references; settings defaults
  - Remove FACEIT room/download/capture paths and partitions; keep Steam GC/Community match download.
- **Upstream auto-updater** (security/fork detachment, not a feature preference)
  - `src/lib/updater.js` and `main.js` update IPC/auto-check/`will-quit` install path; `scripts/release.js` repo/title
  - Repointed to `k0valik/demo_lab`; never leave `Ze-Chr0ME/demo_lab` in packaged builds.

## Retained inherited features — do not strip (ADR-0015)

Keep as-is; do not actively iterate unless they block core demo work or have a security issue:

- **Steam storage-unit login / Steam GC/Community match discovery/downloading** (`steamClient.js`, `gcWorker.js`, `matches.js`, `community.js`, `steam.js`) and dependencies (`steam-session`, `steam-user`, `globaloffensive`, `koffi`, `unbzip2-stream`, plus exact overrides `adm-zip`, `protobufjs`, `steam-appticket`).
- **Inventory / investments / marketplaces** other than CS.Money (`inventory.js`, `investments.js`, `itemNames.js`, `storeHistory.js`, `marketHistory.js`, `siteCapture.js`, `avatars.js`; Steam/Skinport/CSFloat paths; renderer inventory/investments).
- **User comparison / profile / overview** features.
- **Training / scenarios / utility lineups / GSI / bot brains** (`training.js`, `botBrains.js`, `drills.js`, `drillStats.js`, `scenarios.js`, `utility.js`, `lineupImages.js`, renderer training/scenarios).
- **Gallery / sharing / short links** (`gallery.js`, `share.js`, `docs/share/`, `docs/index.html`) — keep existing features; local clip export can stay.
- **HLTV / pro compare** (`hltv.js`, compare-page data).
- **Rust 3D replay** (`replay/`, `replay3d.js`, `Start 3D Replay.bat`, packaging hook) — **unfrozen/first-party intended work** since 2026-12-25 (no longer in the inherited freeze); keep and develop as a first-party replay/3D-preview primitive.
- **Themes / theme art**, existing settings/library/output handling.

## Core to keep and actively develop

- Demo parsing pipeline (`parser`, `demo`, `parseWorker`, `store`) and normalized parser adapter.
- Stats/review/analysis: `stats`, `profile`, `weapons`, `economy`, `rounds`, `deaths`, `heat`, `utilityStats`, `highlights`, `killMoves`, `playerMeta`, `crosshair`, `aim`, `integrity`, `track`, `sight`, `geometry`.
- Standard 2D radar replay (`src/renderer/radar/`, `scripts/extract-radars.js`, replay renderer).
- HLAE + recorder + ffmpeg + local clip library for clip generation (Windows-specific).
- Local demo folder scanning (app-managed demo archive is out of scope; users manage demos externally); basic settings/output handling.
- Editor-oriented local handoff manifest/export (new; ADR-0014).

## Removal checklist per removed feature

- [ ] Delete module + its tests.
- [ ] Remove main-process imports/IPC handlers, preload methods, renderer pages/buttons/calls.
- [ ] Remove settings fields and persistent files/partitions specific to the removed feature.
- [ ] Remove now-unused npm/Cargo dependencies and exact pins/overrides (keep Steam stack/inventory deps!).
- [ ] Remove docs/README references only where they would mislead.
- [ ] Check no dead require/network endpoint remains for the removed feature.
- [ ] Re-run `pnpm run check` and `pnpm audit --audit-level high`; verify retained features still work.
