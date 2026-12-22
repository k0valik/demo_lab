# ADR-0014: External finishing boundary — clips and metadata for DaVinci Resolve

- **Status:** accepted direction
- **Date:** 2026-12-22
- **Updated:** 2026-12-22 — inherited sharing/gallery features remain; no new NLE work

## Context

The friend already makes funny compilations and fragmovies and edits them in DaVinci Resolve (or another NLE). The app's value is reducing the time spent finding and recording good moments, not recreating a video editor. Existing HLAE/CS2 + ffmpeg recording and clip-library code already produces clips; the fork should hand those to the friend cleanly.

The app remains a centralized "my CS2" app; inherited gallery/sharing/export features are retained as-is and not part of active iteration (ADR-0015).

## Decision

- **The app ends at recorded clips plus review/export metadata.** Demo ingestion, analysis, candidate review, manual selection/queue, HLAE/CS2 + ffmpeg recording, and local clip library belong in the app. Final cutting, color, audio, music, titles and pacing stay in DaVinci Resolve or another external tool.
- **Recording queue consumes candidates/segments** (ADR-0011), not only round highlights. Manual selection remains required; recording can group jobs by demo and show progress/cancel.
- **Export a local handoff manifest** alongside clips. At minimum: clip file path, demo/match id, map, date, player SteamID64/name, round, tick and demo time, tags, score/evidence summary, clip in/out and duration. A JSON/CSV manifest is enough initially; optional EDL/FCPXML/XML export can be investigated if DaVinci import saves manual work.
- **Deterministic, readable clip names** (date/map/round/player/tag summary) and an output folder/library that the friend can point DaVinci at. No cloud upload or account required for the handoff.
- **Keep inherited gallery/sharing/export features as-is.** Do not expand or iterate on public gallery/short-link publishing as part of the demo workflow; existing local clip export can remain available.
- Post-processing advice for the friend (pacing, sound, color, titles) can live in docs/notes, not as app requirements.

## Consequences

- Scope stays focused on discovery and recording rather than NLE features.
- The recorder/library data model must carry candidate metadata and segments so exported clips can be matched back to review evidence.
- DaVinci remains the friend's editing tool; no lock-in beyond a simple local manifest format.
- Existing sharing/gallery features remain untouched; web/hosted review stays deferred (ADR-0008).

## See also

- [`../review-workflow.md`](../review-workflow.md)
- [`0011-highlight-candidates-and-ranking.md`](0011-highlight-candidates-and-ranking.md)
- [`0015-active-development-focus.md`](0015-active-development-focus.md)
