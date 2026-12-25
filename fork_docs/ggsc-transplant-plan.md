# GGSC_MVP ("Gegenschlag") clean-room transplant and economy intelligence plan

Status: **proposed exploration/design only (Phase 1) — no implementation scaffolded, pending user direction.** Companion proposed ADR: [`adr/0021-economy-intelligence-plan.md`](adr/0021-economy-intelligence-plan.md).

Scope of this document: inventory and triage of the old `k0valik/GGSC_MVP` project (`9df75b0`) and its planning dumps, a grounded evaluation of what DemoLab can validate from real demos and GSI, product/architecture options (including a sidecar feeding the existing Electron app), a clean-room data/interface proposal, validation evidence, phased roadmap and open questions.

Provenance/clean-room note: `GGSC_MVP` is the user's own abandoned C# experiment. Its `LICENSE` file is the default GPLv3 text the user never changed; the user confirmed this is not a licensing blocker. This plan still treats it as an **idea/semantics/requirements reference only**: no C# code, assets, icons, ONNX models, tests or generated artifacts are copied. The implementation would be a clean-room rewrite grounded in demo observations and CS2 rules, using DemoLab's own patterns and licences (Valve assets remain local-only; exact pins; no hidden network calls).

---

## 1. What the old project actually contains (inventory and triage)

