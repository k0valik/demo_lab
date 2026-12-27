# Community baseline and suspicious-signal review flags

Status: implemented first slice (branch `analytics/community-baseline`, base `a0a3269`). Baseline
version `BASELINE_VERSION = 1`, review-flag version `REVIEW_FLAGS_VERSION = 1`, aim facts
`AIM_VERSION = 3`. Local-only: no network, uploads, global claims or automatic accusations.

Local validation artifacts are gitignored and never committed: `eval/community-baseline/` in the
worktree and `/home/k0valik/projects/demo_lab/eval/community-baseline/` (`report-7.json`,
`report-12.json`, `report-7-prev-config.json`, `comparison.md`, `aim-validation-12.json`, logs,
`cache/`).

## Decisions

- **Baseline population = local demos pooled.** Every parsed local demo with geometry-backed aim
  facts contributes to one local population. Real-world use will be the user's own demos / similar
  lobby skill; pooling gives the best available signal. Pro demos are validation substrate and a
  low/high-skill seed, not a universal reference.
- **Future (not implemented):** an extractor from known community aggregator sites to augment
  pro/known live values. This is a TODO only; the current baseline is local-only and makes no
  hidden network calls.
- **First focus: timing / snap / aim-lock.** Visibility, pre-aim and wall-awareness heuristics are
  deliberately NOT implemented yet; the user will supply prior-art repos later. The extension seam
  is `deriveReviewEvents` + the structured `signals` array in `src/lib/communityBaseline.js`
  (future visibility/pre-aim evidence can be added without changing candidate/queue/recording/export
  semantics).
- **Non-punitive terminology:** local pool percentile / outlier / review flag. Never "cheater" or
  "ban". Raw `AIM_ODD` thresholds are display-only and not cheat evidence: pro demos legitimately
  exceed them (see [`aim-metrics.md`](aim-metrics.md)).

## Raw facts and cache model

