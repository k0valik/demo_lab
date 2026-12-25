# Windows / HLAE runtime validation checklist (4D)

Status: **drafted 2026-12-24, pending, not executed.** No Windows, CS2, HLAE, GPU capture or interactive desktop was available. Everything below is a manual Windows 10/11 pass for the deferred real runtime; static/unit/CI coverage and the local Linux real-demo harness (`scripts/validate-recording-demo.js`) are separate.

Scope: packed/unpacked app, Highlight studio → recording sidecar queue, POV + per-clip effect/camera presets, asset management, helper packaging, cancellation/recovery. Watch/Practice/training/scenario stay on DemoLab's existing `hlaeSession.js` implementation — the former Phase B sidecar `session.*` migration is dropped/out of scope and is not validated here.

## Evidence to keep for every run

- App build + running commit/tag, `app.getPath('userData')`, `outputDir`, demo filename/SHA-256 (do not upload real demos), map, round/clip IDs and chosen preset JSON/IDs.
- `record:start` request JSON from logs (redact SteamID/account paths if sharing), sidecar `hello` result/version, sidecar stderr/stdout protocol lines (`record.progress`/`record.log`/`record.warning`/terminal event), and timestamps.
- HLAE/CS2 executable + reported versions, launch arguments (`-insecure`), CS2 patch/build, GPU/driver, encoder selected by FFmpeg, and `ffmpeg -version`.
- Resulting clip paths/sizes/durations, probe output, thumbnails, library metadata (`presetId`, `presetVersion`, `presetEffects`, `presetCamera`, `cameraPlan`), plus screenshots of the recording queue/director and Settings asset status. Note every warning/ERROR and whether it fell back to POV/full HUD.

## 1. Launch and packaging

- [ ] Run the **unpacked** Linux/Windows source or `--dir` build on Windows with real Steam/CS2 paths; verify Settings capability flags, parser health, and no unexpected network calls.
- [ ] Install and run the **packed** Windows NSIS build from a GitHub Release; verify `resources/recording-engine/` (`fraglight-engine.exe`, `LICENSE`, `manifest.json`, `pov/AfxHookSource2.dll` + `LICENSE-HLAE.txt`/README/patch), `resources/recording-helper/` (Node `22.12.0`, `scripts/hud.cjs`, parser shim/binary, licenses, manifest), app files include `vendor/recording-assets/PIN.json` + licenses, and **no** bundled HLAE archive/`resources/hlae` or FFmpeg/`resources/ffmpeg` is present.
- [ ] Confirm the sidecar executable resolves from the packaged resources with `hello` reporting protocol `1`, engine `fraglight-sidecar`, version matching `vendor/fraglight/PIN.json`, and features `record`, `autoStart`, `pov-target`, `assets`, `effects.v2`, `camera.v2`, `hud.none`.
- [ ] First-run managed components: with neither `<userData>/hlae` nor `<userData>/ffmpeg` installed, open Settings → Recording: both show Not found/missing vs pinned target versions (`v2.193.2`, `N-130505-g065ec55e1d`), a combined **Install / update recording components** action and per-asset Install buttons are visible, and no path Browse/override controls exist. Start a recording with assets missing: preflight shows `HLAE_MISSING`/`FFMPEG_MISSING` pointing to the one-click install action; clicking Install downloads/verifies/installs into the managed folders and retries using those paths immediately.
- [ ] Confirm no runtime asset downloads or upstream-latest queries happen just by launching/opening Highlights/status/check; `assets.check` is local-only (no network), network is touched only by explicit Install/Update (`assets.update`) downloading the exact manifest target URL.

## 2. HLAE / CS2 launch and POV lock

