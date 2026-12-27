# Long-run orchestration summary (2026-12-25 → 2026-12-26)

Status: **reconciled overnight iteration complete.** This summarizes the multi-agent work
landed across DemoLab (`feature/recording-engine-handoff`), FragLight (`main`), and
Gegenschlag (`main`), including the final pin sync. All work is pushed; no worktrees remain;
no release/tag/installer was published.

## Repository endpoints

- **DemoLab:** `feature/recording-engine-handoff` (clean; includes final Gegenschlag pin
  `73c770ef1ff1c17183a091cc7c0f3cad5fd38f7d`, FragLight pin
  `8de9990bfd3c14c33771028feb99509e2a8f7e96`, and this summary).
- **FragLight:** `main` at `8de9990bfd3c14c33771028feb99509e2a8f7e96` (includes exported
  DemoLab contract, contract checks/tests, release-manifest script and release workflow
  scaffold).
- **Gegenschlag:** `main` at `73c770ef1ff1c17183a091cc7c0f3cad5fd38f7d` (economy
  foundation iterations 1–5, OCR small/medium validation + hardened vision extraction,
  OBS capture, optional local vision runtime, contract/release scaffold, protocol slices
  1–7).

## Workstreams completed

### 1. OCR / vision / OBS capture foundation

- Recorded-GSI fixture mining (`GGSC_TestTool`), anonymized `fixtures/gsi/recorded-ggsc-testtool/`
  and additive sidecar hardening (`BOM`, `xpoverload`, `activity`, `observer_slot`,
  `previously`/`added`, spectated-player snapshot, stale-state clearing).
- Demo→single-POV GSI reconstruction scripts (`scripts/demo-gsi/`) and round-trip validation
  through the real engine (10 streams/5 demos; 100% parse/replay; documented over-payload
  money timing gap).
- PP-OCRv6 small vs medium validation (small default; medium 4.43× size, 5–8× slower, not a
  clear accuracy win; HS% `70` still misread). Fixture robustness, killfeed/scoreboard
  extraction improvements, headless `gegenschlag-vision bridge` (`ObservationBatch` /
  `economy.observe` fixtures) and `scripts/ocr/compare-ocr-tiers.py`.
- OBS clean display-capture subsystem (Gegenschlag) + DemoLab Live Economy capture UI/pop-out
  (IPC/preload/validation/shape/cards/frame preview/quick actions; local OBS 32.1.0 smoke and
  artifacts under `fork_docs/artifacts/live-economy-capture/`).
- Optional local vision runtime seam (Gegenschlag `73c770e`): pure
  `gegenschlag_core::vision::runtime`, model-free `gegenschlag-vision-runtime` crate/CLI
  (`plan` works without models; `check`/`run` use external local `ocr-probe` +
  `gegenschlag-vision`, validated pins/limits, no model crate deps/network/background OCR),
  additive protocol `vision.configure`/`vision.analyze` + `vision-local-runtime` feature +
  `fixtures/protocol/slice7.jsonl`, docs `docs/vision-runtime-integration.md`. Model-dependent
  end-to-end run remains local/manual.

### 2. DemoLab architecture, performance and UX

- Monolith decomposition: renderer `app.js` 11,044 → ~167 lines; `main.js` 4,002 → 796 lines
  (R1–R8/M1–M7) into focused `src/renderer/*` and `src/lib/*` modules (shell/app/window IPC,
  demo service/IPC, utilities/clips/gallery, recording/preview/session/training service+IPC,
  auto-process/downloads, finish key, pages/state/UI kit/format/localization seam).
  Review agent fixed real inconsistencies (missing `readCache`, lost practice guard, etc.);
  M3/M5 cleanup completed.
- Performance P1–P3: lazy main services/deferred scripts, startup derived warmup/reuse,
  one-pass death/weapon aggregates, quieter idle/startup. 12-demo Xvfb measurements:
  wall-to-page 3.03 → 0.83 s, boot-ready 5.55 → 2.13 s, cold `profile:get`/`lobby:get`/
  `weapons:all` 208–445 ms → 17–22 / 19–22 / 1–2 ms, rapid-nav long tasks 15 → 8; see
  `fork_docs/runtime-performance.md`.
  Accessibility/UX: dialog focus trap/roles/Escape/restore, topbar menu semantics, focus-visible
  rings, tablist keyboard support, icon aria labels, error retry; EN/HU copy parity.
