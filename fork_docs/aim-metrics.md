# Aim, reaction time, time to damage and crosshair placement metrics

Status: implemented correction + audited definitions (branch `analytics/aim-ttd-metrics`, AIM_VERSION 2); extended with per-engagement snap/aim-lock kinematics in AIM_VERSION 3 (branch `analytics/community-baseline`, see [`community-baseline.md`](community-baseline.md)).
Local audit artifacts (gitignored, never committed): `eval/aim-metrics/` in the worktree and copied to
`/home/k0valik/projects/demo_lab/eval/aim-metrics/` (`audit-report.md`, `summary.json`,
`validation-v2.json`, `validation-v2-radar-m1.json`, `validation-table.md`, `cache/`, `evidence/`).

## Pipeline and data model

- `src/lib/integrity.js` runs the one-time tick pass (AIM/Integrity); `src/lib/sight.js` supplies
  per-tick player arrays (now including horizontal velocity `speed` from `velocity_X`/`velocity_Y`)
  and static-mesh line of sight; `src/lib/aim.js` collects aim facts and computes read-time numbers.
- Raw aim facts stay in `<userData>/demo-data/<id>.aim.json` (`AIM_VERSION = 3`); changing
  thresholds/display does not reparse demos. AIM v3 adds a per-player `kin` array aligned with `eng`
  (flick/path/peak angular velocity+acceleration/settle/steady share/reversals/mouse turn ratio/shot
  head error) for the local community baseline; see [`community-baseline.md`](community-baseline.md). `AIM_SUM_VERSION` / derived version strings now include
  `AIM_VERSION` so stale per-match overview/Compare/death-review derived caches invalidate.
- Visibility provenance is explicit: `aim.los === true` means static collision-mesh visibility;
  `false` means the `approximate_spotted_by` radar fallback (which mostly updates on contact/fire).
- Events passed to aim extraction are limited to live round ticks (no warmup/freezetime/post-round).

### Raw facts (per player, per match)

- `shots: [tick, weaponIndex, speed, flags, gapTicks(max 255), hit, target]`
  - `speed`: horizontal player velocity at the shot tick from `velocity_X`/`velocity_Y` (fallback:
    2-tick position delta only if velocity is unavailable).
  - `flags`: 1 airborne, 2 scoped, 4 crouching (`duck_amount > 0.5`), 8 on-target (a visible enemy
    within 8° of the crosshair at head **or** upper body; kill-tick victims already marked dead are
    included when hit on that shot tick).
  - `hit`: 0 missed, 1 hit an enemy, 2 hit an enemy in the head, from same-tick `player_hurt` gun
    damage (legacy `bullet_damage` is absent in tested CS2 GOTV demos; `fire_bullets` present).
  - `target`: SteamID of the closest on-target enemy, or null; used to require reaction shots to be
    aimed at the enemy that appeared.
- `eng: [tick, enemySteamId, headErrDeg, distanceUnits, ttdTicks(-1), first, outcome]`
  - Appearance starts when an enemy becomes visible (mesh LOS or radar fallback) and enters the
    forward view cone (106° × 70°, max 3000 units) after at least 0.5 s out of view. Visibility is
    sampled every 2 ticks and refined one tick earlier when the previous tick was also in view, so
    the clock is not quantised up by a full 2-tick step.
  - `ttdTicks`: first **gun** damage (utility/fire/smoke/knife excluded) on that enemy within 2 s;
    `-1` if none.
  - `first`: strict gun-damage order within `[tick - 0.125 s, tick + 2 s]`: 1 = player damaged
    enemy first, 2 = enemy damaged player first, 0 = neither or same-tick tie.
  - `outcome`: kills within 5 s, 1 = player killed enemy, 2 = enemy killed player, 0 = neither/tie.

### Read-time numbers

- **Counter-strafing**: fresh first bullets (≥0.5 s since previous shot, no airborne) of rifles,
  snipers and pistols fired at or below 34% of the weapon's max running speed (scoped value where
  applicable), using actual velocity at the shot tick.
- **First-bullet accuracy**: fresh first bullets at a visible/on-target enemy (flag 8), excluding
  shotguns, that produced same-tick gun damage.
- **Spray accuracy**: shots from the 4th consecutive shot of the same weapon within 12 ticks
  (0.1875 s at 64 tick), on-target, automatic classes (rifle/SMG/heavy), that hit.
- **Head hits**: headshot gun hits / all gun hits from shots.
- **Reaction time**: ms from an enemy appearing in view to the first fresh shot (≥0.5 s since the
  previous shot) aimed at **that same enemy** within 1.5 s; median over samples. `fastReactions` is
  the share ≤150 ms.
- **Time to damage**: ms from an enemy appearing in view to first gun damage on that enemy within
  1.5 s, counted only when `first === 1` (strictly before enemy gun damage; utility and same-tick
  trades excluded); median over samples.
