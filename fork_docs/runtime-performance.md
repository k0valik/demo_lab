# Runtime UI/UX performance audit (2026-12-25)

Scope: Electron main + renderer runtime snappiness, navigation/render cost, avoidable IPC/CPU/worker churn and avoidable RAM. Out of scope: installer/bundle size, vendored binary/3D-viewer/Rust-sidecar performance (the optional recording-helper runtime was evaluated only for runtime impact; see below). No product behaviour, data model or localization copy changed (all UI labels reused existing EN/HU catalog entries).

## Method

- **Real app under test:** source Electron `44.9.1` launched headlessly on Linux (Xvfb) with two previously parsed real CS2 demos (`vitality-vs-mouz-m2-inferno`, `vitality-vs-mouz-m3-dust2`) in an isolated userData folder; no network, recording or installer actions.
- **Instrumentation (opt-in, silent by default):**
  - `DEMOLAB_PERF=1` adds `?perf=1` to the renderer URL and enables `src/lib/perfLog.js` (main startup marks, IPC handler counts/timings, memory) and `src/renderer/perf.js` (wrapped page render functions, long tasks, layout shifts, JS heap). Normal runs have no wrappers, timers or logs.
  - Benchmark harness `scripts/perf-bench.js` drives the app via CDP (`Performance.getMetrics`, rAF frame-gap sampler, process-tree RSS) and writes JSON under gitignored `eval/perf/`. `performance.mark`/CDP timings were also used temporarily during profiling; no temporary logs are committed.
- **Corpus caveat:** the before/after tables below use the two cached demos so the runs are directly comparable and quick. A larger local corpus (the 12 demos now in gitignored `demos/`) should be used via `scripts/perf-bench.js` for follow-up scaling checks.
- Raw artifacts/report copy: `/home/k0valik/projects/demo_lab/eval/perf/` (local gitignored `eval/perf/` also holds `final2.json`, `baseline-startup.json`, profiling logs).

## Hot-path ranking and fixes

1. **Renderer i18n on every text node** (`src/lib/i18n.js`, `src/renderer/i18n.js`): every `h()` string child called `I18n.tr`; exact English strings went through i18next and unknown strings scanned all ~593 `{placeholder}` template regexes. Replaced with direct per-language translation maps (same catalog/fallback), a literal-prefix/suffix template index with specificity order preserved, and a cache invalidated on language change. This was the largest single renderer win across **all** pages (profile: `tr` dominated Compare/scoreboard/maps/themes/highlights).
2. **Full page DOM rebuilds / forced reflow** (`src/renderer/app.js` `renderContent`, `icon`, formatters):
   - `renderContent` read `scrollTop` back after `replaceChildren`, forcing synchronous layout of the new DOM. It was changed to read old offsets before replacing; the follow-up pass below replaced that read/write with scroll-event memory and zero-skip writes.
   - SVG icons are parsed once and cloned (`iconTemplates`) instead of `innerHTML` per icon/button.
   - `Intl.NumberFormat`/`DateTimeFormat` instances are reused and formatted dates/numbers have small bounded caches; cache clears on language switch.
   - Status/player-card DOM only updates when the visible signature/language actually changed.
3. **Highlight studio re-renders** (`src/renderer/highlights.js`):
   - Search input debounced (120 ms) with caret/focus preservation; search haystacks cached per item (`WeakMap`); tag aggregation/map counts use fewer allocations; sort uses numeric dates without per-comparison `Date`.
   - Entering/revisiting while a refresh is in flight or already rendered no longer rebuilds the full studio twice; the refresh button disables directly.
   - Queue add/remove updates only the affected card/button, queue bar and count (`hlSyncQueueUI`) instead of rebuilding all cards for every click.
