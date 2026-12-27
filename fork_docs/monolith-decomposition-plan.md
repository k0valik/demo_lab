# Monolith decomposition plan (`src/main.js` + `src/renderer/app.js`)

Status: execution/handoff plan for branch `feature/recording-engine-handoff` (written 2026-12-26).
Scope: disciplined, behavior-identical decomposition of the inherited Electron main and renderer
monoliths, plus the snappiness/UX opportunities those seams unlock. No dependency changes, no UI text
or DOM-id changes, no IPC/preload contract changes, no schema/settings migrations, no release/installer
work. Active work follows `AGENTS.md`, `fork_docs/architecture.md`, `fork_docs/runtime-performance.md`,
`fork_docs/product-direction.md` and ADR-0015/0017.

## 0. North-star constraints (read before every step)

1. **Zero breaking changes.** Same user-visible behavior, same DOM ids/classes/markup structure, same
   EN strings / i18n keys, same settings keys/defaults, same `userData` files/cache formats, same IPC
   channel names/arguments/envelopes/error messages, same preload API method names, same event
   payloads, same script globals that external modules/tests/scripts rely on (see §4).
2. **Entry files must shrink.** `src/main.js` and `src/renderer/app.js` are composition roots/glue.
   Every domain extraction moves code into a focused module with explicit responsibility/contract and
   leaves at most a small wire-up. Do not add features to the monoliths.
3. **One domain per commit/PR-sized step.** No big-bang rewrite, no "tiny files without a real
   boundary". Keep a domain's page/state/helpers together until its boundary is real.
4. **Characterization before or alongside movement.** Prefer module-API tests over source slicing.
   New source-slicing tests are forbidden; when moving code that existing tests slice out of
   `app.js`/`main.js`, migrate those tests in the same commit to read the new module API/source
   (see §5).
5. **No new runtime/dev dependencies, no framework, no bundler/ESM migration** (CSP `script-src
   'self'`, classic scripts share top-level lexical declarations; `module.exports` is allowed in
   modules for Node tests, as `economy-shape-*` already does).
6. **No silent behavior/UX redesign while moving.** UX improvements are a separate, reviewed phase
   with before/after evidence; extraction commits are refactor-only.
7. **Verify every commit:** `pnpm test` green; headless Electron screenshot smoke boots; if a hot path
   was touched, run/compare the perf bench (§8). Local `oxlint`/`oxfmt` crash with `Illegal
   instruction` on this CPU: do not "fix" by changing tooling; match `.oxfmtrc.json` manually
   (singleQuote, semi, no trailing comma, arrowParens avoid, printWidth 140) and rely on CI `pnpm
   check`. Pre-commit lint-staged also crashes locally; use `SKIP_SIMPLE_GIT_HOOKS=1 git commit` after
   self-review/tests. Commit and push to `origin/feature/recording-engine-handoff` after each step.
8. **Do not commit** `.pi/`, `demos/`, `prior-art/`, `eval/` artifacts, `node_modules/`, build caches,
   screenshots unless an existing doc explicitly tracks them. Never edit `../Gegenschlag`.

## 1. Baseline quantified (after this iteration's foundation commits)

| File | Lines | Bytes | Notes |
| --- | ---: | ---: | --- |
| `src/main.js` | 4002 | 161,545 | was 4025 lines before foundation; 128 inline `handle(...)` calls |
| `src/renderer/app.js` | 11044 | 388,899 | was 11438 lines before foundation; 337 top-level declarations |
| `src/renderer/ui-kit.js` | 273 | 12,459 | new shared renderer UI kit (this iteration) |
| `src/renderer/format.js` | 140 | 6,259 | new shared renderer formatting (this iteration) |
| `src/lib/shellIpc.js` | 58 | — | new OS shell/dialog/window IPC registrar (this iteration) |
| `src/preload.js` | 211 | — | single explicit allowlist: 148 invoke methods, 26 event subscriptions |
| Other renderer modules | 35,570 total incl. app | — | 39 JS files; `review.js` 1884, `insights.js` 1735, `scenarios.js` 1734, `recording-director.js` 1642, `highlights.js` 1503, `inventory.js` 1478, `investments.js` 1302, `training.js` 943, `profile.js` 881, `weapons.js` 870 |

IPC surface (pre- and post-foundation parity verified):
- 136 invoke channels: 128 in `main.js` + 8 in `lib/shellIpc.js`; plus 12 `economyLive:*` in
  `lib/economyLiveIpc.js` = 148 = every `call('...')` in `preload.js`. No orphan/missing channel.
- 26 pushed event channels in `preload.js`: 23 literal `send('...')` channels in `main.js` +
  `assets:update` (emitted by `recordingAssetBridge`) + `economyLive:update`/`economyLive:popoutState`
  (emitted by `gegenschlagService`/`economyPopout` via the `emit` callback).
- `src/economyPreload.js` (25 lines) exposes only `economyLive*` channels for the pop-out BrowserWindow.

Test baseline: 577 tests total, 573 pass, 4 skipped (opt-in real-demo/Steam env). Before foundation:
563 tests / 559 pass / 4 skipped. New tests: `tests/renderer-kit.test.js` (9) and
`tests/shell-ipc.test.js` (5). Full run ~13 s; no network/real-demo dependency in the default suite.

### 1.1 `src/renderer/app.js` section map (current line ranges)

| Section marker | Lines | Size | Domain / candidate module |
| --- | ---: | ---: | --- |
| State | 6–25 | 20 | root renderer state → `state.js` (keep shape until domains own their slices) |
| Language | 26–58 | 33 | language switching/wiring → `language.js` (later) |
| Navigation | 59–128 | 70 | nav clicks, `markNav`, `openHighlightStudio`, `showView`, `applyPageView`, `rerender` |
| Back / forward history | 129–420 | 292 | route snapshots/stack → `navigation.js` |
| UI scale | 421–445 | 25 | zoom/scale (auto fit, debounce) → `ui-scale.js` or shell |
| Themes | 446–690 | 245 | `THEMES`, themeById/colors, `applyTheme`, `pageBackdrop`, `windowIcon`, `cssVar` → `themes.js` |
| Status | 691–860 | 170 | topbar status/me card/menu, env refresh/watch → `topbar.js` |
| Demos | 861–1027 | 167 | `loadDemos`, `loadProfile`, player switching, background analyze, `openDemo` |
| Match list filters | 1028–1621 | 594 | filters, `renderDemoList`, demo titles, `renderDetail` (+ detail tabs) |
| Match stats | 1622–2171 | 550 | scoreboard/duels/integrity helpers → `match-stats.js`, `integrity-ui.js` |
| Integrity | 2172–2414 | 243 | integrity data/progress/view/moments → `integrity-ui.js` |
| Map pictures from CS2 | 2415–2439 | 25 | `mapShot`, `mapIconUrl`, `artImg`, `mapEmblem` → `map-art.js` |
| Radar images | 2440–2511 | 72 | `radarInfo`, `radarImage`, `radarName`, `radarFrame` → `radar-images.js` |
| Zoom & pan | 2512–2633 | 122 | canvas zoom/pan shared by heat/maps/radar → `zoom-pan.js` |
| Heatmaps | 2634–3071 | 438 | heat data/drawing/controls, `heatmapView` → `heatmap.js` |
| Radar (2D replay) | 3072–4298 | 1227 | replay data/controls/radar view/replay3d panel → `replay.js` |
| 2D replay drawing | 4299–5354 | 1056 | canvas render/drawing primitives → `replay-draw.js` |
| Overview (dashboard) | 5355–6482 | 1128 | stats tiles/panels/`renderOverview` → `overview-stats.js` + `overview.js` |
| Player search (top bar) | 6483–6647 | 165 | `searchPlayers`, `renderPlayerSearch`, `choosePlayer` → `player-search.js` |
| Maps | 6648–7115 | 468 | maps index/list/detail/heat → `maps-ui.js` |
| Utility (lineups) | 7116–8799 | 1684 | largest inherited frozen block → `utility-ui.js` |
| Highlights & recording | 8800–8945 | 146 | `clipsOf`, `highlightCard`, `estimateSeconds`, `actionBar` → `highlights-match.js` (or `recording-ui.js`) |
| Recording | 8946–9517 | 572 | `modal` moved to ui-kit; `sizeDialog`, `confirmRecord`, `startRecord`, `renderRecording`, `loadClipCount` → `recording-ui.js` |
| Clips | 9518–10090 | 573 | library page/cards/montage → `clips-ui.js` |
| Settings | 10091–10690 | 600 | `save`, `renderSettings`, `renderThemes`/`themePreview`/`themeCard` → `settings-ui.js` (+ `themes.js`) |
| Downloads | 10691–11009 | 319 | `renderDownloads`, Steam sign-in pill, download list → `downloads-ui.js` |
| Boot | 11010–11044 | 35 | boot IIFE → stays in `app.js` initially, optional `boot.js` last (see §6 R9) |

Already extracted from app.js before this iteration: `highlights.js`, `recording-director.js`,
`clip-preview.js`, `editor-handoff.js`, `review.js` (Compare/match review + `cmpMenu`), `insights.js`
(match tabs: economy/aim/deaths/weapons/heat/positions/quiz), `weapons.js` (`renderAimPage`),
`profile.js`, `overview-*`, `inventory.js`, `investments.js`, `training.js`, `scenarios.js`,
`gallery.js`, `community-baseline.js`, `parserHealth.js`, `recording-assets.js`, `update-ui.js`,
`economy-live*.js`, `scene.js`, `i18n.js`, `perf.js`, `party.js`, `highlight-rating.js`,
`player-rank.js`, `editor-handoff.js`. This iteration added `ui-kit.js` + `format.js` (shared UI
chrome/form controls/formatting emptied out of app.js's old Helpers block and the settings/recording/
radar helper islands).

### 1.2 `src/main.js` section map (current line ranges)

| Section | Lines | Size | Content / candidate module |
| --- | ---: | ---: | --- |
| Header/imports/globals/logging/perf | 1–381 | 381 | 60+ `require`s, module-level service singletons, app path/data adoption, crash/log, `s()`, `env`, `hlaeDir()`, `outputDir()`, `library()`, `mySteamId()`, `send()` |
| `createWindow` + dev aids | 289–379 | 91 | BrowserWindow, `DEMOLAB_*` screenshot/shots/eval/size/perf dev aids → `appWindow.js` (later) |
| Demo discovery & parsing | 382–1135 | 754 | `demoFolders`, `matchDate`, `readCache`, parser health, parse queue (`parseDemo`), lazy worker passes (`demoTrack`, `demoIntegrity`, `demoRounds`, `demoMoves`, `demoSnapshots`, `demoMeta`, `killFactsOf`, `demoData`, `replayPayload`, `heatOf`), `scanDemos`, digest caches (`summaryOf`, `positionsOf`, `aimSummaryOf`, `deathsOf`, `lobbyOf`, `metaOf`, `deathCounts`, `weaponTotalsOf`), `fillRounds`, `runAimBatch` |
| New matches auto-processing | 1136–1558 | 423 | `auto` state/watchers/timers/queue, `startAutoProcessing`, `watchDemoFolders`, `autoCandidate`, `autoEnqueue`, `autoStatus`, `autoProcess`, `notifyMatch`, `DEATH_HINT` |
| Training/scenario recorder lifecycle | 1559–2008 | 450 | `training`, `gsi`, training dirs/history/scenarios, angles/mesh caches, `startTraining`, `startRecorder`, `finishTraining`, F3 `finishNow`/`syncFinishKey` |
| IPC registration | 2009–3041 + 3042–3742 | ~1728 | `registerIpc` (128 handlers, incl. all native shell/dialog (8 now via `shellIpc`), settings/env, data queries, preview/record/watch/practice, training/scenario/utility, clips/share/montage/gallery, assets/update) + nested helper closures (`galleryFiles`, `galleryOpts`, `galleryState`, `clipContext`, `gallerySync`, `clipKillsOf`, `backupImage(s)`, `downloadImage`, `fetchLineupFile`) |
| Match downloads | 3743–3857 | 115 | `checkMatches`, `scheduleAutoCheck` timers (15 s update + 6 h; 20 s download poll), `normMap`, `findExisting`, `existingCache` |
| Boot/quit | 3859–4002 | 144 | `app.whenReady`: constructs all stores/services synchronously, `registerIpc()`, `createWindow()`, `scheduleAutoCheck()`, `startAutoProcessing()`; `window-all-closed` cleanup; `will-quit` updater install |

### 1.3 State ownership today

Renderer root state (`const state` in app.js, passed around as a global mutable bag):
- Declared in app.js: `env`, `settings`, `demos`, `search`, `demo`, `analysis`, `analyzing`, `player`,
  `selected` (Set), `clips`, `clipFilter`, `montageSel`, `recording`, `view`, `nav` (stack/index/
  applying/suppress/pendingScroll), `i18n`.
- App.js attaches dynamically: `who`, `other`, `analysisError`, `demoRequest`, `tab`, `demoPov`,
  `stats`, `statsLoading`, `heat`, `radar`, `mp`, `integ`, `sbInteg`, `sbIntegLoading`, `integPlayer`,
  `sbLens`, `sbDetailed`, `sbSort`, `sbSide`, `duelMode`, `integLoading`, `integProgress`, `integPhase`,
  `integMinor`, `clipWeapons`, `starFilter`, `dl`, `mf`, `demoSelection`, `recordStarting`, `ov`,
  `ovEdit`, `cmp`, `hl`, `players`.
