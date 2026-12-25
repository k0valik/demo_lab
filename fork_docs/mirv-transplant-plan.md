# `mirv_*` transplant plan (FragLight recording engine → DemoLab preset/UI)

Status: **planning/design (2026-12-24/25); Slice 5 look effects and Slice 6 multi-phase camera / per-insert speed / clean-plate HUD are implemented, other Slice 6 candidates remain deferred/not implemented.** Static-first per ADR-0017: everything
about live CS2/HLAE behavior below is unvalidated until the Windows/HLAE runtime pass in
[`windows-runtime-validation.md`](windows-runtime-validation.md). This document covers how to
transplant new `mirv_*`/HLAE recording capabilities into the **FragLight fork sidecar/core** and
expose them safely through **DemoLab Highlight studio recording presets/UI**.

Related docs: [`references.md`](references.md) (prior art/provenance), [`prior-art-moviemaking-features.md`](prior-art-moviemaking-features.md)
(clean-room semantic feature matrix from SourceMVM/CS2-insight-agent/takesense/FragLight),
[`recording-engine.md`](recording-engine.md) (handoff contract), [`clip-camera-presets.md`](clip-camera-presets.md)
(current camera preset design), [`dependency-maintenance.md`](dependency-maintenance.md)
(pin/release/asset model), [`windows-runtime-validation.md`](windows-runtime-validation.md)
(pending 4D checklist), ADR-0020 (sidecar decision), ADR-0002 (no compatibility/migrations).

## Evidence base and provenance (2026-12-24)

| Source | Exact revision inspected | License | What was inspected / how it is used |
| --- | --- | --- | --- |
| `k0valik/projects/FragLight` (active fork, local clone) | `484031dd491dedcf332042052fbaaa7a4581f6d1` (working tree clean) | MIT fork of `BeanDx/FragLight` `b2541b2`; inherited HLAE hooks MIT | `core/src/rec/{render,job,clip,ffmpeg,pov,sky,reshade,pixel,preflight}.rs`, `sidecar/src/{request,preset,camera,planner,prep,main,protocol}.rs`, `sidecar/README.md`, `res/pov/README.md`, `assets/PINS.json`. Note: DemoLab `vendor/fraglight/PIN.json` in this worktree is still `89134c28a2c0fca91499dcdccf16b8c464cb6a85`; `git diff 89134c2..484031d` only contains the DemoLab-supplied asset-target changes (`assets/PINS.json`, asset modules, README/main dispatch), no record/camera/preset changes. **No product code was copied**; only existing fork commands/fields are documented. |
| `demo_lab` worktree at `e49ccbb` | `e49ccbb7d23d2bc9a814946df58f588aa3a4489b` | fork of `Ze-Chr0ME/demo_lab` | `src/lib/{recordingPresets,presetCatalog,recordingJob,recordingMetadata,recordingAnchors,recordingEngine,recordingRun}.js`, `src/renderer/recording-director.js`, `src/main.js` `record:start`, `src/locales/en-hu.json`, recording tests and `scripts/{check-fraglight-contract,recording-engine}.js`. |
| `prior-art/FragLight` (upstream v0.28.0) | `b2541b257f3183e2e6f9e17cc4c4e19dc0528884` | MIT | Upstream GUI `ClipSettings`/`Fx`/`Job` option surface (`core/src/clip.rs`, `core/src/job.rs`, `src/studio.rs`); useful for distinguishing GUI-only options from sidecar-ported ones. |
| `prior-art/SourceMVM` | `75cbf8dd0c519b483f5dd1b5613e18252c687a5e` | MIT (`Copyright 2021 advancedfx.org`, `2026 Wockstajit`) | Custom HLAE/Source 2 fork docs/code: `Docs/follow-camera/*`, `Docs/features/filmmaker_render_passes.md`, `filmmaker_lens.md`, `filmmaker_config_panel.md`, `event-fx.md`, `filmmaker_render_workspace.md`, `blender-take.md`, `camera-editor-feature.md`; `AfxHookSource2/Filmmaker/{FollowCommand.cpp,Render/RenderPassPlan.h,Render/RenderManifest.*,Lens/LensFxMath.h,EventFx/,Takes/}`, `Docs/features/event-fx.md`. All SourceMVM functionality is a **custom hook fork** (`mirv_filmmaker ...`), not upstream HLAE `v2.193.2`. MIT permits concept/command borrowing with attribution; this plan intentionally borrows **semantics only**, no code. |
| `prior-art/takesense`, `prior-art/CS2-insight-agent` | `a37913a...`, `a708fbb...` (already logged in `references.md`) | AGPL-3.0 / PolyForm Noncommercial | Reference only; no code/ideas adopted in this plan beyond already-recorded planning notes. |

Labeling used below: **verified-in-source** = confirmed by reading local source/tests at the
revisions above; **inferred** = behavior reasoned from source but not run; **needs Windows/HLAE
runtime** = must be verified on the friend's Windows/CS2/HLAE session (or future CI Windows host).

---

## 1. Inventory matrix

### 1.1 `mirv_*` / HLAE capabilities already used by the FragLight sidecar/core

All commands here are emitted by the sidecar/core, never accepted raw from DemoLab/renderer. The
pinned upstream HLAE is `v2.193.2` (see `vendor/hlae/PIN.json` / `src/lib/hlae.js`); the shipped
patched `res/pov` hook is the one already-shipped exception (HLAE `v2.193.2` + PR #1174 +
`clipforge-parts.patch`).