4. **Main-process startup/list blocking** (`src/main.js`):
   - `demos:list` previously built every demo's full candidate pool synchronously (and `candidatePoolSync` re-read/parsed the large `*.snapshots.json` on every cache-hit check). Snapshot checks now use file stat stamp + head-only version read; cache-hit pool lookup does not parse snapshots. `demos:list` uses only an already-built pool and leaves first-time summaries to the renderer's existing background `demo:analyze` pass (non-blocking, yields between demos).
   - `candidatePools` still caches one raw pool per demo; derived invalidation beats/pins unchanged.
5. **Radar replay CPU** (`src/renderer/app.js` `startRadarLoop`):
   - The loop kept drawing at 60 fps while paused and **after navigating to another top-level page** (the hidden match detail stays connected in the DOM). It now stops unless `state.view === 'matches' && state.tab === 'radar'`, throttles paused ambience redraw to ~24 fps, and paints immediately on explicit scrub/control changes (`R.redraw`).
6. **Idle/premature polling** (`src/renderer/app.js`, `src/renderer/scene.js`):
   - `env:get` polling moved from unconditional 10 s to 30 s while visible, paused when hidden, with focus/visibility refresh (5 s guard) so closing CS2 still updates status; DOM writes are cached. On Windows this also cuts the synchronous `tasklist` spawn used by `isCs2Running` from every 10 s to visible/focus-only.
   - Theme pattern tiles and unchanged SVG neon filters are cached instead of rebuilt/re-encoded on every Theme render.
7. **Clip list/weapon filter** (`src/renderer/app.js` `renderClips`): weapon counts are computed in one pass instead of filtering the full clip list once per weapon code.
8. **Instrumentation/regression** (`src/lib/perfLog.js`, `src/renderer/perf.js`, `scripts/perf-bench.js`, `tests/runtime-perf.test.js`).

## Measured results (same 2-demo Xvfb environment)

Representative numbers; headless software-rendered runs vary by ~10–20 %, but the deltas are consistent. “Before” came from the initial probe/profile runs; “after” from `scripts/perf-bench.js` (`final2.json`).

| Area | Before | After |
| --- | --- | --- |
| Startup `demos:list` main IPC (blocking) | 112–128 ms | **1.4–1.9 ms** (2 background `demo:analyze` calls ~160–181 ms total, yielding per demo) |
| Startup wall to boot ready (Electron launch dominates) | 3.17–3.29 s | 2.99–3.01 s |
| Renderer page switch (same probe) overview / matches / clips / settings | 74 / 31 / 27 / 118 ms | ~39 / ~37 / ~7 / ~14 ms (wrapped `applyPageView`, warm) |
| Highlights page render (21 candidates) | 139 ms | **32–42 ms** (text render) / ~77 ms page switch incl. refresh |
| Compare page switch | 472 ms | **71–121 ms** (profile: ~50 ms JS render) |
| Themes page switch | 330 ms (first) | ~32 ms warm / ~98 ms first |
| Map page switch | 77 ms | ~8 ms |
| Match tab detail render (profile) scoreboard / deaths / weapons / heatmap / economy | 66 / 28 / 21 / 30 / 82 ms | **5.6 / 6.2 / 4.4 / 6.2 / 13.4 ms** |
| Highlight search: 4 rapid keystrokes | 4 full renders (~139 ms each, ~556 ms sync) | **1 debounced render 31.8 ms**, 0 long tasks, p95 frame gap 16.7 ms |
| Highlight queue: add 3 clips | 3 full renders (191 ms render, 195 ms long task) | **0 full renders**, max frame gap 16.8 ms, 0 long tasks |
| Language switch (Settings open) | full rerender + ~35 ms settings rerender | 26 ms settings rerender, max frame gap 33 ms, 0 long tasks |
| Theme switch (2 changes) | JS `applyTheme` fast; long task from SVG/paint under Xvfb | ~0.8 ms JS total, 0 long tasks this run (paint variance remains under Xvfb) |
| Rapid nav (40 switches / 60 ms apart) | individual renders up to ~360 ms; highlight studio rebuild ~150 ms+ | 40 page switches total JS 1.51 s (max 109 ms; Compare ~95 ms, Highlights ~90 ms), heap 7.74 → 7.45 MB, route stack 66 |
| Idle 10 s | `env:get` every 10 s (plus Windows `tasklist` spawn) | **0 poll IPC during idle**; no long tasks; renderer task time ~22 ms / 10 s |
| RSS (Electron tree) | ~0.9 GB baseline | ~0.9 GB (no regression; caches bounded) |

