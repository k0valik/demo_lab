# Highlight recommendation design: moments, evidence, ranking and evaluation

- **Status:** agreed working design (2026-12-22); implementation details, thresholds and default weights remain open.
- **Relationship to other docs:** refines ADR-0010, ADR-0011, ADR-0016 and [`highlight-pipeline.md`](highlight-pipeline.md). It partially supersedes [`highlight-ranking.md`](highlight-ranking.md) as the implementation plan; that document remains useful as a feature catalogue, research log and reference list.
- **Output:** a local, explainable review queue of moment candidates for all tracked roster players. The app proposes and explains; the friend decides what gets recorded and edited.

## Goal and success criteria

Turn roughly 8–15 demos per session (about 1,000–1,250 kills across ten matches) into a shortlist of roughly 30–60 moments worth reviewing, without requiring every kill or round to be watched manually.

The system succeeds when:

- After ten matches, the friend can find the moments they remember from playing, including exceptional single kills that multikill-only detection misses.
- Every candidate says why it surfaced, shows the supporting evidence and identifies its clip window.
- Candidates exist for **every tracked roster player**, not only the logged-in user (ADR-0016).
- Changing weights, thresholds or ranking rules does not require re-parsing `.dem` files.
- Funny/chaotic moments remain discoverable without polluting the frag-highlight ranking.
- Duplicates are suppressed and the queue does not collapse into ten clips of the same player or the same play.

## Shared design principles

1. **Raw facts are not scores.** Parse once, keep raw/derived facts independent of thresholds and ranking, and recompute cheaply from cached facts.
2. **The moment is the review unit; the kill is a fact.** A 3K in 1.2 seconds is one moment with three member kills, not three candidates. Round grouping is optional context, not the unit of generation.
3. **Discovery and ranking are separate stages.** Candidate generation aims for useful recall with deliberately loose rules. Ranking orders the pool; it must not decide what exists.
4. **One canonical moment may have several facets.** A 1v3 retake can also be a 3K sequence with two first-shot headshots. Store one moment with a primary shape plus facets/tags, and derive views such as "Best clutches" and "Best sequences" from those facets. Do not make candidate types mutually exclusive.
5. **Quality, confidence and provenance are separate.**
   - **Quality** describes how interesting the moment is estimated to be.
   - **Confidence** describes how reliably the measurements were made.
   - **Provenance** describes where each claim comes from: `direct` (present in events), `reconstructed` (derived from timeline/state), or `estimated` (geometry, visibility, inferred shot correlation).
     A strong moment may have one uncertain measurement; do not discard it or let an estimate masquerade as a fact.
6. **Explain, don't just score.** The primary UI is a deterministic evidence summary; the numeric score is a secondary sorting hint.
7. **Taste is separate from structure.** The agent can curate and label structural/evidence quality from demo facts. The friend's taste confirms what is actually worth clipping.
8. **No full tick database by default.** Reconstruct state at relevant event ticks instead of storing per-tick state for every match.

## Roster and account identity

- Identify demo participants by **SteamID64**; display names are labels only.
- One person may own multiple accounts (for example `k0valik` / `k0wapowa`). Group accounts under a person for roster/coverage reporting, while keeping candidates and per-account stats tied to the actual account that appeared in the demo.
- Keep the roster config local and out of git. The evaluation harness uses `eval/roster.json`:

```json
{
  "people": [{ "name": "k0valik", "accounts": ["7656119...", "7656119..."] }]
}
```

## Pipeline

```text
.dem files
  → existing parser
  → raw fact cache
  → normalized round timeline + event-indexed snapshots
  → feature extraction
  → moment generation (facets/tags)
  → deduplication and merging
  → explainable ranker (lane strengths, confidence separate)
  → coverage-aware selection
  → review queue
  → selection → recording → clip library
  → local feedback → calibration
```

### Round timeline and event-indexed state

Extend the cached raw facts with a normalized, scoring-independent timeline per demo:

- round boundaries, freeze end, scores, sides and round result;
- alive state, HP, armor, weapon, position and economy context at relevant event ticks (kills, damage, bomb events, engagement boundaries, etc.);
- shots, damage, deaths, blinds, flashes, grenade effects, bomb events and defuse progress;
- derived state transitions such as last-player-alive and bomb-pressure states.