| Capability / command surface | What it actually does | Verified in source | Availability on pinned HLAE `v2.193.2` / runtime risk | License / provenance | Decision |
| --- | --- | --- | --- | --- | --- |
| `mirv_streams record screen enabled/settings/fps/name/start/end`, `mirv_streams settings add ffmpegEx ...` | HLAE captures CS2 screen to a take folder (`video.mp4` + `audio.wav`) through FFmpeg; GPU/CPU encoder settings; fixed capture FPS (`fps * rec_mult`) and deterministic output folder. `sidecar/request.rs` sets job `out/partsDir/width/height/fps`; `core/src/rec/ffmpeg.rs` writes `mirv_streams settings add ffmpegEx` so the supplied FFmpeg path is used. | **verified-in-source** (`core/src/rec/render.rs:1476-1503`, `core/src/rec/ffmpeg.rs:83-93`, `sidecar/src/request.rs`, render config tests). | Present/used by fork core; static tests only. **needs Windows/HLAE runtime** for capture on current CS2 builds. Risk: CS2 updates break HLAE hook capture; high capture FPS consumes disk/GPU; no network. | Fork MIT + HLAE (advancedfx) MIT. | Keep as recording baseline. `viewModelMatte` extra stream is used only by the GUI night preset today (see §1.2); not a generic multi-pass renderer. |
| `mirv_cmd clear` / `mirv_cmd addAtTick <tick> "exec <cfg>"` | Schedules console/`exec` commands on demo ticks: arm at tick 96, POV pre/start/end per clip, progress markers every 32 ticks, replay/tail/insert hooks, pass reload (`playdemo`), schedule restoration after a replay. `sidecar/src/planner.rs` orders clips forward-only; overlaps split into passes. | **verified-in-source** (`core/src/rec/render.rs:1517-1768`; `sidecar/src/request.rs`; `sidecar/src/planner.rs`; many render.rs cfg tests). | Present/used by fork. Risk: `m_LastTick`/backward `demo_gototick` assumptions; 4C limitations; **needs Windows/HLAE runtime** for multiple passes/seeks. | Fork MIT + HLAE MIT. | Keep. All new timing must go through `planner.rs`/`request.rs`; do not assume arbitrary backward scheduling. |
| `mirv_campath clear/load/enabled` + XML files | Loads HLAE camera path XML (`<campath><points><p t x y z fov rx ry rz/>`); `sidecar/src/camera.rs` deterministically plans a legacy single phase or bounded `camera.phases` (1..=3) per clip into `clip.inserts`, core writes `cf_<i>_ins<r>.xml` in CS2 cfg dir and toggles campath on/off; core also supports `cine.orbitXml` and `tail.xml` (GUI path). | **verified-in-source** (`sidecar/src/camera.rs` parser/planner/XML tests; `core/src/rec/render.rs:1709-1743`, insert/orbit cfg tests). | Present/used by fork. Runtime risk: campath timing/FOV, backward seek inside take, no mesh collision/occlusion (`geometryPath` only readability probe). **needs Windows/HLAE runtime** (4D). | Fork MIT; generated XML is data (never DemoLab-supplied raw XML). | Keep; extended with bounded declarative fields and 1..=3 phases (Slice 6, `camera.v2`). |
| `mirv_fov <degrees>` | Overrides shot FOV; baseline in startup cfg, per-clip override at clip start, restored after camera inserts (`cf_<i>_ins<r>_x`). | **verified-in-source** (`render.rs:1500`, `1593-1595`, `1727-1729`; tests assert per-clip fov/restoration). | Present/used. Risk: CS2/FOV convar edge cases; **needs runtime**. | Fork MIT + HLAE MIT. | Keep. |
| `mirv_script_load "mirv_script_spec_lock.js"` + `mirv_script_spec_lock 0/<slot>`, `spec_mode 2`, `spec_player <slot/name>`, `spec_show_xray 0/1` | Loads HLAE's bundled spec-lock snippet; locks spectator onto numeric controller slot every client frame (CS2 1.41.6.2 workaround issue #1172); numeric slot `user_id+1` preferred with sanitized-name fallback; camera inserts/tail/replays explicitly unlock and re-lock. | **verified-in-source** (`sidecar/src/request.rs:resolve/validate`, `core/src/rec/render.rs:1558-1625`, `render.rs` tests; `references.md` notes). | Present/used by fork. Runtime risk: CS2 build behavior changes, replay/seek resets camera, death camera; **needs Windows/HLAE runtime**. | HLAE MIT; snippet bundled with HLAE. | Keep; any new camera mode/phase must explicitly own and restore lock state. |
| `mirv_pov false/true`, `mirv_pov_parts 16383` | Patched hook exposes the real in-game player HUD (`hud:"game"`), toggled per clip; `mirv_pov_parts 16383` masks out the voice-chat override bit so DemoLab's `voice` selection wins. | **verified-in-source** (`core/src/rec/render.rs:1550-1554,1599-1602`; `core/src/rec/pov.rs`; `res/pov/README.md`; `sidecar/src/prep.rs` fallback). | Optional `res/pov` custom DLL? **No:** upstream `v2.193.2` lacks `mirv_pov`; fork builds `AfxHookSource2.dll` from `v2.193.2` + PR #1174 + `clipforge-parts.patch`, pins SHA-256 `3f4bbbef...` in `assets/PINS.json`; missing/mismatched hash warns and falls back to `full` HUD. **needs runtime**. | HLAE MIT (`res/pov/LICENSE-HLAE.txt`). | Keep existing shipped/gated hook only. Do not add more custom hook patches for v1; see Slice 8. |
| `mirv_sky material "<SKY_MATERIAL>"` / `mirv_sky material default` | Swaps CS2 sky material for night look; `sky.rs` copies `res/sky` `.vmat_c`/`.vtex_c` into CS2 `game/csgo/materials/clipforge`; clip cfg toggles material at start/end; paired with `viewModelMatte` stream and ffmpeg `night_pre` lilac weapon glow. | **verified-in-source** (`core/src/rec/sky.rs`, `render.rs:1493-1495,1591,1630,2008-2030`, `job.rs` job mapping). Sidecar hardcodes `night:false`/`clean:false` and never packages `sky/` (`sidecar/src/request.rs`; `sidecar/README.md`). | `mirv_sky` is used by fork core on pinned HLAE; **needs runtime**; adds a **game-folder write** (`csgo/materials/clipforge`) not done by current sidecar record path. Not staged/pinned in DemoLab packaging today. | Fork MIT + HLAE MIT; `res/sky` art in fork (`README` states own art). | Not in first slice. Optional Slice 6 only if packaging/resource policy and runtime validate the game-dir write. |
| `mirv_reshade enabled 1` + ReShade addon | GUI "Cinematic RTX"/"Mega quality": loads ReShade as second hook DLL, installs ReShade/advancedfx addon + qUINT shaders in `%LOCALAPPDATA%/clipforge/reshade`, toggles MSAA in `cs2_video.txt`, may raise desktop resolution (`display.rs`), records `ultra` at 2× and downscales. | **verified-in-source** (`core/src/rec/reshade.rs`, `render.rs:1502,2309-2325,1235-1237`, `job.rs:340,477`); sidecar hardcodes `reshade:false`, `ultra:false`. | `mirv_reshade` command exists; entire feature depends on **third-party ReShade/addon/shader binaries + game config mutation**, not staged and not in DemoLab asset model/fork sidecar. High risk. | ReShade/qUINT third-party licenses (must be reviewed if ever bundled); not copied. | **Do not port now/never under current asset model.** |
| Pixel world (`pixelhook.dll`, not `mirv_*`) | Custom hook DLL replaces weapon/HUD pak resources at runtime; sprite weapons, pixel HUD, Terraria sounds/music; GUI only. | **verified-in-source** (`core/src/rec/pixel.rs`, `render.rs:2322`, sidecar hardcodes pixel off). | Requires custom DLL + pak patching + Terraria assets; high CS2-build/anti-cheat/runtime risk. | Fork MIT; Terraria assets external (not ours); pixelhook own art/sounds per fork README. | **Never** for DemoLab recording presets. |
| Adjacent console commands (`sv_cheats 1`, `cl_drawhud`, `cl_draw_only_deathnotices`, `r_drawviewmodel`, `tv_listen_voice_indices(_h)`, `demo_gototick`, `playdemo`, `demo_pause`, `demo_timescale`, `demo_ui_mode`, `demoui`, `cl_demo_predict`, `viewmodel_fov/offset_*`, `engine_no_focus_sleep`, `snd_mute_losefocus`) | Core cfg generation for HUD/voice/viewmodel, pause/seek/pass reload, insert/record lifecycle, POV lock; user `options.setupCommands` appends sanitized single-line setup commands. | **verified-in-source** (`render.rs:1505-1654,1700-1764`; `sidecar/src/request.rs` `setup_commands`; tests). | Used; **needs runtime** for CS2 build-specific cvars and reset behavior between clips/demos. | Fork MIT; command strings authored in core; never renderer-supplied except existing `setupCommands`. | Keep. Never expose generic console command strings through presets. |

### 1.2 Upstream FragLight GUI options present in core but not yet exposed by sidecar presets

"GUI-only" means the Rust core has the implementation (usually job-wide via `ClipSettings`/`Fx`,
`core/src/job.rs`), but the headless sidecar request/preset whitelist does not expose it today.
Sidecar hardcodes most of these off in `sidecar/src/request.rs` (`blur:false`, `reshade:false`,
`ultra:false`, `potato:false`, `pixel` off, `music:null`, `track:null`, `stretch:false`,
`merge:false`, `fixDemo:false`, `hideDemoUi:true`, etc.).

