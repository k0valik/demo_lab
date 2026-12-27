# ADR-0005: Product direction — centralized CS2 app focused on demo intelligence

- **Status:** accepted direction
- **Date:** 2026-12-22
- **Updated:** 2026-12-22 — app remains centralized; active focus is demo pipeline/highlight intelligence

## Context

The app should remain a local Windows "my Counter-Strike 2" utility for the friend group, not be reduced to a demo-only tool. Steam storage-unit login, inventory/investments, user comparison and other upstream features are useful and can remain.

The friend plays competitive matches in a 3–5 stack and records demos. A session produces roughly 8–15 demos; he downloads them in CS2 after games, takes manual notes and edits compilations/fragmovies in DaVinci Resolve. Manually sifting every round for interesting kills is the bottleneck. Multikill-only heuristics miss great single kills (flick/smoke/wallbang headshots, fast reactions, etc.), and round-level scoring hides which individual moment was good.

The fork's active development direction is **demo creation/parsing/demo intelligence**: local demo ingestion, parser integration, raw facts, derived signals, highlight candidates, review/recording and clip handoff. (The app-managed archive workflow was dropped 2026-12-24; users manage demos externally.) Inherited upstream features should not be iterated on unless they block this work or have a security issue (ADR-0015).

## Decision

Active focus:

1. **Local demo ingestion:** scan CS2's replays folder and configured folders; content fingerprinting avoids duplicate parsing. Steam GC/Community download remains available as an inherited feature; local folders are the friend-workflow path. App-managed demo archiving is out of scope (users archive/manage demos externally).
2. **Parse once, recompute cheaply:** keep raw demo facts separate from derived signals and candidates; changing scoring must not require re-parsing demos (ADR-0010).
3. **Moment + sequence candidates:** surface individual epic moments independently from multikills/clutches; allow multiple candidates per round and group them into clip suggestions (ADR-0011).
4. **Team-wide roster and configurable ranking:** identify the regular 3–5 player group by SteamID64; generate candidates for all tracked roster players present in each demo (not only the logged-in user); explicit configurable weights/thresholds; evidence/confidence shown; local feedback (good/not interesting/missed).
5. **Review UI in the existing Electron app:** match library/review, candidate queue with timestamps/explanations, 2D radar replay, optional aim/integrity context.
6. **Recording and handoff:** select/queue candidates, record clips via HLAE/CS2 + ffmpeg on Windows, keep a local clip library and export metadata for DaVinci Resolve (ADR-0014).
7. **External post-processing:** final editing/color/audio/music/titles stay in DaVinci Resolve; the app does not become an NLE.

Removal scope (ADR-0004): CS.Money, FACEIT and upstream auto-updater detachment only.

Inherited features (kept as-is, maintenance freeze): Steam storage login/inventory/investments/marketplaces except CS.Money, user comparison, Steam match downloads, training/scenarios/utility, gallery/sharing, HLTV comparison, 3D Rust viewer, themes.

## Consequences

- The fork stays useful as a centralized CS2 app while development concentrates on demo review/highlight discovery.
- `main.js` and `renderer/app.js` still need decomposition around the new demo domains, without stripping retained features unnecessarily.
- Core parsing/analysis stays headless-friendly for Linux dev/testing; recording stays Windows-specific.
- Detection maximizes useful recall; the friend keeps manual approval over what gets recorded/edited.
- Inherited features are not iterated; fix only core breakage/security.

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
- [`0015-active-development-focus.md`](0015-active-development-focus.md)
- [`0016-team-wide-highlight-generation.md`](0016-team-wide-highlight-generation.md)
