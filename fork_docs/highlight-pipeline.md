# Highlight pipeline and candidate model

Status: design baseline for ADR-0010, ADR-0011 and ADR-0016. This maps the friend workflow onto the existing DemoLab analysis code; it is not a greenfield rewrite. For the agreed moment/evidence/ranking/evaluation design, see [`highlight-recommendation-design.md`](highlight-recommendation-design.md).

## Goal

Turn 8–15 friendly demos per session into a ranked, explainable review queue of interesting moments for **all tracked players in the 3–5 friend stack** (not only the logged-in user), without re-parsing demos whenever the scoring changes. The friend reviews and selects clips; final editing happens in DaVinci Resolve (ADR-0014).

## Existing foundation

- `demo.js` extracts raw facts in one pass: `core` (map, players, rounds, kills with headshot/wallbang/smoke/blind/noscope/jumpshot/distance/positions/penetration count/assister) and `events` (damage, shots, flashes, grenades, bomb including defuse start/abort, legacy `bulletDamage` rows from `bullet_damage` when present, and CS2 `fireBullets` rows from `fire_bullets` with weapon/mode/attack type, shoot angles, origin, scalar inaccuracy/spread, recoil and shot metadata). Tested CS2 GOTV demos omit `player_blind` and legacy `bullet_damage` and emit `fire_bullets` instead; see [`demoparser.md`](demoparser.md).
- `store.js` keeps content-addressed `demo-data/` files (`<id>.json`, `.events.json`, `.moves.json`, `.snapshots.json`, `.aim.json`, `.integrity.json`, `.rounds.json`, `.meta.json`, `.track.bin`) with version stamps and derived caches.
- `parseWorker.js` runs parsing and lazy extra passes off the UI thread (`moves`, `snapshots`, `aim`/`integrity`, `rounds`, `track`, `meta`, etc.). Default parse also writes `moves`, `rounds`, `meta` and raw kill-tick `snapshots` when available; older demos build missing snapshots in the same one-at-a-time queue.
- `killMoves.js` stores raw per-kill facts: flick sweep (max view-angle change over the preceding 16 ticks), crosshair placement (`miss`, `above`, `side`, `turn`), spray bullet index, and `lucky`; thresholds are applied at read time (`FLICK_DEG = 25`, `FAST_REACTION_MS = 200` for the highlight tag).
- `highlightCandidates.js` now consumes `killMoves`, raw `weapon_fire`/`player_hurt` events (probable first-shot facts), optional `bullet_damage`/`fireBullets` shot facts, blinds/assists and bomb state; it keeps raw values on candidates while `highlightRanking.js` applies thresholds/weights at scoring time.
- `aim.js`/`integrity.js` store per-player shot/engagement facts and compute reaction, time-to-damage, crosshair placement and spray/first-bullet statistics. `integrity.js` uses `FAST_REACTION = 150` for its own anomaly signal; do not conflate it with the 200 ms highlight tag.
- `highlightCandidates.js` + `highlightRanking.js` are the permanent moment/ranker layer; the legacy single-player `highlights.js` builder has been removed. `highlightAnalysis.js` builds one raw candidate pool per demo for all participants and ranks a selected stack at read time (the eval harness uses the same module). `highlightSnapshots.js` extracts raw player state at kill ticks; `weaponNames.js` holds shared weapon display names.
- App orchestration is **team-wide per selected match stack**: `highlights:queue` returns candidate items and all parsed matches with participants/saved stack/effective stack; `stacks:set` saves a validated stack per demo content id in local `match-stacks.json`. With no saved stack the default remains the single logged-in/selected player, so the app still shows highlights immediately. `matchStacks.effectiveStack()` resolves saved → default → none.
- `analysis(file, data, steamid)` and the match page still accept one player (for point-of-view match tabs and existing profile flows), but now return candidate-derived views ranked from the same pool rather than legacy round highlights. `demos:list`/auto-processing summaries and `highlights:queue` use the candidate pool for the default/effective stack. Candidate pools are cached in memory per demo from cached facts; ranking changes do not reparse or re-extract.
- `renderer/party.js` shares the Overview Party size heuristic (`teammates on your side in 3+ of your matches`) with the Highlight studio stack picker as a non-binding “Suggested stack” action. `match-stacks.json` is explicit user choice only.
- Clip timing is configurable per side (`settings.clipTiming.beforeSec` / `afterSec`, bounded 1.5–5 s, default 2/2) in Settings → Output and the shared recording preflight (both Highlight studio’s queue and a match’s Record clips); `clipTiming.js` recomputes candidate segments from raw action windows/round limits without re-parsing demos. The preflight warns when same-demo clips overlap or are closer than the recorder’s 3 s seek lead-in.
- `communityBaseline.js` pools geometry-backed local-demo aim facts into a versioned local baseline (player comparison cards on Matches stats/Compare) and derives deterministic timing/snap/aim-lock review flags; flags merge additively into the same candidate pool (tags/evidence/flagged metadata, normal frag score unchanged) and flow through queue/recording/clip library/editor handoff. See [`community-baseline.md`](community-baseline.md).
- `recordingEngine.js`/`recordingRun.js` delegate candidate clip windows to the FragLight-fork sidecar (HLAE/CS2 + ffmpeg) and finalize clips; clip library entries carry `candidateId`/preset metadata plus candidate-derived title/tags/kills, and clip context/share resolve candidates from the same pool. `library.js` stores finished clips. See [`recording-engine.md`](recording-engine.md).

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
- Identify players by **SteamID64**; names are labels only. `settings.steamId`/logged-in Steam user stays the default single-player anchor for profile/inventory/self views.
- **Per-match saved stack is the current tracking mechanism** (rather than a separate global roster UI). Selecting a match in Highlights opens the participant picker; the friend can pick the exact stack that played (for example 3 of 5 regulars) or use the one-click **Suggested stack** from the Party size heuristic. Saved selections live locally in `<userData>/match-stacks.json` keyed by demo content id and are validated against participants on read/write.
- **Candidate pools are built for every participant in a demo** from shared cached facts (`core`, `events`, `moves`, `snapshots`); selecting a stack only filters/ranks from that pool. A match with no saved stack falls back to the default single player, preserving immediate display. Matches with zero candidates for the selected stack still appear in the match strip so the stack picker remains reachable.
- Review/queue shows candidates for each match’s effective stack (saved stack or default); recording jobs carry each candidate’s player SteamID64/candidateId, resolve the selected player through the shared identity manifest (SteamID64/account id/user_id/slot), and can queue multiple players from one or more demos.
- Retain all match participants for team/utility context, flash assists and teammate interactions.
- Legacy detection/timing settings UI was removed when `buildHighlights` retired; ranking thresholds/weights currently live in `highlightRanking.js` `CONFIG` and should gain a configuration UI once calibrated.
- Local evaluation roster file sketch (still used by `scripts/highlight-eval.js`):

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