## Electron-as-Node recording helper evaluation (2026-12-25)

Evaluated replacing bundled Node.js `22.12.0` (82.8 MB `node.exe`) with the app's own Electron executable run via `ELECTRON_RUN_AS_NODE=1`.

- **Compatibility evidence (Linux only; no Windows runtime validation claimed):** Electron `44.9.1` runs as Node `24.22.0` / N-API `10`; the vendored N-API `demoparser2` binary loads and parses real demos, and `scripts/hud.cjs` produced byte-identical JSON on a real demo. `ELECTRON_RUN_AS_NODE=1` also works on the packaged Linux app executable. The pinned FragLight sidecar would still need a change to set `ELECTRON_RUN_AS_NODE=1` when spawning its helper (and RunAsNode fuse/Windows packaged-exe validation would be required).
- **Runtime measurements (same real demo `hud.cjs hud/keys` workload, Linux):** Electron-as-node used ~5–8 % more user CPU time (52.3/52.9 s vs 48.2/50.7 s), ~45 MB more peak RSS (504 MB vs 459 MB), ~+20 ms per trivial launch (10 launches 0.76 s vs 0.56 s) and ~+41 MB trivial RSS (97 MB vs 56 MB).
- **Recommendation: do not switch.** Disk/bundle savings are explicitly out of scope, and every runtime metric is equal or worse; the sidecar/packaging/security surface would grow for no runtime benefit. Keep the pinned Node `22.12.0` helper as-is. Revisit only if a future Node/Electron runtime maintenance reason outweighs this evidence.

## Follow-up pass: 12-demo corpus, 1080p/1440p (2026-12-25)

Scope: full 12-demo local corpus (`demos/`, gitignored) parsed cache seeded into a fresh temp userData per
run (empty `derived.json`, same omitted aim/track extras as before). Benchmarks were run headless through
`scripts/perf-bench.js --xvfb --screen 1920x1080` and `--screen 2560x1440` (the harness now defaults to
1920x1080, supports `--xvfb` to force Xvfb even when `DISPLAY` is set, and records `meta.xvfbScreen` plus
the actual `window` / `screen` / `dpr`). At 1920x1080 the app window was 1690x972 (dpr 1); at 2560x1440 it was
1959x1127 (dpr 1.15 from Xvfb/Chromium scaling). Local raw JSON: gitignored `eval/perf/`
(`baseline-12-1920x1080.json`, `after-12-1920x1080.json`, `baseline-12-startup-1920x1080.json`,
`after-12-startup-1920x1080.json`, plus the 2560x1440 interactive pair and profiling logs).

### What changed

1. **Eliminated layout-forcing scroll reads/writes on page navigation** (`src/renderer/app.js`, `scene.js`, `highlights.js`):
   - `renderContent` was still writing `scrollTop = 0` / `scrollLeft = 0` after every render, which forces a
     synchronous layout of the new page (40-100 ms on Compare/Themes/Highlights), and reading the old offsets could
     flush the previous page's layout too. It now uses a `scrollMemory` WeakMap fed by one passive capture scroll
     listener: same-key renders restore only non-zero remembered offsets, new-key renders reset only when non-zero,
     and a top-of-page render touches no scroll property at all.
   - `navScrollSnapshot` / `navApplyScroll`, `renderDetail`, and the Highlight studio sidebar use the same remembered
     offsets instead of reading `scrollTop`/`scrollLeft` during renders. `Scene.follow` no longer probes
     `scrollHeight`/`clientHeight` on every navigation (that alone was ~30 ms on Highlights); it follows the known
     view/detail scroller and its remembered offset.
