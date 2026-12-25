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
   - `renderContent` read `scrollTop` back after `replaceChildren`, forcing synchronous layout of the new DOM. It now reads old offsets before replacing and assigns without reading back.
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

## Follow-ups / known remaining costs

- Compare page (~80–120 ms on 2 demos) and first Theme render (~100 ms) still build many DOM nodes; test/optimize on the full 12-demo corpus before further caching (avoid fragile render-skip signatures).
- Theme switch paint of the complex team-logo SVG filter can still produce a long paint frame under software Xvfb; JS `applyTheme` itself is ~0.4 ms.
- `syncFinishKey` in main still ticks every 1 s (tiny; global F3 shortcut lifecycle could be made event-driven later).
- First-use radar track/integrity/aim worker passes are data-heavy (not UI loop); their one-time cost is unchanged and worth profiling separately on larger demos.
- The 12-demo corpus is available in gitignored `demos/`; run `node scripts/perf-bench.js --demos <folder> --userdata <parsedCache>` to check scaling of `highlights:queue`, list filtering, and Match/Highlight pages.
- Windows real-machine validation (Xvfb/Electron startup and software paint differ from the friend's desktop) remains deferred like other Windows runtime validation.
