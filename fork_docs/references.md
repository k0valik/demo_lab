# References and prior art

Status: living research log for static-first development (ADR-0017). Real-life validation with the actual Steam user / CS2 / HLAE / real demos is delayed for now.

## How to use this log

Record sources consulted and findings that affect the fork:

- **Known CS2 / Half-Life wikis** — engine/game semantics, entities, events, map/overview metadata, weapon/utility behavior.
- **Known CS2 repositories** — parser implementations, analysis heuristics, demo tooling, map/radar extraction.
- **`LaihoE/demoparser` upstream** (`https://github.com/LaihoE/demoparser`) — clone locally at an exact commit (outside tracked repo or gitignored `/upstream/`) and study source/tests/patch behavior; record commit + any patch.
- **Prior-art repositories** brought by the user — record URL/path, commit, license, what was borrowed and why.
- **Existing `Ze-Chr0ME/demo_lab` baseline** — current behavior, tests and implementation details (baseline `0e860b4`).

Keep local clones outside the tracked repo (or ignored). Do not copy code blindly; note provenance/license. Never record credentials/tokens here.

## Log

| Date       | Source                                                       | Version / commit                                                                                                                        | Used for                                                       | Findings / confidence                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-22 | `Ze-Chr0ME/demo_lab` baseline                                | `0e860b4`                                                                                                                               | Current parser/analysis/cache/highlight/recording architecture | Verified from local source/tests; see `architecture.md`                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 2026-12-22 | `LaihoE/demoparser` (`https://github.com/LaihoE/demoparser`) | `857808f32a57e5d4b3ecc9e2ff3fa308cfdc3a17` (14 commits after `dd71c09`; MIT)                                                            | Pinned parser source; Windows + Linux CI NAPI rebuild          | Local clone `upstream/demoparser`; latest fixes include fixed8 (already upstream), string-table/usercmd/entity/velocity fixes, `parseWeapons`, and a 4th `parseGrenades` ticks argument. Rush patch dropped (Rush unsupported); CI builds Windows and Linux NAPI artifacts, empties `csgoproto/build.rs` and `parser/build.rs` to avoid protoc/network, and Cargo prunes the unused `bitter` lock entry.                                                                         |
| 2026-12-22 | `src/renderer/radar/maps.json` + `scripts/extract-radars.js` | Baseline `0e860b4`                                                                                                                      | 2D radar map coverage and extraction                           | 18 map entries verified locally; real-demo alignment validation pending                                                                                                                                                                                                                                                                                                                                                                                                          |
| 2026-12-22 | `advancedfx/advancedfx` issue #1172 + Source2 commands wiki  | pinned HLAE `v2.193.2` (`hlae_2_193_2.zip`) + wiki/main                                                                                 | CS2 spectator targeting and locking                            | CS2 1.41.6.2 (build 23296257) broke tested console spec commands (`spec_player` slots, `spec_lock_to_accountid`, `spec_next`); HLAE ships `mirv_script_spec_lock.js`, which loops controller entities and calls `spec_player <controller entity index>` every frame (workaround confirmed by reporter). `spec_mode` must be set before targeting; `mirv_pov x<SteamID64>` is newer than the pinned 2.193.2 (master/2.194.0+ only). Verified shipped snippet in local pinned zip. |
| 2026-12-22 | `akiver/cs-demo-manager` (main)                              | `PlayerWatchInfo`, `fetch-match-players-slots.ts`, `create-cs2-video-json-file.ts`, `playback_player_lock.cpp`, issues #775/#1238/#1444 | Player slot mapping, camera order/locking                      | Player slot 0..63 indexes userinfo/voice and is controller entity index - 1; `spec_player` takes controller entity index (`slot + 1`), `UserId = slot - 1` (= demo user_id). Set `spec_mode` before `spec_player`; do not run `spec_player` on the same tick as `demo_gototick` (Oct 2025 CS2 update may ignore it). CS2 follows the killer when the spectated player dies; `spec_lock_to_accountid` fails for logged-in player/non-Valve demos (issue #775, Valve #3747).       |
| 2026-12-22 | `noih/cs-demodesk` (main)                                    | `render/actions.rs`, `render/mod.rs`, `model.rs`, `render/seek.rs`                                                                      | Slot-based CS2 recording actions                               | Computes `spec_player` target as `user_id + 1` from demoparser `user_id`; sets `spec_mode 1` then `spec_player <slot>`; keeps clips forward-only for `mirv_cmd` and splits overlapping clips into separate passes; comments confirm `user_id` → slot relation.                                                                                                                                                                                                                   |
| 2026-12-22 | `LaihoE/demoparser` local source + `/demos/` real demo       | `857808f`; local demo `match730_003860374435231957270_...dem`                                                                           | `user_id` extraction validation                                | `parseTicks(..., ['user_id'])` returns 0..9 userinfo slots for real local demo; storing it per roster enables `user_id + 1` slot targeting without display names.                                                                                                                                                                                                                                                                                                                |

Add rows as references/prior-art repos are reviewed.

## Local validation assets and Windows environment

- **Demo corpus:** user will provide real CS2 demos in the repo at `/demos/` (gitignored; `*.dem`/`*.dem.info` also ignored). Never commit real demos; use them to parse/inspect normalized output and validate analysis.
- **Windows environment:** this machine has CS2 installed under Windows; the actual app build is Windows-oriented for the friend. Real-life validation (Electron app, Steam login/storage, HLAE/CS2 recording) must run under Windows, not Linux.
- **Windows Docker image option:** parse/analysis validation can be tied into a Windows Docker image/container where the demo corpus is mounted/provided, parsed through, and the resulting normalized facts (`demo-data` JSON / analysis output) inspected. Linux hosts cannot run Windows containers; a Windows host/runner with Windows containers enabled is required.
- **Limits:** full Steam login/storage and HLAE/CS2/Electron recording validation may still require the Windows host with CS2/Steam installed rather than a minimal Windows container; use the container for deterministic parser/analysis inspection where possible.

## Static validation checklist

- [ ] Cross-check event/property names and semantics against CS2/Half-Life wiki or upstream source.
- [ ] Read upstream implementation/tests for any borrowed algorithm or parser behavior.
- [ ] Add/adjust a unit test or fixture where possible; run `pnpm check`.
- [ ] Label behavior as verified (source/test) vs inferred (needs runtime validation).
- [ ] Record commit/version/date and license/provenance for prior-art repos.
- [ ] Never ask for, inspect, print or log real Steam credentials/tokens.

## Deferred runtime validation backlog

- Real Steam login / storage-unit flow with the `steam-appticket 2.0.1` override.
- Real friendly demo parsing/analysis on the friend's CS2 build and map pool using `/demos/` (gitignored) on Windows / Windows Docker validation.
- Real Electron app behavior under Windows with CS2 installed.
- Real Steam login / storage flow under Windows.
- HLAE/CS2 + ffmpeg recording and clip output on Windows.
- Clip library / optional metadata export workflow with real clips.

## Open questions

- Which prior-art repos will be brought in, and what exact pieces (algorithms, data, UI patterns) are useful?
- Which CS2/Half-Life wiki pages and upstream CS2 repos are authoritative for demo format/entity semantics?
- ~~Which upstream `LaihoE/demoparser` commit should be used for the local clone/rebuild?~~ Pinned to `857808f32a57e5d4b3ecc9e2ff3fa308cfdc3a17` (latest `main` as of 2026-12-22).
- What Windows Docker base image/tooling should the demo-corpus validation harness use, and how will `/demos/` be mounted? (Windows host with CS2 installed remains needed for full app/Steam/HLAE validation.)