2. **Render only offscreen cards/groups when scrolled** (`src/renderer/styles.css`):
   - `content-visibility: auto` + `contain-intrinsic-size` on `.hl-card` (long Highlight queues), `.cmp-group`
     (Compare columns below the fold) and `.theme-prev` (smaller-window Theme galleries). No render-skip signatures
     or state-dependent DOM branches; content stays in the DOM and behaves the same when scrolled into view.
     Intrinsic sizes approximate the rendered card/row height so scrollbars stay close and then refine per card.
3. **Compare page: one initial render, incremental local baseline, no eager benchmark fetch**
   (`src/renderer/review.js`, `community-baseline.js`):
   - `cmpMenu` accepts a lazy item thunk; the Compare bench picker fetches `bench:get` only when its menu opens instead
     of triggering a full Compare re-render during page load.
   - `CommunityBaselineUI.compareSection` updates its own `display: contents` host when `baseline:compare` resolves
     instead of calling `renderCompare()` again for the whole page. Compare now renders once on first open.
   - `candidatePoolSync` (`src/main.js`) no longer includes `baselineCache.key` in cached pool keys when a demo has no
     aim facts (no baseline flags can be merged then). Building the baseline cache from another tab used to
     invalidate and rebuild all 12 candidate pools on the first `highlights:queue` call.
4. **`syncFinishKey` is event-driven** (`src/main.js`, `src/lib/hlaeSession.js`):
   - Removed the unconditional 1 s main-process interval. `Cs2SessionManager` and `HlaeSession` report state
     changes through an `onChange` callback (session start/stop, console socket connect/close); training/scenario/
     practice/watch paths call `syncFinishKey()` when they change `training` or `sessions.viewer`. F3 registration
     still follows the same `want` predicate, with zero idle timer wakeups.
5. **Heavy one-time worker passes profiled separately** (no UI-loop change needed):
   - `extractTrack` and `extractIntegrity` run inside the existing serialized `parseWorker` queue, only on first
     Radar/Integrity/Aim demand (never during startup/UI loop). Measured on the largest local demos on this old
     laptop while another local CPU build was running (so conservative): `vitality-vs-mouz-m3-dust2.dem` (442 MB)
     track ~60 s, integrity/aim ~49 s; `natus-vincere-vs-furia-m3-inferno.dem` (366 MB) track ~55 s. Result
     serialization on the main thread is small for integrity/aim (~15 KB + ~240 KB JSON, <10 ms here) and the track
     artifact is written as a ~2 MB packed binary; the expensive tick work stays off the main thread and serialized
     with parsing/other passes. Keep these demand-only; no startup prefetch was added.

### Measured results (12-demo corpus, headless Xvfb 1920x1080, 2 startup runs + interactive pass)

Baseline = `HEAD` before this pass; after = this commit. All timings are ms unless noted. Headless software
rendering and host load vary; the large DOM/scroll improvements are consistent across both 1080p and 1440p runs.