| FragLight option / field | What it does in core (`484031d`) | New HLAE dependency? | Runtime risk / notes | Decision / slice |
| --- | --- | --- | --- | --- |
| `Fx.potato` | Adds `POTATO_CMDS` (`sv_cheats 1`, `mat_fullbright 1`, `mat_disable_normal_mapping 1`, `r_texture_stream_mip_bias 3`, `sc_force_lod_level 3`) at clip start; ffmpeg `POTATO_GRADE` (`eq=contrast=1.3:saturation=1.5:gamma=0.8`) before HUD. | No new command; reuses existing `sv_cheats 1`/cvars. | Low/medium: needs explicit cvar reset/restore between mixed clips if made per-clip (GUI only had job-wide); runtime verify. | **Slice 5** as per-clip boolean `potato`. |
| `ClipSettings.blur` / `blur_samples` (3/6/12) / `blur_short` (180° shutter) | `rec_mult` records `blur_samples` subframes (capped 960 fps); `blur_filter` runs ffmpeg `tmix` before HUD; `blur_short` halves window. | No (FFmpeg + existing `mirv_streams record fps`). | Medium: raises capture FPS, disk/GPU/VRAM/time; must combine with slow-mo/edit/inserts `rec_mult` max; per-clip mixed blur vs job `rec_fps`; preflight warnings. | **Slice 5** as bounded enum `motionBlur: off/smooth/cinematic` (maps to 3/no-short and 12/short profiles) rather than raw knobs. |
| `Viewmodel` (`fov/x/y/z/bob`) | `build_cfg` writes `viewmodel_fov`, `viewmodel_offset_x/y/z`. `bob` is serialized but not wired into `job.rs`/`render.rs` (dead/unused). | No (existing console cvars written by core). | Low for `viewmodelFov`; mixed-clip override needs restore/set per clip. Offsets cosmetic/risky; `bob` unused. | **Slice 5** expose `viewmodelFov` (54..68, default 68) only; skip offsets/bob. |
| `ClipSettings.stretch` | Post-filter stretches 4:3 frame to 16:9 when `width*3 == height*4`. | No (ffmpeg post). | Low; output format is job-wide, not a per-clip look; DemoLab controls resolution/finalization. | Deferred/not implemented; job-level `options.stretch` only if requested/UI fits; not a preset effect. |
| `Clip.clean` (internal clip flag) / `Fx.hide_demo_ui` | `clean` sets `cl_drawhud 0` and skips HUD/pixel HUD; `hide_demo_ui` closes `demoui`. Sidecar always sets `hideDemoUi:true`; Slice 6 maps `hud:"none"` to `Clip.clean`/`cl_drawhud 0` (clean plate, helper skipped unless `keys:true`, restored for next clip). | No (existing HUD cvars). | Low; implemented statically (`hud.none`); Windows runtime HUD/keys/restore validation pending. | **Slice 6 implemented** as `hud:"none"` enum/clean plate + `clean-plate` built-in. |
| `Fx.cam_orbit` | Present in `Fx` struct/default but not referenced by `job.rs`/`render.rs` in inspected fork (appears unused/dead). | — | Low/irrelevant. | Skip/drop from future schema. |
| `clip.night` / Night preset (`mirv_sky` + matte + `night_pre`) | See §1.1 `mirv_sky`; copies sky material into CS2 game folder and records extra `cfvm` matte stream; ffmpeg color/glow. | Uses existing `mirv_sky` + `mirv_streams add viewModelMatte`; needs `res/sky` staging. | Medium: game-folder write policy, resource pin/staging, material compatibility across CS2 builds, runtime. | **Not implemented/deferred** (Slice 6 candidate only after packaging/policy decision). |
| `Fx.rtx` / `Fx.ultra` (ReShade Cinematic/Mega quality) | See §1.1 `mirv_reshade`; requires ReShade stack + config/desktop changes. | Requires ReShade/advancedfx addon/shader assets and MSAA/resolution mutation. | High; no sidecar asset/staging path. | **Never / do not port** under current model. |
| `Fx.pixel*` | Pixel world custom hook DLL. | Custom DLL/VPK/Terraria assets. | Very high. | **Never.** |
| `ClipSettings.music` / `musicVol`, `Job.music`/`track` | Local track load/analysis/beat fit/lyrics; upstream GUI also searches online/YouTube for tracks. | No HLAE; needs FFmpeg audio + local file path and metadata; sidecar must never network-search. | Medium feature/asset/UI/licensing scope; not needed for highlight clips handed to an NLE. | **Out of scope now** (local-file-only audio post would be a separate design). |
| `trim` / `pad.before/after` | GUI computes clip boundaries from source offsets. | No. | DemoLab already owns clip timing (`clipTiming.js`); sidecar uses `startTick/endTick`. | Keep DemoLab-owned; do not expose. |
| `cut_gaps` | Splits one moment into multiple `Part`s when kills are far apart; merged later by GUI. | No. | Breaks sidecar one-part-per-request-clip / `parts/part_NN` contract and DemoLab association. | Do not port; DemoLab can split/make separate clips if ever needed. |
| `merge`/`keepParts`/`resId`/`aspect`/`fps`/`use_gpu`/skins/demo reels/`reuseLast` | GUI reels/montage, resolution selection, GPU encoder choice, skin-modified demo copies, rebuild cache. | No (but some touch demo copy/skins). | DemoLab owns output resolution/fps/naming/final encode/thumbnail/library; sidecar must keep `fixDemo:false` and deterministic `parts/`. | Keep DemoLab-owned; do not expose as preset options. |
| `fixDemo` | GUI runs `fixdemo.cjs`/modifies/repairs demos or copy. | No. | Sidecar always false (never modify original demo). | Keep false; never expose. |

### 1.3 SourceMVM / other prior-art capabilities not in the FragLight fork/pinned HLAE

SourceMVM is an **HLAE fork with a custom Source 2 hook**; its feature commands are namespaced
`mirv_filmmaker ...` (plus custom render/UI/lighting code). Upstream HLAE `v2.193.2` does **not**
ship these features. MIT means concepts/command semantics may be borrowed with attribution, not
that the code can be dropped into our pinned sidecar without adding/forking a hook DLL.

| SourceMVM capability (verified docs/source) | What it does / example command surface | Pinned HLAE `v2.193.2` availability | Runtime / porting risk | License/provenance | Decision |
| --- | --- | --- | --- | --- | --- |
| Follow / Attach camera (`Docs/follow-camera/*`, `Filmmaker/FollowCommand.cpp`) | `mirv_filmmaker follow type player/grenade/weapon`, `follow mode lockon/attach`, `follow place/preview/goto`, `follow bone <name>`, offsets/rotation/FOV, look/position smoothing, prediction, deadzone, maxturn, deathhold, hold/retarget, grenade/C4 event seek. Live lock-on or ride-along camera; 100% console-driven. | **Not available** in pinned upstream HLAE; custom hook. Our sidecar `chase` is a deterministic precomputed keyframed `mirv_campath` (no live attach). | Very high: custom hook binary, per-CS2-build entity/skeleton offsets, runtime validation, crash/anti-cheat surface. | SourceMVM MIT + advancedfx MIT; no code copied. | **Do not build now.** Slice 8 only if a validated highlight need cannot be met with keyframed paths. |
| Camera editor / keyframes / Bezier curves / camera tracks/cuts/dolly zoom/shake (`camera-editor-feature.md`, `Filmmaker/CameraTimelineCommand.cpp`, `CamPathShakeCommand.cpp`, `Movie/CamPathEval.h`, `SceneMarkerMath.h`) | Coordinate world-space camera keys, cuts/tracks, graph/Bezier curve editing, path playback/scrub, per-key shake, timeline/camera tracks. | Custom hook UI/timeline; underlying playback concept overlaps `mirv_campath` + `mirv_cmd` (already used by fork). | High for full editor; **concepts** (bounded multi-phase paths, easing, per-insert speed, maybe deterministic baked shake) can be approximated in pure HLAE XML/inserts. | SourceMVM MIT; advancedfx MIT. | Borrow bounded sequence/easing concepts in Slice 6 if needed; **not** a full in-app NLE/editor (ADR-0014); no hook. |
| Render passes Beauty/Key/Depth/Normal/Matte + synchronized multipass capture (`filmmaker_render_passes.md`, `Render/RenderPassPlan.h`, `RenderPassCompositor.cpp`, `RenderServiceHooks.cpp`, `Shaders/afx_render_pass_ps_5_0.fxc`) | `mirv_filmmaker render pass add/preset/preview ...`; outputs `beauty/*.mp4`, `depth`, `normal`, `key`, `matte` plates per output frame from the same simulation state; visibility groups (world, players, gun, selected player, nofx), green-screen keysky, blood/keys controls; take `manifest.json` lists streams. | **Not available** in pinned upstream HLAE. Existing `mirv_streams` in fork only records screen + one `viewModelMatte` stream; no generic Depth/Normal/Key/Beauty multi-pass renderer. | Very high: custom render-system hook per CS2 build, multi-render synchronization, GPU cost (up to 4 renders/frame), new output/resource contract (multiple files per clip) and DemoLab handoff. | SourceMVM MIT; no code copied. | **Do not build now/never for current sidecar.** If ever needed, would justify Slice 8 custom hook + contract redesign; for highlight clips handed to DaVinci, Beauty + HUD/clean options are sufficient. |
| Lens: DOF/bokeh, lens flare, lens rain (`filmmaker_lens.md`, `Filmmaker/Lens/*`, `LensFxShaders.h`) | Post-pass depth-of-field with bokeh gamma/iris, autofocus, lens flare, rain; `mirv_filmmaker lens ...`. | Custom hook post pass; not in pinned HLAE. | High GPU/perf/CS2 depth format fragility; shader assets/compilation. | SourceMVM MIT; no code copied. | **Do not build now**; ffmpeg post-effects remain the safe look layer (avoid claiming true DOF). |
| Environment/lighting/weather/relight (`environment-scene-editor.md`, `Filmmaker/Environment/`, `Relight/`, `world-warp.md`, `alternative-environment.md`) | Runtime map relighting, sun/clouds/exposure, fog/weather, scene objects, placed effects, map extraction. | Custom hook + map data extraction; not in pinned HLAE. | Very high; CS2-build/map assets; large scope. | SourceMVM MIT; no code copied. | **Do not build now.** |
| Event FX / particles / props triggers (`event-fx.md`, `Filmmaker/EventFx/`, `Props/Props.cpp`) | `mirv_filmmaker eventfx ...` spawns CS2 particle systems on kills/headshots/flash/HE/molotov/bomb/markers; placed props triggers. | Custom hook particle manager; not in pinned HLAE. | High: signature/offset/entity fragility per CS2 update; particle precache. | SourceMVM MIT; no code copied. | **Do not build now.** |
| Camera motion presets: Smooth View, handheld shake, weapon recoil/bob, fisheye, first-person legs (`filmmaker_config_panel.md`, `Movie/MovieMode.cpp`, config sections) | `mirv_filmmaker smoothview/handheld/fisheye/legs ...`; deterministic/procedural camera sway, viewmodel decoupling, etc. | Custom hook; not in pinned HLAE. | High hook complexity; some effects could be approximated by ffmpeg or deterministic campath later. | SourceMVM MIT; no code copied. | **Do not build now.** |
| Take manifests / Blender take import / AE camera sidecar (`filmmaker_render_workspace.md`, `blender-take.md`, `Render/RenderManifest.*`, `RenderTakeHistory.*`, `Takes/*`) | Take folder `manifest.json`, `camera.json`/`camera_aftereffects.jsx`, Blender importer, take history/import settings. | Custom render workspace/hook; not in pinned HLAE. | Medium if only a metadata export; take manifests/camera tracks could inspire our optional local editor manifest. Existing DemoLab contract already persists `cameraPlan`/preset metadata per clip. | SourceMVM MIT; no code copied. | Borrow **manifest metadata ideas** for optional DemoLab editor handoff; do not port take/render pipeline. |
| Cosmetics/model swaps, demo browser/scrub/UI (`cosmetics/*`, `filmmaker_movie_controls.md`, `Docs/deadlock/*`) | Skin/model override, live scrubbing/director controls, native Panorama UI, Deadlock port. | Custom hook/UI; out of scope. | High/irrelevant. | MIT/reference. | **Never/out of scope** for our recording presets; DemoLab owns UI/analysis. |

