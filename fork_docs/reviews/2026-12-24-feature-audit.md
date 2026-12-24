# Recording-engine handoff feature audit (2026-12-24)

Worktree: `/home/k0valik/projects/demo_lab-review-feature` (branch `review/feature-audit`, based on
`feature/recording-engine-handoff` HEAD `7c29652`). Review range: `12ae248..7c29652` (all 19 commits
including merge `20cd2a3`). Read-only references used: Feature `feature/recording-engine-handoff`
worktree (`/home/k0valik/projects/demo_lab`) and FragLight checkout
`/home/k0valik/projects/FragLight` at pinned commit `12526347d4fc9c71725a3a9d3912dfcd71b94a3e`.
No Electron/dist build was run and no product/packaging files were modified.

Verification performed

- Static review of all changed files, handover docs (`adr/0020-recording-engine-handoff.md`,
  `recording-engine.md`, `clip-camera-presets.md`, `highlight-pipeline.md`, `review-workflow.md`,
  `TODO.md`, `packaging-release.md`, `linux-support.md`, `development-policy.md`), packaging pins,
  workflows and tests, plus cross-repo inspection of FragLight `sidecar/` and
  `core/src/rec/{assets,camera-related render,hlae,ffmpeg,pov}.rs`.
- `node --check` on every added/modified JS file: pass.
- Recording/packaging/session tests targeted run (`recording-engine`, `recording-run`,
  `recording-metadata`, `recording-camera-anchors`, `recording-engine-packaging`,
  `recording-helper`, `recording-assets`, `cs2-ownership`, `hlae-session`, `hlae-shutdown`,
  `hlae-pin`, `recorder-target`, `highlights-recording`, `scenario-recording`,
  `recording-sidecar-contract`; + `settings-render`, `recording-preset-catalog`): 124/124 pass.
- Full `node scripts/test.js` with `NODE_PATH=/home/k0valik/projects/demo_lab/node_modules`:
  395/395 pass. (The fresh worktree has no `node_modules`; a plain test run fails only on missing
  `i18next`/`electron` modules, which is environmental, not a product failure.)
- Catalog scan: all 206 new `recordingAssets`/`recordingDirector`/`recordingPresets` entries have
  non-empty EN and HU and matching `{placeholders}`; all referenced keys exist. (The i18n test itself
  passed in the full run.)

## Executive summary

The handoff is substantially and coherently landed: the sidecar contract, request/preset/camera
mapping, effect whitelist, asset-management protocol, session seam, packaging pins and CI/staging
scripts are present and match the pinned FragLight commit's actual structs/enums at a static level.
No blocker was found in the Linux-testable scope.

Top findings (details and evidence below):

1. **High (confirmed failure-path data loss):** when the sidecar finishes with one missing clip
   (`record.done` with `file:null` and valid other clips) or when finalization throws, DemoLab
   rejects the run and its `finally` deletes the entire work directory, discarding all other
   recorded parts/raw takes (`recordingRun.js`).
2. **Medium (confirmed integration bug):** the bundled pinned FFmpeg (`resources/ffmpeg`) has no
   `clipforge_version.txt`, which the sidecar uses as its only version source. On a fresh packaged
   install FFmpeg status reports `version:null`/`source:"custom"` and `assets.check` always reports
   `updateAvailable:true` for the already-matching bundled build.
3. **Medium (confirmed CLI bug):** `scripts/recording-engine.js` ignores space-separated
   `--platform win32` (only parses `--platform=win32`) even though its own header, docs and both CI
   workflows use `--platform win32`; on a Linux host this silently targets the Linux binary.
4. **Medium (confirmed gap):** `post-zoom` is whitelisted, editable and documented as an ffmpeg
   post-only zoom mode, but neither the sidecar nor DemoLab implements any post effect; it silently
   records plain POV with no warning and `cameraPlan` metadata claiming `take:"post-zoom"`.
5. **Medium (confirmed anchor bug):** `anchor:"target-death"` + `target:"pov-player"` resolves the
   anchor identity to the last kill's victim instead of the POV player, anchoring/windowing around
   the wrong tick and possibly missing the POV death.