- `src/lib/aim.js` (`AIM_VERSION = 3`) keeps the audited AIM v2 facts and adds per-engagement
  `kin` records aligned with `eng` (raw facts only; scoring is read-time):
  - `shotTick`, `reactionMs`, `valid`;
  - `flickDeg` (straight angular distance from the appearance view to the first fresh aimed shot),
    `pathDeg` (sum of per-tick view deltas), `peakVelDegS`, `peakAccelDegS2`;
  - `settleTicks` / `settleMs` (first post-shot interval at/below 40 °/s, bounded 0.5 s),
    `postShotDriftDeg` (first 8 ticks after the shot);
  - `steadyFraction` (share of appearance→shot intervals at/below 40 °/s), `reversals` (yaw
    direction changes above 0.25°);
  - `mouseDeg` (recorded mouse movement scaled by the player's mouse ratio from the integrity pass),
    `turnToMouseRatio` (pathDeg / mouseDeg when mouseDeg ≥ 0.5);
  - `shotHeadErrDeg` (head angular error at the shot tick), `aimErrDeltaDeg` (appearance error minus
    shot error).
  Kinematics require valid usercmd view angles for every tick in the window; missing/invalid ticks
  invalidate the kinematics instead of inventing numbers.
- `src/lib/communityBaseline.js` is pure/read-time/versioned:
  - `playerAimSamples(aim, core, steamid)` extracts geometry-only per-player samples, weapon-class
    contexts and engagement rows;
  - `buildBaseline({ demos })` pools sample-level and player-match-level distributions (overall and
    by weapon class) with provenance and sample counts; radar fallback (`aim.los !== true`) is
    counted and excluded;
  - `comparePlayerToBaseline` evaluates a player's match/aggregate samples against the local pool;
  - `deriveReviewEvents` produces deterministic multi-signal review flags;
  - `mergeReviewFlags` attaches flags to overlapping candidates or adds standalone flagged
    candidates with the same candidate/clip shape.
- Main process caches the derived baseline in `store.derived('community-baseline', version)` inside
  `<userData>/demo-data/derived.json`. The cache version includes `BASELINE_VERSION`, `AIM_VERSION`
  and a SHA-1 signature of the parsed demo ids, core versions and aim-file mtimes, so new demos or
  re-measured aim facts invalidate it without reparsing demos. Changing thresholds/scoring never
  reparses demos.

## Metrics, robust statistics and confidence

- Primary metrics: reaction time (ms), time to damage (ms), crosshair placement error (°), fast
  reaction share (≤150 ms, %). Snap/aim-lock metrics: flick size, peak turn speed/acceleration,
  settle time, steady aim share, aim reversals, shot head error, turn/mouse ratio.
- Distributions keep sorted values plus min/p10/p25/median/p75/p90/p95/p99/max/mean/MAD/IQR/scale
  (`1.4826 × MAD`, falling back to IQR/1.349, std or a small floor). Percentiles use midrank;
  robust z uses median/MAD; values are capped at ±99.
- Sample gates: reaction 15, TTD 10, crosshair 15, fast share 15, kinematics 10 per player-match;
  player-match pool minimum 20 (weapon context 10). Below the gate a metric is `insufficient` and
  never flagged.
- Levels: `outlier` when extreme-direction robust z ≥ 2.5 and direction percentile ≥ 0.95;
  `watch` when z ≥ 1.5 and percentile ≥ 0.90; otherwise `typical`. Confidence is `high` (n ≥ 4×
  gate and pool ≥ 50), `medium` (n ≥ 2× gate and pool ≥ 20) or `low`.
- Player cards show value, sample count, local percentile, direction wording, level, confidence,
  baseline median/p25/p75 tooltip, per-weapon-class context rows and visible caveats. Caveats:
  local pool only, pro/high-skill lobbies, weapon/distance/engagement type, small sample size,
  static-mesh visibility, smoke/door/lag caveats, and "not proof".

## Review flags (timing / snap / aim-lock)

`REVIEW_CONFIG` (starting heuristics for the local pool, not universal rules):

- fast reaction: ≤180 ms and direction percentile ≥ 0.95 of the local reaction pool (weapon-class
  context when it has ≥20 samples, else overall); very fast tier ≤150 ms;
- snap kinematics: peak turn ≥600 °/s and ≥ p97, or flick ≥25° and ≥ p97;
- mouse mismatch: turn/mouse ratio ≥2.0 with path ≥1.5°;
- low head error: shot head error ≤0.7° and ≤ p35 of local shot-head-error;
- aim lock: shot head error ≤0.7° and steady aim share ≥0.90;
- hit/headshot evidence from the matched shot.

A flag requires aligned multi-signal evidence: fast reaction plus snap/mouse/aim-lock/low-error
(and hit/low-error/snap/mouse), or snap + mouse mismatch + low head error, or aim lock + mouse
mismatch + fast reaction. Repeated patterns (≥2 flags for the same player in a match) add a
`repeated_pattern` signal. Each flag carries raw values, local percentiles, reference sample counts,
confidence, geometry/local-only provenance, related kill ticks, action window and round clip limits.
Radar fallback yields no flags.

Flags are additive to the existing highlight pipeline:

- `mergeReviewFlags` attaches a flag to the overlapping kill/sequence candidate for the same
  player/round when one exists, otherwise creates a standalone `primary: 'review_flag'` candidate
  with normal action/clip windows and member kills when present.
- Tags (`review_flag`, `review_fast_reaction`, `review_snap`, `review_aim_lock`,
  `review_mouse_mismatch`) and `reviewFlags`/evidence are additive. The ranker ignores them, so
  normal frag scoring/ranking is unchanged (locked by test).
- `toHighlightView` carries `flagged`, `reviewFlags`, `reviewFlag`, player identity, tags and flat
  evidence fields; recording jobs, finalized clip library entries (`flagged`, `reviewFlags`,
  `evidence`, tags) and the editor handoff (`review_flags` CSV column, clip `reviewFlags`,
  edit-note summary, evidence) preserve them. No separate queue or semantics.
- UI: Matches stats view (Scoreboard tab) shows local-pool comparison cards for every player with
  POV/outlier emphasis; Compare page shows local-pool cards for the selected player(s); Match
  Highlights & clips cards and Highlight studio cards show a distinct amber review-flag background,
  badge, structured signal chips and a Replay button that opens the 2D replay at the appearance
  tick. Flagged events stay in the same ranked/dispersed list and queue/record flow. All new copy is
  in `src/locales/en-hu.json` (`communityBaseline` group).

## Validation (local corpus, geometry-backed)

- 7-demo seed (4 NAVI–FURIA + 3 Vitality–MOUZ): 70 player-matches, 1,776 reaction samples, 1,126
  TTD, 5,086 crosshair; 22 review flags with the current config (75 with the earlier loose config).
- 12-demo corpus (adds 5 demos: MOUZ–Spirit Ancient/Mirage/Dust II, G2–NiP Nuke/Anubis): 120
  player-matches, 3,161 reaction samples, 1,983 TTD, 8,437 crosshair; 37 review flags (~3.1 per
  match), all merged into existing candidates in the validation run.
- Pooled medians are stable after adding 5 demos (reaction 328 ms both, TTD 375 ms both, crosshair
  6.0° → 5.7°, peak turn 53.5 → 53.1 °/s); player-match medians shift slightly (reaction 336 → 328
  ms, TTD 406 → 375 ms, crosshair 6.05° → 5.70°). See `eval/community-baseline/comparison.md`.
- All 12 demos pass AIM v3 invariant validation (`aim-validation-12.json`).
- Deterministic tests: `tests/community-baseline.test.js` (statistics/gates, kinematics, baseline
  provenance, comparison cards, flag generation/evidence, ranking non-pollution, candidate/queue/
  recording/export integration, localization/UI VM smoke); opt-in
  `tests/community-baseline-real-demo.test.js`; reusable CLI
  `scripts/validate-community-baseline.js`.

## Limitations and open questions

- Only 12 pro demos (high-skill seed) are in the local pool; thresholds and percentiles are
  calibrated on that small, non-representative population. Friend/community demos will shift the
  distributions; the baseline cache invalidates automatically, but thresholds may need retuning.
- Weapon/distance/engagement context is only partially modelled (weapon-class context rows; no
  distance stratification yet). Crosshair placement is appearance-time head error; shot head error
  is a separate aim-lock residual.
- Visibility is static collision mesh only (no smokes, doors, penetration, player collision or
  lag-compensated positions); appearance timing has ±1 tick sampling quantisation.
- No visibility/pre-aim/wall-awareness heuristics yet (deferred until prior-art repos are supplied).
- No pro/community aggregator extractor yet (future TODO; local-only baseline remains default).
- Windows/HLAE runtime recording validation remains deferred; this slice validates parsing,
  analysis, candidate/queue/recording metadata and handoff statically/on Linux.