- [ ] Confirm HLAE `v2.193.2` checks complete (manifest-pinned managed install) and that HLAE accepts `-insecure`, `-game csgo` / `cs2.exe` arguments and the demo path with spaces/Unicode; no demo is copied/modified (`fixDemo:false`, demo stays in place).
- [ ] Start a queue recording and verify HLAE launches, demo plays, `spec_mode` is set, `mirv_script_spec_lock.js` loads, `spec_player <numeric slot>` targets the intended player (including special-character names), and the lock is re-issued/held for POV clips.
- [ ] Test a second queued clip/player: spec lock moves to the new controller slot and does not leak the previous slot; next clip re-issues the lock after seek.
- [ ] Watch for CS2/HLAE version mismatch or injection errors; log the exact collision/launch failure (this is the main post-CS2-update break risk).

## 3. Queue recording and presets/effects

Run at least one multi-clip queue on a real demo with a known kill; verify each item separately and in combination where practical.

- [ ] Queue flow: Highlight studio candidates → queue → Recording director preset selection/default/apply-to-all → Record queue → clip library entries, thumbnails, durations, filenames/fit/target MB behavior, kill metadata/timestamps, and clip sharing/export metadata still match candidates.
- [ ] `slowmo`: 3x capture + post slow-motion around kill ticks is smooth and aligned (no frozen/dropped segment, audio remains in sync).
- [ ] `damage`: hit overlay appears with real damage numbers from `events.damage` on the highlighted attacker; check a clip where cached events were unavailable (warn + empty overlay, run still succeeds).
- [ ] `xray`: X-ray only during intended clip/post behavior and restores afterward.
- [ ] HUD `full` and `killfeed`: deathnotices/HUD visibility per preset; no leftover HUD suppression in the next clip.
- [ ] HUD `match` + `keys`: helper is found/packaged at runtime; HUD/key overlay frames match real 64-tick demo timing (note hardcoded 1:55 round timer assumptions), helper warnings/fallback are visible, and POV-only clips still work without the helper.
- [ ] HUD `game`: patched `res/pov` hook loads; game HUD renders as in-game; verify missing/mismatched hook (delete one file in a test copy / tamper manifest) warns and degrades to `full` HUD.
- [ ] `camVictim` victim replay: victim slot/POV replay is recorded for real victims; test missing/unknown victim fallback warning.
- [ ] Optional `replayVoice`/`reveal` audio: victim replay audio/voice masking works if the feature is enabled; otherwise document skipped/optional with reason.
- [ ] `flashColor`/kill flash, `hsZoom`, `editFx`, and `fov` override: visible, bounded, restored after the effect, and do not leak into following clips.
- [ ] `voice`/`voiceTail`: team/enemy masks and post-round reaction tail behave; last-round/missing next-round metadata warns and skips the tail instead of inventing timing.

### Slice 5 look effects (added 2026-12-24; pending, not executed)

Run a mixed multi-clip queue that combines normal clips, `potato`, each `motionBlur` profile and different `viewmodelFov` values on the same demo/pass, plus a pass reload if camera presets are also used.

