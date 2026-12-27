# Slice 2 checkpoint review — live Economy depth, suggestions/enemy priors, replay (2026-12-25)

Worktree: `/home/k0valik/projects/demo_lab-ggsc` (branch `ggsc/live-design`). Review inputs:
Gegenschlag `/home/k0valik/projects/Gegenschlag` at `1d677af` (protocol checkpoint `a812e77`);
DemoLab `/home/k0valik/projects/demo_lab-live` branch `ggsc/live-economy-slice2` at `b3c103e`
(`1a7bd22`, `b36478c`, `c230d35`, `4fc0288`, `b3c103e`; 70 files, ~+9.3k/-2.6k). Design basis:
`AGENTS.md`, `fork_docs/ggsc-live-architecture.md` §9–10, `fork_docs/economy-live-integration.md`.
Static checkpoint review only (no re-planning, no implementation). Supplied verified evidence:
engine tests 105, DemoLab 556 pass / 4 skipped, both CI green, real-engine Linux smoke
(multi-payload replay / `gsi.configure` / observer / uninstall) and real Electron smoke with
screenshots + pop-out artifacts. Old `prior-art/GGSC_MVP` remains reference-only.

## Verdict

**Slice 2 meets its acceptance criteria at the reviewed commits; no blocker found — merge is
fine.** All slice-1 review priorities landed (contract mirror/sync, ledger/replay depth, real
suggestions, renderer split, Electron evidence). Remaining items are Slice 3/hardening.

## Acceptance / architecture checklist

- **Engine (`1d677af`):** PASS. Pure IO-free `gegenschlag-core` preserved; typed `Tracked<T>`/
  `Source`/`Confidence` and snapshot structs extended additively (no fields removed/weakened);
  full versioned rules/prices + templates, buy-affordability vs actual loadout split, per-round/
  per-player ledger with reconciliation; `features` declares
  `rules-parity`/`replay-frames`/`enemy-priors`/`calibration`. Data-driven calibration seam added
  as optional version-guarded `<dataDir>/calibration.json` overlay (`EconomyModel`) layered on
  unchanged compile-time rules (invalid overlay falls back with warning); committed anonymized
  parity fixture `fixtures/parity/cs2-2025.12.json` is asserted by a core test and exposed via
  `rules.get`. Vision remains trait/status stub (`vision.status=false`, `vision.observation`
  reserved in docs only). CI unchanged (Ubuntu+Windows, pinned SHAs/toolchain, cache,
  fmt/clippy/test/build).
- **DemoLab (`b3c103e`):** PASS. Slimmed `economy-live.js` into state/actions + `-sections.js` +
  `-detail.js`; split `economy-shape.js` into aggregator + `core/ledger/suggestions/overrides/
  snapshot`; fake engine extended and contract-tested; richer UI (loadout actual vs affordability,
  buy metrics, round history/per-player ledger/reconciliation, replay summary/frames/events,
  buy/force/drop suggestions with inputs/context, enemy priors/ranges/probabilities with
  inferred/manual-feed badges, expanded manual editor incl. teammates/enemy players/health/
  assumptions/conflicts/reset, calibration/retention states, GSI uninstall/observer controls,
  pop-out polish). No new npm deps (`package.json`/lockfile untouched). English-first per
  2026-12-25 decision.
- **Monolith seams:** thin — `src/main.js`/`src/renderer/app.js` untouched in Slice 2; only
  `economyLiveIpc.js` (+1 `economyLive:uninstallGsi`), `gegenschlagService.js` (+`uninstallGsi`),
  `preload.js` (+1 method), `index.html` (+script tags). Training/recording ownership and configs
  untouched.

## Projection / ledger / replay honesty

- Projection keeps transparent `ifWin`/`ifLoss` branches, source/confidence per line and explicit
  assumptions (e.g. elimination/time reward assumed when round-end reason is not observable,
  defuser +$300 excluded unless observed).
- Ledger keeps observed money delta vs estimated income with an explicit reconciliation residual
  and note (does not hide mismatches as exact); unknown kill awards/objective details called out.
- `session.replay` re-derives deterministically from stored raw payloads (stored `receivedAtMs`,
  `at_ms = last_payload_at_ms`), returns `meta`/`summary`/`frames`/`events`/`rounds`; smoke asserts
  repeated replay deep equality of snapshot/summary/frames/events/rounds and that persisted
  `events.ndjson` matches replay event types. Session boundary handling (warmup after gameover)
  is exercised in the 19-payload multi-round smoke. Minor nuance: replay applies current persisted
  overrides (documented), so replay output tracks later override edits — acceptable/expected, not
  a determinism bug.