6. **Medium (confirmed boundary gap):** `assets:check`/`assets:update` IPC pass renderer-supplied
   params through after DemoLab's resolved paths, so the renderer can override `assetsDir` (the
   write root), `hlaeDir` and `ffmpegPath`.
7. **Medium (confirmed pin-enforcement gap):** `scripts/recording-engine.js --verify` accepts a
   staged binary with no `manifest.json` and skips commit/SHA/POV-pin checks; `ensure` reuses that
   result during packaging. Docs state `--verify` checks manifest against the pin.
8. **Medium (confirmed protocol divergence):** the real sidecar's `record.progress` events carry
   only `runId`/`progress` (no `step`/`clipIndex`), while the handover doc and fake fixture include
   `step`/`clipIndex`; recording UI therefore stays on "Starting…" and the fake tests hide this.
9. **Medium (confirmed race):** `startTraining` and `startRecorder` check ownership, await
   `gsiServer().start()`/GSI install, then claim; concurrent requests can both pass checks and a
   request can claim in between, causing a late claim error/GSI side effects (no dual-owner state).
10. **Medium (risk):** `RecordingEngineClient.request()` has no timeout; a sidecar that hangs after
    spawn/on `hello`/`record.start` leaves `record:start` pending indefinitely with no working
    cancel path, despite the documented adapter requirement for timeout handling.

Lower findings: duplicate warning log lines, raw English sidecar progress/log steps in the HU asset
UI, stale handover docs (4B/4C "pending", pin features omit `assets`, `keepRaw` path, geometry
clearance claim, unchecked parity checklist), and dead/legacy surface (`hlae:update-available`
cannot fire, `FFMPEG_OPTS`, unused manager methods).

## Verified-landed claims

- **Pin identity matches the local fork:** `vendor/fraglight/PIN.json` pins
  `12526347d4fc9c71725a3a9d3912dfcd71b94a3e`; FragLight worktree `HEAD` is that commit. The pinned
  patched POV hook SHA-256 in `FragLight/assets/PINS.json` (`3f4bbbef...`) matches the actual
  `res/pov/AfxHookSource2.dll` on disk. `vendor/recording-helper/PIN.json` commit matches the same
  pin, and `hudSha256=6061cf46...` matches `FragLight/scripts/hud.cjs` after LF normalization.
- **Protocol v1 basics:** `RecordingEngineClient` implements newline-delimited JSON over stdio,
  `hello`, `record.start`, `record.cancel`, `shutdown`, `assets.status/check/update`, event
  isolation for record vs asset events, response id echo, malformed-line tolerance and exit cleanup
  (`src/lib/recordingEngine.js:320-566`); tests lock handshake/progress/done/error/cancel/exit cases.
- **Request schema parity (static):** `buildRecordingRequest` emits camelCase
  `RecordingRequest`/`HlaeSpec`/`FfmpegSpec`/`Cs2Spec`/`NodeSpec`/`Options`/`PlayerSpec`/`JobSpec`/
  `RosterMember`/`ClipSpec`/`KillSpec`/`HitSpec` shapes matching FragLight `sidecar/src/request.rs`
  (round/clip timing, slot 0..64 + sanitized name fallback, numeric `accountId`, roster team 2/3,
  hits/shotTicks/killTicks, tail metadata, node path/parserDir, preset/cameraAnchors).
- **Effect and camera whitelists:** `src/lib/recordingPresets.js` `EFFECT_FIELDS`/`CAMERA_FIELDS`
  keys, enums, ranges and integer `fov` match FragLight `sidecar/src/preset.rs` and
  `sidecar/src/camera.rs`; cameraAnchors schema (`version:1`, anchor/round/player sample tuple
  `[tick,x,y,z,yaw,pitch,alive,duck]`, `stepTicks`, `gameTimeOffset`, `geometryPath`) matches
  `camera.rs::parse_camera_anchors`. `cameraAnchors` is omitted for POV/effects-only/post-zoom
  clips; extraction failures leave it absent rather than failing recording.