Snapshots are obtained only at relevant event ticks, not by building a complete per-tick database. Existing lazy parser passes remain the pattern for expensive facts.

**Shot correlation caveat:** `weapon_fire` says a player fired and `player_hurt` says someone took damage; neither proves which bullet hit which target. The design must distinguish:

- `confirmed` — shot-to-damage correlation is directly supported;
- `probable` — inferred from timing/weapon behavior;
- `unknown` — correlation cannot be established.

Investigate Valve's `bullet_damage` event and the parser's exposure of it before depending on it. Presence in the event schema does not guarantee it is emitted consistently in matchmaking demos or exposed correctly by the current parser. Do not silently present inferred first-shot correlations as ground truth.

### Other normalization rules

- Store exact trade gaps and derive trade tags at read time.
- Keep action windows and suggested clip windows separate. Clip suggestions should include roughly 1–2 seconds of setup before the first engagement and 1–2 seconds after the final kill or round-ending event, rather than cutting exactly on the first/last kill.
- Merge overlapping candidates for the same player/action into one canonical moment before ranking. Preserve member events for drill-down.
- Keep detector/schema versions on derived caches so stale shapes can be invalidated without migrations (ADR-0002). The app stores raw kill-tick player state in `<id>.snapshots.json` (worker pass, versioned) and builds raw candidate pools in memory from cached facts; ranking/threshold edits never reparse `.dem`.

### Candidate shape (proposed)

Each candidate should carry:

- stable id and detector/schema version;
- demo/match id, player SteamID64/name, side/team, round, tick and demo time;
- primary shape and facets/tags (sequence, clutch, execution, utility, chaos, etc.);
- member event references (kills, damage, shots, utility, bomb events);
- action window and suggested clip window (ticks + seconds);
- metrics/features and evidence with per-claim confidence/provenance;
- overall confidence;
- score breakdown by lane, plus a short deterministic explanation.

Numbers remain illustrative until calibrated.

## Candidate shapes

| Shape             | Examples                                                                                       |
| ----------------- | ---------------------------------------------------------------------------------------------- |
| Individual kill   | Difficult flick headshot, smoke wallbang, first-shot Deagle kill                               |
| Kill sequence     | Fast 2K, 3K spray transfer, 4K, ACE, consecutive engagements                                   |
| Clutch / pressure | 1vX retake, post-plant defense, low-HP round-winning sequence, lost clutch with multiple kills |
| Team sequence     | Flash-assisted double kill, HE damage followed by a teammate finish, trade chain               |
| Chaos / funny     | Team kill, team flash, failed defuse, whiff, suicide, own-utility death                        |

These are facets/detectors, not mutually exclusive classes. Chaos/funny is a separate review lane and does not contribute to the frag-highlight score.

## Signals to automate first

Thresholds below are starting heuristics for calibration on the group's demos, not universal definitions. Prefer storing raw values and applying labels/weights at read time.

### Sequences

- Group consecutive kills by the same attacker, starting with gaps up to ~5 seconds; record every exact gap regardless of the grouping threshold.
- Record: kill count, total duration, each inter-kill gap, fastest gap, damage taken between kills, minimum HP, weapons, headshots, round result and whether the player survived.
- Starting labels: 2K ≤1s, 3K ≤2.5s, 4K ≤4s, 5K ≤8s. Keep slower 3K/4K/ACE as lower-priority candidates; a fast 2K can be more interesting than a slow 3K.
- Keep individual kills inspectable inside the moment.

### Clutch and pressure

A clutch begins when a player becomes the last surviving member of their team while at least one opponent remains alive.

- Record at clutch start: opponent count, player HP, bomb state (`unplanted`, planted with time remaining, defused, exploded), round time remaining, defuse kit, enemy weapons/equipment classes and player equipment.
- Record during the clutch: kills, damage dealt/taken, minimum/final HP, utility used, duration and final result.
- Include lost clutches when the player got kills; a 1v3 where the player gets two kills and loses can still be a strong moment.
- Distinguish retake vs post-plant defense. Starting pressure markers: planted with ≤15s left, defuse margin ≤1s, HP ≤40 low / ≤25 critical.
- Show the factors as evidence; do not collapse them into a single "clutch skill" number. For example, 1v2 post-plant at 18 HP with 12s left and no kit can be harder than 1v3 with 100 HP, no plant and 60s left.