- Feature modules attach/own (still reachable as `state.<key>`):
  - `highlights.js`: `state.hl` (filters, sort, items, matches, queue Map, director flag, loading/error,
    demo/map scoping, limit/queueOpen, etc.; ~25 fields). `recording-director.js` and
    `clip-preview.js` read/mutate `state.hl` and `state.hl.queue`.
  - `review.js`: `state.cmp` (Compare state), `state.dv` (deaths view); `profile.js` adds `state.xhSel`.
  - `inventory.js`: `state.inv`; `investments.js`: `state.invest`; `training.js`: `state.tr`;
    `scenarios.js`: `state.sc`; `insights.js`: `state.rd`, `state.aimLoading/Progress/Res/Moments/Prog/Player`,
    `state.aimBatch`, `state.posSide`, `state.quiz`, `state.shareOpts`; `gallery.js`: `state.gallery`;
    `overview-customize.js`: `state.ovEdit`; `update-ui.js`: `state.update`, `state.updateDialog`;
    `recording-assets.js`: `state.assets`, `state.asset*`; `economy-live.js`: `state.economyLive`;
    `economy-popout.js` has its own separate `state` (different document); `community-baseline.js`
    reads `state.demo/tab/who/analysis` and can mutate `state.tab = 'aim'`.
  - `state.who` is the selected player ("me" by default); `state.tab` is the open match tab; both are
    read by ~16 feature modules. `state.demo`/`state.analysis` are shared by ~6 modules.
- Cross-module read/write hotspots: `state.view`, `state.settings`, `state.env`, `state.demo`,
  `state.analysis`, `state.tab`, `state.who`, `state.selected`, `state.clips`, `state.hl`,
  `state.nav`, `state.mp`, `state.radar`, `state.ov`, `state.ovEdit`.

Main module-level mutable state/caches (all closure-shared by IPC handlers today):
- Services/singletons: `settings`, `env`, `store`, `matchStacks`, `utility`, `hltv`, `replay3d`,
  `avatars`, `themeArt`, `updater`, `gallery`, `steamClient`, `inventory`, `investments`, `downloader`,
  `community`, `communityState`, `assetsBridge`, `economyLive`, `economyPopout`, `win`, `ffmpegFound`,
  `encoderReady`, `recorder`, `watching`, `updating`, `marketImportRunning`.
- Queues/jobs/in-flight state: `parseQueue`, `parsing`, `geometryJob`, `missingMeshes`, `checking`,
  `roundsJobs`, `movesJobs`, `snapshotJobs`, `metaJobs`, `roundsFill`, `aimBatch`, `training`, `gsi`,
  `scenariosStore`, `anglesCache`, `meshCache`, `auto` (known Set, watchers, timers Map, queue
  promise, running, icon, waiting), `infoTimes`, `sizeProbeCache`, `existingCache`.
- Derived caches: `killFacts`, `heatCache`, `metaCache`, `baselineCache`, `aimFactsCache`,
  `candidatePools`, `snapshotMeta`, `aimDerivedVersion`, `parserHealthState`,
  `parserHealthNotifyAt`, version constants (`POS_VERSION`, `AIM_SUM_VERSION`, `LOBBY_VERSION`,
  `WEAPON_SUM_VERSION`, `DRILL_PAIRS_VERSION`, `DATA_VERSION`, …), failed-id Sets
  (`roundsFailed`, `movesFailed`, `metaFailed`).
- Implication: extracting IPC handlers without first extracting the service/caches creates a
  "callback soup" context. Extract services (demo service, candidate/analysis service, recording
  service, training service) with explicit injected dependencies and move the relevant caches with
  them; main keeps only construction + lifecycle.

### 1.4 Dependency graph & hidden cross-module contracts

Renderer scripts are classic `<script>` tags sharing the global lexical environment; load order in
`index.html` is: `i18next` UMD → `i18n.js` → `scene.js` → `overview-layout.js` → `party.js` →
`highlight-rating.js` → `recording-director.js` → `player-rank.js` → `lib/clipTiming.js` →
`lib/clipPreview*.js` → `clip-preview.js` → `editor-handoff.js` → **`ui-kit.js` → `format.js`** →
`app.js` → economy shape modules → `economy-live*.js` → `community-baseline.js` → `perf.js` →
`recording-assets.js` → `update-ui.js` → `lib/crosshair.js` → `overview-modules.js` → `profile.js` →
`overview-customize.js` → `insights.js` → `weapons.js` → `review.js` → `parserHealth.js` →
`inventory.js` → `investments.js` → `highlights.js` → `training.js` → `scenarios.js` → `gallery.js`.

Hidden contracts (must be preserved or migrated explicitly):
1. **app.js utility globals consumed by feature modules** (count of app.js top-level names matched per
   file): `highlights.js` 45, `insights.js` 69, `review.js` 59, `scenarios.js` 43, `weapons.js` 25,
   `profile.js` 29, `gallery.js` 27, `inventory.js` 32, `investments.js` 23, `overview-modules.js` 24,
   `training.js` 30, `recording-director.js` 19, `community-baseline.js` 17, `clip-preview.js` 12,
   `economy-live*.js` 11 each, `parserHealth.js` 12, `update-ui.js` 13, `recording-assets.js` 9,
   `perf.js` 26, `scene.js` 9, `economy-popout.js` 5 (standalone page), etc. Core shared names:
   `$`, `h`, `icon`, `ICONS`, `toast`, `guard`, `spinner`, `state`, `modal`, `closeModal`, `mapName`,
   `fmtDate`/`fmtShort`/`fmtDur`/`fmtNum`/`pct`/`clamp`, `select`, `toggle`, `row`, `pickSvg`,
   `PICK_ICONS`, `sideIcon`/`sideTag`/`pickMap`/`pickWeapon`, `renderContent`, `scrollMemory`,
   `rememberScroll`, `themeById`, `pageBackdrop`, `applyTheme`, `renderDetail`, `openDemo`, `showView`,
   `rerender`, `renderOverview`, `mapThumb`, `mapShotUrl`, `artImg`, `mapEmblem`, `radarInfo`,
   `radarImage`, `radarFrame`, `RADAR_SIZE`, `viewInCs2Button`, `NADE_COLOR`, `card`, `kv`, `barList`,
   `avatar`, `big`, `per`, `aggregate`, `showInReplay`, `ut*`, `renderClips`, `clipCard`, `playClip`.
   Extraction rule: move names into modules but **keep the global names at runtime** (function
   declarations or explicit `globalThis` assignments) until every consumer is migrated. Test
   consumers include renderer source slices and the screenshot/perf scripts (below).
2. **Feature-module globals consumed by app.js**: `CommunityBaselineUI`, `renderEconomyLive`,
   `EditorHandoffUI`, `galleryBadge`/`galleryAction`/`galleryPlayButton`/`galleryHeadButton`,
   `HighlightRating`, `killFeedParts`/`weaponBuyMenu`/`weaponBuyButton`/`hlQueueMatchHighlights`/
   `renderHighlights`, `I18n`/`trText`/`trKey`, `roundStrip`/`economyView`/`aimView`/`positionsCard`/
   `practiceButton`/`quizSetup`/`shareBadge`/`shareDialog`, `renderInventory`, `renderInvestments`,
   `OverviewEditor`, `customizeOverview`, `OverviewLayout`, `OverviewModules`, `PlayerRank`, `ico`/
   `percentile`, `renderTraining`, `renderUpdatePill`/`paintUpdateDialog`/`appUpdateCard`,
   `renderCompare`/`deathsView`/`cmpMenu`/`playerMenu`/`mean`/etc., `renderAimPage`/`weaponsView`/
   `weaponIcon`, `Scene`, `ParserHealth`. These are resolved lazily at call time (scripts loaded after
   app.js); keep the global contract on extraction (or introduce an explicit registry/events step
   only after all consumers are migrated).
3. **State/testing/perf globals:** `scripts/perf-bench.js`, `scripts/screenshots.js`,
   `scripts/screenshots-recording.js` evaluate renderer globals directly via CDP/`DEMOLAB_EVAL`:
   functions `showView`, `renderDetail`, `openDemo`, `renderHighlights(false)`, `customizeOverview`,
   `openHighlightStudio`; state fields `state.demos`, `state.profile`, `state.hl` (items/loading/queue/
   matches/sort/limit/demo/maps/bannedMaps/q/weapons/stars/tags/side/hsOnly/notClipped/queueOpen),
   `state.tab`, `state.analysis`, `state.analyzing`, `state.aimRes`, `state.stats`, `state.radar`,
   `state.mp`, `state.economyLive`, `state.nav.stack`, `state.view`, `state.ovEdit`, `state.detail`.
   Preserve names/shapes; if a domain moves state into its module, keep the `state.<domain>` mirror
   or update the scripts in the same commit.
4. **perf.js wraps global function names** via `globalThis[name]` at load and again in
   `__perfWrapMore()` at boot: `applyPageView`, `renderOverview`, `renderDetail`, `renderDemoList`,
   `renderDemoFilters`, `renderHighlights`, `loadHighlights`, `renderClips`, `renderSettings`,
   `renderThemes`, `renderMaps`, `renderAimPage`, `renderCompare`, `renderUtility`, `renderTraining`,
   `renderInventory`, `renderInvestments`, `renderDownloads`, `renderMeCard`, `renderStatus`,
   `rerender`, `loadProfile`, `loadOther`, `openDemo`, `saveLanguage`, `applyTheme`, `pageBackdrop`,
   `loadClips`, `loadClipCount`. Moved page entrypoints must remain global function declarations (or
   explicit `globalThis` properties) so wrapping still works; update `WRAPPED`/scripts if a name is
   intentionally renamed.
5. **Boot timing:** app.js's boot IIFE waits for `DOMContentLoaded` when `document.readyState ===
   'loading'`, which is what lets scripts loaded after app.js define globals and run top-level setup
   before first render. Do not remove that await; if boot moves to a final `boot.js`, load it last.
   `applyLanguage()` now calls `setFormatLanguage(lang)` from `format.js` (owns Intl instances/caches
   /rtf). `ui-kit.js` registers the capture scroll listener at load; `h`/`toast`/`guard` depend on
   `trText` from `i18n.js`, and `select`/`pickMap`/`pickWeapon` resolve `cmpMenu`/`mapEmblem`/
   `weaponIcon` at call time (scripts loaded later). Keep dependency direction: i18n →
   ui-kit → format → app/shell → page modules. Do not make `ui-kit.js` depend on app state.
6. **Script-order assertions in tests:** `tests/editor-handoff.test.js` asserts `editor-handoff.js`
   precedes `src="app.js"`; `tests/community-baseline.test.js` asserts `community-baseline.js` comes
   after app.js; `tests/economy-live-renderer.test.js` checks `<script src="app.js"></script>`
   position. Preserve those relative orders when inserting new scripts. If a new page module must
   register before boot, place it after app.js (boot waits for DOMContentLoaded) or move boot to the
   final script and update the assertions deliberately.
7. **DOM/CSS coupling:** index.html ids/classes (`#overlay`, `#toasts`, `#langBtn`, `#gearBtn`,
   `#meMenu`, `#whoCard`, `#playerSearch`, `.nav-btn[data-view]`, `.view#view-*`, `#demos`, `#detail`,
   `#demoSearch`, `#refreshDemos`, `.hl-side`, `.hl-card`, `.cmp-group`, `.theme-prev`, `#view-economy`,
   `#updatePill`, etc.) are referenced by app.js/modules/tests and styled in `styles.css` /
   `economy-live.css`. Never rename markup ids/classes during extraction; don't change
   `content-visibility` padding classes.
8. **Renderer event/timer lifecycle inventory** (preserve semantics; audit for leaks when extracting):
   passive capture `scroll` listener; keydown handlers for nav history, language/menus, copy, Escape,
   global search; topbar button/menu pointer/focus listeners; window resize debounce (150 ms); env
   polling (30 s visible, paused hidden, 5 s focus guard); `profileTimer` (1500 ms); demo search input;
   edit-name inputs; pointer handlers attached to per-render canvases (heat/maps/radar); radar rAF
   loop (stops off visible replay tab, paused ambience throttle ~24 fps, explicit `R.redraw`); modal
   overlay click; toast auto-remove timers (3.5 s / 7 s); histogram popover hover timers; theme
   preview `Scene` async image lookups.
9. **Main lifecycle/timers inventory:** boot in `app.whenReady` constructs everything synchronously
   before `createWindow()`; `setTimeout(1500 ms)` local asset status refresh; `scheduleAutoCheck`
   (15 s delayed update check, 6 h update interval, 20 s download auto-poll); `startAutoProcessing`
   (10 min `settings.update({ lastScan })` interval, fs.watch on demo folders, size-stable polling
   timers 1.5 s/2 s, serialized auto queue); `finishTraining` demo-stability poll up to 40×500 ms;
   `finishNow`/`syncFinishKey` F3 global shortcut event-driven (no per-second timer after
   `bdb37de`); `record:start` polls `downloader.checking` at 500 ms; watch waits 3 s / 180 s;
   `update:install` 300 ms quit; webContents dev-aid screenshot timers; `window-all-closed` cleanup
   (recorder cancel, sessions stop 1.5 s, economy stop 1.5 s, popout destroy, store flush, quit);
   `will-quit` cleanup/installer; `render-process-gone`/`child-process-gone` logging;
   `process.on('uncaughtException'/'unhandledRejection')` logging; `crashReporter` no upload.
