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

## Follow-up pass: P1 boot/render/main scheduling + P3 accessibility polish (2026-12-26)

Scope: the performance/UX phase from `monolith-decomposition-plan.md` on branch
`feature/recording-engine-handoff` (baseline `7e00da7`). No dependency/framework changes, no IPC or
cache-format changes, no visual redesign. Local raw paired benchmarks are gitignored under
`eval/perf/` (`p1-paired-*.json`); method is the same `scripts/perf-bench.js --xvfb` harness with the
12-demo seeded corpus (parsed `demo-data/`, cold `derived.json` removed so every run pays first-run
aggregates). A clean `git archive 7e00da7` copy was benchmarked side by side on the same host/session.

### What changed

- **Main lazy Steam protocol stack** (`src/lib/steamClient.js`): `steam-user`, `globaloffensive`,
  `steam-session`, `globaloffensive/language` and protobufs were top-level requires (~1.1 s + ~250 ms
  in Electron) even though they are only needed on a real Steam sign-in/storage read. They now
  lazy-load on first use; `SteamClient` construction keeps its same contract/status.
- **Main window creation overlap + startup marks** (`src/main.js`): the main window is created before
  optional service wiring (economy sidecar service/popout, dependency manager, cookie watchers) and
  IPC registration so renderer script loading overlaps them; opt-in `perf.mark` milestones were added
  for core-ready/services/env/window-created/ipc-ready/background/warmup. `startAutoProcessing`,
  auto checks and timers keep their behavior.
- **Main cold derived aggregate cache/warmup** (`src/main.js`, `src/lib/store.js`,
  `src/lib/deaths.js`, `src/lib/demoService.js`, `src/lib/weapons.js`):
  - `DemoStore.readEvents` keeps up to 16 parsed event payloads (was 8) so the 12-demo corpus is not
    re-parsed across `profile:get` -> `lobby:get` -> `weapons:all` (bounded memory: ~25 MB heap for 12).
  - `deathTagCounts()` computes every player's death tags in one pass (`deathOf` shared with
    `reviewDeaths`, exact same output verified on the 12 local demos + new unit test) instead of
    rebuilding per-round kill/damage maps per player in `lobbyOf`.
  - `buildWeapons()` hoists the misnamed-gun set out of the shot loop and counts fired shots in one
    pass instead of two.
  - `warmColdAggregates()` warms `summaryOf` / `lobbyOf` / `weaponTotalsOf` one demo per tick while
    the renderer loads its scripts (idempotent with the versioned `derived.json` cache; yields between
    demos so IPC stays responsive), so the first renderer requests hit caches.
- **Renderer deferred script loading + boot scheduling** (`src/renderer/index.html`,
  `src/renderer/app.js`, `src/renderer/topbar.js`, `src/renderer/utility-ui.js`):
  - Every renderer classic script now has `defer` (same document order and shared lexical globals);
    the boot IIFE waits for `DOMContentLoaded` when `document.readyState !== 'complete'` so all page
    modules finish executing before first render. Fetches overlap instead of serializing.
  - `settings` + `i18n` are fetched in parallel; `env` and `radarMaps` are prefetched alongside them
    and applied once i18n/theme are ready (`refreshEnv(preloaded)` avoids a second IPC).
  - Non-visible boot work (`loadClipCount`, `loadUtility`, `listDownloads`) is scheduled via
    `requestIdleCallback`/fallback timeout after the first demo list paint; the Utility page also
    triggers `loadUtility` on demand with in-flight promise sharing, so opening it early never stalls.
- **P3 accessibility/UX polish** (shell + active domains, EN/HU keys reused, no copy changes):
  - `ui-kit.js` modals: `role="dialog"`, `aria-modal="true"`, `aria-labelledby` from the first heading,
    initial focus into the dialog, Tab/Shift+Tab focus trap, Escape closes (honouring `onClose:false`),
    focus restore to the opener, single listener across progress-modal replacements, toast
    `role=status`/`alert`; shared `#toasts` live region (`aria-live=polite`).
  - Topbar: aria-labels on icon-only GitHub/gear/rescan buttons, player-search/match-search labels,
    gear menu `aria-expanded`/`role=menu`/menuitem + ArrowUp/Down navigation and Escape focus return.
  - Consistent `:focus-visible` ring for all buttons/links/selects/inputs/textareas (component-specific
    rings still win), modal container suppresses its own focus outline.
  - Match tabs expose `role=tablist`/`tab`/`aria-selected` and ArrowLeft/Right switching; Clip card
    icon-only actions get `aria-label`; Compare shows a lobby-load error with retry; clips/recording/
    highlight loading/empty/error/retry states already existing were left intact.

### Measured results (paired baseline `7e00da7` vs this branch, 12-demo seeded corpus)

Startup table is the median of 3 cold runs at 1920x1080; interactive tables are same-session single
pairs (two 1440p after runs where noted). Headless software rendering/host load still varies ~10-30%.