### Opening, trades and closing

- Opening kill: first kill of the round, timestamp/time into the round, whether the player died shortly afterward and was traded, and whether it led to a won round. Do not give every opening kill a large bonus; an uncontested first kill matters less than a successful entry.
- Trade kill: store the exact gap after a teammate's death. Starting read-time tags: immediate ≤1s, fast ≤2s, standard ≤5.25s (awpy reference value; threshold configurable/read-time).
- Round-winning kill, final elimination, defuse/explosion context. Avoid arbitrary match-point multipliers without checking the actual score before the round.

### Shot quality and execution

- Per kill/engagement: first-shot hit, first-shot headshot, first-shot kill, shots before first damage, shots to kill, time from first damage to kill and whether the player survived.
- Keep first-shot accuracy and first-shot kills distinct.
- Mark shot-to-damage conclusions as confirmed/probable/unknown until correlation is validated.
- Later enrichment: spray transfers (multiple kills during continuous fire/target transition), flicks/target acquisition using weapon/range-relative distributions, movement difficulty. These receive confidence/provenance and must not outrank strong observed moments solely because of noisy estimates.

### Weapon, distance and spectacle

- Record weapon, weapon class, victim weapon, kill distance, player movement state and airborne state.
- Score distance relative to weapon class rather than as a raw number (for example, long-range pistol/SMG kills are more notable than a same-distance AWP kill).
- Preserve existing direct tags: no-scope, wallbang, through smoke, blind killer, jumpshot, knife, Zeus, collateral.
- Utility later: flash-assisted kills/flashes that enabled a teammate, HE/molly damage followed by a kill, team utility sequences.

### Funny and chaotic moments

Detect separately and surface as low-confidence suggestions: team kill, suicide, team flash, self-flash, failed defuse, bomb explosion, fall damage death, long whiff with no damage, own-utility death, other unusual event combinations. Do not automatically label them as comedic; the friend decides.

### Explicitly deferred

- Win Probability Added / model-based leverage. Deterministic state context (alive counts, HP, bomb time, kit, score) covers most pressure cases first. A WPA model is not ground truth and may not be calibrated to the current game/version.
- Visibility-based reaction time and detailed target acquisition. Static line-of-sight does not account for smoke, doors, timing and lag compensation; use only as confident, low-weight enrichment later.
- Personal mechanical percentiles. Ten matches do not give reliable comparable samples for rare events; start with absolute/weapon-relative thresholds pooled across the group, then add personal baselines only when data supports them.
- Advanced cross-player teamplay and geometry-heavy extraction. Add after the basic timeline and single-player moments are useful.

## Ranking and selection

### Ranking

- Compute a small number of lane strengths: sequence, pressure, execution, impact/spectacle. Keep chaos/funny separate.
- Rank roughly as `strongest lane + capped bonus for a genuinely independent second lane`, with diminishing returns and no double counting of the same evidence across kills/tags. A 3K does not get separate full bonuses for every kill, headshot and sub-gap.
- Keep confidence separate from quality; do not silently multiply quality by a noisy measurement or hide an excellent moment because one claim is estimated.
- Prefer deterministic evidence-based explanations over opaque scores: for example, "1v3 post-plant retake · 18 HP · 3K in 4.1s", with expansion to bomb time, kit, weapons, first-shot facts, provenance and confidence.
- Start with explicit heuristics; no ML initially. Feedback can tune a few weights/thresholds later.

Current baseline implementation (`src/lib/highlightCandidates.js` + `src/lib/highlightRanking.js`):