10. **Main IPC/security contracts:** `handle(name, fn)` wrapper returns `{ok: true, value}` or
    `{ok: false, error: trMain(err.message || String(err))}`; perf records IPC timing when
    `DEMOLAB_PERF=1`; preload `call()` throws `new Error(r.error)`. Keep the wrapper and envelope
    unchanged. Capability gates (`requireCapability`) must stay before work/side-effects. Paths are
    validated/resolved in main only; renderer never gets Node access (`contextIsolation: true`,
    `nodeIntegration: false`, no sandbox flag change). Never log credentials/tokens; Steam secrets
    use `safeStorage`; `storage:*`/`community:*`/`inventory:*`/`investments:*` handlers are retained
    inherited features. Do not move `handle` itself.
11. **Feature ownership / frozen boundary:** inherited features (Steam login/storage/inventory/
    investments/downloads/training/scenarios/gallery/HLTV/themes) stay behaviorally identical and
    are not redesigned. Active-first extraction order prioritizes active domains (recording, clips,
    highlights, matches, overview, settings, economy) while frozen blocks (utility) can be moved
    mechanically with the same care.
12. **CS2 ownership ordering:** `record:start`/`demo:watch`/`practice:goto`/`startTraining`/
    `startRecorder`/asset update rely on `cs2Ownership` claim/release and guard ordering; existing
    tests slice main.js and assert no `await` between `canClaim` and `claim`, awaited
    `sessions.stop({timeoutMs})`, etc. Preserve order exactly when moving these handlers/functions
    (and migrate tests to the new module source/API).

### 1.5 Existing partial extracts to build on

- Main already delegates: `economyLiveIpc.js` (template registrar `{handle, service, ...}` with
  pure input validators in `gegenschlagService.js`), `economyPopout.js`, `gegenschlagService.js`,
  `gegenschlagEngine.js`, `recordingRun.js`/`recordingEngine.js`/`recordingJob.js`/`recordingMetadata.js`/
  `recordingPresets.js`/`presetCatalog.js`/`recordingAssetBridge.js`/`recordingAssetPins.js`/
  `recordingAssets.js`/`recordingHelper.js`, `clipPreview*.js`, `editorHandoff*.js`, `hlaeSession.js`,
  `cs2Ownership.js`, `parseHealth.js`, `parserAdapter.js`, `perfLog.js`, worker/analysis libs, etc.
  This iteration adds `shellIpc.js`. The registrar pattern is established; follow it.
- Renderer already has feature modules (listed in §1); this iteration adds `ui-kit.js` + `format.js`.
  The remaining app.js blocks in §1.1 are the target; there are no duplicate implementations to
  consolidate except: `modal`/`closeModal`/form controls were defined inside unrelated sections and
  are now shared in `ui-kit.js`; formatting/locale helpers were scattered in `applyLanguage()` and
  now live in `format.js`; `setFormatLanguage` is the single owner of locale switches. Watch for stale
  header `/* global ... */` lists in moved modules (update them as globals move).
- Test de-brittling gap: 20+ tests read `app.js`/`main.js` and slice by marker strings. These are
  the main friction for extraction; migrate them as part of each step (table in §5).

### 1.6 Perf hot paths and current remaining costs

From `fork_docs/runtime-performance.md` (12-demo corpus, headless Xvfb 1080p; before → after of the
previous optimization pass) — current baseline to protect:
- Startup wall to page ~1.99 s, boot-ready ~3.31–3.44 s; startup summaries settle 356–376 ms;
  `demos:list` main IPC 2.7–2.8 ms; boot load remains dominated by Electron launch + first paint.
- Cold page switch `applyPageView` (overview/matches/highlights/aim/maps/compare/clips/training/
  downloads/settings/themes): 13.9 / 3.2 / 8.7 / 1.7 / 4.0 / 32.1 / 0.9 / 1.2 / 1.1 / 5.1 / 13.3 ms.
- Compare cold renderCompare 31 ms (1 call), warm 19.4 ms (page switch action 121.6 ms / task 103 ms);
  first Theme render JS ~12.5 ms, warm 3.7 ms (remaining first-paint/style/paint ~60–150 ms under
  software Xvfb only; validate on real GPU/Windows before touching visuals); Highlights cold 56.8 ms
  (max ~20 ms) / warm 23.5 ms; Highlight search debounced render 12.7–19 ms; main `highlights:queue`
  71.5 ms total / 11.6 ms max; match tabs 2–7.4 ms; rapid nav 40 switches 3.22 s action / 1.65 s
  renderer task / 6 long tasks; idle 10 s renderer task 161 ms, 0 poll IPC, 0 long tasks; RSS ~1.03 GB.
- Remaining known costs: cold main aggregates (`profile:get` ~150 ms, `lobby:get` ~250 ms,
  `weapons:all` ~110–155 ms first launch); heavy one-time Radar/Integrity/Aim worker passes
  50–60 s on largest 442 MB demo (demand-only, never startup); worker queue serialization; software
  Xvfb paint variance; no `DEMOLAB_PERF` overhead when disabled.
- Structural perf opportunities (separate phase P, after seams exist): lazy/deferred non-visible boot
  loads (renderer), lazy main-service construction before `createWindow()` (startup), page render
  skip/coalescing per route key (compare/highlights/themes/matches), reduce repeated DOM rebuilds when
  data unchanged, and background/async warmup for first-launch aggregates. Measure each; do not batch.

### 1.7 Test coverage gaps

- No unit tests for renderer shell/boot, navigation history (`navBatch`/scroll snapshots), theme
  application/render, env watcher, status/me menu, player search, maps page, utility page,
  match-detail tab dispatch, or clips/recording dialogs UI (only source-slice/static checks and the
  perf/screenshot harness touch them).
- Many existing renderer tests execute app.js source slices in `vm`, not module APIs; they
  break on movement and test implementation lines rather than contracts. This iteration added real
  module tests for `ui-kit.js`/`format.js` and `shellIpc.js`.
- No IPC parity test yet in the suite; this iteration's `shell-ipc.test.js` covers the shell group and
  preload exposure. A global parity test is planned (§7 M1).
- Main query/digest functions (`scanDemos`, `profile:get`, `lobby:get`, `weapons:all`, `deaths:all`,
  `map:heat`, `highlights:queue`, `fillRounds`, `runAimBatch`, `startAutoProcessing`/`autoProcess`,
  `checkMatches`) are covered indirectly by lib tests/real-demo opt-in tests but not as isolated
  service contracts with fake store/worker/time.
- `createWindow` dev aids and quit cleanup ordering have no tests (only smoke/perf coverage).
- Perf bench is manual (not in CI) and needs a seeded parsed cache + local demos; add it as an
  explicit release/milestone checklist item rather than a blocking CI job.

## 2. Target architecture (end state)

### 2.1 Renderer script layering (classic scripts, no bundler)

```
index.html
  i18next UMD, i18n.js
  ui-kit.js          (DOM builders, icons, scroll-preserving renderContent, toast/guard, modal,
                      form controls/pickers, clipboard)                      [no app state]
  format.js          (locale formatters + setFormatLanguage, map labels, stars, warning marks, ago)
  state.js           (root shell/state object; per-domain slices attached as modules register)
  pages.js           (page registry: define(name, {render, repaint, invalidate?}), render/repaint,
                      route-key helpers)
  events.js          (tiny optional pub/sub for explicit cross-domain notifications; no framework)
  scene.js, overview-layout.js, party.js, highlight-rating.js, player-rank.js, i18n adapter, ...
  shell/router (app.js)  (boot, navigation history, topbar/language/menu glue, route dispatch via pages)
  page modules (after app.js; each registers its page and keeps its own state slice + render helpers)
    overview-stats.js, overview.js, overview-modules.js, overview-customize.js
    match-stats.js, integrity-ui.js, map-art.js, radar-images.js, zoom-pan.js, heatmap.js,
    replay-draw.js, replay.js, maps-ui.js, utility-ui.js, highlight-match.js, recording-ui.js,
    clips-ui.js, settings-ui.js, themes.js, downloads-ui.js, player-search.js, demos-ui.js
    plus existing highlights.js, review.js, insights.js, weapons.js, profile.js, inventory.js,
    investments.js, training.js, scenarios.js, gallery.js, parserHealth.js, recording-assets.js,
    update-ui.js, economy-live*.js, community-baseline.js, editor-handoff.js, clip-preview.js,
    recording-director.js
  perf.js (as today; wraps global entrypoint names; keep them function declarations/globalThis)
```

Rules:
- Foundation modules (`ui-kit`, `format`, `state`, `pages`, `events`) never import/use app state or
  call page code; dependency direction is strictly downward (page modules → foundation; shell →
  pages/state; features are not imported by foundation).
- Each page module owns its DOM building + state slice + event binding for its page, registers entry
  points via `Pages.define(...)` **and** keeps legacy global names (`renderClips`, `renderOverview`,
  etc.) as function declarations/globalThis until perf/scripts can be migrated. Do not move a page
  while its dependencies are still only resolvable via app.js globals; either keep those globals in
  app.js/shell or move shared helpers first (map-art/radar-images/zoom-pan before heat/maps/replay).
- `state` remains a single object for compatibility (scripts, screenshots, tests rely on
  `state.hl`, `state.demos`, etc.); after extraction, domain modules still attach their slice as
  `state.<domain>` (or expose it through their module) and explicitly document the fields. Introduce
  `Events` only for real cross-domain notifications (`settings:changed`, `player:changed`,
  `language:changed`, `theme:changed`, `clips:changed`, `profile:changed`, `route:changed`); keep
  existing direct calls where they are simple and local, and replace them incrementally only when
  extraction makes the dependency circular. No heavy store library.
- Boot stays in app.js (or final `boot.js`) and waits for `DOMContentLoaded`; page drivers register
  before it resumes. Keep `index.html` id/class contract and existing relative script-order test
  assertions.
- Optional `Pages` render caching: each page can expose `renderKey(state)`/`invalidate()` later so
  `showView` skips identical rebuilds; this is a perf phase change with its own tests/perf evidence,
  not part of mechanical moves.

### 2.2 Main process layering (composition root + services + IPC registrars)

```
src/main.js (target ~300-450 lines)
  env/path/perf/log/crash/handlers (process/app lifecycle only)
  app.whenReady:
    create services (some lazy/deferred in perf phase) via factories
    registerIpc(services)
    createWindow(...)
    start background services (auto-process, asset status, updater schedule, download checks)
  app quit/window-all-closed cleanup

src/lib/
  shellIpc.js                 (done)    OS shell/dialog/window chrome; injectable, no Electron import
  demoService.js / demoStore.js ...     demo folders/scan, parse queue, lazy worker passes,
                                        digest caches, candidate pools/analysis, baseline, aim batch
  autoProcess.js                        new-match watcher/timers/queue/notifications
  recordingIpc.js + previewIpc.js       record:start/cancel, presets:*, preview:plan, watch/practice
                                        (or sessionIpc), generated jobs via existing lib modules
  trainingService.js + trainingIpc.js   training/scenario lifecycle + IPC (startTraining/Recorder/
                                        finishTraining/finishNow/syncFinishKey)
  clipsIpc.js + shareIpc.js + galleryIpc.js + editorHandoffIpc?   clip library/export/share/montage/
                                        gallery (keep gallery helper closures with gallery)
  utilityIpc.js                         utility:* + image backup/download + codes
  storageIpc.js / inventoryIpc.js / investmentsIpc.js / communityIpc.js / avatarsIpc.js
  downloadsIpc.js                       downloads:*, checkMatches/scheduleAutoCheck/findExisting
  assetsIpc.js / updateIpc.js / envIpc.js / settingsIpc.js
  economyLiveIpc.js (existing) / appWindow.js (optional createWindow+dev aids)
src/preload.js (unchanged explicit allowlist; keep comment groups; parity-tested)
```

Rules:
- Registrars follow `registerXxxIpc({ handle, ...services, log, emit, trMain })`, no direct Electron
  imports inside domain modules (pure/injectable like `economyLiveIpc`/`shellIpc`); Electron
  primitives (`dialog`, `shell`, `nativeImage`, `app`, `BrowserWindow`, `net`, `shell`, `safeStorage`)
  are passed from main or wrapped in small adapters.
- Keep `handle(name, fn)` wrapper in main and pass it through; do not reimplement envelopes/perf in
  registrars. Handler registration order is preserved per domain; duplicate channel guard should be
  added carefully (e.g. a test/static check, or `handle` wrapper asserting no duplicate only in
  tests? Prefer a static test, not runtime behavior change).
- Services hold caches with the same keys/version constants and invalidation semantics; pure/cache
  logic moves first with characterization tests; side-effectful lifecycle stays near main until its
  service is ready.
- Event pushes continue through `emit/send(channel, payload)` (same channel names and payloads).
  `broadcast` to economy popout must stay (`send` to win + popout for economy events).
- Deferred/lazy service construction (perf phase) must keep `env:get`, `settings:*`, `demos:list`,
  app quit cleanup and dev-aid behavior identical; add readiness promises/tests.

## 3. Detailed staged decomposition sequence (each bullet = one verifiable commit, PR-sized)

Ordering principle: foundation seams first; active domains next; frozen utility near the end; do not
interleave unrelated domains; every step must pass `pnpm test` + headless smoke; hot-path steps also
run perf bench. Keep a running log in `fork_docs/TODO.md` or at the bottom of this doc (§11).

### Renderer steps

**R0 — Shared UI foundation (DONE this iteration, commits `142987f`)**
- `src/renderer/ui-kit.js`: `$`, scroll memory/renderContent, `h`, icon templates/`ICONS`, `toast`,
  `guard`, `spinner`, `modal`/`closeModal`, `row`/`num`/`text`/`toggle`, `PICK_ICONS`/`pickSvg`/
  `sideIcon`/`sideTag`/`pickMap`/`pickWeapon`/`select`, `copyText`.