- **Metadata enrichment:** `recordingMetadata.js` derives kill victim slots, roster (per-round
  userId + team), damage hits (merged same tick/victim, clamped), shot ticks and round-tail
  `endsRound`/`respawn`/`nextStart` from cached demo facts; tests cover reconnect slots, missing
  events, last round and invalid/out-of-range metadata.
- **No-network recording boundary:** FragLight has a static source test that record modules/path
  never reference asset/download/network code (`sidecar/src/main.rs` tests) and explicit
  `assets.*` are the only network methods; DemoLab's record path does not call `ensureGeometry` or
  runtime downloads. The old periodic HLAE update check was removed; asset status refresh is
  local-only. Helper staging/Node fetch is build-time only.
- **Explicit asset model A:** `recordingAssets.js`/`recordingAssetBridge.js` spawn short-lived
  sidecars for status/check/update, map codes `SIDECAR_MISSING`/`ASSETS_UNSUPPORTED`, route
  `assets.progress`/`assets.log` only to asset listeners, guard updates while recording/CS2 is
  active/owned, refresh FFmpeg/encoder after update, and keep legacy `hlae:check`/`hlae:update`
  sidecar-first with bundled pinned HLAE fallback. IPC/preload channels and renderer Settings UI
  (status/source/check/update/progress/error/skipped/Browse/POV hook) are wired with EN/HU copy.
- **Path resolution:** settings overrides win, then managed `<userData>/hlae` and
  `<userData>/ffmpeg/bin/ffmpeg(.exe)`/legacy flat path, then bundled resources, dev build/tools
  and PATH; `resolveHlaeDir`/`ffmpeg.resolve`/`resolveEnginePathInfo`/`resolveRecordingHelperInfo`
  implement these orders with tests. `resolveEnginePathInfo` packaged/dev paths match
  `extraResources`.
- **Single-owner session seam (Phase A):** `cs2Ownership.js` pure state machine blocks overlapping
  modes; `hlaeSession.js` now owns the former HLAE console driver, launch args, `ffmpeg.ini`, port
  reuse, `quit` taskkill-only-original-PIDs behavior, watch/practice command builders and
  `Cs2SessionManager` lazy start/awaited stop; `hlae.js` is reduced to install/version/pids/archive
  helpers; `record:start` awaits viewer stop before starting the sidecar; Watch/Practice/training/
  scenario/asset-update paths all consult the guard; tests cover the state matrix and injectable
  session lifecycle.
- **Packaging/CI wiring:** `scripts/recording-helper.js` stages pinned Node + LF-normalized
  `hud.cjs` + vendored parser shim + licenses + manifests with commit/hash verification;
  `scripts/node-vendor.js` verifies pinned Node size/SHA-256; `scripts/recording-engine.js` copies
  pinned sidecar/license/POV hook and writes/validates a manifest; electron-builder packages
  `resources/recording-engine`, `resources/recording-helper`; release and sidecar workflows check
  out/build the pinned fork with Rust 1.100.1, stage/verify, smoke-test `hello`/`shutdown` and the
  staged helper, and release attests/publishes from `k0valik/demo_lab` only.
- **Localization:** all new locale groups have EN/HU and consistent placeholders; all new UI copy
  used by `recording-director.js`/`recording-assets.js` resolves; source-string error translation
  via `trMain` covers catalog/sidecar error strings.

## Divergences / findings

Severity: blocker / high / medium / low. Type distinguishes confirmed code/doc defects from risks
or doc drift. Evidence cites the feature commit that introduced/touched the area plus current file
and line references (FragLight paths are at pinned commit `1252634`).