| Area | Before (`7e00da7`) | After |
| --- | --- | --- |
| Startup wall to CDP page | 3.03 s | **0.83 s** (-73%) |
| Startup wall to boot-ready | 5.55 s | **2.13 s** (-62%) |
| Startup summaries settle | 581 ms | **446 ms** (-23%) |
| Renderer `DOMContentLoaded` | 1.54 s | **0.79 s** (-49%) |
| Main module require time (`main:app-path-set.moduleMs`) | 2.13 s | **0.15 s** (-93%) |
| Main `did-finish-load` | 1.92 s | **1.08 s** (-44%) |
| Startup long tasks (3 runs) | 3 / 354-465 ms | **1-2 / 148-253 ms** |
| Startup renderer RSS | 1,048 MB | **941 MB** (-10%) |
| Cold `profile:get` / `lobby:get` / `weapons:all` (startup runs / interactive) | 208-229 / 328-445 / 172-210 ms | **17-22 / 19-22 / 1-2 ms** |
| Cold `demo:analyze` x12 total (startup runs) | 530-693 ms | **356-409 ms** (-28%) |
| Startup `renderOverview` / `renderDemoList` / `rerender` totals | 159-217 / 73-102 / 77-109 ms | **126-137 / 41-50 / 46-56 ms** |
| `demos:list` main IPC | 3.7-5.5 ms | **2.5-4.8 ms** (unchanged fast) |

Interactive 1920x1080 (cold page unless noted; task/layout/style from CDP metrics):

| Area | Before | After |
| --- | --- | --- |
| Cold Matches action / task / `renderDetail` JS | 308.4 / 371.2 / 63 ms | **229.5 / 247.1 / 31 ms** |
| Cold Highlights task / `renderHighlights` JS | 318.7 / 97 ms | **234.1 / 65 ms** (action noisy 124->208) |
| Cold Compare action / task / `renderCompare` JS | 225.5 / 251.7 / 37 ms | **174.2 / 191.5 / 33 ms** (1440p JS 115->39-54 ms) |
| Cold Settings action / task / `renderSettings` JS | 128.6 / 127.2 / 15 ms | **111.1 / 83.4 / 10 ms** |
| Cold Themes action / task / `renderThemes` JS | 208.2 / 315.4 / 17 ms | **174.9 / 266.0 / 13 ms** |
| Warm Matches task | 189.6 ms | **87.0 ms** |
| Warm Compare task | 133.6 ms | **110.2 ms** |
| Highlight search debounced render JS | 58.1 ms (2 calls) | **34.7 ms (2 calls)** (paint/action variance) |
| Highlight studio language switch (4x) task / long tasks / nodes | 469.4 ms / 3 (300 ms) / 2008 | **387.6 ms / 3 (250 ms) / 2008** (1440p paint variance, see caveats) |
| Rapid nav 40 switches action / renderer task / layout / style / long tasks | 4.14 s / 2.68 s / 491 / 589 ms / 15 (1.34 s) | **3.42 s / 2.05 s / 413 / 416 ms / 8 (0.75 s)** |
| Idle 10 s renderer task / long tasks / poll IPC | 270 ms / 0 / 0 | **226 ms / 0 / 0** |
| Electron tree RSS (interactive, 1080p) | 1,087 MB | **981 MB** (-10%) |

At 2560x1440 the startup/aggregate wins are identical (main IPC `profile:get` 188->26,
`lobby:get` 492->25, `weapons:all` 210->1.8, `demo:analyze` 706->469 ms). A second 1440p interactive
run showed rapid-nav action 4.43 s -> 4.32 s (-2.5%), renderer task 3.02 s -> 2.82 s (-6.7%), long
tasks 13 (1.69 s) -> 14 (1.54 s), and cold Compare JS 115->54 ms; headline paint/language-switch
metrics swing widely under software Xvfb between runs (e.g. 1440p after language switch task 695-1265 ms
vs before 336 ms) even though the keyed page path was not changed in this pass — treat 1440p paint
deltas as noise until checked on a real GPU/Windows host.

### Verification and remaining items

- Local full suite: **696 tests / 691 pass / 5 skipped** (new: `tests/deaths.test.js`,
  `tests/weapons.test.js`, `tests/store-events-cache.test.js`, `tests/modal-a11y.test.js`,
  `tests/steam-client-lazy.test.js`, plus boot-defer/aria/lobby-tag assertions in
  `pages.test.js`/`topbar.test.js`/`demo-service.test.js`). Local `oxlint`/`oxfmt` still crash
  (`Illegal instruction`) on this CPU: style matched manually, CI to verify.
- Headless Electron smoke: boots with deferred scripts, `state.settings/i18n/env/radarMaps` present,
  utility/settings pages render on demand, modal role/focus/Escape/focus-restore checks pass, screenshot
  written. 1100x680 screenshots (EN, 12-demo corpus) inspected for Overview/Highlights/Settings/Clips/
  Compare: layout unchanged.
- Deliberately **not** implemented: page render-skip signatures for Compare/Themes/Overview/Highlights.
  Reviewing the state/mutation surface (direct `renderDetail`/`renderHighlights`/`renderOverview` calls
  from modules, filters, clips queue, language/theme/player changes, async baseline updates) showed
  stale-DOM risk that cannot be ruled out cheaply; kept the existing sound `Pages` registry/repaint and
  keyed-i18n in-place updates instead. Revisit only with explicit invalidation hooks per page and
  characterization tests.
- Remaining: M3 training service/IPC and M5 auto-process/downloads extraction still pending
  (plan handoff); heavy one-time Radar/Integrity/Aim worker passes unchanged; Windows/GPU paint and
  real-machine startup/RSS validation deferred. Local paired baseline source copy under gitignored
  `eval/p1-baseline-src` was removed/left local only.