| Area | Before (1080p) | After (1080p) |
| --- | --- | --- |
| Startup wall to page / boot-ready (2 runs) | 2.90-3.44 s / 5.30-5.97 s | **1.99-1.99 s / 3.31-3.44 s** |
| Startup summaries settle wait | 825-922 ms | **356-376 ms** |
| Startup `renderOverview` total (5 calls, max) | 594-642 (max 265-284) | **96-109 (max 43-44)** |
| Startup `rerender` / `renderDemoList` total | 250-259 / 106-108 | **49-63 / 41-45** |
| Startup `demos:list` main IPC | 3.8-4.8 | **2.7-2.8** |
| Cold page switch `applyPageView` (overview/matches/highlights/aim/maps/compare/clips/training/downloads/settings/themes) | 46.2 / 46.4 / 79.4 / 32.4 / 48.3 / 205.1 / 5.7 / 4.1 / 8.2 / 49.7 / 106.5 | **13.9 / 3.2 / 8.7 / 1.7 / 4.0 / 32.1 / 0.9 / 1.2 / 1.1 / 5.1 / 13.3** |
| Compare cold `renderCompare` (3 calls, max) | 481 (max ~205) | **31 (1 call)** |
| Compare warm `renderCompare` | 135.3 | **19.4** |
| Compare warm page switch action / task | 237.1 / 153.8 | **121.6 / 103.0** |
| Theme cold `renderThemes` | 105.0 | **12.5** |
| Theme warm `renderThemes` | 27.9 | **3.7** |
| Highlights cold `renderHighlights` (4 calls, max) | 429.4 (max ~205) | **56.8 (max ~20)** |
| Highlights warm `renderHighlights` (2 calls) | 115.9 | **23.5** |
| Highlight search 4 keystrokes: debounced render / long task | 49.6 ms / 50 ms | **12.7-19 ms per render**; the 12-demo pass overlapped an unrelated players-list rerender (2 renders, one 67 ms paint task); isolated run 0 long tasks |
| Main `highlights:queue` (8 calls, total / max) | 450.1 / 378.3 | **71.5 / 11.6** |
| Match tab renders (scoreboard/deaths/duels/economy/weapons/heatmap/highlights) | 5.2 / 2.8 / 4.6 / 7.4 / 10.1 / 4.0 / 6.1 | **4.0 / 2.0 / 3.2 / 7.4 / 7.2 / 2.1 / 3.3** |
| Rapid nav 40 switches: action / renderer task / long tasks | 7.30 s / 5.91 s / 30 (3.45 s) | **3.22 s / 1.65 s / 6 (0.54 s)** |
| Rapid nav layout / style recalc | 2.21 s / 1.65 s | **0.40 s / 0.37 s** |
| Theme switch (2 changes): action / JS `applyTheme` / long task | 181.6 / 1.5 / 258 | ~173 / 1.2 / ~155 (software paint variance; see below) |
| Idle 10 s renderer task | 438 | **161** (0 poll IPC, 0 long tasks both) |
| Electron tree RSS | ~1.03 GB | ~1.03 GB (no regression) |

At 2560x1440 (same harness, `--screen 2560x1440`), key before -> after numbers: Compare cold
`renderCompare` 523.3 -> 43.9, warm 153.7 -> 16.6; Theme cold `renderThemes` 102.0 -> 13.2; Highlights cold
`renderHighlights` 420.7 -> 52.1; rapid nav action 5.92 s -> 3.47 s (long tasks 23 / 2.36 s -> 10 / 0.97 s);
main `highlights:queue` total 453 -> 68 (max 364 -> 13). Startup was not re-run at 1440p (renderer/UI scaling
dominates; 1080p startup table above is the reference).

### Remaining / caveats from this pass

- First Theme render JS is now ~12.5 ms (was ~105 ms), but the Theme gallery still contains ~44 live previews
  with SVG pattern masks and team-logo SVG filters. Under software Xvfb the first paint and theme-switch paint
  still produce occasional ~60-150 ms style/paint tasks (`RecalcStyleDuration` ~50-80 ms) with a large variance between
  runs; `applyTheme` JS itself is ~1 ms. This is a software-raster/GPU-bound paint cost, not JS/DOM building;
  validate on a real desktop/GPU and Windows before changing the visual filter design. `content-visibility` on
  `.theme-prev` helps smaller windows/more rows but nearly all previews are in view at 1080p.
- Offscreen intrinsic sizes are estimates (card/group height fallback); scrollbars may adjust slightly as
  offscreen cards/groups render on scroll. No behavior/UI semantics changed; if undesired, remove the single CSS
  rule per selector.
