# Demoparser rebuild, pinning and integration

Status: implemented pin + dual-OS CI build path (ADR-0006). Current state: `vendor/demoparser2/demoparser2.win32-x64-msvc.node` and `demoparser2.linux-x64-gnu.node` are native addons loaded by platform in `src/lib/parser.js`, rebuilt from pinned upstream in GitHub Actions. Upstream repo: `https://github.com/LaihoE/demoparser`; built binary SHA-256s are in `vendor/demoparser2/SHA256SUMS`.

## Current setup

- `src/lib/parser.js` prefers `vendor/demoparser2/demoparser2.win32-x64-msvc.node`, falls back to npm `@laihoe/demoparser2` (currently `0.42.0`). `DEMOLAB_PARSER=npm` forces npm.
- `vendor/demoparser2/BASE_COMMIT` = `857808f32a57e5d4b3ecc9e2ff3fa308cfdc3a17` (latest `main` on 2026-12-22; 14 commits after `v0.42.2`/`dd71c09`). `rush-fixes.patch` was removed; Rush support is explicitly not a parser target, and latest upstream already contains the `fixed8` encoder fix.
- `.github/workflows/parser.yml` checks out that exact upstream commit on `windows-latest` and `ubuntu-latest`, verifies it against `BASE_COMMIT`, builds with pinned Rust `1.100.1`, smoke-tests exports, records each built SHA-256, and uploads per-platform addon artifacts. Build scripts `src/csgoproto/build.rs` and `src/parser/build.rs` are stubbed to avoid protoc/network and use upstream's committed generated tables; the committed vendored binaries are checked against `SHA256SUMS` in tests.
- Vetting: binary imports only standard Win32/CRT/bcrypt/advapi/ntdll APIs, exports only `napi_register_module_v1`, no network/process/registry APIs or suspicious URLs/commands; looks like a normal Rust N-API build. Still an unverified prebuilt binary — replace it.
- The parser is a Rust crate + NAPI binding (`LaihoE/demoparser`), not a Go/JS parser. A ChatGPT suggestion to switch to `demoinfocs-golang` v6 was considered; it is **not** being adopted now.

## First slice + compatibility watchdog (implemented)

- `src/lib/parserAdapter.js` is the thin first slice of the seam: core extraction (`demo.js`) and worker header reads go through it. It normalizes the header (`map`, `server`, `patchVersion`, `gameDirectory`, `demoVersion`), exposes parser source/build (`vendor/demoparser2/BASE_COMMIT`), and forwards the raw `parseEvents`/`parseTicks`/`parsePlayerInfo` calls. Other lazy passes (`rounds.js`, `track.js`, `integrity.js`, `killMoves.js`, `playerMeta.js`, `drillStats.js`) still call `parser.js` directly and should migrate one at a time when touched; there is no big-bang rewrite.
- `src/lib/parseHealth.js` checks extraction results for silent/partial breakage after a successful parse: missing core facts (players/rounds/kills/rosters), missing expected events (`round_start`, `round_freeze_end`, `round_end`, `player_death`, `player_hurt`, `weapon_fire`), missing/changed raw event fields, missing extracted event arrays, and empty normalized combat facts. Healthy demos pass; failures and warnings are keyed by extraction version + parser build in `demo-data/health.json`, so a parser bump invalidates old warnings just like failures.
- Hard parse errors (including worker errors) and health warnings are combined in `parserHealthState` and surfaced in `src/renderer/parserHealth.js`: a persistent localized top-bar warning pill/popover listing affected demos, CS2 build fingerprint, parser build and issue details, a localized toast plus native notification when a new issue appears, and a “Copy diagnostics” report. Diagnostics are local-only; the app does not poll upstream demoparser or upload reports.
- The first slice left `DATA_VERSION` unchanged; the real-demo `fireBullets` extraction above bumps it to 5. Health stays separate metadata and schema changes follow normal data-version bumps.

## Real-demo event findings (2026-12-24)

Verified directly with the vendored Linux parser (`857808f`) on the three local ESL Pro League GOTV demos (`de_cache`, `de_inferno`, `de_dust2`) and cross-checked against prior-art GOTV notes:

- **`player_blind`:** zero rows on all three demos (`parseEvent` and `parseEvents` both empty), and the demo event table does not include it. CS2 GOTV/SourceTV demos commonly omit `player_blind` while retaining pawn `flash_duration` state (prior-art `CS2-insight-agent` reconstructs flash starts from `m_flFlashDuration` transitions); `flashbang_detonate` events are present. This is expected demo/source behavior, not a parser gap; `demo.js` still requests `player_blind` so demos that carry it populate `events.blinds`, and `parseHealth` treats empty `blinds` as valid/optional.
- **`bullet_damage`:** zero rows on all three demos; the event is legacy/not present in these CS2 demos. The CS2 server event is **`fire_bullets`** (present on all three: 2444 / 2731 / 3073 rows) with real fields `angles_x/y/z`, `origin_x/y/z`, `inaccuracy`, `spread`, `recoil_index`, `weapon_id`, `item_def_index`, `mode`, `attack_type`, `num_bullets_remaining`, `user_steamid`, `tick`, `round` (tested demos return `player_inair`/`player_scoped` as null; no victim/penetration/distance fields). `demo.js` now requests both events: legacy `bulletDamage` is still mapped when present, and CS2 firing facts are stored accurately as `events.fireBullets` (no fabricated penetration/distance/inaccuracy-component fields). `DATA_VERSION` bumped to 5; `parseHealth` requires the `fireBullets` array shape and warns `no_fire_bullets` when raw `fire_bullets` events exist but extraction drops all rows. `tests/demo-extraction.test.js` and `tests/parse-health.test.js` lock the behavior. Existing `highlightCandidates.js` `bulletDamage` fields (`penetrations`, `inaccuracy`, `recoil`, `distance`) remain optional/null on these CS2 GOTV demos until scoring explicitly adopts `fireBullets`.

## Decision: keep Rust NAPI initially, add an adapter seam

- Keep the existing Rust NAPI parser (`@laihoe/demoparser2`/vendored `.node`) for the initial fork. Do not rewrite parsing in Go or build a standalone Rust executable now.
- Introduce a parser abstraction/normalized schema before changing parser internals. Adapters (native NAPI now; optional executable later) must return the same normalized facts so `demo.js`/analysis code is parser-agnostic.
- One extraction request per pass should return all facts needed; do not spawn a parser process per query. Existing worker modes (`default`, `moves`, `integrity`, `track`, `rounds`, `meta`) stay the model.
- Consider a standalone parser executable only if crash isolation, memory control, process boundary or performance needs justify it later; it is not a current requirement.

## Static-first source study

Real Steam/app/CS2 validation is delayed (ADR-0017). Clone `https://github.com/LaihoE/demoparser` locally at an exact commit (outside tracked repo or gitignored `/upstream/`) and work against its source/tests/patch behavior; record the commit and findings in [`references.md`](references.md). Keep local clones outside the tracked repo and do not vendor unverified changes. Verify parser property/event names against CS2/Half-Life wikis and known CS2 repos; label behavior not exercised on real demos as unverified. When runtime validation starts, parse user-provided demos from gitignored `/demos/` under Windows (Windows host or Windows Docker image) and inspect normalized output.

1. Pick a later `LaihoE/demoparser` commit that supports current CS2 demos (done: `857808f`).
2. Keep the exact base commit in `vendor/demoparser2/BASE_COMMIT`; no patch is needed for the non-Rush target.
3. Build reproducibly:
   - Rust toolchain version pinned (record in `rust-toolchain.toml` or docs).
   - `src/csgoproto/build.rs` stub if `protoc` not desired; remove `voice` feature if present (per upstream README).
   - Build on Windows (native addon target `win32-x64-msvc`); Linux dev can still run tests with the npm linux binary or a linux build if needed.
4. Pin exact npm `@laihoe/demoparser2` version and exact Rust toolchain; record SHA-256 of the built `.node` in docs/release metadata.
5. Decide whether to keep the vendored binary in git or build it in CI/packaging. If kept, it must match the pinned source/patch and be hash-checked.
6. Remove the `DEMOLAB_PARSER`/vendored-vs-npm fallback complexity if no longer useful; tests should run against the pinned parser.
7. Validate against a small corpus of friendly demos (including any Rush maps if kept).

## Consequences

- Parser upgrades become explicit, auditable rebuilds.
- The analysis engine stays stable while the parser integration can later move behind a process boundary.
- Linux dev can use a Linux parser build for parser tests; Windows target still needs the win32 addon.
- No Go/`demoinfocs` or SQLite migration burden now; the existing raw-facts/cache pipeline is preserved (ADR-0010).

## Open questions