- [ ] `potato`: a `potato-pop`/custom `potato:true` clip renders with `POTATO_CMDS` (`sv_cheats 1`, `mat_fullbright 1`, `mat_disable_normal_mapping 1`, `r_texture_stream_mip_bias 3`, `sc_force_lod_level 3`) and `POTATO_GRADE` before HUD; a following non-potato clip in the same job is back to normal (`mat_fullbright 0`, `mat_disable_normal_mapping 0`, `r_texture_stream_mip_bias 0`, `sc_force_lod_level 0` restore lines are emitted at potato clip end / next clip start). Verify those restore values match actual CS2 engine defaults and that no look/cvar leaks across clips, seeks or pass reloads; an all-potato job keeps the old cfg shape without reset lines; HUD/weapon behavior matches expectations.
- [ ] `motionBlur`: `off` (default/absent), `smooth` (`blurSamples=3`, no short shutter) and `cinematic` (`blurSamples=12`, 180° short shutter) produce the expected `tmix` blur before HUD. Verify capture FPS/`rec_mult` uses the largest required blur multiplier across the job (combined with slow-mo, `editFx` and camera inserts; capped at 960 FPS by `MAX_REC_FPS`), mixed blur-on/off clips in one job/recording pass still output the target `fps` with synced duration/audio and no dropped/extra frames, and the capture cost (disk/time/GPU/VRAM/CPU) is measured for `smooth` vs `cinematic` profiles at 1920×1080/60 (and 120 fps if used). Record preflight/performance observations and whether any profile needs UI cap/guidance.
- [ ] `viewmodelFov` (54..68, default 68): per-clip overrides (e.g. 54, 60, 68) apply `viewmodel_fov` to the first-person viewmodel and restore/set the job baseline (`68` for clips without an override) at every clip start, including mixed jobs, inserts/replays and pass reloads; default/absent requests keep startup-only `viewmodel_fov 68` parity and no leak.
- [ ] `effects.v2` capability/pin parity: packaged sidecar `hello.features` includes `effects.v2` (alongside `record`, `autoStart`, `pov-target`, `assets`; current pin additionally advertises `camera.v2`/`hud.none`) at pinned commit `2eea2c4`; active Slice 5 fields against a sidecar lacking `effects.v2` fail early with the localized `EFFECTS_V2_UNSUPPORTED` error (no `record.start`), while old/default/off presets still record; request/library metadata shows `presetVersion: 4` and the new `presetEffects` fields.
- [ ] `pov-only`/effects-only/default request still produces byte-identical cfg/XML (no new keys/commands) with the bumped sidecar; existing preset behaviors unchanged.

### Slice 6 camera phases, per-insert speed and clean-plate HUD (added 2026-12-25; pending, not executed)

Run a mixed queue that combines a multi-phase camera preset, per-insert speeds, clean-plate HUD clips and legacy
single-camera/default-HUD clips on the same demo/recording pass (include a pass reload).

- [ ] `camera.v2`/`hud.none` capability and pin parity: packaged sidecar `hello.features` includes `camera.v2` and `hud.none` alongside `record`, `autoStart`, `pov-target`, `assets`, `effects.v2` at pinned commit `2eea2c4`; an explicit `camera.phases` request or non-default per-insert `speed` against a sidecar lacking `camera.v2` fails early with localized `CAMERA_V2_UNSUPPORTED` (no `record.start`); a clean-plate clip or job-wide `options.hud:"none"` against a sidecar lacking `hud.none` fails early with localized `HUD_NONE_UNSUPPORTED`; old/default single-camera and non-`none` HUD requests still record; library metadata shows `presetVersion: 4`.
- [ ] Multi-phase in-take inserts/backward seeks: a preset with 2–3 `camera.phases` emits one `clip.inserts` item per accepted phase with its own generated camera XML/speed; phases play in request order inside the clip take, including backward `demo_gototick` seeks, and the pass reload/part-index association stays deterministic. Verify invalid/extra (>3) phases are skipped with sidecar warnings, overlapping phase windows fall back with a warning (`used:false/fallback:true/take:"pov"` metadata or phase-prefixed warning) without failing other phases, and if no phase is valid the single top-level camera bag or POV fallback is used with a warning. Confirm round-end/last-round clamping and POV fallback never invent timing; `geometryPath` remains readability-only.
- [ ] Per-insert speed timing/audio/`rec_mult`: compare phase/insert runs at default `0.4` vs non-default speeds (e.g. `0.5`, `0.7`, `1.0`, clamped bounds `0.25`/`1.0`); verify core `rec_mult` records enough frames (`ceil(1/speed)`), playback duration matches speed, audio/whoosh/post/concat ordering stay in sync, and default `0.4` omits the extra `speed` key/keeps legacy insert behavior. Check combinations with slow-mo/motion blur/camera inserts and that the capture FPS/disk/time remain acceptable.
- [ ] Clean-HUD render/restore/keys/hook fallback: `hud:"none"` (per-clip `effects.hud:"none"` and job-wide `options.hud:"none"` with per-clip override) renders a clean plate (`Clip.clean`/`cl_drawhud 0`, HUD frames skipped, state preserved across camera-insert restore cfgs), following clips restore their HUD (and clean state is not rewritten to `full`); `keys:true` still overlays helper keys when the recording helper is present, and a missing helper warns/falls back while the clip stays clean (no forced `full` HUD). Verify `hud:"game"` patched-hook fallback still degrades to `full` HUD and does not leak into clean clips; check no leftover `cl_drawhud 0` after a clean clip/pass reload.
- [ ] Phase metadata/`planHash`: request `clip.preset.camera.phases`/per-phase `speed` is sanitized with no raw XML/commands and `cameraAnchors` covers the union of phase roles/windows; sidecar/library metadata preserves `presetCamera.phases`, `cameraPlan.phases[]` in request order, deterministic combined `planHash` (stable across identical runs), per-phase warnings/fallbacks, `presetVersion: 4` and `presetEffects`; legacy single-phase metadata omits `phases` and preserves old shape.

