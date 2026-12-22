# ADR-0016: Team-wide highlight generation for the tracked roster

- **Status:** accepted direction; first implementation slice landed 2026-12-22 (per-match saved stacks + shared candidate pool)
- **Date:** 2026-12-22

## Context

The friend makes fragmovies/compilations from a 3–5 stack. Highlights are not only for the logged-in account: every tracked roster player in the match may have a moment worth clipping, and the friend needs to see them together and queue clips for any of them.

Current code is single-player oriented:

- `buildHighlights(data, steamid, opts)` generates highlights for one `steamid`; `analysis(file, data, steamid)` wraps one player's analysis.
- `highlights:all` defaults to `mySteamId()` (settings `steamId` or logged-in Steam user) and accepts an optional single player override; the renderer shows one selected player (`state.who`) at a time.
- `demos:list` summaries and auto-processing (`auto` path) compute highlights/summaries for `mySteamId()` only.
- Recording jobs carry a player SteamID, but the review queue is built from the currently selected player's highlights.

Shared raw facts and aim/move passes are already mostly player-agnostic (`demo.js`, `killMoves.js`, `aim.js`, `integrity.js` store facts for all players), so the main rework is orchestration, roster configuration, aggregation, UI and recording jobs rather than re-parsing demos.

## Decision

- **Tracked roster is separate from the logged-in account.** Configure 3–5 (or more) SteamID64s as the highlight roster. `settings.steamId`/logged-in Steam user remains for profile/inventory/self views, not as the sole highlight target.
- **Generate candidates for every tracked player present in each demo.** Loop candidate generation over roster players in one analysis pass from shared raw facts/derived signals; do not re-parse the demo per player. Tag candidates with player SteamID64/name, side/team and roster membership.
- **Team-wide review and recording.** The default review queue surfaces candidates across all tracked players (filterable/groupable by player/team/tag/map/match); recording jobs carry each candidate's player SteamID64 and can queue multiple players from one or several demos. Per-player views remain available as filters.
- **Roster awareness in library/auto summaries:** `demos:list`/auto-processing summaries should reflect tracked roster presence and highlight counts across tracked players, not only the logged-in user. Match review can still show full scoreboard/context for all participants.
- **Handle partial rosters:** only players present in a demo produce candidates; if roster players are split across teams or a subset plays, analyze all tracked players present and show their team/side. No reliance on player names for identity.
- **Keep existing per-player APIs where useful** (for match tabs, profile pages, tests), but add a team-wide orchestration/candidate aggregation layer rather than calling full `analysis()` from scratch for every player if expensive parts can be shared.
- **Update tests/UI/recorder:** add multi-player/team tests (multiple tracked players in one round/demo, queueing clips for different players, roster subset), update `highlights:all`/`demos:list` behavior and renderer player filters; old single-player assumptions are not preserved.

## Consequences

- The friend gets one team-oriented review queue instead of switching one profile at a time.
- More candidates appear per demo (3–5 players); filtering/grouping/ranking is essential.
- `analysis`/`buildHighlights` orchestration, main IPC, renderer highlights UI, auto summaries and recorder/library metadata need changes; raw parsing/cache stays shared.
- Old single-player highlight cache/shape is invalidated (no compatibility work).
- Profile/inventory/comparison features tied to the logged-in user remain unchanged as inherited features.

## See also

- [`0011-highlight-candidates-and-ranking.md`](0011-highlight-candidates-and-ranking.md)
- [`0015-active-development-focus.md`](0015-active-development-focus.md)
- [`../highlight-pipeline.md`](../highlight-pipeline.md)
- [`../review-workflow.md`](../review-workflow.md)

## Implementation update (2026-12-22)

The first implementation slice chose **per-match saved stack selection** over a separate global roster configuration for now:

- `src/lib/highlightAnalysis.js` builds one raw candidate pool per demo for all participants and ranks a selected stack at read time; cached raw kill-tick snapshots (`.snapshots.json`) avoid reparsing on scoring changes.
- `src/lib/matchStacks.js` stores explicit SteamID64 selections in local `<userData>/match-stacks.json` keyed by demo content id; validation drops unknown participants. Resolution order is saved stack → default single player (`settings.steamId`/logged-in/selected player) → none, so the app still displays highlights normally.
- `highlights:queue` / `stacks:set` replace the single-player `highlights:all` path; the Highlight studio participant picker shows all match participants grouped by side and reuses `src/renderer/party.js` (the Overview Party size heuristic) as a one-click Suggested stack. Suggested stacks are never saved automatically.
- `analysis()` / the match page return candidate-derived views for one point-of-view player; recording jobs, clip library metadata, clip context and share resolve `candidateId`s through the same candidate pool. Legacy `buildHighlights` and dead detection/timing settings UI were removed.
- Still open: configurable scoring weights/thresholds UI, retention feedback UI, and an optional local editor manifest. A separate global roster/default list may be added later if per-match stacks prove too repetitive to choose.