- Localization: keyed renderer seam (`loc`/`hL`/`locFn`, DOM-bound in-place language refresh),
  migrated Highlights/studio/recording/presets/clips/matches modules and fixed copy/placeholders;
  Highlight studio 4 language switches: 1,440 → 813 ms action, 4 full renders/409.7 ms →
  0/0, DOM delta +4,377 → +232; remaining legacy pages documented in `fork_docs/localization.md`.
- UI QA pass fixed literal `null` text leaks, forecast subject drop, OBS preflight fallback,
  resolver warnings, stale screenshot harness, time formatting and docs drift.

### 3. Runtime dependency / release & update management

- Full inventory of 18 components/prerequisites (`fork_docs/runtime-dependencies.md`,
  `fork_docs/artifacts/runtime-dependencies/inventory.json`) and cross-repo dependency graph.
- FragLight + Gegeschlag `feature/ci-hardening` work merged to their mains: exported
  `contracts/demolab-contract.json`, owning-repo contract checks in CI, release workflow
  scaffolds with build-only dry runs/tag-gated publish/checksums/attestations, cross-repo
  pinned-checkout contract CI job, offline mirror/pin validation, parser dynamic base commit,
  upstream watch workflow. DemoLab pins now checked against actual component mains.
- Runtime Dependency Center: pure manifest/state/probe/store/manager/resolver modules,
  topbar chips/popover + Settings card, verified `builtin-download` executor (safe zip/tar.gz
  extraction, allowlisted origins, exact size/SHA-256, atomic rollback, fake transport tests),
  onboarding and post-app-update manifest-diff consent dialogs, declined/enable states,
  geometry hidden-download replaced with explicit first-use consent, feature preflight modal
  flow across recording/economy/capture/geometry/replay3d/OCR, centralized effective path
  resolution, and retirement of legacy `recording-assets.js`/`assets:*` renderer IPC.
- Validation artifacts under `fork_docs/artifacts/runtime-dependencies/`; docs updated
  (`dependency-maintenance.md`, `cross-repo-ci.md`, `runtime-dependencies.md`, etc.).

### 4. First-party 3D replay and local corpus validation

- `replay/` viewer parameterized via `replay/src/map.rs` (all 18 maps from `maps.json`,
  map VPK/lighting/skybox/radar/cache descriptors, `--map`/`--list-maps`/`--check-map`,
  generic HUD/radar/lit loading, clear missing-asset errors). Local geometry/cache validation
  on `de_dust2`, `de_inferno`, `de_cache`, `de_ancient`, `de_nuke`; 53 Rust tests + clippy/fmt
  pass. Textured/GPU/Windows validation still deferred (missing `pak01_dir.vpk`).
- 2D radar audit: all 12 local demos covered by 7 maps in `maps.json`, 10,060 event positions
  in bounds, Rush rooms tested, replay descriptors aligned with zero drift; extraction blocker
  (`pak01_dir.vpk` + Source2Viewer CLI) documented.
- Local 12-demo validation harness: recording handoff 12/12, AIM v3 12/12, community baseline
  12/12 (37 flags), clip preview 12/12 × 6 presets × 48 frames, integrated harness 12/12
  (1,358 candidates); parser contract audit (44 tick props, events, 0 errors; fixed replay
  bomb duplicate events and added silent tick-property health check). Reports under
  gitignored `eval/local-corpus/`; docs `fork_docs/ci-validation.md`, `demoparser.md`.

### 5. Live economy / enemy estimation / forecasting (Gegenschlag)

- Enemy-economy research + harness: 12 demos / 249 rounds / 498 team-rounds ground truth
  (99.78% income recurrence), observables, metrics harness, deterministic fixes, synthetic
  session fixtures.
- Iteration 1: generic `economy_estimation` foundation (subjects, observations ledger/vision
  adapter, pluggable strategies, rule-scenario forecasts, seeded contextual bandit/online
  behavior overlay), engine snapshot/protocol additions (`slice5`), `enemy-economy` preserved.
- Iteration 2: multi-round horizons (1–4), interval calibration/conformal fixes, post-match
  smoothing method + `economy.smooth`, calibration fixtures, evaluations/LODO.