- **Crosshair placement**: angular error (°) from the crosshair to the enemy's head at the
  appearance tick; median over appearances.
- Units/ranges: times in ms, crosshair in degrees, rates 0–1; `N` sample counts accompany every
  aggregate. Anomaly thresholds (`AIM_ODD`: reaction 340/310 ms, fast reactions 18/23%, TTD
  360/330 ms, crosshair 2.2/1.7°, first bullet 52/62%) are calibrated on the original Premier/MM
  population and are only applied with minimum samples (15/10) **and geometry visibility**.
- Radar fallback (`los === false`) never raises anomaly warnings, is excluded from Overview/Compare
  timing/crosshair/first-bullet/spray aggregates and is labelled as rough in the Aim tab; its
  independent metrics (counter-strafing, hits) remain usable.

## Bugs/inaccuracies found and fixed (definitive from raw events/code)

1. **Kill-tick victims were excluded from on-target shots**: server tick arrays already show the
   victim dead on the death tick, so shots that killed an enemy failed the `alive` check and were
   dropped from first-bullet/spray denominators and from `target`. Fix includes hit victims from
   the same shot tick. On Vitality–MOUZ m1: on-target shots 790 → 928 of 2364; hit shots that were
   on-target 254/408 → 378/408.
2. **FOV appearance freshness was consumed while an enemy was visible but outside the crosshair
   FOV**: `lastSeen` updated on LOS before the FOV check, so an enemy visible at the screen edge
   stopped producing an appearance when the player turned to them. Fix updates freshness only for
   visible + in-FOV + valid-usercmd targets; m1 geometry crosshair samples 693 → 768, appearances
   693 → 768.
3. **Reaction time matched any on-target fresh shot, not a shot at the enemy that appeared**:
   added shot `target` and require `target === enemy`; `killMoves.reactionsOf` uses the same rule.
   This removes cross-enemy matches (e.g. an enemy appearing triggers a shot at another enemy).
4. **Time to damage counted utility/fire/smoke damage and same-tick hits as "hit first"**: on m1
   analysis windows 10/190 candidate samples came from HE/inferno/smoke and 2 were same-tick
   ties; now only gun damage counts and the first-damage order is strict (ties excluded).
5. **Movement speed used a 2-tick position-delta approximation**: replaced with the demo's actual
   horizontal `velocity_X`/`velocity_Y` at the shot tick (fallback only when missing), improving
   counter-strafe and moving-shot checks. Example m1 pass: ropz counter-strafe 0.71 → 0.62,
   Spinx 0.65 → 0.61 with identical sample counts.
6. **Radar fallback produced implausibly fast reactions/tiny crosshair errors and false anomaly
   warnings**: fallback visibility mostly triggers when an enemy is shot. m1 geometry vs radar
   (same demo): pooled reaction median 344 ms (n=253) vs 141 ms (n=95), crosshair median 7.5°
   (n=768) vs 2.3° (n=186); old fallback flagged crosshair "very" on players. Fixed by explicit
   provenance, suppressing warnings, excluding fallback timing from aggregated Overview/Compare,
   and skipping fast-reaction highlight tags in `reactionsOf` for fallback facts.
7. **Aim events were not restricted to live ticks** (warmup/freezetime/post-round shots/damage
   could affect appearance/first-hit windows). Fixed by filtering to live round ticks.
8. **Stale derived caches**: `AIM_SUM_VERSION` / `deathsOf` cache versions did not include
   `AIM_VERSION`, so re-measuring with a changed aim definition could keep stale overview/Compare/
   death-review values. Fixed (versions bumped; geometry/fallback provenance carried through
   `aimTotals`).
9. **UI representation**: Aim benchmark tiles show sample counts next to the benchmark value;
   moving-shot moment weapon labels cover all CS2 weapon codes; Aim fallback note and Aim/
   Overview tooltips state definitions, exclusions, units and sample counts; EN/HU catalog entries
   added for every changed/new string. Overview reaction/TTD tiles show sample counts and count
   excluded radar-fallback matches.

## Validation results (7 local pro demos, geometry-backed, 7/7 pass)

AIM v3 revalidation on the expanded 12-demo local corpus (adds MOUZ–Spirit and G2–NiP demos) passes 12/12 with the same invariants; see [`community-baseline.md`](community-baseline.md) and `eval/community-baseline/aim-validation-12.json`.

`scripts/validate-aim-demo.js --local-demos --geometry-dir <dir> --json` ->
`eval/aim-metrics/validation-v2.json`; full table in `eval/aim-metrics/validation-table.md`.

- All 7 demos (4 NAVI–FURIA + 3 Vitality–MOUZ) passed invariant checks: no NaN/out-of-range values,
  units/ranges sane (reaction/TTD 0–1500 ms, crosshair 0–180°), `hits <= shots`, sample counts
  non-negative and consistent, `aimVersion === 2`, geometry provenance `geometry`.
