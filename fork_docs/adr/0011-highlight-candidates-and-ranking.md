# ADR-0011: Highlight candidates, moments, roster and configurable ranking

- **Status:** accepted direction; scoring details and defaults still open
- **Date:** 2026-12-22

## Context

The friend plays in a 3–5 stack and records 8–15 demos per session. He manually takes notes and sifts through rounds for funny or impressive moments. A multikill-only rule misses an insane single flick or smoke headshot, while a round-level score hides which kill was actually worth watching.

Upstream `highlights.js` currently produces **at most one highlight per player per round**, combining multikills, clutches and special kills into one clip. It already has useful tags and raw signals (`killMoves.js`, `aim.js`, `integrity.js`), but the review unit is too coarse and the ranking is not tuned to this group.

## Decision

- **Separate moment candidates from sequence/clip candidates.**
  - An **individual moment** is one notable action: a flick headshot, first-bullet kill, wallbang, smoke kill, no-scope, clutch-winning kill, etc.
  - A **sequence** groups related moments: fast multikill, 3K/4K/ACE, clutch, retake, trade chain, round highlight.
  - A player/round may produce several independent moment candidates. A round-level highlight remains an optional grouping/clip suggestion, not the only unit.
- **Candidate records** should be self-describing: stable id, demo/match id, player SteamID64 and name, round, tick, demo seconds, window start/end, tags, metrics/evidence, score, confidence and a short explanation. Sequence candidates reference their member moments.
- **Roster by SteamID64.** Configure the regular friend group by SteamID64 (names change; use a local config file/settings entry, not a new parser dependency). Generate candidates for **every tracked roster player** present in a demo, not only the logged-in user, and retain all players for team context, flash assists and teammate interactions. See ADR-0016 for the team-wide rework.
- **Configurable explicit scoring first.** Start with transparent per-moment attributes and sequence bonuses, configurable weights/thresholds; no ML initially. Single-kill highlights must be able to rank high without a multikill. Preserve existing signals and add the missing ones incrementally (see [`../highlight-pipeline.md`](../highlight-pipeline.md)).
- **Manual approval stays.** Detection should maximize useful recall and explain why a moment was selected; the friend decides what gets recorded and edited.
- **Local feedback loop.** Let the friend mark candidates as good / not interesting / missed. Store that feedback locally so weights and thresholds can be tuned after 20–50 matches; do not build a training pipeline yet.
- **Reuse existing raw facts.** `killMoves.js`, `aim.js`, `integrity.js`, `deaths.js` and `highlights.js` are the starting point; thresholds currently used as defaults (for example 25° flick sweep over 16 ticks and 200 ms highlight fast-reaction threshold) are calibration values, not universal definitions.

## Consequences

- The UI and recorder must move from "one highlight per round" to candidate/segment records; old highlight shapes are invalidated (no compatibility work).
- More candidates will appear; filtering, grouping and ranking become more important than raw detection count.
- Ranking remains explainable and tunable, with evidence shown to the friend.
- Roster config and feedback data are local-only and disposable.

## See also

- [`../highlight-pipeline.md`](../highlight-pipeline.md)
- [`../highlight-recommendation-design.md`](../highlight-recommendation-design.md)
- [`0010-analysis-pipeline-and-data-model.md`](0010-analysis-pipeline-and-data-model.md)
- [`0014-davinci-handoff-and-export.md`](0014-davinci-handoff-and-export.md)
- [`0016-team-wide-highlight-generation.md`](0016-team-wide-highlight-generation.md)