## Suggestions, enemy estimates, provenance, manual feedback

- Real `team-buy`, `team-force`, and `team-drop` (drop pairing implemented + unit-tested with
  known donor/recipient; fixture honestly returns unknown when only the local player is observed).
- Enemy estimates never invent certainty: priors are `inferred`/`low` with assumptions, context
  (`bucket`, `round`), ranges and `modelVersion`; manual `enemyTeam` values feed priors/suggestions
  while remaining marked manual/inferred, and GSI/manual facts are never overwritten (conflicts
  surfaced). Local player manual money conflict is shown as GSI-wins.

## Contract / fixture sync enforcement

- Engine validates its own `slice1.jsonl` and `slice2.jsonl` in `protocol.rs` tests.
- DemoLab: checked-in mirror (`tests/fixtures/gegenschlag-protocol|gsi|parity`), `SYNC.json`
  records source engine commit, `scripts/sync-gegenschlag-protocol.js [--check]`, and
  `tests/gegenschlag-contract.test.js` validates mirror presence, envelope/provenance shapes,
  `EconomyShape` shaping of every fixture snapshot, and fake-engine response schemas against
  `slice2.jsonl` (incl. historical slice-1 method compatibility). When the sibling engine repo is
  present, the test also fails on mirror drift and runs `--check`.
- **Gap (non-blocking):** in CI (mirror-only) there is no cross-repo check, and `SYNC.json`
  `engineCommit` is informational (not asserted against the sibling HEAD/fetched commit). Drift
  is enforced locally when `../Gegenschlag` or `GEGENSCHLAG_REPO` is available; a Slice 3 CI job
  fetching the engine repo at the recorded commit (or at least running `--check`) would make it
  enforce automatically.

## Security / token / network

- No hidden network in new code (`fetch`/XHR/WebSocket absent from new renderer/lib modules;
  engine adds only loopback listener; smoke scripts use local `http` to 127.0.0.1). No
  `innerHTML`/HTML-string injection in new renderer modules.
- Token handling preserved: never in protocol/logs/status/snapshots/replay/session artifacts
  (smoke asserts), `auth` stripped from `payloads.ndjson`; engine hardens `gsi.json` to `0600`
  on Unix (slice-1 follow-up landed). `gsi.configure`/uninstall smoke confirms the training cfg
  sentinel is untouched and uninstall removes only the Gegenschlag cfg.

## Evidence quality / gaps

- Real Electron/Linux pop-out smoke checks rendered DOM, native `isAlwaysOnTop()`, bounds
  `420×560 → 480×620` persisted to `<userData>/economy-popout.json` and restored after
  reopen/clamp, and pin toggle native on→off→on via restricted preload; screenshots at
  1100×680 and 1920×1080 for top/detail/replay views committed under
  `fork_docs/artifacts/live-economy-slice2/`.
- Known/acknowledged limits: screenshots render the checked-in `slice2.jsonl` fixture snapshot/
  replay (not a live engine session); parity fixture is synthetic cases reconstructed from the
  gitignored 12-demo eval summary (cannot be regenerated without local `eval/ggsc` artifacts);
  `evidence.json` records `electron: ""` on Linux (popout evidence has `44.9.1`) — minor
  reproducibility wart in the harness; smoke scripts are documented but not exposed as
  `package.json` scripts.

## Remaining priorities for Slice 3 / hardening (not merge blockers)

1. Cross-repo contract sync in CI (fetch/pin engine commit or run `--check` with sibling).
2. Windows/CS2 GSI runtime validation (real sections, auth, observer mode, partial payloads,
   restart/liveness, training GSI coexistence) and pop-out fullscreen caveat validation.
3. Regeneration/ownership path for the parity fixture and calibration overlay when patch/price
   data changes; add calibration-overlay and retention/cap UI/engine coverage as needed.
4. Localization pass for the Economy page/pop-out copy into EN/HU (structured already).
5. Sidecar pin/bundling decision and packaging (per `dependency-maintenance.md`) — still deferred;
   no release/installer.
6. Minor cleanup: harness `electron --version` capture in `smoke-economy-electron.js`, optional
   `package.json` smoke script entries; ensure untracked `eval/` stays untracked.