| ID | Severity | Type | Finding | Evidence (commit; file:line) | Impact | Recommended fix |
| --- | --- | --- | --- | --- | --- | --- |
| F1 | high | Confirmed bug (failure path) | Partial/missing sidecar clip output causes the whole run to throw and deletes all recorded work (including valid parts/raw); same on any finalization throw because `success` stays false. | `7b85545`/`ee5b340`; `src/lib/recordingRun.js:216-235` (`_mapDoneClips` throws on `file:null`/missing file), `:385-411` (`success=true` only after all finalize; finally `_cleanupWorkDir`), `:199-208` (rmSync workDir); FragLight `sidecar/src/main.rs:208-229,292-303` emits `record.done` with `file:null` + warnings when only some output is missing; fake scenario `tests/fixtures/fake-recording-engine.js:161-165`. | One clip's missing output (or a finalize/encode/concat error) discards every other successfully recorded clip and raw takes; user must re-record the whole queue; doc `recording-engine.md:103` only says missing output is an error. | Finalize valid clips and report failed clip(s) (or return per-clip failure metadata); preserve `workDir`/`_raw` on error/cancel instead of unconditionally deleting; only clean up after success or explicit discard. Add multi-clip partial-missing test. |
| F2 | medium | Confirmed bug | Bundled pinned FFmpeg is misreported/versionless and always offered as an update because sidecar reads only `clipforge_version.txt`, while DemoLab's FFmpeg staging/packaging omits it. | `79fdbcd`/`3e6724f`; `scripts/ffmpeg-vendor.js:55-98` copies only `asset.files` and returns binary/license; `package.json:79-85,139-144` filters exclude a version file; `src/lib/ffmpeg.js:8-26` picks `resources/ffmpeg/ffmpeg.exe`; `src/lib/recordingAssetBridge.js:56-64` passes it as `ffmpegPath`; FragLight `core/src/rec/assets.rs:243-291` (`ffmpeg_version_near` only reads `clipforge_version.txt`), `:424-450` (`update_available=!same`), `core/src/rec/ffmpeg.rs:36` version filename. | Fresh packaged install shows FFmpeg version null and source "custom"; "Check for updates" always claims the pinned version is available; clicking update downloads the same archive into `<userData>/ffmpeg` unnecessarily. | Write/package `clipforge_version.txt` (or another pinned version sidecar) next to bundled FFmpeg and include it in `extraResources`; or have sidecar probe `ffmpeg -version`; also classify bundled resources distinctly (not custom) and test status/check with a fake bundled layout. |
| F3 | medium | Confirmed bug (CLI) | `scripts/recording-engine.js --platform win32` (space form) is ignored; only `--platform=win32` is parsed. Docs/workflows use the space form. | `f7419f1`/`ee5b340`; `scripts/recording-engine.js:16,456-463` (only `--platform=`), workflows `.github/workflows/release.yml:93,96,106,109`, `.github/workflows/recording-engine.yml:99,102,112,115`, `fork_docs/packaging-release.md:50`; `scripts/recording-helper.js:621-633` correctly supports both forms. | On Windows CI it works only because `process.platform` already is `win32`; on a Linux host cross-staging/verifying the Windows target silently selects the Linux artifact and `--stage` can wipe/replace a Windows staged directory with the Linux binary. Tests only cover `--platform=win32` (`tests/recording-engine-packaging.test.js:... resolveForkDir/parseCli`). | Parse both `--platform=value` and `--platform value` like `recording-helper.js`; add tests for both forms and for a wrong/missing platform value. |
| F4 | medium | Confirmed gap (advertised unimplemented feature) | `post-zoom` camera mode is exposed in the schema, preset editor/summary and docs, but nothing implements a post zoom/effect; sidecar returns metadata only with no insert and no warning. | `74277a1`; `src/lib/recordingPresets.js:39-40` (`CAMERA_FIELDS.mode` includes `post-zoom`), `src/lib/recordingAnchors.js:47-54` skips anchors, `src/renderer/recording-director.js:33,72-78` (fallback whitelist + label); FragLight `sidecar/src/camera.rs:1210-1219` returns `take:"post-zoom"`, `insert:None`, `warnings:[]`; no core post-zoom handling; docs `fork_docs/clip-camera-presets.md:9,77,90`, `fork_docs/recording-engine.md:194-196` describe ffmpeg post-only zoom. | A user choosing `post-zoom` gets plain POV silently; library metadata records `presetCamera.mode=post-zoom` / `cameraPlan.take=post-zoom` with `used:false`, which looks like the effect ran. | Either implement ffmpeg post-zoom in the sidecar (e.g., crop/zoom ramp in post filter) and test it, or remove `post-zoom` from DemoLab/sidecar whitelists/editor/docs until implemented; at minimum emit a clear warning/fallback. |
| F5 | medium | Confirmed bug (camera anchors) | `anchor:"target-death"` with `target:"pov-player"` resolves the target identity to the last kill's victim (`last.victimSteamid`) instead of the POV player, so the anchor/window/roles are wrong; sidecar then scans the POV track from the wrong kill tick. | `74277a1`/`51f9e82`; `src/lib/recordingAnchors.js:256-285` (line 265 treats `pov-player` like `victim`; line 268/273 lookup uses victim steamid), `:159-172` (`roleSetForCamera` adds victim for target-death, not pov-specific), FragLight `sidecar/src/camera.rs:1018-1050` (`TargetDeath` with Pov/Killer scans `death_tick` from `anchor.kill_tick`). | Custom preset combination is reachable in the editor but anchors around the last kill's victim death instead of the player's death; if POV dies outside that sample window the sidecar falls back to POV with a warning or produces wrong camera timing. | Pass the POV player identity into `selectAnchor`; for `target:pov-player` use `player.steamid`/slot and resolve its death tick from clip/core kills, samples window around that death; include `pov` role (not victim) as needed. Add a regression test for all target/anchor combinations. |
| F6 | medium | Confirmed IPC boundary gap | Renderer-supplied `assets:check`/`assets:update` params override DemoLab-resolved `assetsDir`/`hlaeDir`/`ffmpegPath`, so the write root for `assets.update` is renderer-controlled. | `79fdbcd`/`f35d4ba`; `src/lib/recordingAssetBridge.js:56-64` (`{...out, ...extra}`), `:92-98` and `:109-117` (spread renderer input/rest into params), `src/preload.js:180-182`, `src/main.js:2398-2400`; FragLight `core/src/rec/assets.rs:112-136` trusts `assetsDir` as managed root. | Any renderer bug/compromise can direct asset installs into arbitrary directories, defeat the documented `assetsDir:userData` mapping and inspection-override semantics, or misreport status. | Whitelist IPC input in main/bridge to `{asset, force}` only; keep all path resolution (`userData`, `hlaeDir`, `ffmpegPath`) main-side; add tests that renderer-supplied path fields are ignored. |
| F7 | medium | Confirmed pin-enforcement gap | `--verify`/`ensure` accept a staged sidecar with no `manifest.json`, verifying only presence/non-empty and skipping pinned commit/SHA/POV checksum checks; test explicitly enshrines this. | `f7419f1`/`79fdbcd`; `scripts/recording-engine.js:347-364` (manifest missing returns success `commit:null`), `:423-454` (`ensureStagedRecordingEngine` reuses that), `:366-410` pin checks only when manifest exists; test `tests/recording-engine-packaging.test.js:229-232`; docs `fork_docs/packaging-release.md:26`, `fork_docs/recording-engine.md:366-367` claim verify checks manifest/pin. | Local/`ensureStagedRecordingEngine` packaging can bundle an unverified hand-placed/stale binary and POV hook if the manifest is absent; weakens pin guarantee outside release CI path. | Require `manifest.json` for `--verify`/`--ensure` (optionally allow an explicit dev-only override flag), and always verify POV hook against the pin; update tests/docs. |
| F8 | medium | Confirmed protocol/docs divergence | Real sidecar `record.progress` events contain only `runId`+`progress`; no `step`/`clipIndex`. Handover doc example and fake fixture include `step`/`clipIndex`, so tests pass but real UI step never updates during render. | `7b85545`/`23f40be`; FragLight `sidecar/src/protocol.rs:54-62`, `sidecar/src/main.rs:313`, `sidecar/README.md:183-195`; `fork_docs/recording-engine.md:95`; fake fixture `tests/fixtures/fake-recording-engine.js:149`; DemoLab `src/lib/recordingRun.js:320-324`; UI `src/renderer/app.js:9549-9568`. | The recording modal shows progress percent moving but step text stays at "Starting…" until finalization/error; doc/fixture describe a richer event than the contract delivers, hiding the gap from tests. | Either have sidecar synthesize `step` ("Recording clip i/n", clipIndex) in `progress_event` (using `ctx.clips` / core progress or per-clip events) or update docs/fixture/UI to the actual `{progress}` shape; add a contract test against real sidecar output. |
| F9 | medium | Confirmed race (no dual-owner state) | Training and scenario recording check ownership, then `await gsiServer().start()`/`g.install(...)`, then claim; concurrent requests can pass checks and interleave before the claim throws. | `f35d4ba`; `src/main.js:1483-1487` check vs `:1568-1581` claim after awaits/GSI install; `:1619-1623` check vs `:1631-1651` claim after await/GSI install; compare synchronous claim for record `:2464-2466`, watch `:2616-2623`, practice `:2659-2668`. | Two concurrent starts can both touch GSI config/binds before one fails; a watch/record claim between check and claim causes a surprising late failure; ownership stays single due claim throw, but side effects remain. | Claim immediately after successful `canClaim` (before any `await`/GSI work) and release in `catch`/`finally` on failure; or serialize start handlers through an async queue; add concurrent-request tests. |
| F10 | medium | Risk / missing requirement | Sidecar client requests have no timeout; `RecordingRun` awaits `hello`/`record.start` directly, and `cancel()` cannot break a stalled await. | `7b85545`; `src/lib/recordingEngine.js:497-519` (no timer on `request`), `src/lib/recordingRun.js:342-352`; required by `fork_docs/recording-engine.md:282` ("timeout/error handling"). | A hung/unresponsive sidecar (spawned but silent, or stuck in `record.start` prep) leaves the recording promise pending forever; UI stays on "Starting…" and cancel has no effect until process exit. | Add per-request timeout option (e.g. hello/start timeout) that rejects with a clear error and closes/shuts down the sidecar; abort pending requests on timeout; test with a silent fake sidecar. |
| F11 | low | Confirmed bug (duplicate log noise) | Warnings are emitted as `record.warning` events and also included in `record.done.warnings`; DemoLab logs both, so every sidecar warning appears twice (prep warnings too). | `f35d4ba`? (sidecar warnings) + `7b85545`; FragLight `sidecar/src/main.rs:314-319` pushes+sends warning, `:292-303` includes `warnings` in done; DemoLab `src/lib/recordingRun.js:327-329` logs record.warning and `:381-384` logs done warnings; fake `done-warning` only covers done path. | Recording modal/log gets duplicate `Warning:` lines (and duplicate `log` lines if warnings are also logged to main log? UI only; sidecar log file records only record.warning? DemoLab emit both to UI). | Deduplicate (`Set` of seen warnings) or emit warnings only once (e.g., keep events for live progress and omit from done, or skip done warnings already seen). Add a test with both event and done warnings. |
| F12 | low | Confirmed localization gap | Sidecar asset progress steps (`check/download/verify/extract/verify_executable/install/complete/error`) and log messages are rendered raw/English in the Hungarian asset UI; no locale entries map them. | `79fdbcd`; `src/renderer/recording-assets.js:152-166` (`trText(progress.step)` and raw last log), sidecar steps in FragLight `core/src/rec/assets.rs`/`sidecar/README.md:141-146`; catalog has no exact lowercase step/log entries; existing UI test asserts English `"Downloading HLAE…"` inside Hungarian text. | Hungarian Settings UI shows mixed English step/log text, contrary to "every loading/progress/log state localized" for new UI. | Map known sidecar step enums to localized `recordingAssets.step_*` keys (keep unknown raw fallback); optionally label raw sidecar log as "raw" or localize known messages; add EN/HU test assertions. |
| F13 | low | Docs drift / stale handover claims | Handover docs conflict with implementation in several places: `recording-engine.md:236` says sidecar 4B/4C "remain pending"; `:356` pin feature list omits `assets`; `:129` says `keepRaw` raw under `workDir/raw` while sidecar uses `workDir/.clipforge_last` and DemoLab moves whole workDir (`recordingRun.js:187-196`, FragLight `sidecar/README.md:237-239`); `clip-camera-presets.md:12` claims optional AWMH geometry clearance and `workDir/camera/` XML while sidecar only probes `geometryPath` readability (`camera.rs` probe, README notes no collision filtering yet); parity checklist `recording-engine.md:296-304` all unchecked; `tests/recording-sidecar-contract.test.js:12` still cites contract commit `19da4b1` while pin is `1252634`. | Documentation files vs cited code/tests above. | Future contributors/auditors get contradictory status (implemented vs pending), wrong raw/geometry expectations, and may skip static parity verification. | Update `recording-engine.md` status/feature list/raw path, adjust geometry/camera XML wording to actual slice behavior, mark checklist items verified statically vs pending Windows validation, update contract-test comment/version reference. |
| F14 | low | Dead/legacy code | `hlae:update-available` event path cannot fire (only emitted when `hlaeCheckFallback(!manual)` but sole handler passes `manual=true`); `onHlaeUpdate` listener remains; `FFMPEG_OPTS` in `hlae.js` has no production use; `Cs2SessionManager.invalidate()`/`loadMap()` unused in main (tests only). | `f35d4ba`/`79fdbcd`; `src/lib/recordingAssetBridge.js:134-147,146`, `src/main.js:2403-2405` always `true`, `src/preload.js:177-179`, `src/renderer/recording-assets.js:274-284,396`; `src/lib/hlae.js:60-65,209`; `src/lib/hlaeSession.js:332-349`; only test uses `hlae-pin.test.js:54`, `hlae-session.test.js` methods. | Dead compatibility surface contradicts development policy (delete dead code, no compatibility shims) and makes docs claim a legacy event is live when it is unreachable. | Compare with actual needs: remove `hlae:update-available`/`onHlaeUpdate` or explicitly schedule/emit if desired; drop unused `FFMPEG_OPTS`/manager methods or use them deliberately. |

