# ADR-0014: External finishing boundary — clips and optional metadata export

- **Status:** accepted direction
- **Date:** 2026-12-22
- **Updated:** 2026-12-25 — editor-oriented local handoff implemented: schema `demolab.editor-handoff` v1, four-file bundle (Markdown + self-contained HTML edit sheet, JSON, CSV), deterministic roles/acts/order/groups + duplicate/overlap flags and cut/trim/focus notes, Clips UI + CLI local export; recording finalization additively preserves review metadata. No NLE-specific export. 2026-12-24 — no specific NLE is required; clip library is the product boundary; handoff export should be editor-oriented (at-a-glance edit sheet + structured metadata), not just a raw field dump. Updated 2026-12-22: metadata export optional.

## Context

The friend may make compilations and fragmovies in an external editor, but no specific NLE is a requirement. The app's value is reducing the time spent finding and recording good moments, not recreating a video editor. Existing HLAE/CS2 + ffmpeg recording and clip-library code already produces clips; the clip library is the product boundary.

The app remains a centralized "my CS2" app; inherited gallery/sharing/export features are retained as-is and not part of active iteration (ADR-0015).

## Decision

- **The app ends at recorded clips plus review metadata.** Demo ingestion, analysis, candidate review, manual selection/queue, HLAE/CS2 + ffmpeg recording, and local clip library belong in the app. Final cutting, color, audio, music, titles and pacing stay outside the app if the friend wants them.
- **Recording queue consumes candidates/segments** (ADR-0011), not only round highlights. Manual selection remains required; recording can group jobs by demo and show progress/cancel.
- **Optional local editor-oriented handoff manifest** alongside clips for batches of roughly 20–50 clips. At minimum: clip file path, demo/match id, map, date, player SteamID64/name, round, tick and demo time, tags, score/evidence summary, clip in/out and duration. Beyond raw fields, it should give an editor at-a-glance signals: deterministic readable names, per-clip cards/table with kills/weapons/timeline/slow-mo markers, preset/camera/look summary, confidence/warnings/fallbacks, duplicate/overlap flags, and suggested sequencing/grouping (opener/build-up/climax/closer, by match/player/weapon/sequence) plus cut/trim/focus guidance so assembling a fragmovie does not require guessing from filenames. Offer human-readable (Markdown/HTML) plus JSON/CSV initially; NLE-specific EDL/FCPXML export is not required initially and remains optional later.
- **Implemented handoff bundle (2026-12-25):** local-only export from the Clips page or `scripts/export-editor-handoff.js` writes `editor-handoff.{md,html,json,csv}` into a chosen folder (no cloud/NLE dependency). The JSON schema `demolab.editor-handoff` v1 carries an executive summary, acts/roles/suggested order/groups/pacing, duplicate/overlap pairs, edit notes and per-clip facts (paths, durations, match/player context, score/confidence/lane/reasons/evidence, kill timeline/slow-mo markers, preset/camera/warnings/fallbacks, unknowns). Heuristics are deterministic and explicit about missing metadata. See [`../editor-handoff.md`](../editor-handoff.md).
- **Deterministic, readable clip names** (date/map/round/player/tag summary) and an output folder/library. No cloud upload or account required.
- **Keep inherited gallery/sharing/export features as-is.** Do not expand or iterate on public gallery/short-link publishing as part of the demo workflow; existing local clip export can remain available.
- Post-processing advice for the friend (pacing, sound, color, titles) can live in docs/notes, not as app requirements.

## Consequences

- Scope stays focused on discovery and recording rather than NLE features.
- The recorder/library data model must carry candidate metadata and segments so exported clips can be matched back to review evidence.
- No specific external editor is required; the clip library is usable on its own, with optional editor-oriented manifest export.
- Existing sharing/gallery features remain untouched; web/hosted review stays deferred (ADR-0008).

## See also

- [`../review-workflow.md`](../review-workflow.md)
- [`0011-highlight-candidates-and-ranking.md`](0011-highlight-candidates-and-ranking.md)
- [`0015-active-development-focus.md`](0015-active-development-focus.md)
