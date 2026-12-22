# Highlight pipeline and candidate model

Status: design baseline for ADR-0010, ADR-0011 and ADR-0016. This maps the friend workflow onto the existing DemoLab analysis code; it is not a greenfield rewrite. For the agreed moment/evidence/ranking/evaluation design, see [`highlight-recommendation-design.md`](highlight-recommendation-design.md).

## Goal

Turn 8–15 friendly demos per session into a ranked, explainable review queue of interesting moments for **all tracked players in the 3–5 friend stack** (not only the logged-in user), without re-parsing demos whenever the scoring changes. The friend reviews and selects clips; final editing happens in DaVinci Resolve (ADR-0014).

## Existing foundation

- `demo.js` extracts raw facts in one pass: `core` (map, players, rounds, kills with headshot/wallbang/smoke/blind/noscope/jumpshot/distance/positions/penetration count/assister) and `events` (damage, shots, flashes, grenades, bomb including defuse start/abort, and compact `bulletDamage` rows from Valve's `bullet_damage` event with pen count, inaccuracy, recoil, scope/air state and distance).
- `store.js` keeps content-addressed `demo-data/` files (`<id>.json`, `.events.json`, `.moves.json`, `.aim.json`, `.integrity.json`, `.rounds.json`, `.meta.json`, `.track.bin`) with version stamps and derived caches.
- `parseWorker.js` runs parsing and lazy extra passes off the UI thread (`moves`, `aim`/`integrity`, `rounds`, `track`, `meta`, etc.).
- `killMoves.js` stores raw per-kill facts: flick sweep (max view-angle change over the preceding 16 ticks), crosshair placement (`miss`, `above`, `side`, `turn`), spray bullet index, and `lucky`; thresholds are applied at read time (`FLICK_DEG = 25`, `FAST_REACTION_MS = 200` for the highlight tag).
- `highlightCandidates.js` now consumes `killMoves`, raw `weapon_fire`/`player_hurt` events (probable first-shot facts), `bullet_damage` shot facts, blinds/assists and bomb state; it keeps raw values on candidates while `highlightRanking.js` applies thresholds/weights at scoring time.
- `aim.js`/`integrity.js` store per-player shot/engagement facts and compute reaction, time-to-damage, crosshair placement and spray/first-bullet statistics. `integrity.js` uses `FAST_REACTION = 150` for its own anomaly signal; do not conflate it with the 200 ms highlight tag.
- `highlights.js` currently builds **one highlight per player per round**, combining multikills (default `minMultiKill: 3`), clutches (`minClutch: 2`) and special tags: no-scope, wallbang, smoke, blind, jumpshot, knife, Zeus, flick, fast reaction, lucky, collateral.
- Current highlight orchestration is **single-player oriented**: `analysis(file, data, steamid)` and `buildHighlights(data, steamid, opts)` take one player; `highlights:all` defaults to `mySteamId()` or a single selected player; `demos:list`/auto-processing summaries use the logged-in user only. Team-wide generation across the tracked roster requires rework (ADR-0016).
- `recorder.js` records highlight segments via HLAE/CS2 + ffmpeg; `library.js` stores finished clips.

## Target layers

```text
.dem files
   │  parse once (worker)
   ▼
Raw demo facts (core/events + lazy extra passes)
   │  read-time / analysis-time computation
   ▼
Derived gameplay signals (per kill / player / round)
   │  candidate generation
   ▼
Moment candidates ──► sequence candidates ──► clip suggestions
   │
   ▼
Review queue (manual approval)
   │
   ▼
Recording jobs (segments + metadata) ──► clip library ──► DaVinci manifest
```

- **Raw facts** are stored once per demo content id. Changing scoring or thresholds must not require re-parsing `.dem` files.
- **Derived signals** can be recomputed from raw facts; cache them with version stamps if expensive.
- **Candidates** are the review unit; one player/round can produce multiple moment candidates plus optional grouped sequences/round clips.
- **Clip suggestions** are padded tick windows (and demo-time equivalents) derived from one or more candidates; the recorder consumes these windows.

## Candidate shape (proposed)

```json
{
  "id": "demoId-r7-p7656119...-k123456",
  "kind": "moment",
  "demoId": "...",
  "match": { "map": "de_mirage", "date": 1790000000000 },
  "player": { "steamid": "7656119...", "name": "Player A" },
  "team": { "side": "T", "tracked": true },
  "round": 7,
  "tick": 123456,
  "time": 1929.0,
  "window": { "startTick": 123400, "endTick": 123520, "start": 1928.1, "end": 1930.0 },
  "tags": ["headshot", "through_smoke", "first_bullet", "flick"],
  "metrics": {
    "flickDegrees": 31.4,
    "bulletIndex": 0,
    "reactionMs": 190,
    "timeToDamageMs": 340,
    "shotsBeforeDamage": 0
  },
  "score": 85,
  "confidence": "medium",
  "evidence": {
    "source": "moves+aim",
    "notes": ["reaction is an estimate from line of sight"]
  },
  "clipSuggestion": { "segments": [{ "startTick": 123400, "endTick": 123520 }] }
}
```

Numbers are illustrative. Sequence candidates use `"kind": "sequence"` and reference member moment ids; round-level highlights can remain as an optional grouping.

## Signal catalog

### Directly observable kill facts (available now)

Headshot, wallbang, through smoke, blind killer, no-scope, jumpshot, knife/Zeus, collateral (same-tick kills; verify same-shot context where possible), weapon, kill distance, flash assist, positions/team context.

### Sequence and round context (partly available, extend)

- Kills per round, multikill sequences, time between kills, fast multikill windows (e.g. two kills within ~700 ms), opening kills/entry, clutch situations and wins, opponents alive at clutch start, damage before death, low-health fights, utility-assisted kills/damage, trades and teammate flash assists.
- Keep individual kill score separate from sequence bonuses; a single exceptional kill must be able to rank without a multikill.

### Aim and reaction estimates (available via `killMoves`/`aim`/`integrity`)

- Flick magnitude/sweep (current default 25° over 16 ticks, ~250 ms at 64 tick).
- Crosshair placement relative to victim (miss/above/side/turn), bullet index in spray (0 = first bullet), lucky/spread detection.
- Reaction estimate: time from victim entering view to first fresh aimed shot (highlight tag currently 200 ms).
- Time to damage: time from victim entering view to first damage; keep reaction-to-shot and time-to-damage distinct.
- Spray efficiency / shots before damage / first-bullet headshot.
- Current candidate baseline already wires `killMoves` facts and probable first-shot facts from raw `weapon_fire` + `player_hurt` (same-tick shot/damage pairing only) into execution evidence. The full visibility-based `reaction`/TTD pass remains optional/lazy (`aim.js`/`integrity.js`) and can be passed as `reactions` to `buildCandidates` when measured.
- Caveats: line of sight uses static collision geometry (`geometry.js`/`sight.js`), not smokes/doors/penetration; without geometry it falls back to radar spotting. Mark these as estimates with confidence, not exact facts.

### Planned additions to evaluate

Low-health kills, long-distance headshots, opening kills, fast multikills as a sequence bonus, utility/flash-assisted team sequences, teammate interactions, and confidence-aware scoring. Do not add a signal unless it can be explained in the review UI.

## Roster, team-wide generation and configuration

- Identify the regular group by **SteamID64**; names are display labels only.
- Keep a **tracked highlight roster** (3–5 friend stack, configurable) separate from `settings.steamId`/logged-in Steam account. The logged-in user remains for profile/inventory/self views.
- **Generate candidates for every tracked roster player present in each demo**, not only the logged-in user. Share raw facts/moves/aim/integrity data across players; loop candidate generation over tracked players present in the match. Tag candidates with player SteamID64/name, side/team and roster membership; handle roster subsets and split teams.
- Default review/queue should show all tracked players' candidates, with player/team filters; recording jobs carry each candidate's player SteamID64 and can queue multiple players from one or more demos.
- Retain all match participants for team/utility context, flash assists and teammate interactions.
- Keep the roster in local config (likely a JSON settings/roster file; avoid adding a TOML parser dependency just for this).
- Detection settings currently live under `settings.json` (`detection.minMultiKill`, `minClutch`, `specials`, timing pads). Extend with configurable weights/thresholds rather than hard-coding new values.
- Proposed local config sketch:

```json
{
  "roster": {
    "name": "Regular Stack",
    "players": ["7656119XXXXXXXXXX", "7656119YYYYYYYYYY"]
  },
  "scoring": {
    "weights": { "flick": 20, "smokeHeadshot": 25, "fastMultikill": 35 },
    "thresholds": { "flickDegrees": 25, "fastReactionMs": 200, "fastMultikillMs": 700 }
  }
}
```

Actual file location/schema is still open; values above are placeholders.

## Ranking and feedback

- Start with explicit, transparent rules and weights; no ML initially.
- Score each moment from its attributes, then add sequence bonuses (e.g. ACE/4K/3K, clutch, fast multikill). Avoid double-counting the same evidence in both moment and sequence scores without a clear reason.
- Show tags, score, confidence and evidence in the review UI; the friend makes the final call.
- Store local feedback per candidate (`keep`, `maybe`, `skip`, `duplicate`, `bad_detection`, plus `missed` and an optional note) to tune defaults after 20–50 matches. `missed` can capture manual moments the detector did not surface.
- Calibrate thresholds against the group's demos; current values are starting points, not universal definitions.

## Recomputation and performance

- Parse each demo once; lazy extra passes (`moves`, `aim`/`integrity`, `rounds`, `track`, `meta`) run only when needed and are cached with version stamps.
- Candidate generation/scoring should be cheap enough to rerun from cached facts for all parsed demos when settings change.
- Preserve low-end mode and one-at-a-time parsing queue; avoid spawning a parser per query.
- No schema migrations: bump cache/pass versions or delete stale data when shapes change (ADR-0002).

## Implementation slices

1. **Candidate layer:** add normalized moment/sequence candidate builder alongside `highlights.js`; preserve round grouping as an option; tests for multiple candidates in one round.
2. **Team-wide roster orchestration:** separate tracked roster from logged-in account; generate candidates for all tracked players present in a demo from shared facts; update `analysis`/`highlights:all`/`demos:list`/auto summaries; tests with multiple tracked players in one round/demo.
3. **Roster + direct signals:** SteamID64 roster config, single-kill ranking, existing tags/attributes, candidate evidence/explanation.
4. **Aim/sequence signals:** connect `moves`/`aim`/`integrity` facts with confidence; add fast-multikill/clutch/entry/low-health/etc. as justified.
5. **Review + recording:** team-wide candidate review UI with player filters, manual selection, clip segments, recorder job metadata (multi-player) and DaVinci manifest.
6. **Feedback/tuning:** local keep/maybe/skip/duplicate/bad_detection/missed feedback and threshold tuning.

## Open questions

- Final tag catalog, default weights and thresholds after calibrating on real demos.
- Roster/scoring config file shape and UI; how the tracked roster is selected per demo/session (default whole roster vs subset).
- Whether candidates for non-roster players should ever be shown (default: only tracked roster; all participants remain context).
- Whether `highlights.js` round highlights remain a visible grouping or become purely a clip-building helper.
- How much aim/visibility analysis is worth the compute for every demo versus on-demand review.
- Manifest format and whether DaVinci import via EDL/FCPXML is worth adding.