## 4. Camera presets and pass planning (Slice 4D)

Test all built-in camera modes on a kill clip with known space around the body, then custom presets, at 1920×1080/60 fps (and one non-default aspect/resolution if practical).

- [ ] `death-orbit` (`orbit`, victim-death): camera pulls out/orbits victim body, `mirv_campath` XML loads, orbit direction/degrees, distance/height, `fovStart`→`fovEnd`, easing and start delay match the preset; campath XML paths with spaces/Unicode work.
- [ ] `death-pan` (`pan`): yaw offset/pan degrees/easing/FOV ramp match; no clipping through nearby walls beyond current no-collision limitation (record where geometry collision would matter).
- [ ] `kill-zoom` (`zoom`): anchor last-kill, FOV/zoom ramp ends cleanly, POV/spectator restores after insert.
- [ ] `static-angle` (`static`): fixed framing around victim death, no unwanted movement, FOV/easing correct.
- [ ] `killer-chase` (`chase`): killer track/keyframes follow the killer, speed/easing/distance/height bounded, no jump at anchor; POV spec lock is released/reasserted correctly around the cut.
- [ ] Timing/lifecycle: insert cut happens at the planned tick, HUD/viewmodel/spec-lock suppression during cinematic and restoration after; core `mirv_fov` restore works; `rec_mult` gives enough frames for slow-mo inserts; next clip/round starts clean.
- [ ] Forward-only pass planner: adjacent/overlapping clips trigger pass reloads (`part_NN` ordering matches flat request order), clips are rendered from forward `playdemo`/seek paths, and no stale state carries between passes.
- [ ] Round-end / respawn / last-round clamping: camera windows clamp before next round live/round end; last-round respawn/tail fails soft to POV with a warning (never invents next round), including `target-death` lookups from clip/core kills.
- [ ] Cached geometry: with a compatible `<userData>/geometry/<map>.mesh`, run still works and `cameraPlan.geometryUsed` reflects readability (no mesh collision/occlusion filtering expected yet); without the mesh, no download is attempted and POV fallback/warnings are clear.
- [ ] Request/library metadata records `presetCamera`, `cameraPlan` (mode/anchor/window/fov/takeMode/fallback/planHash/warnings) and tolerates missing camera metadata.

## 5. Raw takes and failure preservation

- [ ] `keepRaw: false`: successful run finalizes clips into output/library and cleans the run `workDir` (no leftover parts/temp).
- [ ] `keepRaw: true`: `workDir/raw/take_NN` are preserved on success and moved to `outputDir/_raw/<runId>`; verify placement/cleanup.
- [ ] Simulate partial missing sidecar output (remove/corrupt one `part_NN` or return a missing clip `file`): valid clips still finalize/report, failed clips are reported distinctly in `record.warning`/run status, and the entire `workDir` (parts/raw) is preserved for inspection/retry; `discard()`/explicit cleanup works.
- [ ] Simulate finalization/ffmpeg failure: work dir/raw is preserved, no false success, retry/sharing/library state remains consistent.

## 6. Cancel and shutdown cleanup