- Iteration 3: calibrated future-outcome model (win 0.225→0.211 Brier v2), forecast interval
  calibration (LODO 0.9595/$35.7k → 0.8028/$17.8k), causal-prior smoothing, refined interval
  regimes (`interval-conformal-2025.12.2`).
- Iteration 4: joint both-team outcome model v2/planted branches, player-aware smoothing
  (joint particle + factored grid, exact $16k caps), smoothing interval calibration (LODO
  0.669→0.797), evaluation scripts.
- Iteration 5 (`session.smooth` + replay `postMatchSmoothing`, feature `economy-smoothing`,
  `slice6`): persisted session/ledger/raw-GSI/override/causal-prefix smoothing, half/OT
  segmenting, partial roster unknown slots, synthetic session fixture; 498-team-round
  evaluations (e.g. prefix prior-only pre MAE 5718→3676; sparse ledger 3570→2714); real local
  demo replay/validation script.
- DemoLab Live Economy integration: foundation estimates/forecasts/observations/adaptive,
  capture UI, iteration3/4 outcome/planted/calibrated intervals/player smoothing controls,
  and saved-session post-match smoothing UI + fake engine/contracts/smokes/artifacts.
  Legacy `enemyEconomy`/ledger/suggestions remain functional.

## Final verification snapshot

- **DemoLab `node scripts/test.js`:** 812 tests / 805 pass / 0 fail / 7 skipped.
- **Gegenschlag:** `cargo fmt --all -- --check`, `cargo clippy --locked --all-targets -- -D
  warnings`, `cargo test --locked`, `python3 scripts/check_contracts.py` all passed for
  final `73c770e` workspace (vision runtime included; model-free).
- **DemoLab checks:** `runtime-dependencies.js --validate`, `sync-gegenschlag-protocol.js
  --check --require`, `check-cross-repo-contracts.js --require` OK against `FragLight 8de9990`
  and `Gegenschlag 73c770e`; headless Electron/Economy/dependency smokes and screenshots
  passed; GitHub CI green on latest code commits (final pin/docs commit triggers a new run).
- **Local tooling caveat:** `oxlint`/`oxfmt` crash with `SIGILL` on this old CPU; direct CI
  lint/format gates cover them (format check non-blocking repo-wide).

## Remaining blockers / follow-ups (not lost)

- **Windows/HLAE/CS2/OBS 33.0.3/VAC** runtime validation remains deferred (recording 4D,
  HUD/spec lock, presets/camera/effects, GSI/CS2 fields, OBS portable/fullscreen/VAC,
  real 1080p/1440p OCR calibration, Windows installer/update/Steam login).
- **Weapon icon extraction** blocked by missing `csgo/pak01_dir.vpk` + local pinned
  VRF/Source2Viewer CLI; synthetic icon seam only.
- **Dependency manager:** real component release asset URLs/pins and consumption decisions
  (FragLight/Gegenschlag release artifacts vs source build; OBS portable delivery; FFmpeg
  Linux; OCR model packs), explicit external OBS path chooser, single authoring pin source,
  real geometry download/Windows packaged validation.
- **Economy/vision:** model-dependent `gegenschlag-vision-runtime run` local validation,
  DemoLab UI for `vision.configure/analyze`, saved-session smoothing factored coverage/team
  aggregation tradeoff, outcome model as corpus diagnostics (not live match odds), Windows
  GSI/scoreboard money visibility.
- **3D/replay:** complete-install `pak01_dir.vpk` textured/GPU/radar/skybox validation,
  per-map lighting calibration, preview contract wiring.
- Deferred/decision-gated: real review-feedback calibration, community/pro aggregator,
  visibility/wall heuristics, web/Docker exposure, scoring retune, fonts, release/signing/
  SBOM/portable zip.

Key detailed docs: `fork_docs/runtime-performance.md`,
`fork_docs/monolith-decomposition-plan.md`, `fork_docs/runtime-dependencies.md`,
`fork_docs/cross-repo-ci.md`, `fork_docs/economy-live-integration.md`,
`fork_docs/localization.md`, `fork_docs/replay-and-maps.md`, `fork_docs/ci-validation.md`,
`fork_docs/demoparser.md`, `fork_docs/TODO.md`; Gegenschlag
`docs/economy-estimation-iteration{2,3,4,5}.md`, `docs/vision-runtime-integration.md`.