- `src/renderer/format.js`: `UI_LOCALE`, Intl formatters/caches, `fmtDate`/`fmtShort`/`fmtDur`/
  `fmtSize`/`fmtNum`, `pct`/`clamp`/`resultOf`, `MAPS`/`mapName`/`mapColor`, tag helpers,
  `starRow`/`stars`, warning labels/marks/key, `rtf`/`ago`, `setFormatLanguage(lang)`.
- app.js `applyLanguage()` calls `setFormatLanguage(lang)`; index.html loads `ui-kit.js`+`format.js`
  before app.js; `tests/renderer-kit.test.js` added; `tests/runtime-perf.test.js` now reads
  `ui-kit.js` for renderContent; `tests/i18n.test.js` checks new files.
- Verification: 577 tests pass; headless Electron screenshot smoke boots with screenshot produced.

**R1 — Renderer state + page registry seam**
- Add `src/renderer/state.js`: move the `const state = {...}` initial object literal out of app.js
  unchanged (same fields/values). Keep `const nav = state.nav` in app.js (or move with history).
- Add `src/renderer/pages.js`: `Pages.define(name, { render, repaint })` (and optional `invalidate`
  hook later), `Pages.has(name)`, `Pages.render(name)` (calls `render`), `Pages.repaint(name)` (calls
  `repaint` if any), registration diagnostics; pure registry (no DOM/state imports).
- In app.js convert `applyPageView`/`rerender` if-chains to registry dispatch, preserving exact
  behavior/order:
  - keep `markNav`, gear toggle, `closeMeMenu`, `.view` active toggle, `state.view = v`,
    `document.documentElement.dataset.view = v` before dispatch; after dispatch `pageBackdrop()`,
    `Scene.follow($('#view-'+v))`, `navConsumePendingScroll()`.
  - define existing pages near app.js bottom with exact call pairs from the old if-chains (matches:
    renderDemoList+renderDetail; clips: loadClips only (no repaint); downloads: loadDownloads only;
    themes/settings: render only; highlights repaint: `renderHighlights(false)`; etc.).
  - Keep global `applyPageView`/`rerender` names for perf wrapping.
- Tests: new `tests/pages.test.js` for registry/render/repaint dispatch; update
  `tests/economy-live-renderer.test.js` slice of `applyPageView`/`rerender` (read pages.js/app.js
  combined or expose dispatch in pages.js); check all source-slice tests §5. No UI DOM changes.
- Verify smoke + perf not needed beyond tests (no hot path change).

**R2 — Recording dialogs/actions seam**
- New `src/renderer/recording-ui.js` (loaded after app.js; keep global function declarations):
  `sizeDialog`, `SIZE_PRESETS`/`SIZE_ICONS` (internal), `confirmRecord`, `pickRecordSize`,
  `startRecord`, `renderRecording` (+ any recording-specific helpers currently between `modal` and
  Clips section; `modal`/`closeModal` already in ui-kit). Move code verbatim; keep `state.recording`,
  `state.recordStarting`, `api.record/cancelRecord/onRecord`, `guard`, `toast`, `sizePlan` IPC usage
  identical.
- Migrate `tests/highlights-recording.test.js`: stop slicing `app.js`; read `recording-ui.js` (or
  better load module in vm with fake DOM/`api` as the test already does) and keep all assertions on
  `estimateSeconds`/`confirmRecord`/`startRecord`; verify `startRecordSource` regex still holds on new
  file. Ensure `renderHighlights`/`highlightCard`/`clipsOf`/`estimateSeconds`/`actionBar` still work
  in app.js or move them with the highlights UI step later.
- Tests: full suite + headless smoke; add focused test that recording preflight still warns on
  overlapping clips? (already covered in highlights-recording).

**R3 — Clips library page seam**
- New `src/renderer/clips-ui.js` (loaded after app.js): `loadClips`, `loadClipCount`, `mainWeapon`,
  `clipTime`, `clipStars`, `clipDayLabel`, `renderClips`, `clipCard`, `playClip`, `deleteClip`,
  `montageBar`, `pickMontageSize`, `makeMontage`. Keep global names and DOM/classes/text verbatim;
  `renderClips` stays perf-wrapped global.
- `save`/`row` etc.: `row`/form controls already in ui-kit; `save` remains global (settings seam R4)
  until then (clips module resolves it at call time). `EditorHandoffUI`/`Gallery` UI calls stay as
  globals resolved at runtime.
- Migrate `tests/editor-handoff.test.js` source check (`app.js` → `clips-ui.js` for
  `EditorHandoffUI.hasExportableClips`/`button()`); keep `index.html` script-order assertion
  (editor-handoff before app.js; clips-ui after app.js). Search other tests for `clipCard`/`renderClips`
  source expectations (none known besides perf wrapper list).
- Tests: full suite + smoke; consider adding vm characterization test for clips filtering/montage
  helpers if practical (or use existing manual screenshot).

**R4 — Settings page + `save` + Themes gallery seam**
- First extract theme machinery (`themes.js`): move `THEMES`, `CUSTOM_THEME`, `themeById`, `inkFor`,
  `themeColors`, `applyTheme`, `pageBackdrop`, `mapPageTheme`, `windowIcon`, `cssVar` + theme gallery
  (`PATTERN_NAMES`, `themePreview`, `themeCard`, `renderThemes`) from their two sections into
  `src/renderer/themes.js` (loaded after app.js; keep globals). Keep `Scene` dependency lazy.
- Then extract `settings-ui.js`: `save` (used by profile/insights/scenarios/etc. — keep global),
  `renderSettings` (recording assets controls callbacks are globals from `recording-assets.js` loaded
  after; verify resolution timing), settings helpers if any remain. `renderSettings` remains global.
- Migrate `tests/settings-render.test.js` to read `settings-ui.js` source (and stub context) rather
  than app.js; keep assertions on EN/HU keys/controls/Windows gating; update `tests/i18n.test.js`
  files list to include `themes.js`/`settings-ui.js` for `trKey` key checks.
- Optional: `downloads-ui.js` separately: `loadDownloads`, `checkNow`, `steamSignIn`, `updateDlCount`,
  `renderDownloads`; migrate any source checks; keep perf-wrapped `renderDownloads`/`loadProfile` etc.