## Test / CI coverage gaps

- **No cross-repo contract test against the pinned FragLight source/binary.** `tests/recording-sidecar-contract.test.js`
  hardcodes the Slice 3B/4 camera field lists (and still cites `19da4b1`), while `recording-engine.test.js`
  uses hand-written fake fixtures for `assets.*` and camera metadata. A change in FragLight's
  `request.rs`/`preset.rs`/`camera.rs`/`assets.rs` field names/types could leave all DemoLab tests
  green; only release compilation would catch it. Recommendation: read/parse the pinned fork source
  or run a tiny contract check in `recording-engine.yml` (`assets.status`/`assets.check` shape,
  `record.start` validation/`invalid_request`, `hello.features`).
- **Recording progress/log fixture masks F8.** Fake engine sends `step`/`clipIndex`; no test uses
  the real sidecar's `{progress}`-only shape or asserts UI step behavior from the real protocol.
- **FFmpeg bundled version/status integration is untested (F2).** Tests inject fake status/check
  data and never exercise `scripts/ffmpeg-vendor.js` output against sidecar `ffmpeg_status` or a
  packaged `resources/ffmpeg` layout; add a test with a flat bundled dir/no version file and a
  managed dir.
- **CLI space-separated `--platform` is untested (F3).** `parseCli` test only uses
  `--platform=win32`; add `--platform win32`, missing value, and conflicting forms, for both
  `recording-engine.js` and `recording-helper.js`.