- Startup after-pass shows 3 long tasks (~270-279 ms total) while wall-to-boot-ready fell by ~2 s: layout/style
  work that the old synchronous scroll writes pulled into `renderOverview` is now done as normal later tasks.
  Total renderer task/layout time fell; this is mostly first-paint cost under software Xvfb and should be checked on
  a desktop/GPU/Windows host.
- Cold one-time main derived aggregates (`profile:get` ~150 ms, `lobby:get` ~250 ms, `weapons:all` ~110-155 ms)
  are still computed on first launch and persisted in `derived.json`; subsequent launches read the cache. They are
  unrelated to the renderer wins above and remain candidates for a future background precompute/chunking pass.
- Heavy one-time Radar/Integrity/Aim worker passes remain 50-60 s on the largest 442 MB demo on this host
  (single-threaded demand-only passes inside the serialized parse queue); they never run on the UI startup loop.
- Theme-switch real GPU/Windows paint, Windows `tasklist`/env polling idle impact and real-machine startup/RSS remain
  deferred under the Windows runtime validation item in `TODO.md`.

## Follow-ups / known remaining costs

- Compare page (~80–120 ms on 2 demos) and first Theme render (~100 ms) still build many DOM nodes; test/optimize on the full 12-demo corpus before further caching (avoid fragile render-skip signatures).
- Theme switch paint of the complex team-logo SVG filter can still produce a long paint frame under software Xvfb; JS `applyTheme` itself is ~0.4 ms.
- `syncFinishKey` in main still ticks every 1 s (tiny; global F3 shortcut lifecycle could be made event-driven later).
- First-use radar track/integrity/aim worker passes are data-heavy (not UI loop); their one-time cost is unchanged and worth profiling separately on larger demos.
- The 12-demo corpus is available in gitignored `demos/`; run `node scripts/perf-bench.js --demos <folder> --userdata <parsedCache>` to check scaling of `highlights:queue`, list filtering, and Match/Highlight pages.
- Windows real-machine validation (Xvfb/Electron startup and software paint differ from the friend's desktop) remains deferred like other Windows runtime validation.

## Follow-up: keyed localization migration (2026-12-26)

Scope: replace per-node English-source reverse lookup with explicit catalog-key descriptors in the
priority renderer areas (Highlight studio/cards, recording dialogs/director, clip preview, demo
list/filters, match detail frame, clips library, shared player/side pickers and community-baseline
flag UI), and refresh a keyed page in place on a language switch instead of rebuilding it. Legacy
`trText`/`h()` source lookup remains for untouched modules.

### What changed

- **Renderer i18n (`src/renderer/i18n.js`, `src/renderer/ui-kit.js`):**
  - Added keyed descriptors: `loc(key, vars)`, computed `locFn(fn)`, `locText(key, vars)`; `h()`
    accepts descriptors and `hL()` is the keyed/raw builder (plain strings in `hL` are user/data text
    and never enter the catalog lookup). A cached descriptor is reused for no-var keys; the active
    per-language map is looked up directly instead of through `translationFor(current)` on every node.
  - Bound text/attributes store their key/vars directly on the DOM node; `I18n.setLanguage()` runs
    `refreshLocalized()`, which walks the live document once and updates only changed text/attributes.
    No per-node registry, WeakRef/FinalizationRegistry or DOM rebuild is involved.
  - `renderKeyedContent()` marks a fully keyed container (`__i18nKeyed`); `app.js saveLanguage()`
    skips `rerender()` for keyed views (Settings and legacy pages keep the rerender fallback).
  - Fixed a template-index `minLen` bug in both `src/lib/i18n.js` and `src/renderer/i18n.js`:
    multi-placeholder templates multiplied the whole string per placeholder, so reverse lookups with
    two or more captures (e.g. `FFMPEG_MISSING:`/`HLAE_MISSING:` main-process errors and
    `{shown} of {total} shown`) could not match. Single/multi-placeholder literal bounds are now
    computed once; existing specificity ordering is unchanged.
- **Priority renderer modules:** `highlights.js`/`highlights-match.js` use `hL`/`loc`/`locFn` and
  `renderKeyedContent` (Highlight studio cards, queue bar, filters, stack picker, empty/error states,
  tag chips/reason lines); `format.js` adds key maps for tag labels/tooltips and localizes derived
  score-reason tokens; `recording-ui.js`, `recording-director.js`, `clip-preview.js`, `demos-ui.js`,
  `match-detail.js`, `clips-ui.js`, `community-baseline.js` flag UI, `map-art.js` thumbnails and the
  shared `select`/`cmpMenu`/`playerMenu`/`sideTag` helpers use descriptors or `hL` raw text.
  `recording-ui.js` also localizes recording-engine progress steps (`Starting…`, `Done – n clips
  saved`, processing/encoding/fitting) and the missing recording error templates.
- **Copy coherence:** added/updated EN/HU catalog entries for microcopy that previously fell through
  or stayed mixed-language: localized highlight reason tokens (lanes, sequence/clutch/pressure/
  execution/impact, trades, range, penetration, etc.), `Bomb pressure`/clutch tags, `HS %`, `MONTAGE`,
  `★★★ or better`, "this player" fallback, recording progress/step strings, `FFMPEG_MISSING`/
  `HLAE_MISSING`/clip-finalization error templates, `update failed` fallback and clip-preview's
  no-frames error. Existing Hunglish CS2 terms (Clutch, ACE, Flick, etc.) are preserved.
- **Benchmark (`scripts/perf-bench.js`):** interactive scenario now also measures four Highlight-studio
  language switches (`highlightsLanguageSwitch`) and records whether the view is keyed.

### Measured results (12-demo corpus, Xvfb 1920x1080)

Same-session comparison of baseline `14b3768` (temp checkout) and this branch, same seed userData and
demos, `node scripts/perf-bench.js --demos ... --userdata ... --scenarios interactive --xvfb --screen
1920x1080` (`eval/perf/loc-after3.json` local gitignored artifact). Headless software-rendered runs vary;
the DOM/rebuild deltas are structural and consistent.

| Area | Before (14b3768) | After (keyed branch) |
| --- | --- | --- |
| Highlight search debounced `renderHighlights` (1 render) | 29.6 ms | **19.3 ms** |
| Highlight studio language switch (4 switches): total action | 1440 ms | **813 ms** |
| … `renderHighlights` calls / rerender calls | 4 / 409.7 ms | **0 / 0 ms** |
| … CDP Layout duration | 258.5 ms | **151.3 ms** |
| … long tasks total | 868 ms | **552 ms** |
| … document DOM node delta during switches | +4377 | **+232** (page kept: 2008 → 2008 nodes) |
| Cold Highlights page `renderHighlights` (4 calls total) | 169.9 ms | **136 ms** |
| Warm Highlights page `renderHighlights` (2 calls total) | 33.9 ms | 39.5 ms (within run variance) |
| Rapid nav 40 switches: action / frames | 3.91 s / 24 frames | 4.03 s / 21 frames (same range) |
| Settings language switch (legacy rerender path) | 136 ms | 130 ms (unchanged) |

Caveat: style/paint recalc under software Xvfb still dominates the language-switch tail (updating
hundreds of text nodes in place still recalculates text/layout; ~201 ms recalc vs ~229 ms before) and
the synthetic Node microbenchmark shows a small per-node descriptor/binding cost relative to the
already-cached legacy lookup; the real harness renders fewer JS ms on Highlight search/cold page and
avoids rebuilding the studio DOM and its script cost on language switches. Windows/GPU paint behavior
and real-machine startup remain deferred like the rest of the Windows runtime validation.