- Verify full suite + smoke + perf bench for theme cold/warm JS (expect unchanged; check script load
  order doesn't delay boot).

**R5 — Topbar/status + player/demos shell seam**
- `topbar.js`: status/me card/menu (`renderStatus`, `renderMeCard`, `openMeMenu`, `closeMeMenu`,
  `refreshEnv`, `startEnvWatch`) and language toggle wiring? Keep `applyLanguage`/`saveLanguage` in
  shell for perf wrapper; extract status/env only first.
- `player-store.js`/`demos-ui.js`: `loadDemos`, `loadProfile`/`reloadProfileSoon`/`shownProfile`/
  `loadOther`, `selectPlayer`/`openPlayer`, `setPlayerSilent`, background analyze, demo titles/edit
  name, demo list filters (`renderDemoList`, filter helpers), `openDemo`, `renderDetail` (or keep
  detail in `match-detail.js` when tabs move) and `player-search` functions into focused modules.
  Watch: `renderDetail` is called by many modules and perf-bench; keep global; `openDemo` global.
  `include` callbacks: `loadProfile` calls `ProfileUI`? inspect and keep behavior; `backgroundAnalyze`
  uses `api.analyze`, `loadDemos`; event `api.onProfileChanged`; ensure boot await `loadDemos()`
  stays in shell/boot.
- Migrate any tests slicing `renderDetail`/demo functions (none obvious; `perf-bench`/screenshots
  rely on globals/state fields — preserve `state.demos/profile/mf`).
- Verify full suite + smoke + perf bench (`applyPageView` overview/matches, `openDemo`, demo list).

**R6 — Overview seam**
- Add `overview-stats.js` (pure-ish stat helpers: `statBenchmarks`/`STAT_BENCHMARKS`, `statTile`,
  `qualityClass`, `TILES`, `aggregate`, `per`, `overviewMedian`, `histogram`, distribution helpers,
  `RATING_LEVELS`/`ratingClass`? check ownership: `ratingClass` currently in Match stats and queried by
  tests; move only overview-owned items first). Export as classic globals + optional `module.exports`
  for Node tests (no DOM at top-level).
- Add `overview.js`: cards/panels (`card`, `kv`, `barList`, `avatar`, `steamAvatar`, `setAvatarPic`,
  `gotAvatars`, `big`, `ago` already format, histogram popover functions, `statBenchmarkColor`,
  `scorePanel`, `renderOverview`, cards, `openMatch`, `openLatestDeaths`). `card`/`kv`/`barList`/
  `avatar`/`big`/`per` are used by many feature modules — keep them global (documented) even if
  defined in `overview.js`/a shared `renderer/cards.js`; if feature modules depend on them at load
  time no (call time), order after app.js is fine.
- Migrate slice tests to module sources/API:
  `tests/overview-layout.test.js` (replace app.js slices for `aggregate`, `per`, `renderOverview`,
  `RATING_LEVELS` with `overview-stats.js`/`overview.js` slices or require exports),
  `tests/overview-presentation.test.js` (`STAT_BENCHMARKS`..`RATING_LEVELS`),
  `tests/overview-timing.test.js` (`aggregate`/`per`/`TILES`),
  `tests/aim-metrics.test.js` (`aggregate`/`per`),
  `tests/stats-rating.test.js` (`aggregate`/`RATING_LEVELS`/`ratingClass`; `ratingClass` may remain
  in match-stats until R7),
  `tests/ui-polish.test.js` (`mapRecordSummary` remains maps until R8; not affected).
- Keep DOM markup identical; verify screenshots/perf bench for overview cold/warm, `renderOverview`
  wrapped by perf still works (global name), no new long tasks.

**R7 — Match detail stack seam (split to keep commits reviewable)**
- R7a `map-art.js` + `radar-images.js` + `zoom-pan.js`: move map picture helpers (`mapShot`,
  `mapShotUrl`, `mapIconUrl`, `artImg`, `mapEmblem`), radar image/cache helpers (`radarInfo`,
  `radarImage`, `radarName`, `toPx`, `radarFrame`, room helpers, `radarMaps`? state stays root),
  zoom helpers (`newView`, `resetZoom`, `clampView`, `zoomAt`, `viewScale`, `viewPt`, `applyView`,
  `zoomable`). Keep globals; update radar/scenario/insights callers only if names change (don't).
- R7b `heatmap.js`: heat data/compute/cache/draw/view; preserve `HEAT_*` constants used by
  insights/scenarios? check dependencies; keep global names `heatmapView`, `prepareHeat`, `drawHeat`,
  `densityImage`, etc.
- R7c `replay.js` + `replay-draw.js`: move 2D replay state/data/control/canvas loop
  (`startRadarLoop` etc.) and drawing primitives; migrate `tests/runtime-perf.test.js` radar loop
  slice from app.js to `replay.js` (or whichever file owns it); keep `startRadarLoop` global and
  `state.radar` shape (scripts/screenshots read `state.radar.data?.id`).
- R7d `match-stats.js` + `integrity-ui.js`: scoreboard/duels/integrity views/helpers; migrate
  `tests/match-warnings.test.js` slices (`sbAvg`..`SB_LENSES`, integrity warning..`scoreboardView`)
  to module files; `tests/stats-rating.test.js` `ratingClass`/`RATING_LEVELS` source check.
- R7e `maps-ui.js`: maps page (depends on utility lineups for map detail; either move utility first
  or keep global calls at runtime); migrate `tests/ui-polish.test.js` `mapRecordSummary` slice.
- R7f `match-detail.js`: `renderDetail` + tab view glue (`highlightsView`, `matchStats`,
  `statsPending`, `teamLabel`, etc. remaining pieces), keep `renderDetail` global; `openDemo` moves
  with demos or match-detail (decide once; one owner).
- R7g `utility-ui.js`: move the 1684-line utility block late (frozen inherited feature); keep global
  names used by review/insights/training (`renderUtility`, `loadUtility`, `ut*` helpers). Verify
  utility/copy lineups/scenario interactions via smoke + existing tests.
- Tests/smoke/perf after each R7 sub-step; especially replay loop perf (idle/navigation) and match
  tabs.

**R8 — Navigation/history module + final shell cleanup**
- Move navigation click/menu wiring (`markNav`, `openHighlightStudio`), route snapshot/history
  helpers and `nav*` functions into `src/renderer/navigation.js` (loaded after app.js? it uses
  globals `state`, `openDemo`, `applyPageView`, `showView`; keep `nav` alias and event wiring global
  side effects identical). `applyPageView`/`rerender`/`showView`/boot can stay in app.js shell (or
  split `router.js` loaded before app.js + `app.js` as boot/composition root; update scripts/tests
  accordingly).
- Optional R9: move boot IIFE to `src/renderer/boot.js` loaded last after all page modules; keep
  DOMContentLoaded wait; update index.html order checks and `indexOf('src="app.js"')` assertions if
  needed (better: leave app.js before page modules and boot in app.js to avoid churn; boot is only 35
  lines — prioritize page extraction).
- End state: `src/renderer/app.js` ~150–300 lines: root `state` (or imported from state.js),
  language/theme/status bootstrap glue, navigation/history, boot; no page rendering or feature logic.
  Existing feature modules own their pages; foundation modules listed in §2.1.

### Main process steps

**M0 — Shell/dialog/window IPC (DONE this iteration, commit `adbdad3`)**
- `src/lib/shellIpc.js` + `tests/shell-ipc.test.js` (8 channels; preload parity check; validations
  preserved).
- Verification: 577 tests pass; headless Electron smoke boots.

**M1 — IPC contract harness + demo service extraction (core, biggest risk; split)**
- Add `tests/ipc-contract.test.js`: statically parse `preload.js` `call('...')`/`on('...')`, main +
  `src/lib/*Ipc.js` `handle('...')`, and an explicit allowlist for dynamic event pushes
  (`assets:update`, `economyLive:update`, `economyLive:popoutState` via their emitters) so that
  every invoke channel has exactly one handler, every handler is in preload (or economyPreload for
  `economyLive`), and every `on` channel has a sender. Keep it source-based but centralized/stable;
  include `shellIpc.js`/`economyLiveIpc.js` scanning. This protects all later moves.
- Add `src/lib/demoService.js` (or split `demoFiles.js`, `demoJobs.js`, `demoQueries.js`,
  `candidateService.js`, `aimBatch.js`) with factory `createDemoService(ctx)` where ctx supplies
  `{ userData, settings: () => s(), env: () => env, store, log, emit, perf, workerPath, parserSource,
  now }` etc. Move in small sub-commits:
  1. Pure file/discovery/cache helpers (`demoFolders`, `matchDate`, `readCache`, `failMessage`,
     `parserThreads`? keep parser thread settings wiring in main, `scanDemos`, `normMap`/`findExisting`
     later with downloads, parser health state? separate).
  2. Worker job queue + lazy passes (`parseDemo`, `demoTrack`, `demoIntegrity`, `demoRounds`,
     `demoMoves`, `demoSnapshots`, `demoMeta`, `killFactsOf`, `demoData`, `replayPayload`, `heatOf`,
     plus `parseQueue`/`parsing`/job maps/queues/failed sets/version constants). Keep worker message
     protocol and serialization identical; inject worker path. Characterization tests with fake
     worker/store where practical; keep existing `tests/parse-health.test.js`, etc.
  3. Digest/query cache layer (`summaryOf`, `positionsOf`, `aimSummaryOf`, `deathsOf`, `lobbyOf`,
     `metaOf`, `deathCounts`, `weaponTotalsOf`, `fillRounds`, `runAimBatch`/`aimBatchStatus`) — move
     caches with them; preserve version constants/storage keys exactly.
  4. Candidate/analysis layer (`candidatePools`, `snapshotMeta`, `candidatePoolKey/Sync/Cached/Of`,
     `analysisFromPool`, `analysis`, `candidateViewOf`, `baselineSync`, `aimFactsOf`, `coreNameOf`)
     → maybe `candidateService.js`; preserve cache hit semantics (`cached pool lookup does not parse
     snapshots`, existing tests).
- Main keeps service instance construction in `whenReady` and passes it into IPC registrars. Add
  tests for service APIs with temp dirs/fake worker (e.g. `scanDemos` ordering/dedupe, summary cache
  hit, candidate pool key invalidation without baseline when no aim facts). Do not yet move IPC
  handlers unless separately committed in M2.

**M2 — Demo/analysis IPC registrars**
- `src/lib/demoIpc.js`: `demos:list`, `parserHealth:get`, `demo:analyze/stats/weapons/heat/replay/
  integrity/integrityCached/aim/deaths/rounds`, `demo:rename`, `radar:maps`, `art:*` (or
  `themeArtIpc.js`), `profile:get`, `players:list`, `deaths:all`, `weapons:all`, `map:heat`,
  `lobby:get`, `bench:get`, `aim:batch`, `baseline:get/compare/match`. Possibly split aggregate
  queries vs match detail; keep handler math identical (copy code verbatim; pass `mySteamId`,
  `scanDemos`, `store`, `matchStacks`, `baselineSync`, `stats/buildWeapons/...` through ctx).
- `highlights:queue` + `stacks:set` either here or `candidateIpc.js`; preserve stack validation and
  candidate view output exactly.
- Migrate tests that slice/read `main.js` for handler markers: `community-baseline.test.js`
  (`baseline:*`, `store.derived('community-baseline'…)`), `clip-preview*` (preview handler moves in
  M3; keep until then), any `match-warnings`? no. Confirm `e2e` coverage via existing tests
  (`tests/community-baseline.test.js`, `tests/highlight-*`, `tests/party-estimate`, etc.).
- Perf: verify `demos:list` IPC stays ~2–3 ms and `highlights:queue` unchanged (perf bench or direct
  Node timing harness if feasible).

**M3 — Recording / preview / session / training capability domains**
- `src/lib/previewIpc.js`: `preview:plan` verbatim; migrate `tests/clip-preview.test.js` and
  `tests/clip-preview-map.test.js` main-source slices to read `previewIpc.js`.
- `src/lib/recordingIpc.js`: `record:start`, `record:cancel`, `presets:list/save/delete` (or
  `presetsIpc.js`), `clips:exportHandoff`? (clips later), plus `video:sizePlan`/`montage:make`? those
  belong clips (M4). Inject `{handle, parseDemo, candidatePoolOf, buildRecordingJob, runRecording,
  resolveRecordingHelperInfo, readCustomPresets, ClipTiming, library, outputDir, hlae, hlaeDir,
  env, settings, cs2Ownership, sessions, downloader, recorderState, ...}`. Preserve guard order and
  awaits exactly; `research ownership tests` migrate `tests/cs2-ownership.test.js`,
  `tests/recording-run.test.js`, `tests/recording-metadata.test.js`,
  `tests/recording-camera-anchors.test.js`, `tests/recording-preset-catalog.test.js` to the new
  modules/handler source. Note `cs2-ownership.test.js` slices `record:start`→`record:cancel`,
  `demo:watch`→`practice:goto`, `practice:goto`→`// ---- Training`, `startTraining`→`startRecorder`,
  `startRecorder`→`// Moves the session's demo`, `finishNow`→`syncFinishKey`; if handlers move,
  point tests at new files.
- `src/lib/sessionIpc.js` or recordingIpc group: `demo:watch`, `practice:goto`; keep claimed owner and
  `watching` state injection; `finishNow`/`syncFinishKey`/F3 global shortcut can move to
  `src/lib/finishKey.js` with tests (event-driven, on session/training changes).
- `src/lib/trainingService.js` + `trainingIpc.js`: training/scenario/session lifecycle
  (`training:*`, `scenario:*`, `training:workshop`, `training:workspace`, `startTraining`,
  `startRecorder`, `finishTraining`, `anglesCache`, `meshCache`, `gsi`, `scenariosStore`, `gsiServer`,
  `trainingDir`, `standPoints`, `trainingHistory`); inject `{parseWorker, sessions, hlae, env,
  settings, cs2Ownership, Gsi, runTraining, runRecorder, DRILLS, WARMUP, ...}`. Migrate
  `tests/scenario-recording.test.js` (slices main `startRecorder`/`finishTraining`/`finishNow`) and
  `tests/cs2-ownership.test.js` training/practice slices to new modules. Preserve uncaught error
  release semantics and status event payloads. Training is frozen; mechanical move only.
- Perf/regression: headless smoke; recording tests; no real Windows/HLAE validation.

**M4 — Clips / share / gallery / editor handoff IPC**
- `src/lib/clipsIpc.js`: `clips:list`, `clips:delete`, `clips:exportHandoff`, `clips:shareInfo`,
  `clips:share`, `video:sizePlan`, `montage:make`, `shell:reveal/open`? shell done; helper closures
  `clipKillsOf`, `sizePlan` logic (`sizeProbeCache` moves here), `library()`/`outputDir()` passed in.
  `clips:share`/`clipContext` also used by gallery; share `clipContext`/`gallerySync` with
  `galleryIpc.js` or keep in gallery module and pass callbacks; `clipContext` uses demo parsing and
  rounds; inject or extract `clipContextService` if needed. Preserve `share:update`/`montage:update`
  event payloads and errors.
- `src/lib/galleryIpc.js`: gallery handlers + gallery helper closures; preserve upload shortcut fakes
  (`DEMOLAB_FAKE_UPLOAD`), `themeArt`/`avatars` lookups, `gallery:sync/publish` progress events,
  `gallery:open` URL validation (`isPageLink`).
- `src/lib/shareIpc.js` if share split; keep channel names.
- Migrate tests: `tests/editor-handoff.test.js` (main slice `clips:exportHandoff`),
  `tests/per-clip-video.test.js` (`video:sizePlan` slice), `tests/size-floor.test.js` (same),
  `tests/highlights-recording.test.js` app source only (main record covered in M3);
  `tests/clip-preview*` already moved in M3. Add characterization tests for `video:sizePlan`
  overrides/history (existing tests cover) and `clips:list/delete/exportHandoff` argument validation.
- Perf: export/clip list/thumbnail shouldn't regress; smoke.

**M5 — Utility / downloads / auto-processing**
- `src/lib/utilityIpc.js`: utility handlers + image backup/download helpers + `fetchLineupFile`,
  `shortCode`/`readCodes`; inject `{utility, net, gallery, shell, env, mySteamId, log, matchesImage,
  ...}`. Preserve network URLs/timeouts/content checks and `DEMOLAB_FAKE_UPLOAD` behavior.
- `src/lib/downloadsIpc.js` + maybe `matchDownloadService.js`: `downloads:*`, `checkMatches`,
  `scheduleAutoCheck`, `normMap`, `findExisting` (existingCache), `downloader` injection and
  `downloads:update` events; preserve `communityState`, `signIn/signOut`? community handlers could
  live with downloads/community in `communityIpc.js`; `community:signIn*` modifies communityState
  shared with downloads list; keep one module or inject callbacks.
- `src/lib/autoProcess.js`: new-match watcher/timers/queue/notifications (`auto` state,
  `startAutoProcessing`, `watchDemoFolders`, `autoCandidate`, `autoEnqueue`, `autoStatus`, `autoProcess`,
  `notifyMatch`, `prettyMap`, `DEATH_HINT`); inject `{settings, store, scanDemos, demoFolders,
  parseDemo, analysis/candidatePool, send, Notification, win, log, isCs2Running, TASK?}`; preserve
  behavior (backlog 5 new demos, size-stable polling, gentle priority when CS2 running, notification
  gating). Add characterization tests with fake timers/fs/worker/notification, including
  `auto:update/done/open` payloads. Optional perf fix after tests: avoid 10-min settings write when
  only lastScan changes? separate behavior-reviewed change; not part of extraction.
- Perf: startup main duty/lazy services later; measure auto timers idle.

**M6 — Assets / update / env / settings / storage / inventory / investments / community / avatars**
- `src/lib/assetsIpc.js` (`assets:*`, `hlae:check/update`), migrate `tests/recording-assets.test.js`
  main source assertions (and ensure bridge wiring stays). `src/lib/updateIpc.js` (`update:*`), keep
  capability gates and quit/install flags (`updating`, `onUpdate` state events).
- `src/lib/envIpc.js`/`settingsIpc.js`: `env:get`, `i18n:get`, `settings:get/set`, `window:icon` done
  in shell; keep settings side effects (`syncMainLanguage`, asset refresh, env refresh, encoder
  re-pick, parserThreads, watchDemoFolders) via injected callbacks. Migrate `settings-render.test.js`
  main source check (`getPreferredSystemLanguages`/`pickSystemLocale` stays main/i18n, not handler).
- `src/lib/storageIpc.js`, `inventoryIpc.js`, `investmentsIpc.js`, `communityIpc.js`, `avatarsIpc.js`:
  group retained inherited features; preserve safeStorage guards and token redaction; `avatars:get`,
  `inventory:get/market/defaults`, `storage:*`, `investments:*` incl. `marketImportRunning`
  guard/locks, `community:signIn*`, `signOut`. No behavioral changes; tests: existing
  `tests/investments.test.js`, `steam-client.test.js`, `storage-pricing.test.js`,
  `market-history.test.js`, `store-history.test.js`; add handler argument validation tests where
  cheap (don't change messages).
- Perf/startup: after registrars exist, do lazy service init if safe (P1).

**M7 — Main composition clean-up / optional `appWindow.js`**
- Move `createWindow` + dev aids into `src/lib/appWindow.js` (`createMainWindow({BrowserWindow, ...})`)
  or keep in main if it remains small; ensure `DEMOLAB_SCREENSHOT/SHOTS/SIZE/HIDDEN/KEEP_OPEN/EVAL/PERF`
  behavior and `win` callbacks unchanged. Add tests for helper URL building if extracted (pure).
- `registerIpc(services)` in main composes registrars; `main.js` target ~300–450 lines. Update
  `fork_docs/architecture.md` module list. Re-run full tests + headless smoke + perf bench startup.

### Performance phase P (interleaved only after structural seams; each = separate commit)

**P1 — Startup/render scheduling (highest leverage, low visual risk)**
- Renderer boot: defer non-visible page work currently awaited/started before first paint
  (`loadUtility`, `listDownloads`, `loadClipCount`, maybe `loadDemos` remains required for list but
  can paint shell first? preserve existing visible readiness signals in screenshots/perf
  `waitFor`; schedule with `requestIdleCallback`/short `setTimeout` after first paint and re-check
  boot marks). Target: reduce startup wall/summary-settle and long tasks without changing page
  contents when opened. Add `Perf.mark` boot marks, compare 12-demo startup JSON.
- Main: defer/lazy initialize services not needed before first window (`gallery`, `hltv`, `updater`
  maybe initial state needed for pill; `inventory`, `investments`, `steamClient`, `themeArt`,
  `avatars`, `replay3d`, `economyLive`, `economyPopout`?) behind lazy getters or `ensureServices()`
  awaited by the handlers that need them; `createWindow()` after only essential settings/env/store/
  window setup; ensure `env:get` readiness (`encoderReady` promise) and quit cleanup handle nulls;
  preserve dev aids and error behavior. Add boot mark timings; verify startup wall/boot-ready and
  `demos:list` IPC unchanged or faster.
- Page render skip/coalescing: add per-page `renderKey`/dirty state to `Pages` so repeated
  `showView` to the same page/settings/player doesn't rebuild DOM unnecessarily (only where
  measured: Compare, Themes, Demos tab/detail if applicable; Highlights already coalesces). Must
  handle external mutations (`renderDetail` direct calls from modules, state updates, language/theme
  change, settings re-render). This is behavior-sensitive: add characterization tests for
  forced render paths and perf evidence; stop if any UI stale-state risk can't be ruled out.
- Target acceptance: startup boot-ready/wall improve ≥10–20% (or at least no worse and fewer long
  tasks); rapid nav action/render task improve ≥20% without stale DOM; idle unchanged; RSS within
  +5%; all screenshots/perf `waitFor` selectors still pass.

**P2 — Remaining hot paths (only with profiling evidence)**
- First-launch main aggregates (`profile:get`, `lobby:get`, `weapons:all`): after M1/M2 services exist,
  consider async/chunked precompute or background warm after first window; must not change returned
  data/caching semantics; benchmark cold vs warm on 12 demos. Or optimize loops (avoid repeated
  `scanDemos`/`store.readCore` where safe with existing caches) guarded by tests.
- Compare warm render and first Theme render: avoid redundant DOM creation where safe (e.g., reuse
  existing unchanged sub-sections), not fragile render-skip signatures. Validate first Theme paint
  on real desktop/Windows; do not alter SVG filters/visual design under Xvfb alone.
- Highlight queue/search: already optimized; ensure extracted modules don't add overhead.
- Idle: validate no new timers/polling; consider replacing `startAutoProcessing` 10-min settings write
  with lastScan update on quit/scan (only if user-visible semantics kept; test settings file writes).
- Worker/heavy passes remain demand-only; no startup prefetch.

**P3 — UX opportunities (separate from refactors; verify with screenshots/DOM tests; active domains only)**
- Consistent loading/empty/error/retry states on async pages (Compare baseline, Highlights,
  Economy, Gallery, Recording assets) using existing copy/keys where possible; do not invent NLE
  features or redesign frozen inherited pages.
- Keyboard/focus/accessibility pass: modal focus trap + restore focus, Escape closes active menu/modal,
  ARIA labels on icon-only topbar buttons, consistent focus-visible styles, toast live region; verify
  no DOM id/class breakage.
- Match detail: keep tab state/data when switching tabs/back (already stateful); avoid scroll jumps;
  preserve POV/player selection; add tests around `renderDetail` keys.
- Highlights/Recording: clarify queue/director state and preflight warnings (already strong); ensure
  async preview/director updates don't rebuild whole studio; improve search/filter focus retention
  (already handled; lock with tests).
- Clips library: lazy thumbnails (`loading="lazy"` only if file:// works), faster filter counts
  (already one-pass), clearer montage/export states; preserve text/tests.
- Overview/Maps/Progress: use existing derived data and cached art; don't add more synchronous work.
- Localization EN/HU remains follow-up; if new strings are added, add both `en`/`hu` catalog entries
  and i18n tests (`tests/i18n.test.js` checks keys). English-first acceptable per decision, but
  existing EN/HU parity tests must stay green.

## 4. Target module contracts (concise)

Renderer foundation:
- `ui-kit.js`: exports globals `$`, `renderKeys`, `scrollMemory`, `rememberScroll`, `renderContent`,
  `h`, `iconTemplates`, `icon`, `ICONS`, `toast`, `guard`, `spinner`, `modal`, `closeModal`, `row`,
  `num`, `text`, `toggle`, `PICK_ICONS`, `pickSvg`, `sideIcon`, `sideTag`, `pickMap`, `pickWeapon`,
  `select`, `copyText`. Contract: no app state/settings/IPC; `h` translates string attrs/children via
  `trText`; `renderContent` uses scroll memory (no layout-forcing reads/writes); dialogs use `#overlay`.
- `format.js`: globals `UI_LOCALE` (mutable binding), formatters, `fmtDate`, `fmtShort`, `fmtDur`,
  `fmtSize`, `fmtNum`, `pct`, `clamp`, `resultOf`, `MAPS`, `mapName`, `mapColor`, `tagLabel`,
  `tagTitle`, `starRow`, `stars`, `WARN_LABEL`, `warnMark`, `worseWarn`, `warnKey`, `rtf`, `ago`,
  `setFormatLanguage(lang)`. Contract: owns locale formatter instances/cache invalidation; no app state.
- `state.js`: root `state` object identical to current literal (or with domain slices documented).
- `pages.js`: `Pages.define(name, {render, repaint?, invalidate?})`, `render(name)`, `repaint(name)`,
  maybe `names()`; pure, no DOM; registration order deterministic.
- `navigation.js`: route snapshots/stack, `navBatch`, restore/apply scroll, back/forward listeners;
  depends on `state`, `state.nav`, `openDemo`, `applyPageView`, `openHighlightStudio`; keeps global
  `nav` alias and `initNavHistory`.
- `events.js` (optional): `on(type, fn)` returns unsubscribe, `emit(type, payload)`; synchronous,
  no wildcards; used for cross-domain change notifications only.

Main registrars: each `src/lib/<domain>Ipc.js` exports `register<Domain>Ipc(ctx)`; ctx includes
`handle` (main wrapper), domain services, `log`, `emit`/`send`, `trMain` where errors cross IPC, plus
explicit read/write callbacks for main-owned mutable flags/state. No `require('electron')` in pure
domain modules unless unavoidable adapter wrapper. Registration must be idempotent only per call;
channels cannot duplicate.

## 5. Source-slicing tests migration table (must update when moving code)

| Test file(s) | Current slice/source | Moves with | Migration |
| --- | --- | --- | --- |
| `runtime-perf.test.js` | app.js `startRadarLoop`; already migrated renderContent to `ui-kit.js` this iteration | R7c `replay.js` | read `replay.js` source (or export loop helper for vm) |
| `settings-render.test.js` | app.js `renderSettings`; main `getPreferredSystemLanguages` | R4 `settings-ui.js` (main check stays main/i18n) | read `settings-ui.js`; keep compatibility context stubs or expose module |
| `highlights-recording.test.js` | app.js `estimateSeconds`→`actionBar`, `confirmRecord`→`startRecord`, `startRecord` regex | R2 `recording-ui.js`, later highlight match module | read new module source/vm context; keep behavior tests |
| `overview-layout.test.js`, `overview-presentation.test.js`, `overview-timing.test.js`, `aim-metrics.test.js` | app.js slices `aggregate`, `per`, `renderOverview`, `STAT_BENCHMARKS..RATING_LEVELS`, `TILES` | R6 `overview-stats.js`/`overview.js` | require/vm-load module exports (add `module.exports` for pure helpers); delete app.js source slicing |
| `stats-rating.test.js` | app.js `aggregate`, `RATING_LEVELS`, `ratingClass` | R6/R7d `overview-stats.js`/`match-stats.js` | same |
| `match-warnings.test.js` | app.js `sbAvg`→`SB_LENSES`, integrity warning→`scoreboardView` | R7d `match-stats.js`/`integrity-ui.js` | same |
| `ui-polish.test.js` | app.js `mapRecordSummary`→`renderMaps` | R7e `maps-ui.js` | same |
| `economy-live-renderer.test.js` | app.js `applyPageView`, `rerender` slices + regex `['economy','Economy']`, `state.tab = 'scoreboard'` | R1 `pages.js` dispatch + app.js shell | read `pages.js`/shell sources or test registry dispatch |
| `community-baseline.test.js` | app.js regexes (`CommunityBaselineUI.matchSection/flag*`), main `baseline:*` handlers + `store.derived` | R? `match-detail.js`/`overview.js`; M2 `demoIpc.js` | update files read; assert module APIs/handlers |
| `editor-handoff.test.js` | app.js `EditorHandoffUI.*`, main `clips:exportHandoff` + `writeEditorHandoffBundle`, html order | R3 `clips-ui.js`; M4 `clipsIpc.js` | update sources; keep order assertion |
| `i18n.test.js` | files list for `trKey` keys | each moved file | add moved renderer files to list to preserve coverage |
| `cs2-ownership.test.js` | main slices around record/watch/practice/startTraining/startRecorder/finishNow | M3 `recordingIpc.js`/`sessionIpc.js`/`trainingService.js`/`trainingIpc.js`/`finishKey.js` | read new modules; preserve assertions on guard order/no-await between canClaim/claim |
| `scenario-recording.test.js` | main `startRecorder`, `finishTraining`, `finishNow` slices | M3 training service | read new module; keep behavior assertions |
| `recording-run.test.js`, `recording-metadata.test.js`, `recording-camera-anchors.test.js`, `recording-preset-catalog.test.js` | main `record:start` slice + presets handlers + requires in main | M3 `recordingIpc.js`/`presetsIpc.js` | read registrar sources or test injected handler behavior; keep pin/contracts |
| `recording-assets.test.js` | main `assets:check/update` source | M6 `assetsIpc.js` | read assetsIpc source (and `assetsBridge` behavior tests stay) |
| `clip-preview.test.js`, `clip-preview-map.test.js` | main `preview:plan` slice | M3 `previewIpc.js` | read new module source |
| `per-clip-video.test.js`, `size-floor.test.js` | main `video:sizePlan` slice | M4 `clipsIpc.js` | read new module source or import pure handler helper |
| `economy-live-ipc.test.js` | main source wiring regexes | M0/M7 composition root | update expected main wiring if moved; keep service/popout assertions |
| `shell-ipc.test.js` (new this iteration) | checks main wires `registerShellIpc`, no inline shell handlers | M0 | remains valid; extend if main path changes |

Rule for every test above: once a module is extracted, replace brittle byte-slices with either
- `require('../src/lib/...')`/`module.exports` pure API tests, or
- a small vm loader of the module's classic-script source with a documented stub context (as
  `renderer-kit.test.js` does) that asserts **contracts** not line offsets.
Do not leave dead marker comments solely to satisfy source slices; remove them when tests migrate.

## 6. Performance measurement protocol & acceptance

Harness: `scripts/perf-bench.js` (opt-in `DEMOLAB_PERF=1`; silent otherwise). Needs:
- local Electron binary (present at `node_modules/electron/dist/electron`), Xvfb (present), real
  demos under gitignored `demos/` (12 present), and a **seeded userData** containing parsed
  `demo-data/` + settings. Existing `eval/perf/*.json` are historical results (raw gitignored local
  artifacts; don't commit them). Create/refresh a seed once from the 12 demos (e.g. launch the app in
  a temp userData with `demoFolders:[demos]`, `autoProcess.enabled:false`, `updates.auto:false`,
  `downloads.auto:false`, let the background analyze pass cache demos; or reuse an existing generated
  seed folder). Fast 2-demo probe is acceptable for structural sanity; use the 12-demo corpus for
  milestone perf claims.
- Commands:
  - interactive: `node scripts/perf-bench.js --userdata <seed> --demos demos --scenarios interactive --xvfb --screen 1920x1080 --runs 1 --out eval/perf/<label>-interactive.json`
  - startup: `node scripts/perf-bench.js --userdata <seed> --demos demos --scenarios startup --xvfb --screen 1920x1080 --runs 2 --out eval/perf/<label>-startup.json`
  - optional 1440p repeat: `--screen 2560x1440`.
  - headless boot smoke: `rm -rf /tmp/dl-smoke && mkdir -p /tmp/dl-smoke && DEMOLAB_HIDDEN=1 DEMOLAB_USERDATA=/tmp/dl-smoke DEMOLAB_SCREENSHOT=/tmp/dl-smoke/shot.png DEMOLAB_DELAY=3000 xvfb-run -a node_modules/electron/dist/electron . --no-sandbox` (check screenshot exists and no renderer errors; use `DEMOLAB_SCREENSHOT` stack/window capture; optionally compare pixel/visual manually). Note `DEMOLAB_HIDDEN` offscreen render may hide some repaint timing; use it only for boot/errors.
- Reference baseline numbers (from runtime-performance.md, 12-demo 1080p Xvfb) are in §1.6. Because software
  Xvfb/paint varies ~10–20%, compare medians of 2 runs and mostly JS/render/IPC metrics; treat theme
  paint/long-task variance cautiously.
- Gates for every structural step: `pnpm test` green; headless smoke boots/screenshot; no new
  timers/listeners; IPC parity test green; bundle/load order intact.
- Gates for hot-path P steps (relative to pre-step baseline on same host/session):
  - no metric regression >5% outside variance; target improvements per P1.
  - `demos:list` IPC ≤5 ms; startup wall/boot-ready not worse than baseline and ≥10% better for P1;
  - page cold/warm switches: Compare/Highlights/Themes/matches not worse; P1 targets ≥15–20% better on measured bottleneck pages;
  - rapid nav action/render task not worse (target ≥20% better), long tasks not increased; layout/style recalc not increased;
  - idle 10 s: 0 poll IPC, no new long tasks, renderer task ≤ baseline +10% (target lower);
  - renderer/Electron RSS not increased >5% and heap stable after rapid nav; DOM node counts per page unchanged unless intentionally reduced;
  - queue/search/add-clip remain 0 full-render regressions; screenshots (`scripts/screenshots.js` eval selectors) still resolve.
- Record results in the plan log (§11) or TODO; do not commit raw `eval/` outputs or real demos.

## 7. Windows/Linux validation caveats

- Linux is the dev/validation host: tests, Xvfb headless smoke, CDP perf bench, parsing/analysis/UI,
  screenshot scripts. No real Steam login/storage, GC/download, CS2/HLAE/recording/watch/practice/
  scenario recording, Windows installer/updater, `tasklist`/Windows path/registry/env, native
  notifications/OS shell/taskbar icon behavior can be fully validated here. Deferred per ADR-0017;
  mark Windows runtime checks as pending in TODO/reviews rather than claiming validation.
- Electron `safeStorage`, `koffi`/Steam DLL, `steam-session`, `BrowserWindow` always-on-top economy
  popout, Windows `Notification`, global F3 shortcut, `shell.trashItem`, file association paths:
  keep behavior unchanged; smoke on Linux where possible via fake/injected tests.
- Local `oxlint`/`oxfmt` crash on this CPU (`Illegal instruction`); do not modify tooling/config.
  Format manually to `.oxfmtrc.json`; CI runs `pnpm check` including lint/format. Pre-commit hooks run
  lint-staged; use `SKIP_SIMPLE_GIT_HOOKS=1` when ox tools crash, then check `git diff --check` and
  manually verify style.
- No new network calls, no hidden uploads, no release/installer builds, no `pnpm run dist`/`release`.
  Don't print credentials/tokens. `.pi/`, `demos/`, `prior-art/`, `eval/`, `node_modules/`, build
  caches stay uncommitted.
- Playwright/Chrome absent: use Electron screenshot/perf harness and node:test vm tests.

## 8. Rollback / stop conditions

- Each step is its own commit; if a step fails verification, fix forward only while it stays
  behavior-identical and tests pass; otherwise `git revert <commit>` and stop to reassess the boundary.
  Never stack an unverified extraction under another extraction.
- Stop and record a finding (TODO/plan note) if:
  - a proposed boundary needs a behavior/UI/IPC/text/settings/cache-format change;
  - module extraction creates a circular dependency that requires an event-bus/architecture decision
    beyond the minimal registry/events pattern;
  - moving code cannot keep existing global names/shape without a compatibility shim, or requires
    touching >~10 unrelated module files;
  - a source-slice test cannot be migrated cleanly without weakening its behavioral assertion;
  - perf regression exceeds gates after a targeted optimization, or profiling doesn't identify a
    safe fix;
  - Win/Linux semantic uncertainty arises (CS2 ownership/recording glue, Steam storage, updater
    install on quit) where Linux tests can't characterize behavior;
  - local verification gets flaky (CI not available/queued) — leave a clear note and don't guess.
- Rollback for perf-only commits is trivial (no data format change); keep structural and perf
  commits separate so perf can be reverted independently. Remember renderer module scripts and
  index.html load order must be reverted together.

## 9. Review checklist (use for every extraction commit/PR)

- [ ] Entry files shrink; domain logic lives in a focused module with a one-line responsibility and
      documented contract at top; no feature logic added to `main.js`/`app.js`.
- [ ] No new deps/framework/bundler; no Electron imports in pure domain modules; DI/registrar pattern
      used (`handle` wrapper remains in main; envelopes/localized errors unchanged).
- [ ] IPC channels/methods/args/envelopes/error strings identical; preload API untouched or updated
      together; IPC parity test green; no duplicate handler.
- [ ] DOM ids/classes/markup/order/text/EN-HU keys and visible behavior identical; no CSS changes
      unless a separate UI step; screenshots/perf `waitFor`/eval globals still work.
- [ ] Global names relied on by feature modules, `perf.js`, screenshots/perf scripts and tests are
      preserved (or all call sites updated in same commit); load order in `index.html` correct and
      relative-order assertions pass.
- [ ] State ownership documented; shared `state` shape preserved or consumers migrated; no hidden new
      mutable singleton/global; caches keyed/versioned exactly as before.
- [ ] Listeners/timers/workers/child processes have same lifecycle/cleanup; no idle timer/poll added;
      shutdown paths still stop sessions/sidecars/stores; error paths release ownership locks.
- [ ] No security regression: input validation/path checks/URL allowlists unchanged; capability gates
      before side effects; no credential logging; renderer remains sandboxed/context-isolated.
- [ ] Tests: existing tests pass; new/migrated tests assert module contracts (no new source-slicing
      hacks); source-slice tests for moved code updated in same commit; coverage gaps noted.
- [ ] Verification evidence recorded: `pnpm test` summary; headless smoke result; perf bench JSON
      comparison when hot path; Windows-dependent behavior marked deferred.
- [ ] Docs/TODO updated lightly (architecture module map, TODO item progress) without rewriting
      historical ADRs; no raw artifacts/untracked junk committed; commit pushed to origin branch.

## 10. Handoff prompt for next execution/verification agent

> You are continuing the decomposition of DemoLab's inherited monoliths on branch
> `feature/recording-engine-handoff` (repo `/home/k0valik/projects/demo_lab`). Read `AGENTS.md`,
> `fork_docs/monolith-decomposition-plan.md` (this file), `fork_docs/architecture.md`,
> `fork_docs/runtime-performance.md`, `fork_docs/TODO.md` and relevant tests first. Do not edit
> `../Gegenschlag`; do not build/publish/install; no new dependencies; keep all behavior, DOM ids/
> classes/text, settings/cache formats, IPC channels/envelopes and preload API identical.
>
> Current state: commits `142987f` (renderer ui-kit/format extraction + `tests/renderer-kit.test.js`)
> and `adbdad3` (main shell/dialog/window IPC `src/lib/shellIpc.js` + `tests/shell-ipc.test.js`) are
> pushed. Baseline tests: 577 total / 573 pass / 4 skipped. Local `oxlint`/`oxfmt` crash (Illegal
> instruction): match `.oxfmtrc.json` style manually and use `SKIP_SIMPLE_GIT_HOOKS=1 git commit`
> after `pnpm test`; rely on CI. Verify every commit with:
> `pnpm test`; headless smoke
> `rm -rf /tmp/dl-smoke && mkdir -p /tmp/dl-smoke && DEMOLAB_HIDDEN=1 DEMOLAB_USERDATA=/tmp/dl-smoke DEMOLAB_SCREENSHOT=/tmp/dl-smoke/shot.png DEMOLAB_DELAY=3000 xvfb-run -a node_modules/electron/dist/electron . --no-sandbox`;
> for hot paths, run `scripts/perf-bench.js` with a seeded parsed userData + `demos/` and record
> numbers. Commit and push each step (`git push origin feature/recording-engine-handoff`).
>
> Next steps in order:
> 1. **R1**: add `src/renderer/state.js` and `src/renderer/pages.js`, move root renderer `state`
>    literal and convert `applyPageView`/`rerender` dispatch in `app.js` to the registry while
>    preserving exact page render/repaint pairs, globals (`applyPageView`/`rerender`/page render
>    names), DOM order and `Scene.follow`/`navConsumePendingScroll` behavior; migrate
>    `tests/economy-live-renderer.test.js`'s `applyPageView`/`rerender` slice to the new
>    source/API; add `tests/pages.test.js`; update script tags if needed and keep existing
>    script-order tests green.
> 2. **R2**: extract `recording-ui.js` (`sizeDialog`, `confirmRecord`, `pickRecordSize`,
>    `startRecord`, `renderRecording`, etc.) from `app.js`; keep globals/DOM identical; migrate
>    `tests/highlights-recording.test.js` off `app.js` slices; full tests + smoke.
> 3. **R3**: extract `clips-ui.js` and migrate `tests/editor-handoff.test.js` source check; then
>    **R4** themes/settings/downloads as described in §3, migrating `settings-render.test.js` and
>    adding `themes.js`/`settings-ui.js` to `i18n.test.js` key coverage.
> 4. After renderer R4, continue **M1** (IPC contract test + `src/lib/demoService.js` splits) per
>    plan, then **M2** demo/analysis IPC, **M3** recording/preview/session/training, **M4** clips/
>    share/gallery, **M5** utility/downloads/auto-process, **M6** remaining IPCs, **M7**
>    composition-root cleanup; interleave renderer R5–R8 as time allows. Keep one domain per
>    commit; migrate the source-slicing tests listed in §5 in the same commit as the move; stop and
>    report if any boundary requires behavior/contract changes or >~10 unrelated consumer edits.
> 5. Perf work (P1 boot/render scheduling, lazy main services, page render skip) starts only after
>    the relevant seams exist and has its own benchmark before/after evidence (§6 gates). UX
>    opportunities (P3) are separate reviewed changes in active domains only.
>
> Report back: commits/pushed status, steps completed, tests count/pass, smoke/perf results,
> deferred Windows checks, and the next concrete step.

## 11. Execution log (append as steps land)

- 2026-12-26:
  - `142987f` R0 — extracted `src/renderer/ui-kit.js` (273 lines) and `src/renderer/format.js`
    (140 lines) from `src/renderer/app.js`; `applyLanguage()` now delegates locale formatter state to
    `setFormatLanguage(lang)`; `index.html` loads `ui-kit.js`+`format.js` before `app.js`;
    `tests/runtime-perf.test.js` reads `ui-kit.js` for the `renderContent` slice;
    `tests/i18n.test.js` includes the new files; added `tests/renderer-kit.test.js` (9 tests).
    Result: `app.js` 11438 → 11044 lines; full suite green (before second change: 572 tests/568
    pass/4 skip).
  - `adbdad3` M0 — extracted `window:icon`, `dialog:*`, `shell:*` handlers into
    `src/lib/shellIpc.js` with injectable Electron primitives; `registerIpc()` wires it; added
    `tests/shell-ipc.test.js` (5 tests incl. preload parity for the group). Headless Electron
    screenshot smoke passed after both commits. Full suite: 577 tests / 573 pass / 4 skipped.
  - Not done yet: renderer R1–R8, main M1–M7, perf P1–P3.
- Planned page extents referenced above are current ranges; re-run section map before editing.
- 2026-12-26 (renderer R1–R8 complete, each committed/pushed + full suite + headless smoke):
  - R1 `33c3f9e` — `state.js` + `pages.js` registry; `applyPageView`/`rerender` dispatch via `Pages`;
    `tests/pages.test.js`; migrated `economy-live-renderer.test.js` dispatch assertions. `app.js` 11044 → 9885.
  - R2 `08c34a4` — `recording-ui.js` (size dialog, confirmation/timing/overlap preflight, start/status);
    migrated `highlights-recording.test.js` off app.js slices; `i18n.test.js` covers module.
  - R3 `c4389e0` — `clips-ui.js`; migrated `editor-handoff.test.js`; added `tests/clips-ui.test.js`.
  - R4a `04b1aed` — `themes.js` (theme defs/apply/pageBackdrop/windowIcon/gallery/Theme page);
    added `tests/themes.test.js`.
  - R4b `aff3837` — `settings-ui.js` (`save` + Settings page); migrated `settings-render.test.js`;
    recording-assets key test now scans settings/recording modules.
  - R4c `661bda6` — `downloads-ui.js`; added `tests/downloads-ui.test.js`.
  - R5a `0f7e18f` — `topbar.js`; added `tests/topbar.test.js`.
  - R5b `281450c` — `demos-ui.js` (demo/profile/player/filter/list/openDemo); added `tests/demos-ui.test.js`
    (also committed the requested `.gitignore` `.pi/` entry).
  - R6 `a9266a9` — `overview-stats.js` (pure stat helpers + `module.exports`) and `overview.js`
    (cards/dashboard/popup); migrated overview-layout/presentation/timing/aim-metrics/stats-rating
    tests to module exports/vm loaders (no app.js overview slices).
  - R7a `a3500b3` — `map-art.js` + `radar-images.js` + `zoom-pan.js`; these load **before** `app.js`
    because app.js top-level state initializers call `newView()`/`mapThumb`; added `tests/map-geometry-ui.test.js`.
  - R7b `ebe8447` — `heatmap.js` + `tests/heatmap.test.js`.
  - R7c `b6d462d` — `replay.js` + `replay-draw.js`; migrated `runtime-perf.test.js` radar loop slice
    to `replay.js`; added `tests/replay-modules.test.js`. `app.js` 4001.
  - R7d `6ce8d1f` — `match-stats.js` + `integrity-ui.js`; migrated `match-warnings.test.js`
    (vm loader for `WARN_LABEL`), `stats-rating.test.js` `ratingClass`, `community-baseline.test.js`
    matchSection source.
  - R7e `176ffa7` — `maps-ui.js`; migrated `ui-polish.test.js` map record check.
  - R7f1 `98a43fa` — `player-search.js` + `tests/player-search.test.js`.
  - R7f2 `68feb26` — `match-detail.js` (renderDetail, MATCH_TABS, highlightsView, PENCIL);
    added `tests/match-detail.test.js`; updated economy-live-renderer tab/Economy assertions.
  - R7g `e3ec1d9` — `highlights-match.js` (clipsOf/highlightCard/estimateSeconds/actionBar);
    migrated highlights-recording/community-baseline source checks.
  - R7h `1004b2a` — `utility-ui.js` (frozen lineups page moved mechanically); added `tests/utility-ui.test.js`.
  - R8 `e5c1b19` — `navigation.js` (top-bar wiring, markNav/openHighlightStudio, route/history stack);
    added `tests/navigation.test.js`. Result: `app.js` 167 lines (was 11044); full suite 612 tests /
    608 pass / 4 skipped; headless Electron smoke boots screenshot; CI ubuntu check (lint + tests) green.
  - Renderer end-state notes: map-art/radar-images/zoom-pan are shared pre-app foundations (state
    initializers need `newView` at load); all other page modules load after app.js before `perf.js`
    (perf wrapping preserved). No new source-slicing tests added; existing slices migrated to module
    contracts/vm loaders. Remaining: main M1–M7 and perf P1–P3/UX.
- 2026-12-26 (main M1–M7 partial complete, each committed/pushed + full suite + headless smoke):
  - `7c1fbe5` M1a — added `tests/ipc-contract.test.js`: static preload invoke vs main/*Ipc handler
    parity (148 channels, one handler each, no unexposed handlers), pushed-event sender coverage,
    Electron-free IPC registrar checks.
  - `9870ab8` M1b — extracted demo discovery/parsing/lazy worker passes/derived digest caches and
    candidate/analysis pools into `src/lib/demoService.js` (`createDemoService(ctx)` factory;
    main creates it once DemoStore exists and keeps thin forwards). Added `tests/demo-service.test.js`
    (scan/dedupe/date ordering, concurrent parse sharing/failure cache, summary cache hit, candidate
    pool snapshot-key invalidation and no-baseline-without-aim behavior). Fixed internal accessors
    (`getAimBatch`, `roundsFailed`, `needsMoves`, `needsMeta`) via explicit exports.
  - `5503c43` M2 — extracted demo/analysis/art/lobby/Replay3D/HLTV/aim/baseline IPC handlers into
    `src/lib/demoIpc.js`; migrated `community-baseline.test.js` handler/baseline source checks;
    contract test sender scan now includes registrar `send('...')` calls.
  - `0a42194` M4/M5 — extracted `src/lib/utilityIpc.js` (lineups + image backup/download helpers) and
    `src/lib/clipsIpc.js` (clips list/delete/exportHandoff, gallery/share helpers, `video:sizePlan`,
    `montage:make`); migrated `editor-handoff.test.js`, `per-clip-video.test.js`, `size-floor.test.js`
    source slices to `clipsIpc.js`.
  - `b7040da` M6 — extracted `src/lib/appIpc.js` (env/i18n/settings, inventory/storage, investments,
    avatars, asset bridge/HLAE legacy, updater, downloads/community); mutable main flags wired through
    explicit getters/setters; migrated `recording-assets.test.js` asset handler source and
    `cs2-ownership.test.js` env status check.
  - `5105ace` M3 — extracted `src/lib/recordingIpc.js` (record:start/cancel, presets), `previewIpc.js`
    (preview:plan) and `sessionIpc.js` (demo:watch/practice:goto) preserving ownership guard order,
    awaited session stop and helper plumbing; migrated recording-run/metadata/camera-anchors/
    preset-catalog/cs2-ownership/clip-preview/clip-preview-map source-slice tests to the new modules.
  - `1e1e5d3` M7 — extracted main window + `DEMOLAB_*` dev aids into `src/lib/appWindow.js`
    (`createMainWindow(ctx)`); main wrapper passes Electron primitives and preserves `onClosed`
    economy popout cleanup; updated `economy-live-ipc.test.js`.
  - Result: `src/main.js` 4002 → 1534 lines (composition root/boot/quit + remaining inline
    auto-processing, training service and training/scenario handlers). Full local suite (excluding
    `gegenschlag-contract.test.js`, which transiently fails only because the sibling Gegenschlag repo
    gained `slice5.jsonl` during this iteration — CI checks the pinned mirror without sibling drift):
    616 tests / 612 pass / 4 skipped. Headless Electron smoke green. Startup perf check on 12-demo
    seeded corpus: wallToBootReady ~3.44 s, summaries settle ~564 ms, boot marks normal (comparable to
    baseline; no structural regression observed).
  - Remaining for next iteration: M5 remaining `autoProcess`/downloads service extraction; M3
    training service + training/scenario IPC registrars; main composition-root service factory split
    (optional further M7); perf phase P1–P3 (boot/render scheduling, lazy main services, page render
    skip, UX passes) — all require their own before/after evidence per §6.
- 2026-12-26 (review/fix + cross-repo re-pin, commits `ba462c7`, `eb83b5a`, `05fe119`):
  - Fixed two decomposition regressions: `sessionIpc.js` `practice:goto` dropped `setWatching(open)`
    while loading CS2 (ownership claim still prevented concurrent actions, but the original guard
    semantics differed; restored + regression assertions in `tests/cs2-ownership.test.js`), and
    `demoIpc.js` failed to destructure `readCache` (causing a runtime `ReferenceError` in
    `demo:integrityCached`; restored + new `tests/demo-ipc.test.js`). Also normalized `recordingIpc.js`
    to call the injected `library()` consistently.
  - Re-pinned merged component mains (`ba462c7`/`eb83b5a`/`05fe119`): FragLight `8de9990` (contract export/checks/release scaffold;
    sidecar source/hud/POV unchanged from `2eea2c4`) and Gegenschlag `f174ce9` (slice5 economy
    foundation: +4 features, +4 methods, +1 event, `slice5.jsonl`). Updated
    `vendor/runtime-dependencies/PIN.json`, `vendor/recording-helper/PIN.json`,
    `THIRD-PARTY-NOTICES.md`, release-pin fixtures, synced `tests/fixtures/gegenschlag-protocol` +
    contract snapshot, refreshed fake-engine features, updated cross-repo event parser for multiline
    calls and `runtime-dependencies.js` mirror checks (slice fixtures from contract); legacy
    `enemyEconomy`/UI unchanged.
  - Verification: full local suite 646 tests / 642 pass / 4 skipped (mirror check now runs against the
    pinned sibling instead of skipping); `runtime-dependencies.js --validate` OK; cross-repo contracts
    + mirror sync OK; headless Electron screenshot smoke okay; 12-demo `perf-bench.js` startup
    (wallToBootReady ~3.77 s on this run; baseline ~3.44 s) and interactive scenario completed without
    errors (page/tab timings comparable within host variance). Local `steam-client.test.js` initially
    failed because this checkout's `node_modules/.pnpm/binarykvparser@2.3.0` lacked the bundled
    `long` symlink (local install artifact; fixed only in ignored `node_modules`, not committed).

- 2026-12-26 (perf phase P1–P3 + accessibility polish, commits on `feature/recording-engine-handoff`):
  - Paired benchmarks against clean `git archive 7e00da7` copy on the 12-demo seeded corpus
    (`scripts/perf-bench.js --xvfb`, raw JSON gitignored under `eval/perf/p1-paired-*.json`).
  - Main: lazy-loaded Steam protocol stack in `src/lib/steamClient.js` (steam-user/globaloffensive/
    steam-session loaded on first use; main module require 2.13 s -> 0.15 s); main window created
    before optional service wiring + IPC registration; opt-in `main:*` phase marks; `DemoStore`
    events cache 8 -> 16 (full 12-demo reuse), one-pass `deathTagCounts` for `lobbyOf`
    (`src/lib/deaths.js`), `buildWeapons` single-pass shot counting + hoisted base-weapon set,
    `warmColdAggregates()` warms `summaryOf`/`lobbyOf`/`weaponTotalsOf` one demo per tick while the
    renderer loads (idempotent versioned derived cache). Startup median wall-to-page 3.03 s -> 0.83 s,
    boot-ready 5.55 s -> 2.13 s, summaries settle 581 -> 446 ms; cold `profile:get` 208-229 -> 17-22 ms,
    `lobby:get` 328-445 -> 19-22 ms, `weapons:all` 172-210 -> 1-2 ms; startup long tasks 3/354-465 ->
    1-2/148-253 ms; startup RSS ~1.05 -> ~0.94 GB.
  - Renderer: all classic scripts `defer` (order preserved; boot waits for DOMContentLoaded when not
    `complete`), `settings`+`i18n` parallel + `env`/`radarMaps` prefetch (`refreshEnv(preloaded)`),
    non-visible boot loads (`loadClipCount`/`loadUtility`/`listDownloads`) idle-scheduled; Utility page
    triggers `loadUtility` on demand with shared in-flight promise. Renderer `DOMContentLoaded`
    1.54 s -> 0.79 s; boot marks ~1.6-1.8 s -> ~1.0-1.1 s; cold page switches (Matches/Compare/
    Settings/Themes) measured lower JS/task; rapid nav 40 switches action 4.14 -> 3.42 s / task
    2.68 -> 2.05 s / long tasks 15 -> 8 (1080p single pair; 1440p within Xvfb paint variance). Page
    render-skip signatures were deliberately not added (too many direct render/dirty channels to make
    stale DOM risk sound; documented in runtime-performance.md).
  - P3 accessibility/UX (shell + active domains, EN/HU catalog keys reused): modal `role=dialog`/
    `aria-modal`/`aria-labelledby`, initial focus, Tab focus trap, Escape close (honours
    `onClose:false`), opener focus restore, single listener across progress replacements; toast
    `role=status`/`alert` + `#toasts` live region; topbar icon-only aria-labels, gear menu
    `aria-expanded`/`role=menu`/`menuitem` + arrow/Escape focus handling; consistent focus-visible
    rings; match tabs `tablist/tab/aria-selected` + arrow switching; clip action aria-labels; Compare
    lobby error + retry. 1100x680 EN screenshots of Overview/Highlights/Settings/Clips/Compare
    inspected (layout unchanged).
  - Tests: new `tests/deaths.test.js`, `tests/weapons.test.js`, `tests/store-events-cache.test.js`,
    `tests/modal-a11y.test.js`, `tests/steam-client-lazy.test.js`; updated
    `pages.test.js`/`topbar.test.js`/`demo-service.test.js`; HTML script assertions moved to
    `src="file"` substring matching for `defer` compatibility. Full suite 696 tests / 691 pass /
    5 skipped; headless Electron smoke (boot, on-demand utility/settings render, modal
    role/focus/Escape/restore, screenshot) passed. Local oxlint/oxfmt still crash locally; CI to check.
  - Remaining handoff: M3 training service/training+scenario IPC, M5 auto-process/downloads extraction,
    optional composition-root cleanup; page render invalidation only with explicit per-page tests;
    Windows/GPU paint + real-machine startup/RSS validation deferred.
- 2026-12-26 (remaining M3/M5 decomposition + composition cleanup, branch `feature/recording-engine-handoff`):
  - `65c1704` M3 — extracted `src/lib/trainingService.js` (training dirs/history/scenarios, angle/mesh
    caches, GSI server, `startTraining`/`startRecorder`/`finishTraining`), `src/lib/trainingIpc.js`
    (17 training/scenario channels) and `src/lib/finishKey.js` (`finishNow`/`syncFinishKey`/F3
    registration). Preserved CS2 ownership claim/release ordering (claim synchronously after
    `canClaim`, before GSI start/install; release on sync errors), awaited session stop, status event
    payloads, capability gates, localized errors and timers. Migrated `scenario-recording.test.js`
    to module APIs (`createTrainingService` + `createFinishKey`), `cs2-ownership.test.js` guard
    slices to the new modules, `recording-preset-catalog.test.js` handle-wrapper marker and
    `economy-live-ipc.test.js` GSI assertion; added `tests/finish-key.test.js`,
    `tests/training-service.test.js`, `tests/training-ipc.test.js`. Full suite 787 tests / 780 pass /
    7 skipped; headless Electron smoke green.
  - `4c45214` M5 — extracted `src/lib/autoProcess.js` (folder watchers, size-stable candidate
    polling, serialized queue, priority/measure/notify), `src/lib/downloadsService.js`
    (`checkMatches`/`scheduleAutoCheck`/`normMap`/`findExisting` cache) and
    `src/lib/downloadsIpc.js` (`downloads:*`/`community:*`/`auto:status`); removed those handlers
    from `appIpc.js`. Preserved timers (15 s update, 6 h update interval, 20 s download poll, 10 min
    lastScan write), `auto:update`/`auto:done`/`auto:open`/`downloads:update` payloads, community
    state and preferences. Added `tests/auto-process.test.js`, `tests/downloads-service.test.js`,
    `tests/downloads-ipc.test.js`. Full suite 801 tests / 794 pass / 7 skipped; headless Electron
    smoke green.
  - `74db994` composition cleanup — moved `warmColdAggregates` startup warmup into
    `demoService.warmColdAggregates({ perf })` with a characterization test; `src/main.js` 4002 →
    796 lines (1657 at handoff start). Startup perf sanity on the 12-demo seeded corpus
    (`scripts/perf-bench.js --scenarios startup --xvfb --runs 2`): wall-to-page ~1.32–1.37 s,
    boot-ready ~3.42–3.46 s, summaries settle ~454–476 ms, main module require ~229–233 ms, RSS
    ~0.97 GB (comparable to the prior baseline within host variance). Full suite 802 tests / 795
    pass / 7 skipped; headless Electron smoke green.
  - Remaining: optional further composition-root cleanup (registrar wiring/service factory split)
    only if safe; page render-skip only with explicit invalidation tests; Windows/GPU paint +
    real-machine startup/RSS validation deferred. Local `oxlint`/`oxfmt` still crash (`SIGILL`);
    CI `pnpm check` remains the lint/format gate. CI on `d079700`: Ubuntu check, cross-repo
    contracts/dependency manifest and dependency audit pass; Windows check fails only the 3
    pre-existing `runtime-dependency-store`/`runtime-paths` tests (present before this handoff),
    while the new M3/M5 tests pass on Windows.