- **Camera anchor target/anchor matrix is incomplete (F5).** Tests cover victory/victim/target-death
  behavior partially but not `anchor:target-death` with `target:pov-player` (or all combinations
  enumerated in the schema); add matrix tests including death outside the kill window.
- **Post-zoom behavior has no behavior test (F4).** Only shape/whitelist tests exist; add a test
  that asserts warning/fallback or actual post effect.
- **Renderer asset IPC sanitization is untested (F6).** Add bridge/main tests that pass
  `assetsDir`/`hlaeDir`/`ffmpegPath` from renderer input and assert they are ignored.
- **Ownership concurrency is untested (F9).** `cs2-ownership.test.js` exercises the pure matrix and
  source regexes, not concurrent main handlers during `await gsiServer().start()`; add async
  interleaving tests or serialize/claim ordering assertions.
- **Partial output/finalize failure behavior is untested (F1).** `missing-file` scenario uses one
  clip and only checks rejection/cleanup; add multi-clip partial missing and finalization-failure
  tests checking preservation/finalization of valid clips.
- **Client timeout is untested/missing (F10).** Add a silent-sidecar fixture and timeout test.
- **Sidecar CI path filters are narrow.** `.github/workflows/recording-engine.yml:7-23,24-40`
  omits `vendor/demoparser2/**`, `vendor/demoparser2/SHA256SUMS`, `src/lib/recordingAnchors.js`,
  `recordingJob.js`, `recordingMetadata.js`, `recordingPresets.js`, `presetCatalog.js`,
  `cs2Ownership.js`, `hlaeSession.js`, `src/renderer/recording-*.js`, and most
  `tests/recording-*.test.js` (including `recording-run.test.js`, `recording-camera-anchors.test.js`,
  `recording-metadata.test.js`, `recording-presets.test.js`, `recording-sidecar-contract.test.js`).
  Main CI runs tests on every push, but the sidecar/helper build/smoke workflow will not run on many
  relevant changes (e.g., parser pin bump or camera metadata edits). Expand path filters or trigger
  on all recording-related paths.
