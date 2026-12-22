# ADR-0014: External finishing boundary — clips and optional metadata export

- **Status:** accepted direction
- **Date:** 2026-12-22
- **Updated:** 2026-12-22 — no specific NLE is required; clip library is the product boundary, metadata export is optional

## Context

The friend may make compilations and fragmovies in an external editor, but no specific NLE is a requirement. The app's value is reducing the time spent finding and recording good moments, not recreating a video editor. Existing HLAE/CS2 + ffmpeg recording and clip-library code already produces clips; the clip library is the product boundary.

The app remains a centralized "my CS2" app; inherited gallery/sharing/export features are retained as-is and not part of active iteration (ADR-0015).

## Decision

- **The app ends at recorded clips plus review metadata.** Demo ingestion, analysis, candidate review, manual selection/queue, HLAE/CS2 + ffmpeg recording, and local clip library belong in the app. Final cutting, color, audio, music, titles and pacing stay outside the app if the friend wants them.
- **Recording queue consumes candidates/segments** (ADR-0011), not only round highlights. Manual selection remains required; recording can group jobs by demo and show progress/cancel.
- **Optional local handoff manifest** alongside clips. At minimum: clip file path, demo/match id, map, date, player SteamID64/name, round, tick and demo time, tags, score/evidence summary, clip in/out and duration. A JSON/CSV manifest is enough initially; NLE-specific exports are not required.
- **Deterministic, readable clip names** (date/map/round/player/tag summary) and an output folder/library. No cloud upload or account required.
- **Keep inherited gallery/sharing/export features as-is.** Do not expand or iterate on public gallery/short-link publishing as part of the demo workflow; existing local clip export can remain available.
- Post-processing advice for the friend (pacing, sound, color, titles) can live in docs/notes, not as app requirements.

## Consequences

- Scope stays focused on discovery and recording rather than NLE features.
- The recorder/library data model must carry candidate metadata and segments so exported clips can be matched back to review evidence.
- No specific external editor is required; the clip library is usable on its own, with optional simple manifest export.
- Existing sharing/gallery features remain untouched; web/hosted review stays deferred (ADR-0008).

## See also

- [`../review-workflow.md`](../review-workflow.md)
- [`0011-highlight-candidates-and-ranking.md`](0011-highlight-candidates-and-ranking.md)
- [`0015-active-development-focus.md`](0015-active-development-focus.md)