### 1.4 Prior-art moviemaking suggestions (clean-room, separate matrix)

A dedicated companion matrix inspects prior art explicitly for moviemaking/highlight ideas
(camera angles, recording options/planning, effects and small usable features):
[`prior-art-moviemaking-features.md`](prior-art-moviemaking-features.md). It covers SourceMVM
(MIT concepts only), CS2-insight-agent (PolyForm Noncommercial, reference-only), takesense
(AGPL-3.0, reference-only), and upstream/Fork FragLight, with a per-feature assessment of
already-present/could-reuse-FragLight → DemoLab preset/UI only, clean-room FragLight
implementation on pinned HLAE/FFmpeg, custom-hook/non-portable, or never. **No prior-art code
is copied**; when a capability is already in FragLight, only a DemoLab preset/UI mapping is
planned.

### 1.5 Explicitly out of scope / deferred (do not silently revive)

- **`post-zoom` camera mode:** removed/deferred on both DemoLab and pinned sidecar (`727a0b1`); not
  in the camera whitelist. Keep deferred until a separate pure-ffmpeg post-zoom design.
- **Custom HLAE hook for v1:** only the already-shipped `res/pov` hook (for `hud:"game"`, hash-pinned,
  fallback-safe) is allowed. No new hook/fork code (SourceMVM-style follow/passes/lens/eventfx)
  until a separate go/no-go (Slice 8), if ever.
- **Watch/Practice/training/scenario sidecar migration (Phase B):** dropped; those remain on
  DemoLab `hlaeSession.js` and are not a validation target (ADR-0020 addendum).
- **Voice comms expansion:** existing per-clip `voice` (`none|all|team|enemy`) + `voiceTail` stay;
  further voice comms/camera/overlay features are optional/low priority.
- **ReShade/Ultra/Pixel/music-network search / recorded map-tagged camera presets** (SourceMVM
  style): out of scope/never under current offline/pinned model; recorded camera paths would need
  map tags, collision, and per-map metadata.
- **Raw XML/console/command injection from renderer or DemoLab:** never. Presets are declarative,
  typed and whitelisted; commands/XML are authored only in sidecar/core code.

---

## 2. Porting architecture (FragLight fork first, DemoLab second)

### 2.1 Where the sidecar contract extends

Current chain (verified in source):

```text
DemoLab main (recordingPresets.js → recordingJob.js/recordingEngine.js buildRecordingRequest)
  → RecordingRequest { runId, workDir, hlae, ffmpeg, cs2, node?, options, jobs[] }
      job: { id, demoPath, demoId, map, tickrate, player, roster?, clips[] }
        clip: { id, round, startTick, endTick, killTicks, kills, hits?, shotTicks?,
                endsRound?, respawn?, nextStart?, tailSecs?, preset, cameraAnchors? }
FragLight sidecar:
  request.rs → validate_request → build_engine_job (preset.rs parse_effects, camera.rs plan_clip_camera,
  planner.rs plan_passes) → engine Job JSON → core/src/rec/render.rs build_cfg/post_filter/start_render
```

Rules for every new `mirv_*`/clip capability:

1. **DemoLab sends only declarative values** inside `clip.preset.effects` / `clip.preset.camera`
   (or an explicitly whitelisted job `options` field). No raw XML, console commands, script
   snippets, file paths (except existing explicit env/asset/helper paths resolved by main), or
   arbitrary URLs.
2. **Sidecar owns command/XML generation.** Add parser/validation in `sidecar/src/preset.rs` (or
   new pure module), planning/mapping in `sidecar/src/{request,camera,planner}.rs`, and command
   emission/filters in `core/src/rec/render.rs` (or new `core/src/rec/<domain>.rs`). Keep pure
   modules core-independent for Ubuntu `cargo test -p fraglight-engine --lib`.
3. **Never add a second recorder in DemoLab JS.** DemoLab only maps presets/request metadata,
   consumes warnings/result metadata, and localizes UI copy.
4. **Deterministic and fail-soft:** missing optional metadata/assets or unsupported runtime
   prerequisite -> explicit `record.warning` + safe fallback (POV/full HUD/effect off), never a
   crash or silently wrong output; structurally invalid requests (required paths, bad job/clip
   shape) still fail `invalid_request`/`start_failed`.
5. **No hidden network/download** in record path; only explicit `assets.check/update` with
   DemoLab-supplied vetted targets (per authoritative `dependency-maintenance.md` model). Any new
   resource (e.g. `res/sky`) must be pinned/verified/staged through the release, never fetched
   mid-recording.

### 2.2 Concrete implementation steps for a new effect/capability

Using Slice 5 fields as the concrete template:

1. **Sidecar preset whitelist** (`sidecar/src/preset.rs`):
   - Add fields to `PresetEffects` (`potato: Option<bool>`, `motion_blur: Option<String>` or
     equivalent, `viewmodel_fov: Option<f64>`), constants (`MOTION_BLUR_MODES`, bounds) and
     deterministic parsing in `parse_effects` (lowercase enum, clamp/validate number, unknown keys
     and wrong types ignored; mirror existing `as_bool`/`as_enum`/`clamped` patterns).
   - Keep `PresetEffects` independent of `clipforge-core`; cargo-lib tests on Ubuntu cover all
     accepted/rejected/clamped cases.
2. **Request → engine job mapping** (`sidecar/src/request.rs`):
   - Map parsed effects to per-clip `clip.fx` JSON keys (e.g. `potato`, `blur`,
     `blurSamples`, `blurShort`, `viewmodelFov`), using the existing per-clip `fx` map that
     `core/src/rec/render.rs::ClipFx` deserializes.
   - Keep `pov-only`/effects-only request output shape unchanged when the new fields are absent
     (existing tests assert the default shape); no new keys for absent fields.
   - Map warnings for metadata prerequisites where applicable (e.g. future camera phase anchors
     missing); Slice 5 effects are static, so no new demo metadata required.
3. **Core `ClipFx` + helpers** (`core/src/rec/render.rs`):
   - Extend `ClipFx` with `Option<bool>`/`Option<f64>`/`Option<u32>` fields; add `clip_*` helpers
     that fall back to job-wide defaults (same pattern as `clip_slowmo`/`clip_fov`):
     `clip_potato`, `clip_blur`, `clip_blur_samples`, `clip_blur_short`, `clip_viewmodel_fov`.
   - For `potato`: add `POTATO_CMDS` to clip start cfg when effective; add an explicit restore cfg
     at clip end/next clip start for mixed jobs (`mat_fullbright 0`, `mat_disable_normal_mapping 0`,
     `r_texture_stream_mip_bias 0`, `sc_force_lod_level 0`; verify exact engine defaults on
     Windows) because the GUI only had job-wide potato; apply `POTATO_GRADE` in `post_filter` per
     clip when effective.
   - For `motionBlur`: `rec_mult(job)` must account for the **maximum** multiplier needed by any
     clip (combined with slow-mo/edit/insert requirements and the 960 FPS cap); core currently
     computes `j.blur`/`j.blur_samples` job-wide. In `post_filter`, use the clip's effective blur
     settings and the actual recorded `src_fps / fps`; when a clip disables blur while the job was
     recorded at higher FPS, ensure the output is still resampled to target `fps` correctly.
     `motionBlur` maps in sidecar/request (or core) as: `off` → `blur:false`;
     `smooth` → `blur:true, blurSamples:3, blurShort:false`; `cinematic` → `blur:true,
     blurSamples:12, blurShort:true`.
   - For `viewmodelFov`: emit `viewmodel_fov <value>` in clip start cfg (and/or restore baseline
     when mixed) using the existing `build_cfg` area; keep job `vmFov` fallback 68; add cfg tests.
   - Keep job-wide defaults (`blur:false`, `blurSamples:3`, `blurShort:false`, `vmFov:68`,
     `potato:false`) so GUI and existing parity requests are byte-identical when new fields absent.