- Parse each demo once; lazy extra passes (`moves`, `snapshots`, `aim`/`integrity`, `rounds`, `track`, `meta`) run only when needed and are cached with version stamps.
- Candidate generation/scoring should be cheap enough to rerun from cached facts for all parsed demos when settings change.
- Preserve low-end mode and one-at-a-time parsing queue; avoid spawning a parser per query.
- No schema migrations: bump cache/pass versions or delete stale data when shapes change (ADR-0002).

## Implementation slices

1. **Candidate layer (done):** normalized moment/sequence candidate builder, read-time ranker and eval harness; legacy `highlights.js` removed.
2. **Team-wide orchestration (done):** shared candidate pool for all participants, cached raw snapshots, per-match saved stack picker with default single-player fallback, `highlights:queue`/`stacks:set`, `analysis`/`demos:list`/auto summaries and match page on candidates.
3. **Roster + direct signals (partly done):** per-match saved SteamID64 stacks + Party size estimate suggestion; single-kill ranking/tags/evidence implemented; configurable weights/thresholds UI and global roster defaults remain open.
4. **Aim/sequence signals (done for baseline):** moves/first-shot/bullet facts wired with provenance; full visibility/`aim` reaction pass remains optional/lazy and deferred.
5. **Review + recording (done for baseline):** candidate review UI with stack picker, filters, manual selection, candidate clip segments, recorder metadata and clip library/share resolution; optional DaVinci manifest remains open.
6. **Feedback/tuning (open):** local keep/maybe/skip/duplicate/bad_detection/missed feedback and threshold tuning.

## Open questions

- Final tag catalog, default weights and thresholds after calibrating on real demos.
- How configurable scoring weights/thresholds should be exposed in Settings; current per-match stack selections live in local `match-stacks.json`.
- Whether a separate global roster/default-suggestion list is useful beyond per-match saved stacks and the Party size heuristic.
- How much aim/visibility analysis is worth the compute for every demo versus on-demand review.
- Manifest format and whether DaVinci import via EDL/FCPXML is worth adding.