- **Raw candidate layer:** candidates store raw durations, gaps, HP, bomb remaining seconds, equipment values, trade gaps, aiming facts and member event references. Threshold labels (`low_hp`, `critical_hp`, `bomb_pressure`, `fast_2k`, `trade_*`, `flick`, `first_shot_*`, etc.) and lane scores are derived at scoring time from `CONFIG` in `highlightRanking.js`; changing weights/thresholds does not require regenerating/re-parsing candidates.
- **Existing facts reused:** `killMoves.js` sweep/crosshair/bullet-index facts, `weapon_fire` + `player_hurt` probable first-shot facts (shots before first damage, first-shot hit/headshot/kill, TTD), compact `bullet_damage` shot facts (penetration count, inaccuracy, recoil, distance), kill `assister`/`flashAssist`/`penetrated`, `player_blind` team-flash context and bomb plant/defuse state (including defuse/abort events stored in raw facts). Full visibility-based reaction estimates remain optional via the lazy `aim`/`integrity` pass.
- **Fractional facets / no double counting:** a clutch candidate only gets a `sequence` facet when its member kills contain a real chain within the sequence gap; slow spread-out clutch kills keep `clutch.killsDuring` but no slow multikill sequence bonus. Clutch pressure accounts for opponents, kills, win/loss, HP, bomb pressure during the clutch, retake/post-plant, defuse kit and equipment disadvantage. Ordinary pressure uses HP, bomb pressure, outnumbered state, last-alive and equipment deficit. Impact uses opening context, trade gap tiers, round-winning/closing kills and team utility (flash assist/blinded kill); `roundWon` is context, not a blanket bonus.
- **Execution lane:** direct spectacle flags (no-scope, wallbang, smoke, blind, jumpshot, knife, Zeus, HE/molotov, collateral, multi-penetration) plus flick sweep, fast reaction, first-shot/first-bullet facts, weapon-class-relative distance, lucky/spread kills and continuous-fire spray transfers. Aim/first-shot estimates remain provenance-marked (`estimated`/`probable`) and are not conflated with direct event facts.
- **Combination:** strongest lane + 35% of the second lane + 15% of the third + 5% of the fourth; displayed score is capped to 0–100 while the raw score is retained for deterministic tie-breaking.
- **Confidence/provenance stay separate** from the score. Every candidate stores its lane scores, weighted contributions, human-readable reasons and per-facet evidence provenance (state, bomb, execution, utility).
- **Curation** uses soft penalties for repeated player/demo/primary shape and overlapping clip windows, rather than hard quotas.

App integration baseline (`highlightAnalysis.js`, `matchStacks.js`, `renderer/highlights.js`, `renderer/party.js`): the app shares one candidate pool per demo for all participants, ranks for each match's effective stack (saved → default single player), exposes `highlights:queue`/`stacks:set`, renders candidate-backed studio/match cards with evidence reasons, and carries candidate IDs + clip windows through recording, clip library context and sharing; the legacy single-player `buildHighlights` path is removed. Still deferred: full visibility/reaction pass enrichment, WPA/personal percentiles, cross-player teamplay candidates where the tracked player only assisted (e.g. threw the flash), the separate chaos/funny candidate lane, configurable scoring UI, and feedback UI (editor handoff manifest implemented; see [`editor-handoff.md`](editor-handoff.md)).

### Selection and coverage

- Deduplicate overlapping windows/same-action candidates before selection.
- Use **soft diversity constraints**, not hard quotas: penalize overlapping clip windows and repeated near-identical moments, give a small penalty when a player or match is already well represented, and preserve a few unusual wildcard candidates.
- Provide separate views: Best overall, Best per player, Best mechanical plays, Best clutches, Funny/chaotic. The overall ranking does not have to satisfy every discovery requirement itself.
- A simple deterministic greedy selection is sufficient initially; defer sophisticated similarity/MMR machinery.
- Actions in review: `keep`, `maybe`, `skip`, `duplicate`, `bad_detection`, plus a "missed moment" path and optional note. Store feedback locally with the feature snapshot/version; these structural labels are the shared vocabulary for agent triage, friend review and future calibration.

## Evaluation and calibration

Do not spend significant time tuning weights before establishing a small evaluation set.

### 25-moment evidence-curated set

Across 3–4 sessions, build a **25-moment development set** with minimal human workload:

1. Run high-recall candidate generation over the sessions.
2. The agent inspects roughly 50–70 candidates covering different lanes, sessions and players (sequences, clutch/pressure, single-kill execution, utility/spectacle, chaos).
3. The agent labels from an **evidence dossier**, not from the ranker's score, to avoid the score grading its own homework. Labels include `keep`, `maybe`, `skip`, `duplicate`, `bad_detection`, plus evidence-correctness notes and a rationale.
4. Select roughly 25–35 promising moments spread across 3–4 sessions and players, with proposed clip windows.
5. The friend reviews these pre-selected moments only: a quick `keep`/`maybe`/`skip` pass (plus `duplicate`/`bad_detection` when applicable and an optional note for "this one is funny"). They are not asked to scrub hundreds of kills or rewatch every round.
6. Keep one session out of tuning when possible, even as a small holdout.

The agent owns candidate selection, evidence dossiers and structural labeling. Human taste confirmation is still required for subjective judgments (especially comedy and visual feel); without it the set is a machine-curated development set, not independent ground truth.

### Persistent evaluation tooling

Deterministic extraction, ranking and label ingestion are kept in versioned repo code rather than throwaway commands:

- [`scripts/highlight-eval.js`](../scripts/highlight-eval.js) parses the local demo corpus, builds event-indexed snapshots, computes existing move facts, scores/ranks candidates and writes local evaluation artifacts including a score-hidden evidence sample.
- [`src/lib/highlightCandidates.js`](../src/lib/highlightCandidates.js) reconstructs round state at kill ticks, consumes raw events/move facts and builds candidate moments with raw sequence, pressure, impact, spectacle, utility, execution and clutch facets.
- [`src/lib/highlightRanking.js`](../src/lib/highlightRanking.js) applies read-time thresholds/weights, scores candidates by lane, explains the breakdown and selects a soft-diverse review/proposal set.
- [`scripts/highlight-review-labels.js`](../scripts/highlight-review-labels.js) maps numbered structural labels (`keep`/`maybe`/`skip`/`duplicate`/`bad_detection`) back to candidate IDs.
- [`scripts/highlight-inspect.js`](../scripts/highlight-inspect.js) prints a compact top-candidate and review-shortlist summary from local `eval/` outputs.
- [`scripts/highlight-tune.js`](../scripts/highlight-tune.js) sweeps selection coverage penalties against local `eval/candidates.json` outputs.
- Tests: [`tests/highlight-candidates.test.js`](../tests/highlight-candidates.test.js), [`tests/highlight-ranking.test.js`](../tests/highlight-ranking.test.js), [`tests/highlight-review-labels.test.js`](../tests/highlight-review-labels.test.js), [`tests/highlight-eval-tooling.test.js`](../tests/highlight-eval-tooling.test.js), [`tests/highlight-analysis.test.js`](../tests/highlight-analysis.test.js), [`tests/match-stacks.test.js`](../tests/match-stacks.test.js) and [`tests/party-estimate.test.js`](../tests/party-estimate.test.js).

Run with:

```bash
node scripts/highlight-eval.js --top 80 --review 30 --evidence 60
```

Outputs (project-local and gitignored under `eval/`, disposable and not committed):

- `eval/candidates.json` — full scored/ranked candidate pool with members, raw facets, score breakdown, evidence and clip windows;
- `eval/dossiers.md` — top-N Markdown dossiers for inspection;
- `eval/review.json` — numbered review shortlist for later clip recording;
- `eval/review-dossiers.md` — matching numbered dossiers;
- `eval/evidence-dossiers.md` — deterministic sample spread across demos and primary shapes, ordered by a stable hash with rank/score hidden, so agent structural labels are based on evidence rather than the ranker grading its own homework;
- `eval/roster.json` — local roster mapping by account.

After the friend reviews a numbered reel, write e.g. `eval/labels.txt` using the same structural vocabulary (`keep 1,3,6`, `maybe 9,11`, `skip 26`, `duplicate 14`, `bad_detection 21`) and run:

```bash
node scripts/highlight-review-labels.js --manifest eval/review.json --labels eval/labels.txt --out eval/labels.json
```