4. **Job-level options** (`sidecar/src/request.rs::Options`, `core::Job`):
   - Only when truly job-wide (e.g. future `stretch` output transform), add a typed optional field
     to `Options`/`buildRecordingRequest` (main-resolved setting), not to `preset.effects`. Keep
     `fixDemo:false`, `merge:false`, paths explicit, no arbitrary paths/commands.
5. **Camera/sequence extensions (Slice 6)**:
   - Extend `sidecar/src/camera.rs` with pure bounded parser/planner additions (e.g. multiple
     bounded phases mapped to multiple `clip.inserts`, each with own anchor/window; optional
     per-insert `speed` in core `Insert` replacing fixed `INSERT_SPEED`); keep deterministic plan
     hash and metadata (`camera.phases[]` or versioned single-phase contract).
   - All camera paths remain generated inline XML written to CS2 cfg dir by core; never accept XML
     from DemoLab.
6. **Capability gating / protocol**:
   - Keep protocol `1`. Extend `sidecar/src/protocol.rs::FEATURES` with explicit tags when a new
     request field/semantic requires the new sidecar (suggested: `effects.v2` for
     `potato`/`motionBlur`/`viewmodelFov`; `sky.night` for night/sky; `camera.v2` for multi-phase
     camera/insert speed). Update `vendor/fraglight/PIN.json.features` to match exactly.
   - `RecordingRun` already performs `client.hello()` (`src/lib/recordingRun.js:393`). Add a
     post-hello capability check when the resolved request uses new fields/features: if the older
     sidecar lacks the required feature, **fail before recording with a clear localized error**
     (preferred over silently recording a different look), or for non-default purely visual fields
     at minimum emit a clear warning and fall back in request building. Add fake-sidecar tests for
     missing feature/older hello.
   - Preset schema: bump DemoLab `PRESET_VERSION` (current `4`) when adding fields; all
     normalization always writes the current version, old stored presets normalize on read
     (unknown fields stripped, missing fields inherit defaults), no migration code (ADR-0002).
     Existing `camera-presets.json` continues to load. Sidecar ignores the version number and
     only reads whitelisted keys, so version gating is primarily metadata/contract documentation.

### 2.3 Pass planner, scheduling and output implications

- **Single-pass/in-take effects (Slice 5):** `potato`, `motionBlur`, `viewmodelFov` do not add
  cameras/replays/takes; they only change cfg lines, `rec_mult` (capture FPS), and post filters.
  No `planner.rs` or part-index/output changes. Consequence: `motionBlur` raises recording length
  and disk usage; blocking/VRAM preflight is the existing core preflight warning path, and
  DemoLab's record log should surface any sidecar warning.
- **Camera inserts/sequences (Slice 6):** existing planner appends inserts/replays/tail inside
  the clip take using backward `demo_gototick` seeks (`cf_i_ins*`, `cf_i_rep*`, `cf_i_tail`).
  Multiple phases add more appended segments/backward seeks and slow-mo output segments; core
  already loops `cl.inserts` in cfg and post concatenation, so a bounded phase list can reuse the
  seam. The 4C planner only splits *clip windows* that start too close/overlap; it does not split
  appended insert windows. If 4D runtime shows multiple/backward inserts are unreliable, the
  documented separate-take fallback requires planner/contract work: extra passes/takes for the
  appended windows, deterministic part/result association (`partIndex` currently one output per
  request clip), and likely DemoLab-side concat. Prefer the in-take path until runtime evidence
  says otherwise.
- **Extra takes/angles/multi-stream (Slice 7 candidate):** a second independent angle or
  multi-stream plate needs either (a) sequential extra take/replay/tail (more time, backward seek
  or pass split; `camVictim` already records victim replay sequentially inside the take), or (b)
  a custom hook that renders multiple passes per frame (SourceMVM render passes; **not** available
  in pinned upstream HLAE). Existing `mirv_streams` can write additional streams only if the
  pinned HLAE stream type supports the desired content (verified: `viewModelMatte` for night);
  do not assume `mirv_streams` can produce arbitrary cameras or Depth/Normal/Key plates. The
  current sidecar result contract is one `parts/part_NN.mp4` per request clip; multi-stream
  plates/multiple outputs per clip would require a contract/release redesign and are not in
  Slice 5/6.
- **Warnings/fallback ownership:** pure parser/window failures produce `CameraPlan` fallback
  warnings (existing) or `record.warning` via `request.rs`/`prep.rs`; runtime prerequisite checks
  (missing `res/pov`, helper, future sky material, hash mismatch) happen before `start_render` or
  in core `build_cfg` and degrade safely. Warnings are emitted live as `record.warning` and
  repeated in `record.done.warnings[]` (DemoLab dedupes by text); terminal event stays single.
- **Cancel/cleanup:** larger recordings/takes make cancel timing more visible; core cancel still
  stops CS2/children and sidecar cleanup removes only files it created. Any new generated
  cfg/XML/resource temp must live in existing cfg/work dirs or be explicitly cleaned; avoid new
  game-folder writes unless approved (`sky` is the exception needing policy review).

### 2.4 Tests (pure Rust/core + fake-sidecar Node)

- **Sidecar pure tests (Ubuntu CI):** extend `sidecar/src/preset.rs` tests for whitelist,
  defaults, types, enum casing/invalid values, clamping, unknown key stripping; `request.rs`
  tests for effect → `clip.fx` mapping, absent fields keeping parity shape, `options` mapping,
  capability/feature tags; `camera.rs` tests for deterministic XML/multi-phase/fallback warnings.
- **Core tests (Windows workspace CI):** extend `core/src/rec/render.rs` cfg/ffmpeg unit tests:
  per-clip cfg for new effects, default/absence byte parity, mixed-preset restore lines,
  `rec_mult` with blur+slowmo/insert interactions, `post_filter` graph presence/absence, golden
  XML/cfg checks; keep existing 4B/4C tests green.
- **DemoLab Node tests:** mirror whitelists in `tests/recording-sidecar-contract.test.js` and
  `tests/recording-contract-crossrepo.test.js` (keys/types/ranges/features); presets tests
  (`recording-presets.test.js`), director/UI/i18n tests (`recording-director.test.js`,
  `recording-preset-catalog.test.js`), request mapping (`recording-engine.test.js`), fake-sidecar
  orchestration/capability/metadata/warnings (`recording-run.test.js`, `recording-engine.test.js`,
  `tests/fixtures/fake-recording-engine.js`), metadata/anchors tests if new demo data is required.
  Add a static new-code no-network/child-stdout assertion if adding core/sidecar modules.
- **Packaging/contract checks:** `scripts/check-fraglight-contract.js` and
  `tests/recording-engine-packaging.test.js` must pass against the bumped pin; stage/verify any
  new resource (`sky` etc.) with SHA-256 manifest; update `THIRD-PARTY-NOTICES.md` for new assets.
- **Manual Windows/HLAE runtime validation:** required before marking implementation done; see §5.

### 2.5 Pin / release workflow (per `dependency-maintenance.md`)

- Implement/test in `k0vaclanker/FragLight` (Windows CI + Ubuntu pure sidecar/hud CI) first. Bump
  `vendor/fraglight/PIN.json` exact commit/version/features; update `vendor/recording-helper/PIN.json`
  only if `hud.cjs` changes; update `scripts/check-fraglight-contract.js` expectations/tests.
  Note current worktree pin `89134c2` predates fork HEAD `484031d` (asset-target model); reconcile
  that separately before/with the next pin bump.
- **HLAE pin:** stays `v2.193.2` (exact archive URL/SHA-256 in the DemoLab vetted manifest per
  `dependency-maintenance.md`) unless a validated need requires a newer upstream HLAE. Any bump
  means re-vetting official `advancedfx/advancedfx` release + checksum, updating the manifest in
  the same DemoLab release, and re-running the full command/version validation (§5); never rely on
  upstream `latest` or floating commands. If the patched `res/pov` hook must be rebuilt against a
  newer HLAE/PR, update `assets/PINS.json`, staging manifest, docs/tests, and release notes.