The repository is much smaller and less complete than the README/planning dumps imply. Actual repo: **one** `net10.0-windows10.0.19041.0` library project (`src/Gegenschlag.MVP.csproj`, 9,445 lines of C# across ~80 files), one test project (`tests/`, 8,041 lines), one screenshot/vision test-tool project and ONNX/PNG assets under `assets/`. There is **no WPF UI project, no persistence/Data project, no DropLogicService**, and no runnable end-to-end app in the repo (those appear only in old planning snapshots under `docs/gegenschlag_all/`). Tests have **359 test attributes, 202 marked `Skip`** (including all 24 `RoundReconcilerTests`, 47 `IdentityRegistryTests`, 41 `KillfeedProcessorTests`, 35 `ScoreboardProcessorTests`, 29 `WeaponTemplateMatcherTests`, 17 `CompositionRootTests`).

The README claims (README.md): "GSI Ground Truth", OCR/CV killfeed/scoreboard, buffer-and-audit reconciliation, 500–5000 iteration SIMD Monte Carlo, Bayesian feedback loop, greedy drop optimization. Reality by component:

| Area / old files | What is actually implemented | Evidence / caveats | Triage |
| --- | --- | --- | --- |
| Economy rule constants & helpers (`src/Config/EconomyConfig.cs`, `src/Rules/EconomyRules.cs`) | Config record with default constants ($800 start, $16k cap, $3250/$3500 wins, loss sequence `[1400,1900,2400,2900,3400]`, kill awards, CT team-kill bonus, templates/prices fields, probabilistic/reconciliation/drop configs). Pure helper methods for loss bonus, round reward, objective bonuses, next-round money. | **Default `Templates` and `Prices` are empty** (`EconomyConfig.cs:41-42`). Overtime start money hardcoded `$10,000` (`EconomyRules.cs:18`); OT treated as MR3 in `IsPistolRound` (25+ every 3) but `EconomyEngine` resets via `GetRoundStartMoney` at completed round (`EconomyEngine.cs:141-159`) — off-by-one vs our demo observation. `PistolLossOverride` exists in config (`EconomyConfig.cs:53`) but is never used in `CalculateLossBonus`/engine. CT team-kill share divides by 5 (`EconomyRules.cs:200-215`); demo data shows each CT player receives `$50 × team T deaths`, not `$/5`. Plant/defuse bonuses partly missing (see below). | **Rethink/reimplement rules from validated data**; do not port code or the $10k/OT logic. |
| `EconomyEngine` (`src/Engine/EconomyEngine.cs`) | Pure-ish `ApplyRound(currentState, snapshot)` projecting player money, saved-item value and buy tags; `IsResetRound`/pistol reset; kill-award summation; saved value from prices; individual/team summaries. | Calls `IsResetRound(currentRound)` using the **completed** round number then sets next money to starting money (`EconomyEngine.cs:107-159`), i.e. reset is off by one relative to next round. `snapshot.Players` is used for team lookup/kills but missing players/odd snapshot shapes can drop data; saved value uses empty prices by default (`EconomyEngine.cs:229-243`). `BuyClassifier`/`IndividualBuyClassifier` consume empty templates and defaults. | **Rethink**: pure ledger per round/player with recomputation from raw facts; validate against demos. |
| Buy classification & templates (`src/Rules/BuyClassifier.cs`, `IndividualBuyClassifier.cs`, `Templates/*`, `Config/ItemIdNormalizer.cs`) | Team buy tag from individual tags; individual tag from template affordability; template parser with slots/alternatives and `kevlarorhelmet` virtual item; remaining-cost evaluator subtracting owned items; item-id canonicalization. | `BuyClassifier` returns `ForceBuy` **before** counting individual tags whenever round is in early/late lists or `roundsLeft <= 2` (`BuyClassifier.cs:30-33, 89-115`) — so full buys in rounds 10–12 are force-labeled. `IndividualBuyClassifier` checks affordability with **owned items always `[]`** (`IndividualBuyClassifier.cs:46`) and templates/prices empty by default; classifier therefore mostly returns Eco/ForceBuy. Template/remaining-cost/virtual-item **idea** is good; implementation needed real prices, saved inventory and intent context. | **Rethink/clean-room template engine**; keep remaining-cost & owned-item idea, fix context and prices. |
| Kill rewards / weapon IDs (`src/Rules/WeaponRewardCalculator.cs`, `ItemIdNormalizer.cs`) | Weapon-specific overrides (P90 $300, XM1014 $300, knives, AWP/Zeus $100), class fallback, teamkill −$300, weapon-to-class mapping. | Main award table matches our demo data, but class fallback silently treats unknown as rifle and relies on unverified normalization; teamkill penalty recorded differently in data (`cash_spent_this_round` includes it, victim gets no compensation). | **Rethink**: canonical weapon/item table versioned with ruleset; unit tests + demo validation. |
| Round reconciliation (`src/State/RoundReconciler.cs`, `MatchState.cs`, `MatchManager.cs`) | Buffer live kill evidence; reconcile at freezetime after 2s grace period; GSI local kill/death delta "anchor inviolability"; scoreboard death-delta match; confidence threshold 0.92; rejection reasons; phase-transition state machine; timeout-zero player selection; CT bonus tracking; live local-player money lock. | All 24 `RoundReconcilerTests` are skipped ("pre-existing failures and hang in CI"). Scoreboard data it reconciles against comes from a stub (`ScoreboardProcessor.cs:152-156`). `MatchManager` has TODOs for GSI field verification/lifecycle/OCR callback (`MatchManager.cs:128,161,605,761-762`); `CreateRoundSnapshot` passes `BombSnapshot(_state.BombPlanted, false, null)` (`MatchManager.cs:570`) so defused-bomb objective bonus never fires; loss counters manually tracked (`MatchManager.cs:679-696`) while engine prefers GSI counters. | **Rethink for optional live/vision later**; buffer/evidence/provenance pattern is useful, implementation not reusable. |
| GSI ingestion (`src/Providers/ValveGsi/GsiListener.cs`, `GsiParser.cs`, `GsiState.cs`, `Models/Gsi/*`) | Local HTTP listener (`HttpListener` on localhost:3000, no auth), parses JSON payload with GSI fields (`map`, `round`, `player`, `allplayers`, loss streaks, bomb), detects phase/round/death/bomb transitions, exposes state DTO. | Synchronous-ish listener, no token/auth, fixed port, no tests for real payload captures; parsing maps only a subset and `MapWinCondition` reads a field that old docs admit may not exist at that path (`GsiParser.cs` / `MatchManager.cs:583-596`). GSI limitation itself is documented in the dumps (only local player's money/state; only own team in `allplayers`; no enemy money/equipment/killfeed — `qwen_gsi.md:7-19,234-235`). | **Reuse concept, replace with DemoLab GSI seam** (`training.js` `Gsi` class has token auth, `127.0.0.1`, cfg install; extract/share later); validate real fields on Windows. |
| Economy forecast (`src/Inference/EconomyForecaster.cs`, `MonteCarloPredictor.cs`, `ForecastGenerator.cs`, `Math/VectorizedSampler.cs`) | Box–Muller normal sampling of per-player money around mean/uncertainty, individual/team buy classification per sample, probability distribution, confidence score from entropy; seeded from GUID. | **Degenerate in default config**: empty templates/prices means classifier can only return Eco/ForceBuy; snapshot test explicitly asserts `Eco == 1.0` for 5 players at $4,000, round 5 (`EconomyForecasterTests.cs:80-104`) — i.e. the shipped tests encode the broken distribution. "SIMD" path is not used by the forecaster because it samples one value at a time (`sampleBuffer` length 1; `VectorizedSampler.cs:39` requires `n >= Vector<double>.Count`), and scalar uses `sin` while vector uses `cos` (different outputs by hardware path, `VectorizedSampler.cs:62-82`). Seed uses `string.GetHashCode()` (`ForecastGenerator.cs:57-66`) which is not stable across processes. | **Rethink**: separate deterministic rule projection from optional uncertainty propagation; seeded stable RNG; only use when uncertainty is modeled and calibrated. |
| Bayesian feedback (`src/Rules/BayesianEconomyUpdater.cs`, `Inference/PredictionHistory.cs`, `MonteCarloPredictor.cs`) | Conjugate normal–normal money update with precision weighting (unused in prod; never referenced outside tests); manual boolean feedback history (max 5) producing a multiplier; predictor multiplies P(FullBuy) by it. | `BayesianEconomyUpdater` has **no call sites in `src/`** (`rg` only finds tests; two clamp tests skipped). `PredictionHistory.RecordFeedback` is only reachable by a TODO-unwired UI (`MonteCarloPredictor.cs:12,117`). Predictor adjusts only `FullBuyProbability` (`MonteCarloPredictor.cs:93-109`), not the distribution/interval, contradicting README "widen uncertainty interval"; not normalised. | **Drop the code / keep only the calibration idea** (compare predictions to actual round outcomes; later local calibration), not as MVP. |
| Drop suggester (`src/Inference/DropSuggester.cs`) | Greedy donor→recipient suggestion: donor safety buffer $5,000, rifle cost ~$2,700, priority AWP > AK/M4 > side default; pure projection subtraction. | Excludes the local player from both donors and recipients (`DropSuggester.cs:44-47`); raw item strings looked up against a canonical price map (`GetSavedWeaponValue`) with empty prices by default; subtracting `RifleCostApprox` from donor cash when dropping an owned weapon is not the CS2 drop mechanic; one config-injection test skipped. Old `drop_logic` docs describe a much larger `DropLogicService` ensemble/utility optimizer that is not in the repo. | **Rethink/deferred**; no drop/strategy MVP until actual post-match decision use case is validated. |
| Identity / fuzzy matching (`src/State/IdentityRegistry.cs`, `Common/FuzzyMatcher.cs`, `State/PlayerProfile.cs`) | 10 fixed slots, local player P001, tiered fuzzy match (normalized Levenshtein + leetspeak/homoglyph normalization + prefix), alias accumulation, scoreboard slot binding, side swap. | All 47 `IdentityRegistryTests` skipped; aggressive substitutions (`"rn"->"m"`, `"cl"->"d"`, `"vv"->"w"`, `"2"->"z"`) risk false merges; fixed 10-slot model breaks on reconnect/side changes; no SteamID anchor for enemies. DemoLab already has exact SteamID64/accountId/user_id/slot identity (`src/lib/playerIdentity.js`) plus per-round roster/userId tracking. | **Drop for core**; keep only as a future **optional vision/OCR name-reconciliation** idea with explicit confidence/unresolved state and SteamID anchoring. |
| Vision/OCR (`src/Vision/*`, `src/Vision/Capture/WgcFrameCapture.cs`, `OcrPipeline.cs`, `WeaponTemplateMatcher.cs`, `assets/weapon_icons/`, `src/ocr_models/*.onnx`) | Windows Graphics Capture/Vortice capture loop, PaddleOCR v5 ONNX mobile detection/recognition, killfeed ROI/row grouping/weapon icons with OpenCV, hardcoded QHD scoreboard ROI. | `ScoreboardProcessor.DetectScoreboardRows` is a stub returning an empty list (`ScoreboardProcessor.cs:152-156`); Killfeed/Scoreboard/WeaponMatcher tests skipped; WGC/OpenCV native dependencies untestable in Linux/CI; old assets/models/licences cannot be copied. Docs contain fixed QHD/1080p ROI coordinates, TAB polling/console-log experiments and contradictions (some old specs assume template-only names, others PaddleOCR). No valid live capture evaluation exists. | **Out of scope for MVP; future optional evidence-backed research only** (modern local models, new validation dataset; not a blind port). |
| GSI/OCR state orchestration (`MatchManager.cs`, `CompositionRoot.cs`) | DI composition root, service facades, event wiring, 2s reconciliation delay, local money lock, armor-savings heuristic, confidence assumptions. | No UI/host; `CompositionRootTests` skipped; lifecycle TODOs; local player/team assumptions; "deterministic correlation ID" broken as noted. | **Drop runtime/C# design**; borrow evidence/provenance & round-phase state ideas only. |
| Planning dumps (`prior-art/GGSC_MVP/docs/gegenschlag_all/`, 1,509 files, ~19 MB, 4 overlapping snapshots) | Requirements/specs/agent chats: GSI, OCR, economy factor decision tree, Bayesian math, IPP/TPP equations, drop logic, restructure plans, spec-kit files, test guidance. | Unstructured and contradictory: `final_requirements.md:175-176` says T players who **die** after 1:55 with no plant get $0, while actual demo data and `MatchManager` show **alive** T players get $0 round-end income and dead T still get loss bonus; `final_requirements.md`/planning project trees list a UI/Data/DropLogicService that are not in the repo; IPP equations (`IPP_purchasing_equations.md`) and `claude_economyfactors.md` still have good factor checklists (loss bonus, CT $50/kill, timeout, defuse plant award, templates, confidence modifiers). | **Treat as an idea/factor catalogue only**, not authoritative rules; all rules re-derived/validated in this plan. |
| Tests/tools (`tests/`, `test-tools/ScreenshotTestRunner`) | xUnit/PICT combinatorics, Verify snapshots, screenshot vision debug runner. | 202/359 skipped; some tests encode broken behavior; test tools Windows/OpenCV-specific. | **No old tests/assets reused**; adopt the idea of opt-in real-demo validation and deterministic fixtures. |

### What not to carry over

- Any C#/.NET runtime, OpenCvSharp/Vortice/ONNX/Windows-only project structure, old test code, PICT/TSV fixtures or generated snapshots.
- `assets/weapon_icons/*.png`, `src/ocr_models/*.onnx` or any old assets/icons/models (Valve-derived visuals are local-only; model assets need clean provenance/pins if ever added).
- OCR/vision/scoreboard stubs and hardcoded resolution ROIs as production code; any fixed 10-slot identity registry or fuzzy auto-merge without SteamID anchor; any game memory/process/hook/input-polling approach; hidden network calls; old confidence numbers copied blindly.
- Old rule constants that contradict current demo evidence ($10k OT, CT bonus /5, no pistol-loss override usage, reset off-by-one, empty template/prices config, force-first classifier).

---

## 2. Grounding in reality and data

### 2.1 What DemoLab already has (and where an economy layer fits)

- **Parse-once raw facts** (`src/lib/demo.js` `DATA_VERSION=5`, `src/lib/parserAdapter.js`, `src/lib/parseWorker.js`, `src/lib/store.js`): `core` (map, players, rounds, kills, rosters, per-round `user_id`) and `events` (damage, shots, flashes, grenades, bomb events incl. plant/defuse/explode, `fireBullets`, legacy `bulletDamage`) are cached per demo content id; lazy versioned passes (`rounds`, `moves`, `snapshots`, `aim`, `integrity`, `track`, `meta`) and `store.derived()` cache gates follow ADR-0010.
- **Existing economy facts** (`src/lib/rounds.js` `extractRounds`, `ROUNDS_VERSION=2`): per-round `eco[steamid] = [startMoney, equipValue, spent, armor, kit, nadeCount, items]` at freeze end plus 20 s "late" sample, callout positions, kill state. `src/lib/economy.js` (`buildRounds`) already computes round loads, buy labels (`pistol/eco/force/full` by average loadout thresholds `ECO_MAX=2000`, `FULL_MIN=3500`), win-rate by buy, buy-vs-buy matrix, personal buy-mistake flags and `brokeAfterForce`; `src/renderer/insights.js:127` `economyView()` is the current match **Economy** tab; IPC is `demo:rounds` (`src/main.js:2544`).
- **Identity**: `src/lib/playerIdentity.js` maps SteamID64 ↔ accountId ↔ demo `user_id` ↔ 1-based slot ↔ name aliases; team-wide rosters and per-match stacks already exist. No fuzzy identity needed for demo economy.
- **GSI/training**: `src/lib/training.js:83` has a local HTTP GSI server with random token, writes `csgo/cfg/gamestate_integration_demolab.cfg` and exposes `state`/`me()`/`mine()`; used by training/scenario flows (inherited/frozen). Live economy work should extract/reuse this seam rather than create a second conflicting GSI config/server. DemoLab's current GSI config asks for `provider`, `map`, `round`, `player_id`, `player_state`, `player_match_stats`, `player_weapons` (not `allplayers`).
- **Derived/caching/UI patterns**: `store.derived(key, version)`, worker-thread passes, renderer modules loaded after `app.js` (e.g. `community-baseline.js`, `recording-director.js`), EN/HU catalog `src/locales/en-hu.json`, opt-in real-demo validation scripts (`scripts/validate-community-baseline.js`, `scripts/validate-recording-demo.js`) and headless screenshot harness. These are the right seams for an economy-intelligence layer.

### 2.2 Local demo validation corpus and artifacts

Analyzed **12 local demos** in gitignored `demos/` (4 NAVI–FURIA, 3 Vitality–MOUZ, 3 MOUZ–Spirit, 2 G2–NiP; maps dust2×3, ancient×2, inferno×2, cache×2, nuke/anubis/mirage×1). Local read-only analysis scripts and cached facts live in gitignored `eval/ggsc/` (copied to `/home/k0valik/projects/demo_lab/eval/ggsc/`; **never committed**): `extract-facts.js`, `validate-money-model.js`, `analyze-buys.js`, `eval-forecast2.js`, plus local cache/summaries. No real player data/SteamIDs are in this document.

Corpus shape: **249 rounds, 498 team-rounds, 1,647 kills, 35 unique players**, 10 players in every round, no missing player-round tick rows; outcomes `t_killed` 88, `ct_killed` 74, `bomb_exploded` 43, `bomb_defused` 29, `time_ran_out` 15; 134 planted, 29 defused, 52 exploded bomb events (some post-round); 3 team kills, 0 suicides, 11 world/`planted_c4` deaths.

#### Validated round economy rules (exact on the corpus)

Using a clean-room reconstruction checked against observed freeze-end pre-buy money (`balance + cash_spent_this_round`) on every player/round transition:

- **Half boundaries**: regulation half starts at rounds **1 and 13** (start money $800); overtime starts at **round 25**, then new OT halves at **28, 31, ... every 3 rounds** with start money **$12,500** (not the old code's $10,000/every 6 rounds). All players reset money/loadout at half start; demo had a 28-round OT match confirming rounds 25 and 28 start at $12,500.
- **Round win income**: elimination or time expiry = **$3,250**; bomb detonation or defuse = **$3,500**; defuser gets an individual **+$300**. (Observed in `endIncome` groups; old code had no defuser bonus.)
- **Loss bonus**: sequence **$1,400 / $1,900 / $2,400 / $2,900 / $3,400**; first loss of a half (including OT half) pays **$1,900** (pistol-loss override; old config had `PistolLossOverride` unused); otherwise losing after a win pays `max(1400, lastPaid − 500 × consecutiveWins)` and consecutive losses pay `min(3400, lastPaid + 500)`. **1,222/1,222 losing-team observations exact**; old `MatchManager`'s manual +1/−1 counters and engine's loss-index model do not reproduce this.
- **T side bomb-defused award**: if T planted and CT defused, every T player receives **+$600** on top of loss bonus (observed `$2,000/$2,500/$3,000/$3,500/$4,000`). Old `EconomyEngine`/`MatchManager` never applied it because `BombSnapshot` always passed `WasDefused=false`.
- **Bomb plant / defuse**: planter gets **+$300** on plant (credited immediately and even for post-round plant events assigned to the round); defuser gets the $300 above. Old code had `BombPlanterBonus` config but no engine application.
- **T timeout no-plant zero**: when CT wins by time with no plant, **alive T players** get **$0 round-end income** (no loss bonus etc.); **dead T players still receive normal loss bonus**; kill awards earned earlier are not clawed back. Old docs contradicted this (`final_requirements.md` says players who die), while `MatchManager`'s alive-T selection was directionally right but the rule engine zeroed income that included kill awards.
- **CT teamwide kill bonus**: each CT player receives **+$50 for every T player death in the round** (any cause, including T teamkills/explosion/post-round deaths, with one rare timing edge below), win or lose; awarded after `round_end` but included in next pre-buy money. Old `EconomyRules.CalculateCtTeamKillBonusShare` divides by 5 (`EconomyRules.cs:200-215`); the docs' own formula `50 × T kills` was right.
- **Kill awards**: verified table: pistol/rifle/LMG/grenade $300; SMG $600 (P90 $300); shotgun $900 (XM1014 $300); AWP/Zeus $100; knife $1,500; teamkill −$300 (data records it via `cash_spent_this_round`, victim gets nothing); world/`planted_c4` deaths no award. Kill awards are credited immediately at kill time, including post-round kills before the next round starts. **Money cap $16,000** confirmed.
- **Accounting result**: **2,365 / 2,370** player-round next-money transitions exact (99.8%); all 5 mismatches are one round where a post-round bomb-explosion death occurred 4 ticks before the next round start and was not counted in CT's $50/death bonus. Known edge, not a design blocker.

#### Realized buys vs affordability (why old forecasting cannot be ported as-is)

- DemoLab's existing Economy view uses average loadout thresholds. On **450 non-pistol team-rounds**, its labels were: full 365, force 37, eco 48; a loadout-structure label from actual freeze-time inventory (high rifle/AWP + armor = full; budget/SMG mix = half; etc.) gives full 335, half 53, force 38, eco 24. Cross-tab agreement is 373/450 (82.9%): DemoLab's avg-equip "full" includes 31 two/three-rifle half-buys; its "eco" includes 24 loadouts with 2+ primaries or force structure. A template/loadout-aware classifier (with played role/utility/armor) is a real improvement over avg-equip thresholds, but both are only descriptors — there is no human "ground truth" buy label.
- **Affordability does not equal intent.** Using a clean-room template remaining-cost classifier with actual start money and saved inventory from the previous round (approximate current prices, saved armor/weapons deducted), on 450 non-pistol team-rounds: deterministic 4-class accuracy **65.6%** (295/450); predicted distribution half 229/full 219/force 2/eco 0 vs actual full 267/half 102/force 60/eco 21. Capability "full" had 93.6% precision / 76.8% recall for actual full. Critically, **all 21 actual eco team-rounds had every player able to afford at least a force-buy template**, and **25/60 actual force teams averaged ≥$3,000 start money** — teams choose to save or force-buy even when they can afford more. Any forecast from money alone must model intent/behavior, not just affordability.
- Old GGSC's default classifier baseline (empty templates/prices => ForceBuy on rounds 1–3/10–12 else Eco) scored **8.2%** 4-class accuracy; in the 120 "forced" rounds the actual labels were full 65, half 29, force 21, eco 5, so the force-first override is mostly wrong.
- Seeded Monte Carlo with Gaussian money noise (mean = true start money, σ = $500/$1,000/$1,500, N=1,000) gave 63.3%/61.8%/60.4% accuracy vs 65.6% deterministic (Brier 0.150/0.141/0.136); N=100/1,000/5,000 at σ=$1,000 gave 62.0/61.8/61.6% — sampling converges by ~1,000 and adds no accuracy when money is already known; its value is **uncertainty communication**, not magic. Calibration bins showed over-confidence in full-buy probability because the model misses decision variance/behavior. (Note: observed `current_equip_value` does not reconcile exactly with naive item-price sums — only 56.6% exact on freeze-end snapshots — because of saved-item/armor/bomb/CS2 equipment-value quirks; item prices and loadout semantics need verification against the current patch before locking thresholds.)
- Existing `rounds.js` samples "late" at `freezeEnd + 20 s`; on real rounds players have already thrown utility/dropped items by then (e.g. freeze-end inventory had smoke+flash, 20 s later only Glock). For loadout classification use the freeze-time snapshot (and store late-buy spend separately); this is an implementation detail worth fixing in the raw facts pass.

#### GSI and live-vs-demo limitations (be honest)

- **GSI gives**: local player's state/money/weapons/round_kills/match_stats, map/round phase, round winner/win condition/bomb state (field availability to be verified on a real Windows capture), team scores and `consecutive_round_losses`, local player activity. DemoLab's current cfg does not request `allplayers`; even with it, old research reports GSI only exposes the local team's players in competitive (`qwen_gsi.md:7-19,234-235`) and never enemy money/equipment/positions or killfeed.
- **Demo gives**: complete ground truth for everyone (kills, weapons, damage, bomb events, money, loadouts, positions, ticks). That is why a **post-match/demo-driven economy ledger and buy analysis** is grounded and useful now; live enemy economy cannot be inferred accurately from GSI alone.
- **Live enemy forecast** requires passive screen evidence (killfeed/scoreboard/TAB) or broad behavioral/uncertainty ranges. Modern local OCR/vision models are better than the old PaddleOCR-v5/OpenCV experiment, but still face resolution/UI scale, HUD settings, latency, occlusion, spectating/death state and OCR errors; must be validated on real Windows frames against demo-derived labels, never claimed from static code. No memory reads, hooks or input simulation; no hidden network.

---

## 3. Product shape options

| Shape | What it is | Grounded value | Main risks / dependencies | Timing |
| --- | --- | --- | --- | --- |
| **A. Post-match economy intelligence inside DemoLab (recommended MVP)** | Extend existing match **Economy** view (and optionally overview/match compare cards) with a deterministic per-round/team/player economy ledger, validated income breakdown, saved-equipment value, actual loadout-based buy tags/roles, affordability-vs-actual decisions ("saved while able to full buy", broke after force), TPP/round economy differentials, and richer round detail. Pure data from cached demo facts. | High: exact rules on 12 demos; DemoLab already has energy/economy data and an Economy tab; improves real review/coaching value; no Windows-only risk; reusable for future features. | Needs a lazy raw-facts extension (end-of-round balance/inventory/snapshot) and EN/HU UI; loadout labels are heuristics (show evidence not false certainty). | **MVP now** |
| **B. Live local-economy companion via GSI** | Optional opt-in secondary window/panel while playing: local player's next-round money/affordability, round/loss-streak context, local team known data, explicit "enemy economy unavailable/uncertain" state. | Medium: GSI local ground truth; no memory/hook; can reuse/extract existing GSI server. | GSI fields/phase/timing need real Windows capture validation; cfg conflicts with training; limited enemy value unless combined with vision. | **Phase 2, after MVP** |
| **C. Vision-assisted live reconciliation / enemy forecast** | Optional local screen capture + modern local OCR/template/vision killfeed/scoreboard/weapon recognition, buffer evidence, reconcile at round end with GSI, produce enemy buy probabilities with confidence/provenance. | Potentially medium-high, but unproven; aligns with "GGSC oracle" vision; demo corpus can generate ground truth for evaluation. | Windows-only capture, higher deps/packaging, OCR/UI variance/latency, validation cost, complexity; do not port old pipeline. | **Phase 3 research/optional** |
| **D. Strategy/drop/force-buy suggestions** | Post-match "what-if" planning or live suggestions for drops/force/eco using team state and rules. | Low-medium; drop/force decisions are contextual; old DropSuggester flawed; no validated user need yet. | Needs team/role assumptions, magic-drop mechanics, actual usage validation; risk of wrong tactical advice. | **Deferred/experimental** |
| **E. Standalone GGSC replacement app** | Separate app/overlay with its own auth/UI/data. | Negative: duplicates DemoLab, splits data, violates direction. | Not pursued. | **Rejected** |

We recommend **A now**, then decide B/C/D after the user sees the post-match ledger and whether live companion/vision is actually wanted. All computed intelligence flows into the existing Electron DemoLab app (IPC/renderer/derived caches, optional clip metadata later); it is not a second product.

---

## 4. Runtime architecture proposal

### 4.1 Options evaluated

| Option | Pros | Cons | Verdict |
| --- | --- | --- | --- |
| **Pure focused Node modules + existing worker/store/IPC/UI** (recommended for MVP) | No new runtime/toolchain; reuses parse-once cache, `store.derived`, worker threads and node:test; trivial CPU (249 rounds ≈ ms; 5×1000 MC ≈ ms); Linux dev/CI + Windows same JS; easy EN/HU UI/localization; no new pins/assets; matches ADR-0010 and `communityBaseline.js` pattern; can ship small vertical slices. | Must keep modules clean to avoid monolith growth; Node not ideal for future heavy vision/inference. | **Adopt now.** Put pure core in `src/lib/economy/` and wire thin IPC/renderer modules; move behind a sidecar later only if measurements/vision justify it. |
| **New Rust sidecar `economy-engine`** (pure core + NDJSON stdio, like FragLight) | Process isolation/crash boundary; deterministic Rust core reusable by replay/vision/external tools; fast if doing large optimization/search; can own future capture/vision on Windows; matches existing sidecar packaging/CI patterns/pins. | New Rust workspace/toolchain/pin/build/stage/release artifact + installer size; duplicate DTO/serialization/tests/docs; Node already owns raw demo cache/store; no demonstrated performance need; extra protocol/feature-gating complexity; heavy cargo build/CI for negligible arithmetic; vision would need its own separate Windows capture validation anyway. | **Not for MVP.** Reconsider only if (a) live vision capture needs a native process, or (b) forecast optimization/search becomes CPU-heavy or shared outside Electron. If adopted later, keep the `rules/ledger/forecast` pure core + explicit `protocolVersion`/`rulesetVersion` handshake, NDJSON stdio, no network; follow `vendor/fraglight` pin/staging/CI model. |
| Extend FragLight recording sidecar | Reuse existing sidecar process/pinning. | Recording sidecar is Windows/HLAE/CS2-specific and owns recording lifecycle/assets; economy math is cross-platform demo analysis; would couple unrelated pins/releases and bloat contract. | **Reject.** |
| Extend Rust `replay/` viewer | Existing Rust process. | Replay is a standalone GPU GUI viewer with hardcoded Dust II; not a JSON service; coupling risks both. | **Reject** (share a crate only if both later need the same pure rules). |
| Standalone app/web service/Docker | — | Split product, duplicate features, security/network surface, user explicitly wants intelligence in DemoLab. | **Reject/defer.** |

**Recommended architecture (MVP):**

```text
Renderer (existing Match → Economy tab + new renderer/economy-intelligence.js, EN/HU)
   │ window.api.economyLedger(file, opts) / existing api.rounds(...)
   ▼
Electron main (thin IPC; main-resolved paths/demo id, input whitelist)
   ├─ src/lib/economy/rules.js        pure validated rules/state machine/constants
   ├─ src/lib/economy/ledger.js       pure round/player ledger from raw facts
   ├─ src/lib/economy/loadouts.js     item canonicalisation, templates, actual-loadout classifier, affordability
   ├─ src/lib/economy/forecast.js     optional deterministic seeded uncertainty model (pure, future use)
   ├─ src/lib/economy/index.js        pure facade / DTO constructors
   ├─ parseWorker mode 'economy'      lazy raw-facts pass (versioned <id>.economy.json) if needed
   └─ store.derived('economy-ledger', version+demo data version) optional cache; recompute without reparse
```

- **Raw facts vs derived**: raw facts (start/end balances, freeze-time loadout/inventory/armor/kit, end-of-round alive inventory, round outcomes/events) are extracted once per demo by a new lazy versioned worker pass (or a clearly versioned extension of `rounds.js`). Ledger/summary/buy tags/insights are **derived at read time** from those facts + cached core/events; changing thresholds/tags never re-parses a `.dem`. Cache in `store.derived` only if needed, keyed by demo data version + ruleset version (no migrations; bump/delete on shape change per ADR-0002/0010).
- **Core purity**: `rules.js`/`ledger.js`/`loadouts.js`/`forecast.js` must not touch Electron, filesystem, network, UI, time or global RNG. Allowed inputs: plain JSON DTOs (`rulesetVersion`, round/event facts). Deterministic output; seeded RNG only (`mulberry32`/`xoshiro`/explicit hash of stable strings, not `GetHashCode`); no dependency on system locale/timezone.
- **IPC**: add a focused handler (e.g. `economy:ledger` / `economy:match`) validated as existing handlers do; or extend `demo:rounds` response additively. Renderer never parses demos or touches filesystem; main resolves the demo record from the scanned list/path rules and validates options. Keep `main.js` additions thin (register handler only) and renderer changes in a new module rather than growing `app.js`/`insights.js` heavily; reuse existing `h()` helpers and i18n.
- **UI placement**: first within the existing match **Economy** tab (sub-view/section "Economy ledger / round breakdown" + expandable round/player drawer), keeping current chart/matrix/flags. If later needed, add a compact summary card on Overview/Compare using the same DTO; avoid a new top-level nav page unless the user asks. All new labels/headings/tooltips/empty/error/loading states in `src/locales/en-hu.json` (EN + HU, placeholders intact), validated at 1100×680 and 1920×1080 via `pnpm run screenshots` (headless Linux + local demos/fixtures; no Windows runtime claim).
- **Persistence**: no new global settings needed for MVP; derived caches only. If live companion is added, opt-in preference and its own state under userData; local-only; no uploads.
- **Relationship to existing pieces**:
  - *Parser/worker/store*: consume `core`, `events`, `rounds` cache + one lazy economy-facts pass; never add a second parser or re-parse on UI open.
  - *Existing `economy.js`*: keep current API/UI working; new ledger can be additive; migrate the existing `buyType` thresholds to the richer loadout classifier only after acceptance tests/screenshots.
  - *Candidate/highlight/recording*: no change required for MVP; later optionally enrich clip/editor-handoff metadata with round economy context via existing `recordingMetadata`/`editorHandoff` seams (no sidecar contract change unless fields are added).
  - *GSI/training*: for Phase 2 extract the `Gsi` class from `training.js` into `src/lib/gsiServer.js` (same token/127.0.0.1/config-install behavior, tests) and reuse it for the live companion; resolve the single `gamestate_integration_demolab.cfg` ownership. Do not duplicate GSI servers/configs.
  - *FragLight recording sidecar*: unrelated; no coupling, no shared release/pin.
- **Security/privacy**: no hidden network; all analysis local. Demo facts/steamids/player names stay in local cache/eval; `eval/` gitignored; no telemetry. GSI stays `127.0.0.1` + token + explicit opt-in. No game memory/process access, hooks, input injection. Any future screen capture is user-triggered, documented Windows Graphics Capture/Electron desktop capture, display/window scoped, with clear privacy notice and no network upload.
- **Packaging/pins/perf**: MVP adds zero npm/native dependencies and no model/asset files; ruleset/price constants versioned in code/config and updated with CS2 patches using demo validation. Optional future sidecar would follow `dependency-maintenance.md` (exact pin, CI build/stage/SHA-256 manifest, bundled in release, no runtime self-update). Expected MVP performance: raw-facts pass adds ~3–4 tick property queries/round (our extraction showed a few seconds per demo one-time; far less than full parse), ledger computation sub-ms per demo, no full tick database; MC 1,000 iterations tiny.

### 4.2 Proposed clean interfaces / data model (illustrative, not implementation)

```js
// Raw facts (versioned cache; derived from demo ticks/events)
EconomyRoundFacts = {
  version, demoId, round, startTick, freezeEndTick, endTick, nextStartTick,
  players: { [steamid]: {
    side, startCash, freezeLoadout: { money, equipValue, spent, armor, helmet, kit, items:[canonicalIds], nades },
    endUnspent, endLoadout: { alive, items, armor, helmet, kit },   // for next-round saved value
    incomeLines: { ... } // optional raw-derived/validated, or computed at read time
  }},
  outcome: { winnerSide, reason, bomb: { plantedBy, defusedBy, exploded, ... } },
  eventsSummary: { kills:[...], bombEvents:[...] } // or reference cached core/events
}

// Derived DTO (pure output; safe for IPC/UI; no raw parser shapes)
EconomyLedger = {
  rulesetVersion, demoId, map,
  rounds: [{
    num, winnerSide, reason, bomb, score,
    teams: { T: TeamRound, CT: TeamRound },
    players: { [steamid]: PlayerRoundLedger },
    insights: [ { kind, side, steamid?, textKey, params, confidence, provenance } ]
  }],
  summary: { byTeam: { [side]: { byBuy: [...], economyDifferentials, ... } }, byPlayer: ... }
}
PlayerRoundLedger = {
  steamid, side, openingCash, spent, endCash, savedValue, nextPurchasingPower,
  income: { winReward?, lossBonus?, killAwards:[{tick,weapon,amount}], plantBonus?,
            defuseBonus?, defusedBombBonus?, ctTeamKillBonus?, timeoutZeroed?, clamped? },
  actualBuy: { tag:'pistol'|'eco'|'force'|'half'|'full', loadoutClass, items, armor, util, confidence/provenance },
  affordability: { tag, template, remainingCost, affordable:boolean }, // capability, not intent
  decisions: [{ kind, ... }] // e.g. saved_while_could_full, no_armor_with_rifle, alone_buy, broke_after_force
}

// Optional future forecast contract (only when uncertainty inputs exist; pure/seeded)
ForecastRequest = { rulesetVersion, state, targetSide, iterations, seed, model:'affordability'|'behavior_v1', priors }
ForecastResult = { distribution:{eco,force,half,full}, confidence, seed, iterations, provenance:[...], caveats:[...] }
```

If a native sidecar is justified later, make these exact JSON shapes the NDJSON protocol (`hello` carries `protocolVersion`, `rulesetVersion`, features `ledger.v1`/`forecast.v1`; coded errors; stdin/stdout only; no network). Until then, the same DTOs cross Electron IPC and are tested pure in `node:test`.

---

## 5. Modern evidence-backed options (since GGSC)

- **Demo-derived ground truth for future vision/OCR**: DemoLab's parser gives exact kills/weapons/rounds/money/loadouts per tick. Use local CS2 capture frames (Windows, user-provided or local test runs; never committed) synchronized/aligned with parsed demo events to build a local evaluation set for killfeed/scoreboard OCR, weapon-icon templates and player-name reconciliation. This replaces the old unvalidated ROI/OCR assumptions with measurable accuracy/latency per resolution/UI scale. Newer local OCR models (modern PaddleOCR/PP-OCR/ONNX or lightweight detectors/recognizers, or local small VLMs only if benchmarked and licence/packaging acceptable) can be evaluated against the same labels; model/asset provenance must be clean and pinned, never copied from GGSC. Weapon/map visuals can be extracted locally from the user's own CS2 VPK (existing `themeArt.js` pattern) rather than bundled.
- **Behavioral priors/calibration from the local demo corpus**: our eval shows money rules are near-exact but buy **intent** is the dominant uncertainty (all 21 ecos could afford force; 25/60 forces had ≥$3k). A post-match corpus of demos (12 now, growing with friendly sessions) can calibrate simple local models: save/force/full propensities conditioned on money, loss streak, score, round phase, side, round-in-half and maybe team/player tendencies; start with transparent counts/Beta-Binomial or logistic regression, evaluate on held-out sessions/rounds (Brier/logloss/calibration) before ever presenting live probabilities. DemoLab's `communityBaseline.js` local-corpus pattern (versioned, pooled, sample gates, provenance, local-only) is a good architectural match; keep small-sample caveats and never hide the behavioural assumption or pretend certainty. Advanced ML (gradient boosting/neural) is not needed until there is data to prove it and a user need.
- **Live evidence**: validate real GSI payload fields on Windows (capture real CS2 GSI payloads through the existing token server; check `allplayers` availability for teammates, `round`/`bomb`/`consecutive_round_losses` semantics, phase skips/lag, spectating/dead states) before designing live UI semantics. If vision is pursued, keep GSI as ground truth for local player/round context and use buffered visual evidence + confidence/provenance reconciliation (the useful part of GGSC's buffer-and-audit idea), with explicit "unknown/uncertain" states.

---

## 6. Phased roadmap, first vertical slice, acceptance criteria

### MVP — Slice 1A: clean-room rules + ledger core + demo validation (no UI yet)

Scope: `src/lib/economy/rules.js`, `ledger.js`, `loadouts.js` (pure), lazy raw-facts pass or versioned extension, unit tests + opt-in real-demo validation, local artifacts only. No UI/sidecar/network/new deps.

Acceptance:
- Rules implemented as versioned pure functions + state-machine tests covering: half/OT boundaries/reset money, loss-bonus ladder/pistol override/win decay, win rewards/defuse/defender/planter/T-defused/T-timeout-alive-vs-dead/cap, kill-award table/teamkill/world/post-round events, CT $50 per T death, money clamping.
- Opt-in validation script (`scripts/validate-economy-demo.js` style, `--local-demos`/env, local-only) reproduces next-round pre-buy money on **≥99.8%** of player-round transitions of the 12-demo corpus (target 2,365/2,370 or better; documented post-round edge allowed) and loss bonus 100%; produces ledger for all 249 rounds / 498 team-rounds with no missing fields.
- Ledger recomputation never parses `.dem`; raw facts cached/versioned; derived cache optional; all numbers/units USD; no hidden network; `pnpm test`/`pnpm check` green (tests use synthetic fixtures; real-demo validation skipped in CI without demos).

### MVP — Slice 1B: existing match **Economy** tab integration (EN/HU)

Scope: focused renderer module (`src/renderer/economy-intelligence.js` or similar), thin IPC, reuse/extend existing Economy view; show ledger/round breakdown, income lines, actual loadout tags/roles, saved-value/carryover, affordability-vs-decision insights, TPP/round differentials, richer round detail; keep existing charts/matrix/flags working.

Acceptance:
- Works from cached demo facts with no reparse; loading/empty/error states localized; all new copy in `src/locales/en-hu.json` with Hungarian text/placeholders; currency/format consistent; layout checked at 1920×1080 and 1100×680 via headless screenshots (EN/HU); no new top-level nav required; no regressions in existing Economy/round strip/tests; `pnpm check` green; Linux local validation with local demos; Windows runtime not claimed.

### Phase 2 — Live local GSI companion (optional; decide after MVP)

Extract/share GSI server from `training.js` (`src/lib/gsiServer.js` with tests, token, config install; avoid duplicate cfg/server), define/verify real GSI fields (manual Windows capture checklist), add opt-in companion window using the same pure ledger rules for local player/known team context; enemy forecast is explicitly unavailable/uncertain until visual evidence exists. Acceptance: no new external network; GSI token/local-only; missing-field/phase-skip tests; fixture-driven Linux tests; EN/HU; Windows manual checklist updated; no interference with recording ownership/HLAS sessions.

### Phase 3 — Evidence-backed forecast + optional modern vision/reconciliation (research; only if wanted)

Build local frame/event evaluation dataset from Windows capture + parsed demos; benchmark modern local OCR/template/vision alternatives for killfeed/scoreboard/weapon/name recognition; only then implement buffered evidence reconciliation + calibrated buy forecast (seeded RNG, explicit provenance/confidence, reliability eval on held-out rounds; behavioural priors from demo corpus). Decide whether a dedicated sidecar/native module is justified by capture/model needs; follow pins/licences/no-network/no-memory rules. Drop suggestions/what-if planner remains optional/last.

### Explicit non-goals / deferred

- Full GGSC parity, WPF/overlay clone, standalone replacement app, C#/.NET port, old C# tests/assets/ONNX models/weapon icons.
- OCR/vision/WGC in MVP; live enemy money oracle from GSI alone; memory reading/process hooks/input simulation; hidden network; cloud processing/telemetry.
- Automatic user-configurable scoring/strategy advice before calibration; ML/neural models before dataset; drop optimization before validated need.
- New Rust sidecar/build system now; coupled FragLight contract changes; Windows runtime validation claims (deferred per ADR-0017).

### Ground truth / evaluation datasets

- Current 12 local demos (gitignored) as the initial ground-truth corpus: income reconciliation, ledger/buy classification cross-tabs, forecast calibration script outputs under gitignored `eval/ggsc/` (local copy `/home/k0valik/projects/demo_lab/eval/ggsc/`). Never commit demos/SteamIDs/real player data.
- Synthetic rule fixtures for unit/CI tests; optional friendly demo corpus later for held-out calibration/behavior priors; Windows-captured GSI payloads and (Phase 3) local frames + demo-aligned labels for vision evaluation.

---

## 7. Open questions for the user

1. **Product priority**: is the first target the post-match economy ledger/buy analysis inside DemoLab's existing match view (our recommendation), or do you want the live companion/vision forecast as the primary goal? Should both be planned, and in what order?
2. **Architecture**: approve pure Node modules in DemoLab for MVP (no new sidecar), or do you explicitly want a Rust `economy-engine` sidecar now for future vision/live reuse? (We recommend deciding the sidecar only if Phase 3 capture/vision justifies it.)
3. **Live GSI scope**: can you capture a few real CS2 GSI payloads on Windows for us to validate fields (`allplayers` for teammates, round/bomb/win condition/loss streak timing)? Is a live companion useful if it honestly shows only local-player/local-team info plus wide uncertainty, without vision?
4. **Vision ambition**: is passive local screen OCR/vision worth a later Windows validation project (modern local models + demo-aligned evaluation), or should DemoLab stay demo/post-match-only for now?
5. **Drop/force advice**: do you want "what could we have bought/dropped" planning or tactical suggestions at all, or is that out of scope? (Old DropSuggester is not validated and quite flawed.)
6. **UI placement**: extend the existing match **Economy** tab (recommended) vs a new top-level Economy/team dashboard? How much team-wide/overview comparison is desired vs match-level detail?
7. **Rules/prices data**: OK to keep a small versioned in-repo CS2 economy rules/price set updated with patches and verified against demos? Any preference for user-editable config? (Note our 12 demos are from late 2025; confirm the current CS2 patch rules/values for $50 CT bonus, $12,500 OT, $600 T defused award, weapon prices.)
8. **Validation tooling**: should we add/keep an opt-in `scripts/validate-economy-demo.js` + tests pattern (like existing validation scripts) and use local eval artifacts only, or do you want synthetic demo fixtures committed for CI? (No real demos/player data committed either way.)
9. **Localization terms**: confirm preferred Hungarian terminology for economy terms (eco/force/half/full buy, save, ledger, purchasing power, drop) in `en-hu.json` when the UI slice starts; should currency remain USD as in CS2?

---

## References and provenance

- Old project (reference only, not copied): `prior-art/GGSC_MVP` at `9df75b0`; key files/lines cited above (`README.md`, `src/Config/EconomyConfig.cs`, `src/Rules/*`, `src/Engine/EconomyEngine.cs`, `src/State/*`, `src/Inference/*`, `src/Vision/*`, `src/Providers/ValveGsi/*`, `tests/*`). Planning dumps: `prior-art/GGSC_MVP/docs/gegenschlag_all/` (especially `Gegenschlag_2 - Restructure/dev_and_test/final_requirements.md`, `claude_economyfactors.md`, `claude_bayesian.md`, `Economyengine_project/IPP_purchasing_equations.md`, `GSI_project/qwen_gsi.md`, `OCR_project/OCR_big_summary.md`, `OCR_project/fallback_if_GSI_isnotpresent.md`, `Economyengine_project/drop_logic/*`).
- DemoLab references: `fork_docs/architecture.md`, `product-direction.md`, `highlight-pipeline.md`, `highlight-recommendation-design.md`, `recording-engine.md`, `aim-metrics.md`, `community-baseline.md`, `replay-and-maps.md`, `dependency-maintenance.md`, `windows-runtime-validation.md`, ADR-0002/0009/0010/0011/0016/0017/0020.
- Local validation artifacts/scripts (gitignored, copied to main workspace): `/home/k0valik/projects/demo_lab/eval/ggsc/` (`extract-facts.js`, `validate-money-model.js`, `analyze-buys.js`, `eval-forecast2.js`, cached compact facts and summaries).