- **`recording-engine.yml` smoke only tests `hello`/`shutdown` plus helper load;** it does not
  exercise `assets.status`/`assets.check` or a dry `record.start` validation error; add to catch
  protocol/feature drift.
- **Stage/verify pin test enshrines F7** (manifest-less acceptance); it should assert the intended
  pin contract or document a deliberate dev exception.
- **Test environment:** full suite requires installed deps (`i18next`, `electron`); the fresh audit
  worktree lacked `node_modules`, so a plain `node scripts/test.js` fails environmentally. CI runs
  `pnpm install` and is green by design; audit run with reference modules passed 395/395.

## Residual / deferred risks

- **All Windows runtime behavior remains unvalidated (documented ADR-0017 / 4D / Phase B):** actual
  HLAE/CS2 launches, POV/spec lock ordering on current CS2, camera campath/insert/seek behavior,
  game-HUD patched hook (`res/pov`) injection, `hud:match`/`keys` helper + 64-tick/1:55 assumptions,
  `keepRaw` raw takes, asset update downloads/atomic swaps, and Phase B sidecar `session.*` protocol.
  These are explicitly deferred, not defects found statically.
- **Parser `game_time` semantics** used by `recordingAnchors.deriveGameTimeOffset` are unverified on
  real demos; camera anchors fall back to absent on parser failure, but a valid-but-wrong
  `game_time` would produce wrong campath times (runtime validation item).