- [ ] Cancel during HLAE playback, during a camera insert, during slow-mo capture, and between multi-pass clips: sidecar emits one terminal `record.cancelled` (or cancelled error) and no extra terminal event; CS2/HLAE/ffmpeg processes exit; temp camera/config/part files and run work dir clean up as expected.
- [ ] Close app/`shutdown` while recording: active run stops, terminal event/log is emitted if stdout is alive, stdin close exits sidecar, and no orphan HLAE/CS2/ffmpeg processes remain.
- [ ] Recording ownership sanity: if a Watch/Practice viewer session is left open, starting a highlight recording should stop it via the existing ownership guard; Watch/Practice/training/scenario behavior itself is out of scope and does not need deeper validation.

## 7. Explicit asset management

- [ ] Settings → Recording/Output shows HLAE and FFmpeg managed status (installed version vs pinned target version/path/source/usable), per-asset Check/Install-Update buttons, combined **Install / update recording components** action when missing/outdated, managed-folder hint, override warning when a legacy/dev override exists, POV hook availability, and localized EN/HU labels/errors; no normal-user HLAE/FFmpeg path Browse controls.
- [ ] `assets.check` compares installed vs the manifest-supplied target locally for HLAE and FFmpeg with no network/upstream-latest query (`latest` = target version, `verifiedBy: "vetted_target"`, URL/size/SHA-256 from target); malformed/non-official targets fail clearly without affecting the other asset/status.
- [ ] Explicit Install/Update with missing or outdated assets: combined action updates the needed exact pinned target(s) (skips already-current unless forced), progress/log/pinned version events display, verification succeeds, managed `<userData>/hlae` / `<userData>/ffmpeg/bin/ffmpeg.exe` replace old copies, `clipforge_version.txt` records the target version, licenses remain, path re-resolution picks them up immediately for the next recording, and recording launches after CS2 restart.
- [ ] Reject/tamper checks: a manifest or request target with non-official URL prefix, wrong size/SHA-256, missing required layout file, placeholder/zero hash, or wrong HLAE archive/version is refused; temp download is cleaned and existing working install/baseline is preserved. HLAE update preserves `ffmpeg/bin` + `ffmpeg.ini`.
- [ ] Partial/failed update (`asset=all` with one failure or injected network/checksum failure): UI surfaces partial failure distinctly (`failed:[{asset,error}]`), does not claim full success, preserves working install(s), and `busy` guard refuses update while a recording is active or CS2 is running (also concurrent update busy/worker cancel/abort semantics).
- [ ] Developer/legacy overrides: legacy `settings.hlae.path`/`settings.ffmpegPath` do not shadow managed updates and show a warning; explicit `DEMOLAB_HLAE_DIR`/`DEMOLAB_FFMPEG_PATH` dev overrides are honored/warned and never silently overwritten by managed updates (updates write only managed roots).
- [ ] POV hash mismatch: tamper `resources/recording-engine/pov/AfxHookSource2.dll` or staged manifest; verify update/status detects mismatch/fails verification and recording warns/falls back instead of silently using the bad hook.

## 8. Helper staging/packaging

- [ ] Staged helper manifest matches pinned Node `22.12.0`, FragLight `scripts/hud.cjs` SHA-256, parser shim/binary and licenses; `resolveRecordingHelperInfo` finds packaged/`DEMOLAB_RECORDING_HELPER_DIR`/settings paths.
- [ ] Missing/invalid helper: `record:start` logs fallback, `hud:"match"`/`keys` warn and degrade, POV-only and `fixDemo:false` remain unaffected.
- [ ] Run `hud.cjs` against a real demo on the Windows host and compare sampled HUD/key frames with in-game playback; record any 64-tick/round-timer drift.

## 9. Final sign-off notes

- [ ] Record pass/fail per section, unresolved warnings, fallback behavior observed, and any follow-up bug IDs/commits in `fork_docs/TODO.md`.
- [ ] Re-run `pnpm check`, `node scripts/validate-recording-demo.js` (with local demo paths), and `node scripts/check-fraglight-contract.js --dir <pinned FragLight checkout>` on the host used.
