# ADR-0005: Product direction — friendly demo review and highlight pipeline

- **Status:** accepted direction
- **Date:** 2026-12-22
- **Updated:** 2026-12-22 — concrete friend workflow and design docs added

## Context

The app should become a small local Windows utility for the friend group: review friendly CS2 demos and make highlight clips without upstream's unrelated feature set.

The friend plays competitive matches as part of a 3–5 stack and records demos. A session produces roughly 8–15 demos; he downloads them in CS2 after games, takes manual notes and edits compilations/fragmovies in DaVinci Resolve. Manually sifting every round for interesting kills is the bottleneck. Relying on multikill count alone misses great single kills (flick/smoke/wallbang headshots, fast reactions, etc.), and round-level scoring hides which individual moment was good.

## Decision

Focus the fork on this workflow:

1. **Local ingestion/archive:** scan CS2's replays folder and configured folders; fingerprint and archive demos because Valve replays expire. Manual CS2 download is acceptable; Steam download/login are likely removals.
2. **Parse once, recompute cheaply:** keep raw demo facts separate from derived signals and highlight candidates; changing scoring must not require re-parsing demos (ADR-0010).
3. **Moment + sequence candidates:** surface individual epic moments independently from multikills/clutches; allow multiple candidates per round and group them into clip suggestions (ADR-0011).
4. **Roster and configurable ranking:** identify the regular group by SteamID64; explicit configurable weights/thresholds; evidence/confidence shown; local feedback (good/not interesting/missed).
5. **Review UI in the existing Electron app:** match library/review, candidate queue with timestamps/explanations, 2D radar replay, optional aim/integrity context.
6. **Recording and handoff:** select/queue candidates, record clips via HLAE/CS2 + ffmpeg on Windows, keep a local clip library and export metadata for DaVinci Resolve (ADR-0014).
7. **External post-processing:** final editing/color/audio/music/titles stay in DaVinci Resolve; the app does not become an NLE.

Explicit non-goals: trading/inventory/investments, marketplaces, FACEIT, Steam storage login/download, training/scenarios/lineups, public gallery hosting, HLTV pro stats, standalone 3D Rust replay, backwards compatibility, built-in video editing, and web/Docker UI for now.

## Consequences

- Feature removals in ADR-0004 are justified by this direction.
- `main.js` and `renderer/app.js` need decomposition around the new domains (library/ingestion, analysis/candidates, review, recording, settings).
- Core parsing/analysis stays headless-friendly for Linux dev/testing; recording stays Windows-specific.
- Detection maximizes useful recall; the friend keeps manual approval over what gets recorded/edited.

## See also

- [`../product-direction.md`](../product-direction.md)
- [`../highlight-pipeline.md`](../highlight-pipeline.md)
- [`../review-workflow.md`](../review-workflow.md)
- [`../replay-and-maps.md`](../replay-and-maps.md)
- [`0010-analysis-pipeline-and-data-model.md`](0010-analysis-pipeline-and-data-model.md)
- [`0011-highlight-candidates-and-ranking.md`](0011-highlight-candidates-and-ranking.md)
- [`0012-2d-replay-and-map-strategy.md`](0012-2d-replay-and-map-strategy.md)
- [`0013-local-demo-ingestion-and-archive.md`](0013-local-demo-ingestion-and-archive.md)
- [`0014-davinci-handoff-and-export.md`](0014-davinci-handoff-and-export.md)