- **Asset model:** sidecar binary, patched POV hook, helper, demoparser stay app-coupled and ship
  with DemoLab releases; HLAE/FFmpeg are explicit user-installed managed assets from DemoLab's
  vetted manifest; no runtime self-updates/downloads on the record path. New resources (e.g. sky
  material) must be shipped/pinned/verified with the release (small app resource) and documented.
- **No raw XML/console from renderer:** renderer sends preset IDs/fields via IPC; main builds
  request; sidecar maps whitelisted fields to fixed command templates. Keep existing
  `options.setupCommands` as user-settings-only and sanitized.

---

## 3. DemoLab preset/UI mapping

### 3.1 Declarative schema additions (Slice 5 proposal)

Current preset shape (`src/lib/recordingPresets.js`, `PRESET_VERSION = 4`):

```jsonc
{
  "id": "custom-id", "version": 4,
  "name": "…", "description": "…",
  "effects": { /* EFFECT_FIELDS whitelist */ },
  "camera": { "mode": "orbit", /* CAMERA_FIELDS whitelist */ } // optional
}
```

Keep the same flat `effects` bag and add only bounded/typed fields (mirroring sidecar
`PresetEffects` exactly):

| New field | Schema spec | Default when absent | Sidecar/core mapping |
| --- | --- | --- | --- |
| `potato` | `{ type: 'boolean' }` | off/no `fx` key | `fx.potato` → core `POTATO_CMDS` at clip start + `POTATO_GRADE` post filter; restore cvars for following non-potato clips. |
| `motionBlur` | `{ type: 'enum', values: ['off', 'smooth', 'cinematic'] }` | off/no `fx` key | `off` → `blur:false`; `smooth` → `blur:true, blurSamples:3, blurShort:false`; `cinematic` → `blur:true, blurSamples:12, blurShort:true`. Core `ClipFx` receives `blur`/`blurSamples`/`blurShort`. |
| `viewmodelFov` | `{ type: 'number', min: 54, max: 68 }` (UI step 1; default 68; integer clamp/round recommended) | default 68 | `fx.viewmodelFov` → clip-start `viewmodel_fov` command; restore/set at each clip start. |

Preset versioning: bump `PRESET_VERSION` to `4` when fields land; `normalizePreset` always writes
version 4 and strips unknown keys/clamps values. Existing stored v1/v2/v3 presets are read by the same
normalizer (missing new fields = defaults); **no migration code/layer** (ADR-0002). `preset.effects`
keys remain locked to sidecar `PresetEffects` by contract tests.

Slice 6 additions (implemented 2026-12-25): `camera.phases: CameraBag[]` bounded 1..=3 (each phase same `CAMERA_FIELDS`/bounds/defaults, no inheritance; raw index >= 3 ignored with warning; invalid entries skipped; all-invalid falls back to valid top-level bag else POV) and `hud: "none"` clean plate; per-insert `speed` is already in `CAMERA_FIELDS` (now honored in playback, omitted when default `0.4`). Job-level `options.stretch` remains deferred/not implemented. Sidecar features `camera.v2`/`hud.none`; DemoLab preset version 4.

### 3.2 Recording director UI mapping

`src/renderer/recording-director.js` already renders custom-preset fields generically from
`EFFECT_FIELDS` (`FALLBACK_EFFECT_FIELDS` must stay in sync): booleans as chip toggles, enums as
selects, numbers as bounded inputs; `EFFECT_LABEL_KEYS`/`EFFECT_VALUE_KEYS` supply localized labels;
`effectSummary` lists non-default values; queue assignment/apply-all/default for new clips and
custom preset add/edit/delete work from the catalog (`presetCatalog.js` IPC
`presets:list`/`presets:save`/`presets:delete`). For new fields:

- Add `potato`, `motionBlur`, `viewmodelFov` to `EFFECT_FIELDS`, `EFFECT_LABEL_KEYS`,
  `EFFECT_VALUE_KEYS.motionBlur` (`off`/`smooth`/`cinematic`), summary formatting in
  `effectSummary`, and the fallback maps in `recording-director.js`.
- Keep built-in presets' behavior unchanged (existing `pov-only`, `victim-pov`, `frag-pop`,
  `clean-killfeed`, `match-hud`, camera presets remain byte-identical). Optionally add new
  built-ins (e.g. `cinematic-pop` with `motionBlur: 'cinematic'`, `potato-pop` with `potato: true`)
  with new `nameKey`/`descriptionKey` entries in both EN/HU.
- Localization: add EN + HU copy for every new label, enum value, hint/tooltip, error and built-in
  name/description in `src/locales/en-hu.json` (`recordingDirector`, `recordingPresets`). Keep
  `{placeholders}` intact; use consistent Hunglish CS2 terms (e.g. "Motion blur" / "Mozgásmosás",
  "Viewmodel FOV" / "Viewmodel FOV", "Potato" / "Potato"). Update tests asserting every
  `recordingDirector.*` key has EN and HU text; re-check layout at 1100×680 (extra fields wrap in
  the editor grid).
- Queue assignment/summary: resolved preset ID/version/effects displayed and persisted; custom
  invalid/missing preset resolves to `pov-only` (existing behavior);
  `applyDefaultToAll`/per-item selects need no structural change; summaries include new field
  labels/values and warnings/hints for performance-sensitive options (`motionBlur` capture cost).
- Safety: no raw XML/console input fields; only generated enum/boolean/number controls from
  whitelists. Preset IDs/names sanitized as today.

### 3.3 Request metadata, per-clip vs job-level, library/editor handoff

- **Per-clip options** (`clip.preset.effects`/`camera` → sidecar `Clip.fx`/`Clip.inserts`/etc.):
  all look/effect controls added here (`potato`, `motionBlur`, `viewmodelFov`, existing
  slowmo/damage/xray/hud/keys/camVictim/replayMark/replayVoice/voiceTail/killFlash/flashColor/
  hsZoom/editFx/voice/fov, camera). Existing request metadata already supplies:
  - kills (`tick`, `victimSteamid`, `victimSlot`, `victim`, `headshot`, etc.),
  - hits (`events.damage` filtered to attacker/clip), shot ticks (`events.shots`),
  - roster/team slots/account ids, round metadata (`endsRound`, `respawn`, `nextStart`),
  - optional `cameraAnchors` extracted via `parserAdapter.parseTicks` (`X/Y/Z`, `pitch`, `yaw`,
    `is_alive`, `duck_amount`, `game_time`, roles/tracks/round bounds) only when a camera preset
    needs world/player data; cached `geometryDir` mesh path only for readability probe.
  Slice 5 effects need **no new demo metadata** (only static config/ffmpeg); any new metadata must
  be derived in `recordingMetadata.js`/`recordingAnchors.js` from cached `core`/`events` or parser
  seam, never reparse/invalidate candidate pools, and never be invented when missing.
- **Job-level options** (`RecordingRequest.options`): recording paths/width/height/fps from
  settings, `autoStart`, `closeRunningCs2`, `keepRaw`, baseline `hud`/`xray`/`fov`,
  `setupCommands` from user settings; host-side output naming/encoding/thumbnails and `merge`/
  trim/pad/cutGaps stay DemoLab-owned (not in sidecar). Add only truly job-wide fields (e.g.
  future `stretch`) with main-side settings resolution; per-clip mixed values use `ClipFx` fallback
  helpers.
- **Library/editor handoff:** `finalizeJob` already persists `presetId`, `presetVersion`,
  `presetEffects`, `presetCamera` (including `phases`), `cameraPlan` (including `phases[]`/combined `planHash`/warnings), `candidateId`, kill timestamps, duration/round/
  title/tags/weapons/score/demo id. New schema fields flow automatically into `presetEffects` and
  `presetVersion=4`. Optional local editor manifest (TODO) should carry resolved preset ID/version/
  effects/cameraPlan/planHash, timing/kill/roster/segment metadata, and output paths; never raw
  XML/commands unless a future explicit export design adds sanitized files.
- **Fallback/warnings in UI/logs:** sidecar `record.warning`/`record.done.warnings[]` →
  `RecordingRun` dedupes and emits `{ log: 'Warning: …' }` to the recording log; new capability
  errors (missing sidecar feature, future asset/hash missing) should be localized EN/HU in main/
  renderer or logged with clear action; camera fallback metadata (`fallback:true`, `warnings`) is
  stored in the clip library and visible in result metadata. Preflight/queue UI should show
  localized hints for new options where useful (e.g. `motionBlur` increases render time/disk;
  custom preset fields invalid values reset to defaults).

---

## 4. Phased roadmap

### Slice 5 — Expose existing FragLight GUI look options (recommended first; no new HLAE dependency)