The same ranker/selector is the permanent proposal path for the app; the evaluation pass changes its weights/thresholds and feature inputs, not the data model or UI flow.

### What 25 moments can and cannot prove

They are enough to check:

- feature/state extraction correctness;
- whether obvious strong moments appear near the top;
- explanation readability and accuracy;
- duplicate handling;
- representation across players, sessions and highlight types;
- regressions after detector changes.

They are **not** enough to fit many weights statistically or prove recall. Do not train an ML model from 25 examples. Track:

- Precision@20 / Precision@40: how many top recommendations are worth watching;
- candidate recall: whether known-good moments entered the candidate set at all;
- duplicate rate;
- coverage across players, matches and highlight types.

Recall is checked separately by keeping candidate generation deliberately high-recall, verifying mechanically that every detected sequence/clutch/etc. enters the candidate pool, inspecting a stratified sample of non-top moments/rounds for likely misses, and collecting `missed moment` feedback. Natural `keep`/`maybe`/`skip`/`duplicate`/`bad_detection` feedback accumulates over future sessions (the existing target is 20–50 matches before meaningful tuning), without forcing one large labeling project.

## Implementation order

1. **Round state reconstruction** — reliable state at relevant event ticks and derived transitions.
2. **Moment candidate model** — one schema for moments, facets, evidence, confidence/provenance and clip windows.
3. **Kill sequences** — fast doubles/triples/4Ks/aces, consecutive engagements, exact gaps.
4. **Clutch state machine** — last-player-alive tracking, bomb context, outcome, lost clutches.
5. **Engagement context** — HP, weapon/economy, distance, damage taken, round phase.
6. **Individual kill signals** — first-shot facts (with correlation confidence), existing spectacle tags.
7. **Explainable lane ranking** — simple capped model using facets/evidence.
8. **Candidate selection** — deduplication, soft coverage, clip windows and views.
9. **Review feedback** — keep/maybe/skip/duplicate/bad_detection/missed, plus the 25-moment evidence-curated set and metrics.

Before or alongside step 1, validate parser event availability and property names on the existing demo corpus, including whether `bullet_damage` is emitted/exposed. Deferred experiments (WPA, visibility/reaction, personal percentiles, advanced teamplay) should not delay a useful first version.

## Rejected or deferred approaches

- Building a complete per-tick database for every demo.
- Replacing the parser, adding SQLite or introducing another extractor before the normalized adapter/raw-fact seam needs it (ADR-0006/0010).
- A single additive 100-point formula that rewards every tag and double-counts the same play.
- Treating the score as the product or letting estimates like reaction time/WPA dominate observed context.
- Hard per-player/per-match quotas; use soft selection/deduplication and separate views instead.
- Mixing funny/chaos moments into the frag-highlight ranking.
- Automatically deciding what belongs in the final edit.
- Expensive personal skill percentiles or ML training before there is a calibrated evaluation set.

## Open questions

- Exact event availability and shot-correlation support in the current parser and demo corpus; whether `bullet_damage` can be used now or only via a later extractor.
- Final tag/facet catalogue, default lane weights and threshold values after calibration.
- Roster/scoring config file shape and UI.
- How the 25-moment review is presented (evidence cards, 2D replay windows or contact sheets/short clips once recording is available).
- Whether `highlights.js` round highlights remain a visible grouping or become only a clip-building helper.
- How far to invest in team/utility sequences and geometry-heavy execution signals in the first release.

## See also

- [`highlight-ranking.md`](highlight-ranking.md) — original research/feature catalogue and external references; good base material, not the implementation plan.
- [`highlight-pipeline.md`](highlight-pipeline.md) — target layers, raw-fact/cache model, roster and review integration.
- [`review-workflow.md`](review-workflow.md) — end-to-end ingestion, review, recording and clip handoff.
- [ADR-0010](adr/0010-analysis-pipeline-and-data-model.md) — recomputation-first analysis pipeline.
- [ADR-0011](adr/0011-highlight-candidates-and-ranking.md) — highlight candidates and configurable ranking.
- [ADR-0016](adr/0016-team-wide-highlight-generation.md) — team-wide generation for all tracked roster players.