- Which upstream commit/version is needed for the current CS2 build at implementation time?
- Rush support is dropped; the parser patch surface is gone.
- The `.node` binary is built in Windows CI and its SHA-256 is pinned in `vendor/demoparser2/SHA256SUM`.
- First slice landed around core extraction (`demo.js`) and worker header reads; remaining question: which normalized shapes to expose for the lazy passes (`rounds`, `track`, `integrity`, `moves`, `meta`, `drill`) as each is migrated behind `parserAdapter.js`.

## Event/property contract audit (2026-12-26, local 12-demo corpus)

Machine-readable diagnosis: `tests/fixtures/parser-contract/demoparser-contract.json` (schema
`demolab.parser-contract` v1: 29 requested events, 44 tick properties, consumed fields with
confirmed/nullable/absent-local statuses, 10 recorded discrepancies/bugs, aggregate local counts only).
Reproducible checks: `node scripts/audit-parser-contract.js [--upstream <clone>] [--demo-dir <dir>] [--json] [--out <file>]`
and `tests/parser-contract.test.js`; local probe run on all 12 demos is under gitignored
`eval/local-corpus/parser-contract-12.json`. Static references: pinned upstream clone (`857808f`, `maps.rs`,
`second_pass/game_events.rs`, `second_pass/collect_data.rs`, `e2e_test.rs`) and Valve/GameTracking-CS2
`mod.gameevents` (fetched reference, not committed).

- **Confirmed on all 12 local demos:** `player_death`, `player_hurt`, `weapon_fire`, `round_start`,
  `round_freeze_end`, `round_end`, `bomb_planted/defused/exploded/dropped/pickup`, `fire_bullets`,
  `smokegrenade_detonate/expired`, `flashbang_detonate`, `hegrenade_detonate`, `inferno_startburn/expire`,
  `server_cvar`, `begin_new_match` (9/12), `decoy_started` (4/12), all 44 requested tick properties
  (`X/Y/Z`, velocities, usercmd view/mouse/angle-change, `is_alive`, `team_num`, `duck_amount`,
  `approximate_spotted_by` as SteamID array, `is_scoped`, `is_airborne`, `user_id`, `yaw`/`pitch`,
  `health`, `active_weapon_name` via the `weapon_name` alias, economy/loadout/place fields, rank/
  crosshair fields, `game_time`, buttons, `is_walking`) and `parsePlayerInfo` (`name/steamid/team_number`).
- **Absent on all 12 local GOTV demos but source/reference-confirmed optional:** `player_blind`,
  `bomb_beginplant`, `bomb_begindefuse`, `bomb_abortdefuse`, `player_footstep`, `player_jump`,
  `weapon_reload`. Consequences: `events.blinds` empty; `integrity.js` footstep `audible()` only hears
  shots; track jump/defuse-start/plant-start metadata empty (planted/defused/exploded states still come
  from demo events); training-only blind/reload tracking inert on such demos. Extraction/health tolerate
  absence; no events are fabricated. `bullet_damage` is legacy/passthrough-only (absent local, fields
  match Valve `mod.gameevents`; not runtime-verified); `fire_bullets` is the real CS2 firing event
  though `player_inair`/`player_scoped` are null in all 30,736 local rows.
- **Bug found/mitigated — silent unknown `parseTicks` properties:** unknown property names are silently
  omitted from rows (no throw), so a renamed/removed property would silently degrade extraction. `demo.js`
  now passes the requested roster props (`team_num`, `is_alive`, `user_id`) and observed row columns to
  `parseHealth`, which emits `missing_tick_props` when one disappears (`tests/demo-extraction.test.js`,
  `tests/parse-health.test.js`). Other property lists are locked by the fixture/audit script.
- **Other contract notes:** `listGameEvents` omitted parser-generated `round_start`/`round_end` on local
  demos while `parseEvents` returned them (use source/fixture for custom events); `server_cvar` has
  `tick=-1`/null `is_warmup_period` on early rows (track consumes only `name`/`value`); `game_time` source
  is `net_tick as f32 / 64.0` and is linear with demo `tick/64` plus a constant per-demo offset
  (`recordingAnchors` `gameTimeOffset` validated on all 12 demos); `attacker_*`/`weapon` fields are
  nullable on world/self-damage rows and consumers handle null; `begin_new_match` absent demos had zero
  warmup rows so the `matchStart` fallback is safe; `buildReplayPayload` now dedupes the overlapping
  bomb pickup/drop events from demo and track facts (`tests/replay-data.test.js`).