- **Status (implemented 2026-12-24; Windows/HLAE runtime validation deferred):** FragLight
  `ff313ee2a5d8bd6001d293951bf3a5ceb4420367` adds `effects.v2` (protocol stays `1`) and per-clip
  `potato`/`motionBlur`/`viewmodelFov` parser/request/core support (`sidecar/src/{preset,request,protocol}.rs`,
  `core/src/rec/render.rs`); DemoLab integration commit `c659476` bumps `PRESET_VERSION` to `3`,
  adds the whitelist/catalog/editor/summaries/EN-HU copy and built-ins `cinematic-pop`/`potato-pop`,
  and fails early with localized `EFFECTS_V2_UNSUPPORTED` when active Slice 5 fields target a
  sidecar lacking `effects.v2`. `node scripts/test.js`: 443 tests (441 pass, 2 environment-skipped);
  `node scripts/check-fraglight-contract.js` matches sibling `FragLight @ ff313ee2` (18 effects,
  15 camera fields, protocol `1`, features `record, autoStart, pov-target, assets, effects.v2`).
  DemoLab CI run `51683800881` and Recording engine sidecar workflow run `51683800969` succeeded
  for DemoLab `c659476` (workspace header `ff313ee` builds the Windows sidecar/helper and smoke-checks
  `assets` + `effects.v2`; FragLight CI `51677518545` is green for `ff313ee`). The §5 Windows/HLAE
  checklist (mixed potato cvar restore, blur capture FPS/disk/perf, viewmodelFov restore) remains
  unchecked/deferred; no Windows runtime validation is claimed.
- **Scope:** add `potato`, `motionBlur` (off/smooth/cinematic), `viewmodelFov` per-clip preset
  fields end-to-end (sidecar `PresetEffects`/`ClipFx`/core cfg/post, DemoLab whitelist/editor/
  summaries/catalog/locales/metadata, capability feature tag `effects.v2`, preset version 3,
  tests/docs/pin bump). Everything uses commands/ffmpeg already present in `render.rs`; pinned HLAE
  `v2.193.2` unchanged; no new hook/assets/network.
- **Value:** high — immediately expands editing looks with bounded safe knobs and zero custom
  binary/runtime risk. **Effort:** low–medium. **Risk:** low–medium (capture FPS/disk/performance
  for blur; cvar restore for per-clip potato; needs 4D runtime validation).
- **Acceptance criteria (static/CI met 2026-12-24; 4D manual checklist still open):** sidecar
  parser/mapping/unit tests green; core cfg/ffmpeg tests verify per-clip lines and POV-only byte
  parity; request tests keep old shape when fields absent; DemoLab preset/catalog/director/run/
  fake-sidecar/contract tests + EN/HU localization pass at 1100×680; `scripts/check-fraglight-contract.js`
  matches bumped pin; Windows/HLAE manual checklist covers mixed clip settings and restore. Pin
  bumped exact commit/features; docs updated (`references`/TODO/`recording-engine.md` if contract
  changes).
- **Files likely touched:** FragLight `sidecar/src/{preset,request,protocol}.rs` + tests;
  `core/src/rec/render.rs` (+ maybe new small module) tests; DemoLab
  `src/lib/recordingPresets.js`, `src/lib/presetCatalog.js` (fields exposed via catalog),
  `src/renderer/recording-director.js`, `src/locales/en-hu.json`,
  `src/lib/{recordingEngine,recordingRun}.js` (feature check/request), `vendor/fraglight/PIN.json`,
  `scripts/check-fraglight-contract.js`, recording tests, docs/notices.

### Slice 6 — Pure-HLAE camera/content extensions on pinned HLAE

- **Status (implemented 2026-12-25; subset only; Windows/HLAE runtime validation deferred):** FragLight
  `2eea2c437e2505f1970d7e1ebb5aaddc2cf9f0e0` (protocol `1`, version `0.28.0`) adds features
  `camera.v2` and `hud.none` on top of the previous feature list
  (`record, autoStart, pov-target, assets, effects.v2, camera.v2, hud.none`). Implemented subset:
  bounded `camera.phases` (1..=3 independent sanitized bags mapped to ordered `clip.inserts`, invalid/
  extra phases warned/skipped, overlapping phase windows fall back with warning, all-invalid falls
  back to valid top-level single camera/POV, per-phase and combined deterministic `planHash`
  metadata), per-insert playback `speed` (optional numeric default `0.4`, clamped `0.25..1.0`,
  honored in core `rec_mult`/audio/whoosh/post/concat and omitted when default), and `hud:"none"`
  clean plate (`Clip.clean`/`cl_drawhud 0`, clean state preserved across camera-insert restores,
  helper skipped for plain clean plate unless `keys:true`, existing job-wide `options.hud` with
  per-clip override accepted). Dolly-zoom, deterministic baked shake, night/sky (`mirv_sky`),
  optional tail path and job-level `stretch` were **not** implemented and remain deferred/out of
  scope. DemoLab integration on branch `slice6/demolab-integration` (implementation commit `c83ee77`, merge of preview/editor-handoff `17a1c48` as `9ebb1ff`): `PRESET_VERSION` 4, `hud` enum
  `none` and clean-plate built-in (`clean-plate`, no camera bag; existing built-ins unchanged),
  `camera.phases` bounded normalization/editor (add/remove up to 3) + clean-plate UI/hints/summaries
  EN/HU, anchor extraction unioning phase roles/windows, `camera.v2`/`hud.none` capability gating
  with coded localized `CAMERA_V2_UNSUPPORTED`/`HUD_NONE_UNSUPPORTED` errors (fake-sidecar feature
  switches), metadata preservation (`presetVersion` 4, `presetEffects`, `presetCamera.phases`,
  `cameraPlan.phases`/`planHash`/warnings), contract checker (`HUD_MODES` incl. `none`, speed/
  phase cap/parser parity), packaging/notice/workflow smoke updates. Validation:
  `node scripts/test.js` 481 tests (479 pass, 2 environment-skipped, after merging `feature/recording-engine-handoff` `17a1c48` cleanly preserving preview/editor handoff),
  `node scripts/check-fraglight-contract.js` matches sibling `FragLight @ 2eea2c4` (18 effects,
  15 camera fields, protocol `1`, features incl. `camera.v2`/`hud.none`); DemoLab CI run `51692759497` and
  Recording engine sidecar workflow run `51692759580` succeeded for `8819752` (workflow smoke expects pin `2eea2c4` and features `camera.v2`/`hud.none`).
  The §5 Windows/HLAE checklist (multi-phase in-take inserts/backward seeks, per-insert speed
  timing/audio/`rec_mult`, clean-HUD render/restore/keys/hook fallback, phase metadata/`planHash`)
  remains unchecked/deferred; no Windows runtime validation is claimed.
- **Scope (only if validated need):**
  - multi-phase camera inserts (bounded 2–3 phases mapped to existing `clip.inserts` with per-phase
    anchors/roles/windows and deterministic plan hash), so camera cuts/sequence can be preset-driven;
  - per-insert `speed` in core `Insert` contract (currently `speed` is parsed/reported but playback
    stays fixed 0.4×; honor it);
  - optional `hud:"none"`/clean-plate mapping through existing `Clip.clean`/`cl_drawhud 0`;
  - clean-room bounded ideas from the prior-art matrix
    ([`prior-art-moviemaking-features.md`](prior-art-moviemaking-features.md)): a `dolly-zoom`
    camera mode (subject-framing FOV/distance ramp computed from anchors), deterministic baked
    camera shake (bounded amplitude/frequency, no custom hook), and a demo-end guard only if 4D
    shows CS2 returning to menu on long/last-round windows;
  - optional night/sky preset (`res/sky` packaging + game-folder material copy policy review) — not implemented;
  - optional tail/spawn camera path (`Tail.xml` exists in core GUI; sidecar could generate from
    anchors) — not implemented;
  - optional job-level `stretch` output option if UI/request need is clear — not implemented.
- **Value:** medium–high for cool camera sequences and clean plates. **Effort:** medium; **Risk:**
  medium (in-take backward seeks/multiple inserts, pass planner limits, sky game-folder write,
  runtime validation). **Do not** add multi-stream render passes or custom hook here.
- **Acceptance criteria:** deterministic camera phase parser/planner tests, cfg/ffmpeg ordering and
  slow-mo/audio/concat tests, pass planner/part-index tests (no reordering/association regressions),
  fail-soft warnings/fallbacks for missing anchors/windows/sky material, 4D runtime validation of
  multiple inserts/seeks and reload passes, contract/locales/tests updated; `res/sky` added to
  staging manifest/hash/notices only if approved.