- **Geometry:** camera `geometryPath` is only checked for readability and recorded as
  `geometryUsed`; no mesh collision/occlusion filtering exists yet, so orbit/pan/zoom can clip walls
  (sidecar README/plan note this, docs are inconsistent—see F13).
- **Asset updater network/supply chain:** `advancedfx/advancedfx` latest-release API + GitHub asset
  digest, pinned FFmpeg-Builds archive, and Node.js download hash are implemented/pinned but not
  exercised in this audit; GitHub OIDC attests the installer, not each downloaded asset. Sidecar
  accepts `assetsDir` from IPC (F6) and both sidecar/asset update depend on Windows file/rename
  semantics during CS2/browser lockdown (e.g., HLAE folder `.old` lock behavior); only static/review
  verification done.
- **Linux packaging:** `scripts/dist.js` + electron-builder create empty `build/recording-engine`
  /`build/recording-helper` directories when optional Linux staging is skipped; whether
  electron-builder handles empty filtered `extraResources` cleanly is unverified (no dist build
  run).
- **Node 22.12.0 pin:** `vendor/node/PIN.json` specifies exact URL/size/SHA-256, but the binary was
  not downloaded/verified here (no network step run); helper staging tests mock it. Release CI
  downloads/verifies it at build time.
- **Recording error UX:** in addition to F1 partial-failure loss, cancel during finalization can
  leave a finalized output file not added to the library while cleaning `workDir`; a hung sidecar
  has no timeout (F10). Keep these in the Windows runtime/robustness backlog if not fixed now.