- Per-demo pooled ranges: reaction median 297–359 ms (samples 222–323 per match), TTD median
  313–406 ms (samples 139–206), crosshair median 4.0–8.2° (samples 581–1108). Edge values include
  same-tick/1-tick reactions (0–16 ms) and 1.4–1.5 s window-boundary samples; these are legitimate
  sampled/window effects, not negative/impossible values.
- Radar fallback validation on Vitality–MOUZ m1 (`validation-v2-radar-m1.json`): 95 reaction
  samples (median 141 ms), 77 TTD (median 172 ms), 186 crosshair (median 2.3°), zero anomaly
  warnings, `visibility: radar`; confirms why fallback is excluded from pooled timing and warnings.
- Deterministic fixture coverage: `tests/aim-metrics.test.js` (FOV freshness, kill-tick body aim,
  target-specific reaction, gun-only strict TTD/tie exclusion, velocity preference, fallback
  suppression, overview aggregation exclusion); opt-in real-demo `tests/aim-real-demo.test.js`.

## Known limits / evidence-gated hypotheses (more demos may refine)

- Visibility is static collision mesh only: smokes, doors, view-blocking effects, bullet
  penetration and player collision are not modelled. m1 diagnostic found ~22/417 hit shots with
  static LOS false (smoke/wallbang/lag compensation/tick positions), and some shots hit at the
  lag-compensated earlier victim position.
- Height constants are approximations: eye 64/46 (standing/crouch), head 62/44, upper body 50/38;
  crouch is `duck_amount > 0.5`. On-target is an 8° cone around head/upper body; actual hitbox and
  spread/inaccuracy are not modelled. Shotgun pellets are excluded from first-bullet/spray.
- Visibility is sampled every 2 ticks with a one-tick refinement; residual ±1 tick (15.6 ms at 64)
  quantisation remains. Reactions can be 0 ms for a genuine same-tick pre-fire; sample bias favors
  fights with a fresh aimed shot inside 1.5 s and excludes ongoing sprays.
- TTD intentionally excludes utility, same-tick trades, and enemy-first gun damage; enemy damage
  in a 0.125 s pre-contact window still counts as enemy-first. It is an aim-duel metric, not
  general damage time.
- Crosshair error includes wide peripheral appearances inside the 106° × 70° cone; head-height
  geometry is approximate.
- `AIM_ODD` population thresholds come from the original user lobbies; pro demos can legitimately
  fall outside them (e.g. fast reaction/TTD flags with sufficient samples). Thresholds are not
  evidence of cheating.
- Core `tickrate` is currently hard-coded 64 in `demo.js` even though aim windows are scaled by
  `facts.tickrate`; all validated demos are 64 tick.
- Future evidence-gated ideas (not implemented): smoke/door state in visibility, lag-compensated
  target positions, bullet penetration / per-shot victim matching from `fire_bullets`, explicit
  pre-aim hold duration, crosshair path between appearance and shot, map-specific baselines.

## Signals ready for future cross-demo comparison design (not implemented here)

- Raw per-match/per-player facts already carry: actual velocity, on-target + target SteamID, gun
  hit/head hit, crosshair head error, appearance distance, first gun-hit delay, strict first-hit
  flag, duel kill outcome, visibility provenance and sample counts; no fallback mixing when
  provenance-filtered.
- Derived read-time fields suitable for population baselines: reaction samples/median/quartiles/
  fast-share, TTD samples/median, crosshair error samples/median/quartiles, counter-strafe ratio
  and sample count (overall/by weapon class), first-bullet and spray accuracy/counts, head-hit
  share, per-round early/mid/late progression arrays, plus `AIM_VERSION`, `visibility`, map,
  rounds, date and tickrate for provenance/versioned cohorts.
- Suggested cohort/aggregation rules for the later discussion: only `visibility === 'geometry'`
  for timing/crosshair/first-bullet/spray; keep raw counts/sample distributions rather than only
  ratios; require minimum sample gates; keep pro/friend/community cohorts separate; treat
  `AIM_ODD` thresholds as display-only, not the baseline algorithm.
- Implemented first slice: local-corpus baseline + player comparison cards + multi-signal review
  flags in [`community-baseline.md`](community-baseline.md) (pooled local demos, geometry-only,
  robust percentiles/MAD, AIM v3 snap/aim-lock kinematics).

## Reusable validation tooling

- `src/lib/aimValidation.js` — pure invariant/range/provenance checks and pooled summaries.
- `scripts/validate-aim-demo.js` — opt-in CLI (`--local-demos`, `--demo`, `--demo-dir`,
  `--geometry-dir`, `--cache-dir`, `--require-geometry`, `--json`); never downloads demos/assets.
- `tests/aim-real-demo.test.js` — opt-in real-demo test (skips without `DEMOLAB_REAL_DEMO(S)`).