- **Files likely touched:** FragLight `sidecar/src/{camera,planner,request,preset}.rs`,
  `core/src/rec/{render,sky}.rs`, `assets/PINS.json`/resources; DemoLab `recordingPresets.js`,
  `recordingAnchors.js`/`recordingMetadata.js` (phase anchors if needed), `recording-director.js`,
  `en-hu.json`, `scripts/recording-engine.js`/packaging/tests, pin.

### Slice 7 — Advanced effects requiring extra takes/multi-stream/ffmpeg (conditional, after 4D)

- **Scope:** evaluate (not automatic) post-only looks (deferred `post-zoom` if ever revived,
  additional ffmpeg color/fade/grade presets such as Fade transitions between compiled clips —
  DemoLab finalization, not per-clip sidecar), separate-take fallback in the planner if
  multiple/backward inserts prove unreliable, interleaved victim-replay cutaways (prior-art
  CS2-insight-agent idea; existing appended `camVictim` remains the default), and whether any
  extra sequential take/angle is worth the recording-time/complexity (e.g. second angle/replay
  variants). Do **not** attempt SourceMVM Beauty/Depth/Normal/Key/Matte passes or OBS/VPK HUD
  stack without Slice 8 decision.
- **Value:** situational; **Effort:** high; **Risk:** high (planner/part contract changes,
  recording time, ffmpeg complexity). Gate on real 4D validation findings and user editing
  requirements. Keep pure ffmpeg looks low-risk; no extra hook.
- **Acceptance criteria:** no regression to one-part-per-clip association/progress/cancel/keepRaw;
  clear performance/preflight warnings; deterministic tests; runtime validation.

### Slice 8 — Custom HLAE/SourceMVM-level hook features (defer/do not start now)

- **Scope (exploratory only):** follow/attach live camera, SourceMVM-style render passes, lens
  DOF/flare, event FX/particles, environment relighting, scene/take editing; or a minimal pinned
  hook patch beyond `res/pov`.
- **Value:** high ceiling but not required for current highlight clip → DaVinci workflow; **Effort:**
  very high (hook fork/build per CS2 update, QA, Windows runtime); **Risk:** very high
  (crash/anti-cheat/CS2 offsets, asset/license/packaging). **Do not build now**; only revisit after
  4D validation and a concrete unmet editing requirement. MIT permits concepts/code with
  attribution, but never copy code blindly or add hidden downloads/updates.

### Explicit "do not build yet" list

`post-zoom`; new custom HLAE hooks beyond shipped `res/pov`; SourceMVM `mirv_filmmaker` follow/
attach, render passes, lens/DOF/flare, event FX, environment/relight, scene editor/Blender/AE
sidecars; ReShade/RTX/ultra; pixel world; network music/lyrics search; map-tagged recorded camera
paths; arbitrary XML/console presets; `fixDemo`/demo mutation; Watch/Practice/training/scenario
sidecar `session.*`; multi-stream Depth/Normal/Key plates. Each needs a separate design/decision,
not incremental preset fields.

---

## 5. Open questions and Windows/HLAE validation checklist

### Open questions

- Do highlight edits actually need >1 camera phase per clip, or is one phase + paintable edits in
  DaVinci enough? If yes, validate multiple `clip.inserts` and in-take seeks first; decide whether
  separate-take fallback is needed.
- Is `motionBlur: cinematic` (12 subframes, 180° shutter) acceptable on the friend's GPU/resolution
  or should profiles be capped by resolution/FPS (`MAX_REC_FPS=960`), with preflight warnings?
- Should `potato`/`motionBlur` be offered as built-in presets or only custom presets? (Existing
  built-ins stay unchanged.)
- Is `night`/`sky` acceptable given it copies material files into `game/csgo/materials/clipforge`
  (game-dir side effect)? If not, keep `sky` out of sidecar.
- Should missing sidecar features fail recording early or fall back with warning for optional
  visual fields? Recommend fail early for presets requesting unsupported fields (avoid silently
  wrong clip), with clear localized error.
- Where should job-level `stretch` live (Settings → Recording/Output vs director) if implemented?
- Any truly unmet editing need for SourceMVM-style lens/render passes? If none, Slice 8 stays
  closed.

### Windows/HLAE runtime validation checklist (extend `windows-runtime-validation.md`)

**Commands/version checks**

- [ ] Verify exact pinned HLAE `v2.193.2` + supplied CS2 build accepts every command already used
      (`mirv_streams`, `mirv_cmd`, `mirv_campath`, `mirv_fov`, `mirv_script_load`/`spec_lock`,
      `spec_*`, `demo_gototick`, `playdemo`, `viewmodel_fov/offset`), and that the shipped patched
      `res/pov` hook hash matches/loads for `hud:"game"` with fallback when tampered.
- [ ] When considering a future HLAE pin bump: re-vet official release + SHA-256, diff release
      notes for affected commands, rebuild/verify patched `res/pov` if needed, and re-run this
      checklist; never use floating `latest`.
- [ ] Confirm `mirv_*` commands not in pinned upstream HLAE (`mirv_filmmaker ...`, `mirv_relight`,
      etc.) are never emitted without an explicit custom-hook build decision.

**Slice 5 effects**

- [ ] `potato`: renders with `POTATO_CMDS` + grade; enabling/disabling between clips in one job
      restores `mat_fullbright`/`mat_disable_normal_mapping`/mip/LOD cvars so following clips are
      normal; HUD/weapon unaffected as expected.
- [ ] `motionBlur`: `smooth` and `cinematic` produce expected `tmix` blur; combined with slow-mo,
      `editFx`, and camera inserts `rec_mult`/capture FPS are sufficient and `post_filter` output
      duration/audio stay synchronized; check disk/time/VRAM/preflight and no dropped/extra frames
      when mixed blur-on/off clips share one job/recording pass (output `fps` correct for both).
- [ ] `viewmodelFov` (54..68): applies to the first-person viewmodel and restores/sets per clip in
      mixed jobs; default 68 matches parity; no leak after inserts/replays/pass reload.
- [ ] `pov-only`/effects-only/default request still produces byte-identical cfg/XML (no new keys/
      commands) with the bumped sidecar; existing preset behaviors unchanged.

**Slice 6 (implemented subset 2026-12-25; pending, not executed)**

- [ ] Multi-phase camera: 1–3 `camera.phases` map to ordered in-take `clip.inserts`; each phase's
      insert timing/anchor/window/FOV/speed and per-phase/combined `planHash` metadata match the
      request order; multiple inserts per clip play in order, in-take backward seeks work (or
      fallback/split path triggers cleanly); overlapping phase windows/extra/invalid phases warn
      and fall back without failing other phases; pass reload same-demo still works; round-end/
      last-round clamping and POV/fallback never invent timing; `geometryPath` readability only.
- [ ] Per-insert `speed` (default `0.4`, clamped `0.25..1.0`, omitted when default): honored in core
      playback timing, audio, whoosh, post and concat ordering; `rec_mult` records enough frames;
      combined with slow-mo/motion blur/camera inserts output duration/audio stay synced.
- [ ] `hud:"none"`/clean plate hides HUD (`Clip.clean`/`cl_drawhud 0`) and restores HUD/clean state
      for following clips and camera-insert restores; `keys:true` still overlays helper keys when
      available and missing helper warns/falls back without forcing `full`; `hud:"game"` hook
      fallback still degrades to `full` only for game mode; job-wide `options.hud:"none"` with
      per-clip override behaves; no leftover HUD suppression after clean clip/pass reload.
- [ ] Deferred/not implemented (do not mark as validated): night/sky material installation,
      dolly-zoom, deterministic baked shake, optional tail camera path, job-level `stretch`.

**Planner/compatibility/performance**

- [ ] Mixed presets across clips/jobs/demos (including multi-segment highlights and pass splits):
      `parts/part_NN` order/association, progress, cancel/shutdown cleanup, `keepRaw` raw layout,
      partial missing-output preservation all remain correct.
- [ ] Performance: measure GPU/VRAM/CPU capture cost and disk/time for `motionBlur`/slow-mo/inserts
      at target 1920×1080/60 (and 120/240 if used); confirm 960 FPS cap/preflight behavior; check
      H.264/audio sync and CS2 stability over a multi-clip queue; `-insecure` offline-only session
      (never connect to VAC-protected servers while HLAE/injection is active).
- [ ] Sidecar `hello.features` gating: newer request against older sidecar fails/falls back with
      clear localized error; fake-sidecar tests cover missing feature; contract checker compares
      pin/features/whitelist.
- [ ] Record results/observations in [`windows-runtime-validation.md`](windows-runtime-validation.md)
      and update `TODO.md`/`references.md`/pin docs after validation; keep real demos under
      gitignored `/demos/` and never commit them.
