# Slice 1 checkpoint review — live Economy sidecar integration (2026-12-25)

Worktree: `/home/k0valik/projects/demo_lab-ggsc` (branch `ggsc/live-design`). Review inputs:
Gegenschlag `/home/k0valik/projects/Gegenschlag` at `326452b`; DemoLab
`/home/k0valik/projects/demo_lab-live` branch `ggsc/live-economy` at `8b58cd0` (`e55b8df..8b58cd0`,
28 files, +10,914). Design basis: `AGENTS.md`, `fork_docs/ggsc-live-architecture.md`,
`fork_docs/economy-live-integration.md`. This is a static checkpoint review only (no re-planning, no
implementation). Supplied verified evidence: real-engine Linux smoke passes
(`scripts/smoke-gegenschlag.js`, actual release binary + synthetic GSI), DemoLab 550 pass / 4
skipped, both repos CI green. Old `prior-art/GGSC_MVP` treated as reference-only.

## Verdict

**Slice 1 meets its acceptance criteria at the reviewed commits; no blocker found.** Slice 2 can
start. Main follow-ups are contract-fixture drift protection, UI/real-window validation evidence,
and a modest set of economy/replay/suggestion depth items below.

## Acceptance checklist (brief)

- **Engine (`326452b`):** PASS. Workspace/crates/licences/NOTICE/CI (Ubuntu+Windows, pinned SHA
  actions, rust-cache, fmt/clippy/test/build); `gegenschlag-engine` NDJSON with hello/status/configure/
  uninstall/getState/manual/session.list/replay/vision.status/shutdown; adapted `cs2-gsi` with
  loopback-only bind, 1 MiB cap, bounded raw tap, constant-time auth returning 403, minimal live
  sections, unique `gamestate_integration_Gegenschlag.cfg`, no BOM, token only in cfg + local
  `gsi.json` (Debug redacted, `payloads.ndjson` strips `auth`); session store
  `meta/payloads/events/latest/overrides` under data dir with atomic override/meta writes; typed
  snapshot with unknowns/provenance; ruleset `cs2-2025.12` + local projection; vision trait/stubs
  with `vision.status=false`. CI green per supplied evidence.
- **DemoLab (`8b58cd0`):** PASS. Client/service/IPC/preload/popout/renderer modules; new top-level
  **Economy** nav/view distinct from match-tab `economy`; GSI setup/restart guidance; live local
  state; explicit unknown/team/enemy with provenance/confidence badges; minimal manual override
  form; projection/ledger/suggestions/enemy estimates; session strip; pop-out singleton
  `420×560` min `320×360`, default `alwaysOnTop: true`, bounds/display/pin persisted +
  clamped in `<userData>/economy-popout.json`, sandboxed restricted preload + CSP, close does not
  stop sidecar. Fake engine aligned to protocol v0; no new npm deps (`package.json`/lockfile
  untouched).
- **Monolith wiring:** thin as requested: `main.js` +49 lines (service/popout creation, IPC module
  registration, stop/destroy hooks), `app.js` +2 dispatch lines, `preload.js` +13 methods,
  `index.html` +9 nav/section/script/CSS. Training/recording paths untouched; sidecar uses own
  cfg/port 3791.
- **Clean-room:** no C#/assets/icons/ONNX/models copied; engine repo file list is Rust/docs/fixtures
  only; DemoLab adds only JS/CSS/HTML/docs/tests. `NOTICE`/`crates/gegenschlag-gsi/README.md` retain
  cs2-gsi MIT/Apache attribution.

## Contract / fixture consistency

- DemoLab fake engine and `economy-shape.js` match the engine's documented v0 shapes: `TrackedValue`,
  `team`/`enemyTeam` additive fields, `ifWin`/`ifLoss`, `overrides.summary/conflicts`, `unknowns`
  objects, `GsiStatus.observerMode`, `session.list.mapName`, historical-session read-only rejects.
  `manual.get` engine result omits `snapshot`; DemoLab service synthesizes it (portable, consistent
  with engine doc).
- **Gap:** `fixtures/protocol/slice1.jsonl` is only asserted in engine `protocol.rs`; DemoLab's
  fake engine/test expectations are hand-mirrored and never read the engine fixture. Alignment is
  currently manual. (Recommended Slice 2 task below.)

## Engine architecture / typed contracts / calibration seams

Preserved, not weakened: pure IO-free `gegenschlag-core`; typed `Tracked<T>`/`Source`/`Confidence`;
typed snapshot structs; versioned ruleset/prices tables (`RULESET_VERSION`, `ITEM_PRICES`,
templates); pure income/loss-bonus functions + `LossBonusTracker`; conflict-aware merge helpers;
transparent `Suggestion`/`EnemyEstimates` inputs; `ObservationProvider`/`ObservationBatch` vision
seams; session replay re-runs the same derivation. Sticky derivation across partial payloads and
navigation/spectating handling are present in `derive.rs`.

Small watch items (not blockers): rules/prices are compile-time constants only — no external
calibration data file or committed anonymized parity fixture yet (parity evidence is in
`docs/rules.md`); suggestions stay conservative (`team-drop` recommendation currently unknown/null;
buy tag uses local observed values with unknown teammates). That is acceptable slice-1 scope.

## Token leaks / hidden network

- No hidden network: engine adds only loopback hyper listener; no HTTP client dep; DemoLab new
  modules contain no fetch/http/dns calls (only `scripts/smoke-gegenschlag.js` uses local Node
  `http` to POST to loopback). Steam path discovery is filesystem-only.
- Tokens: generated random 32-hex, constant-time check, 403 on missing/wrong auth without state
  mutation, never in protocol/logs/status/snapshots/session artifacts (smoke asserts all); `auth`
  block stripped before `payloads.ndjson`. Minor hardening idea: restrict `gsi.json` permissions
  (0600) in a later pass.

## Manual override / provenance / unknown semantics

Correctly honest: unknown values serialize as `value:null`, source/confidence unknown (UI shows
"—"/unknown, not `$0`); manual overrides persisted sidecar-side in `overrides.json` (not
localStorage); GSI direct local facts win and differing manual claims appear in
`overrides.conflicts`; manual team/enemy aggregate fields marked `source:"manual"`;
notes/assumptions split; arbitrary lowercase buy tags normalized/whitelisted at DemoLab seam;
historical sessions read-only for mutations; replay includes active overrides. UI supports
local/team/enemy override targets and reset via `manual.clear`.

## Tests / smoke gaps (non-blocking for checkpoint, close in early Slice 2)

1. No automated cross-repo contract test against `fixtures/protocol/slice1.jsonl`.
2. Screenshot check at 1100×680 / 1920×1080 is wired in `scripts/screenshots.js` but no committed
   artifact/run evidence in the branch; no real-Electron launch test of the Economy page/pop-out
   (pop-out bounds/pin are mock-BrowserWindow tested only). Smoke drives service/client + shape,
   not the rendered UI/window.
3. Engine `gsi.configure`/port/observer-mode UI flow and `gsi.uninstall` are not covered in the
   DemoLab real-engine smoke (engine integration tests cover uninstall/cfg guards).
4. Smoke uses single-payload sessions; multi-payload round transitions/replay determinism across
   freeze/live/over boundaries and OT/half resets are covered only by Rust fixtures/tests.
5. Minor doc drift: `fork_docs/TODO.md` says 545 pass/4 skipped vs supplied 550/4.

## Concrete Slice 2 priorities / realignment requests

1. **Contract sync:** add a DemoLab fixture-driven test against the engine `slice1.jsonl` (or a
   checked-in mirror plus a sync check), and extend fixtures with Slice 2 fields.
2. **Economy depth:** full per-round/player ledger from stored payloads with deterministic replay
   over multi-payload sessions (round transitions, half/OT resets, partial/delta payloads);
   replace projection placeholders (kill awards/objective/plant/defuse context, timeout-zero);
   commit an anonymized rules-parity fixture/harness or documented calibration seam so future rule
   changes are validated without raw demos.
3. **Suggestions & enemy estimates:** implement real `team-drop` logic and deeper buy/force
   guidance from known/estimated team state; keep enemy estimates explicitly inferred/manual and
   fed into calculations only as marked inputs; surface assumptions/confidence in UI.
4. **Replay/session:** deepen `session.replay` (round/event frames or summary frames), cover
   same-map new-match/warmup/gameover boundaries and retention/cap settings; verify
   `events.ndjson` recomputability from payloads.
5. **Vision stubs:** keep `ObservationProvider` trait/`vision.status` false; document/reserve
   `vision.observation` shape without adding OCR/capture/model deps.
6. **UI/validation:** run and commit the Economy screenshots at both target sizes; add a real
   Electron/Linux smoke for page render + pop-out always-on-top/bounds/pin if practical; keep
   English-first strings structured, move page copy to EN/HU when localizing. Split
   `economy-shape.js`/`economy-live.js` before Slice 2 expands them further (they are already
   ~1.5k lines each).
7. **Deferred (unchanged):** Windows/CS2 live GSI/auth/section validation checklist; no
   pin/bundling/release yet; no C#/asset/model copying.
