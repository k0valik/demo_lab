# Clip camera presets and post-kill cinematics

Status: **Slice 4A/4B/4C and Slice 6 camera extensions (bounded 1–3 `camera.phases`, per-insert playback `speed`, `hud:"none"` clean plate) implemented (2026-12-24/25); 4D/6 Windows/HLAE validation pending (actionable checklist: [`windows-runtime-validation.md`](windows-runtime-validation.md), not executed). `post-zoom` is removed/deferred from both the DemoLab whitelist/editor and the pinned sidecar contract (`727a0b1`); implementation is deferred.** The earlier effect-only per-clip presets (Slice 3: victim POV replay, HUD, slow-mo, kill flash, headshot zoom, voice/tail, FOV) are implemented through the FragLight-fork sidecar (`recordingPresets.js` + Recording director). This document records the friend request, the proposed camera design, and the HLAE/mirv-script constraints learned while fixing clip POV targeting. Static-first per ADR-0017: Windows CS2/HLAE behavior below must be validated before relying on it.

## Refined Slice 4 plan (2026-12-24)

Keep the v1 camera work on pinned upstream HLAE `v2.193.2`: deterministic `mirv_campath` XML + `mirv_cmd` schedules + existing FragLight `Insert`/`Cine` machinery and ffmpeg post effects. Do not ship a custom HLAE hook for camera v1; SourceMVM-style live `mirv_filmmaker follow`/bone attach is out of scope unless runtime validation later proves a real need. Injection/`-insecure` is expected for HLAE and not a blocker.

- **v1 preset set:** existing `pov-only` and victim-POV replay remain; add parametric `death-orbit`, `death-pan`, `kill-zoom`, `static-angle` and precomputed `killer-chase` (keyframed from demo tracks); a post-only zoom mode is deferred (not implemented or exposed). Slice 6 extends the camera bag to bounded 1–3 phases per clip (`camera.phases`) and per-insert speed/clean HUD, still no arbitrary multi-cut timeline editor, live attach, ragdoll follow, DOF or camera shake.
- **Declarative schema (current `PRESET_VERSION = 4`; originally added in v2):** add a whitelisted `camera` bag alongside `effects` (no raw XML/console commands) with bounded fields: `mode` (`orbit|pan|zoom|static|chase`; deferred `post-zoom` removed), `anchor` (`last-kill|victim-death|target-death|clip-end|round-end|respawn`), `target` (`victim|killer|pov-player|world`), `startDelaySec` (`0..1`), `durationSec` (`0.4..3.0`), `distance` (`40..250`), `height` (`0..150`), `orbitDeg` (`-180..180`), `yawOffsetDeg`, `panDeg` (`30..180`), `fovStart`/`fovEnd` (`40..110`), `easing` (`linear|ease-in|ease-out|ease-in-out`), `speed` (`0.25..1`), `pushIn` (`0.7..1`). Clamp/strip invalid values deterministically; missing/unknown camera resolves to POV-only.
- **DemoLab side:** Recording director gets a compact Camera section + localized EN/HU copy (mirror whitelist in tests). At `record:start`, only when a camera preset needs world/player data, extract optional `clip.cameraAnchors` via the existing `parserAdapter.parseTicks` seam (`X/Y/Z`, `pitch`, `yaw`, `is_alive`, `duck_amount`, `game_time`; 2-tick cadence with explicit kill-tick sample), round bounds (`startTick`, `freezeEndTick`, `endTick`, `nextStartTick`), kill/player roles/slots and optional cached awpy AWMH `.mesh` path. No reparse/cache-version churn for POV/effects-only clips. `finalizeJob` persists `presetCamera` and sidecar-returned `cameraPlan` (mode, anchor tick, target, window, fov, distance, height, orbit/pan, easing, speed, take mode, fallback, geometryUsed, planHash, warnings) in clip metadata; missing result camera metadata is tolerated. `target-death` resolves the target identity per role (`victim`/`killer`/`pov-player`; `world` stays absent) and looks up that player's death in clip kills or matching round core kills inside the clip segment; deaths outside the clip window are ignored. `clip-end`/`round-end`/`respawn` resolve their actual window anchor tick even with kill context.
- **Sidecar/core:** new pure `camera` parser + deterministic planner (`plan_clip_camera`) resolving anchor/window/roles/track-based keyframes; optional cached AWMH `geometryPath` is only checked for readability and sets `geometryUsed` (no mesh collision/occlusion filtering yet); maps one phase into existing `Clip.inserts` (post-kill insert) so `render.rs` keeps cfg generation, seek/restore, HUD/viewmodel/spec-lock suppression and writes the generated `mirv_campath` XML into the CS2 cfg dir (`cf_<i>_ins<r>.xml`; no `workDir/camera/` temp folder). Add `mirv_fov` restore after inserts, include camera inserts in `rec_mult` so slow-motion inserts get enough frames, keep `pov-only`/effects-only cfg byte-identical. Camera data missing/short window/unusable anchor -> POV fallback + warning, never a failed run. Never call `scene3d::map_file`/download from sidecar; kill/requests paths remain explicit.
- **Pass planner:** pure forward-only planner groups same-demo clips into passes, splitting when next clip starts too close/overlaps another pass (`PREROLL_TICKS`/192-tick lead); records pass reloads via `playdemo`/existing `cf_i_load` while preserving request flat index -> deterministic `parts/part_NN.mp4` and result association. Start with in-take inserts/replays/tail; keep a separate-take fallback seam for Windows validation if backward `demo_gototick` seeks prove unreliable. Progress/cancel semantics stay one terminal event; cleanup removes sidecar-owned temp/camera files.
- **Implementation phases:** 4A DemoLab schema + director camera editor + anchor extraction/request/tests (pure Node, no engine camera yet); 4B sidecar camera parser/planner + XML/insert mapping + core FOV/rec_mult tests; 4C pass planner/ordering/cleanup tests; 4D docs + Windows/HLAE validation checklist. 4A/4B can proceed before Slice 5 packaging; version/packaging docs stay in Slice 5.
- **Known data gaps to close in 4A:** current cached `demo.js` core/events has kill attacker/victim SteamIDs, positions, shots, roster/round bounds, but no cached per-tick player track/yaw/pitch/duck/game_time; extract via parser at record time for camera clips only. Validate `parseTicks` property names against the pinned demoparser and real demos; fall back to event positions/POV-only with warning when missing. `respawn` is derived from next round start; last-round tails skip with warning.
- **Windows/HLAE validation checklist:** campath XML load with spaces/Unicode paths + `sv_cheats 1`; orbit/pan/zoom/static/chase timing/FOV/easing and HUD/viewmodel/spec-lock suppression/restoration; next clip re-lock; insert backward seek vs pass-split behavior on current CS2 build; round-end clamp/no spawn garbage; 3x recording smoothness; cached geometry collision behavior with no network; cancel mid-insert cleanup/one terminal event; Recording director EN/HU at 1100×680 and no raw XML/commands in metadata.

### Slice 6 camera extensions (implemented 2026-12-25; Windows/HLAE runtime validation pending)

- **Schema:** `PRESET_VERSION` is now `4`; `camera` supports optional `phases` (non-empty array of 1..=3 independent sanitized camera bags with the same `CAMERA_FIELDS`/bounds/defaults, no inheritance). Raw index >= 3 and invalid/unknown entries are ignored/skipped with sidecar warnings; if no phase is valid the valid top-level single camera bag is used with a warning, otherwise POV fallback; absent `phases` preserves the legacy single-phase request shape. `speed` remains optional numeric clamped `0.25..1.0` (default `0.4`; omitted when default) and is now honored per insert in core playback (`rec_mult`/audio/whoosh/post/concat).
- **Clean HUD:** `effects.hud` (`EFFECT_FIELDS.hud`) adds `none` (clean plate mapped to `Clip.clean`/`cl_drawhud 0`, HUD frames skipped, clean state preserved across camera-insert restores, helper skipped for plain clean plate unless `keys:true`, restored for next clip; job-wide `options.hud:"none"` accepted with per-clip override). Built-in `clean-plate` (`{ hud: 'none' }`, no camera bag) is added; existing built-ins unchanged.
- **DemoLab/anchors/UI/metadata:** `recordingAnchors.js` unions roles/sample windows across valid phases deterministically (primary phase retains legacy anchor metadata shape); director editor adds bounded phase add/remove/switch-to-single and clean-plate HUD option/hint/summaries in EN/HU; metadata persists `presetVersion:4`, `presetEffects`, `presetCamera.phases`, and sidecar `cameraPlan.phases[]`/combined `planHash`/warnings.
- **Capability gating:** sidecar features `camera.v2`/`hud.none` (pin `8de9990`, same source as `2eea2c4`) gate explicit phases/non-default speed and clean-plate requests after `hello` with coded localized `CAMERA_V2_UNSUPPORTED`/`HUD_NONE_UNSUPPORTED` errors and no `record.start`; default/legacy requests still work. Contract checker tests phases/speed/features; fake sidecar switches cover missing features.
- **Pending runtime validation:** multi-phase in-take inserts/backward seeks, per-insert speed timing/audio/`rec_mult`, clean-HUD render/restore/keys/hook fallback and phase metadata/`planHash` remain unchecked in [`windows-runtime-validation.md`](windows-runtime-validation.md); no Windows runtime validation is claimed.

## The request

The friend asked whether a clip can switch camera after a kill to capture the victim's death — the classic fragmovie beat where the POV player dies, the camera pulls away/zooms out and turns around to show the body in slow motion.

The concern is that this should not happen automatically on every highlight: highlight detection and recording are deterministic, while camera direction is a creative choice. The desired shape is therefore **per-clip optional presets** (possibly with a batch default), not a change to candidate detection. A useful future model is similar to utility lineups: save a reusable camera/effect preset, then mix and match it with any queued clip.

## Core design principle: separate detection from direction

Keep the existing deterministic stack unchanged:

```text
raw demo facts → candidate detection/ranking → selected clip window (POV)
                                                        │
                                     optional per-clip camera/look preset
                                                        ▼
                                     camera program + recording/effect plan
```

- **Default remains `POV only`.** Existing recordings and candidate behavior must not change unless a preset is explicitly selected.
- A preset is a small, declarative, versioned document relative to deterministic demo/event ticks. The same demo + preset parameters must produce the same camera behavior — no randomness, no hidden model decisions.
- Presets are chosen after review: per clip on the queue/highlight card, optionally applied to a selection in the shared recording preflight.
- Candidate scores/evidence/ranking never depend on the chosen look; clip library metadata and the editor handoff should record the preset ID and resolved parameters for reproducibility.

## Preset model

A first useful preset shape (illustrative, not a final schema):

```json
{
  "version": 1,
  "name": "Victim death orbit + slowmo",
  "anchor": "victim-death",
  "camera": {
    "mode": "orbit",
    "target": "victim",
    "startDelaySec": 0.15,
    "durationSec": 1.4,
    "radius": 140,
    "height": 50,
    "yawDelta": 120,
    "fov": [90, 70],
    "easing": "ease-out"
  },
  "post": {
    "slowmo": { "afterSec": 0.15, "factor": 0.45 }
  },
  "transition": "cut"
}
```

Useful axes:

- **Anchor:** `last-kill`, `victim-death`, `target-death`, `clip-end`, `round-end`, `respawn` (a `clip-start` anchor is not implemented); clips without an eligible anchor fall back to `POV only`.
- **Target:** highlighted POV player, victim, killer, or a world position/offset.
- **Camera modes:**
  - `pov` — existing spectator target slot + first-person mode;
  - `victim-pov` / `killer-pov` — a second player's POV at the same event;
  - `death` / `chase` — CS2 third-person/death-follow style camera;
  - `free` / `orbit` / `pan` — camera path around/from a world position, generated from demo track/snapshot data;
  - `post-zoom` — deferred/not implemented; removed from both the DemoLab whitelist/editor and the pinned sidecar contract (`727a0b1`).
- **Effects:** slow motion (post-ffmpeg first; in-engine timescale later only if needed), zoom/FOV ramp, fade/dip transitions, optional audio fade.
- **Preset scopes:**
  - **Parametric/built-in:** reusable anywhere because offsets are relative to an event and resolved from demo facts;
  - **Custom parametric:** user-edited values stored locally (e.g. `<userData>/camera-presets.json`);
  - **Recorded/world-space:** a camera motion recorded in practice/free cam, normalized to relative keyframes and tied to a target/map. More complex and should not be the foundation.

### Built-in preset ideas

- `POV only` — current behavior.
- `Victim reaction` — cut to the victim's POV when they die.
- `Death orbit` — slow orbit + zoom-out around the victim's last position, with optional slow-mo.
- `Pan to death` — sweep from the highlighted player's view toward the victim's death position.
- `Dramatic zoom` — post-only zoom/slow-mo on the existing POV (cheapest, no camera path).
- `Chase killer` — briefly follow the killer after the kill.

### Why recorded camera presets are harder

A raw keyboard/mouse free-camera recording is tied to a specific map position, tick rate, speed and moment. For reuse it has to be normalized into keyframes or a parametric motion relative to an anchor target. Map-specific paths are possible (similar to utility lineups), but need:

- camera collision/occlusion checks around player bodies and walls (existing `geometry.js` static meshes are only a partial tool);
- map/spot metadata so a path is only offered where it makes sense;
- deterministic fixed-step evaluation at the demo tick rate;
- validation of HLAE camera playback/recording commands on the pinned release.

Start with parametric presets; treat recorded camera paths as a later phase.

## How it fits the current codebase

Current recording is delegated to the FragLight-fork sidecar (see [`recording-engine.md`](recording-engine.md)); the old `src/lib/recorder.js` path was removed in Slice 2. The historical notes below describe the pre-sidecar recorder and the constraints that still apply to the sidecar's HLAE schedule:

- `src/lib/highlightAnalysis.js` → `toHighlightView()` bridges candidate → recording view (`segments`, `duration`, `kills`, `actionWindow`, `clipLimits`, `demoId`, `tickrate`).
- `src/lib/clipTiming.js` computes configurable `beforeSec`/`afterSec` padding (1.5–5 s, default 2/2) from the raw action window and round limits, and warns about same-demo clips that need a backward seek.
- `src/lib/recorder.js` groups jobs by demo, sorts segments by start tick, and for each segment:
  - seeks to `seg.start - 192` (3 s lead-in), resumes at `demo_timescale 4`;
  - schedules `mirv_cmd addAtTick ${seg.start - 64} mirv_script_spec_lock 0` + `spec_mode 2`;
  - schedules `mirv_cmd addAtTick ${seg.start - 60} spec_player <slot>` + `mirv_script_spec_lock <slot>`;
  - switches to `demo_timescale 1` at `seg.start - 32`, records `[seg.start, seg.end]` with `mirv_streams`, then pauses and echoes `DEMOLAB_DONE_<id>`.
- `src/lib/recorder.js` supports multiple `highlight.segments` and concatenates them in `finish()`; current `toHighlightView` always emits one segment.
- `src/lib/share.js` already has a post-processing slow-motion path around kill timestamps (`exportShare` with `slowmo`), and the clip library saves kill times relative to the clip start via `clipKills()`.
- `src/lib/playerIdentity.js` + `demo.js` map SteamID64/account ID/demo `user_id` → 1-based controller slot (`user_id + 1`) for `spec_player` and `mirv_script_spec_lock`.
- `src/lib/settings.js` + Settings → Output + the shared recording confirmation expose `settings.clipTiming`; the preflight is shared by Highlight studio's **Record queue** and Matches' **Record clips**.

### Camera programs vs. segments

A camera change within a clip can be modeled as a small camera program:

- **Single-pass switch:** stay inside one HLAE recording and release/switch camera at an anchor tick (e.g. kill tick). This works naturally for engine actions like POV → victim/chase/death camera, but needs explicit lock ownership: `mirv_script_spec_lock` re-issues `spec_player <slot>` every client frame, so it must be disabled before a cut and re-enabled only if returning to a slot-POV phase.
- **Multi-take / cutaway:** record a second take for the same tick window from another POV/angle, then edit/concatenate in ffmpeg. This is simpler to reason about and matches the existing multi-segment model, but has a major scheduling constraint below.
- **Post-only:** keep the existing POV take and do slow-motion/zoom/fade/letterbox in ffmpeg. Cheapest and deterministic, but cannot reveal the victim's body from another angle unless a second take exists.

Recorded output should retain the applied preset ID + resolved camera phases in library metadata and the optional editor manifest. Keeping raw takes (`keepRaw` or an internal temporary raw bundle) would let post effects be re-rendered after changing a preset; the recorder already keeps HLAE video/audio files in `_raw` when configured or during the job.

## Important recording scheduling constraint: second angles need separate passes

The current recorder intentionally records segments in **forward tick order** (`sort((a,b) => a.seg.start - b.seg.start)`) and seeks with `demo_gototick max(1, seg.start - 192)` after pausing at the previous segment's end. A cutaway or second angle over the **same tick window** means the next take starts earlier than the previous take ended — a backward seek.

This is the same fragile area as nearby/overlapping highlight clips:

- `src/lib/clipTiming.js` currently flags same-demo pairs whose next clip starts before `previous.end + 192` ticks (the recorder's 3 s seek lead-in).
- `mirv_cmd`/`CommandSystem` (HLAE source) runs scheduled tick commands over the interval `[m_LastTick, currentTick)` and updates `m_LastTick` even after a backward tick jump; backward scheduling is not a safe assumption.
- Prior art `cs-demodesk` (`render/seek.rs`, `render/actions.rs`) explicitly splits nearby/overlapping views into separate forward-only recording passes with a minimum gap of `3s pre-roll + 0.5s + 2 ticks` (`recording_passes()`), rather than seeking backward or trying to schedule a second view in the same pass. It also keeps clips forward-only and reloads/reuses the game between passes.
- `cs-demodesk` notes nothing should be scheduled below tick ~96 (early ticks can be skipped after `playdemo`/`demo_gototick`), and `cs-demo-manager` notes `spec_player` should not run on the same tick as `demo_gototick` (use a later tick; current DemoLab schedules spec commands 1 s before clip start).

**Implication:** a death cutaway/second POV likely needs a **pass planner** (group recordings into forward-only passes, or restart the demo/CS2 session between passes), or a **single-pass camera switch** that does not need the same tick range twice. It also means a future camera preset that adds a second angle increases recording time by roughly one extra take (plus demo load/settle overhead).

## HLAE and mirv-script knowledge captured while fixing POV targeting

These notes are collected from the pinned HLAE `v2.193.2` (`hlae_2_193_2.zip`, exact SHA-256 in `src/lib/hlae.js`), its bundled `resources/AfxHookSource2/snippets/`, HLAE issue #1172 and local/prior-art source study. See [`references.md`](references.md) for URLs/commits. **Runtime behavior on the friend's current CS2 build is still deferred.**

### Pinned HLAE and snippet loading

- HLAE is pinned to `v2.193.2`; do not assume features from HLAE master or newer versions (for example `mirv_pov` is newer than the pinned release).
- Pinned HLAE ships the `mirv_script_*` snippets, including `mirv_script_spec_lock.js`, `mirv_script_point.js`, `mirv_script_aim.js`, `mirv_script_view.js`, `mirv_script_voice.js`, `mirv_script_fov.js`, `mirv_script_record_name.js`.
- `mirv_script_load "mirv_script_spec_lock.js"` relative snippet path syntax is supported since HLAE 2.187.2 and is the documented example in issue #1172. DemoLab loads it in `Recorder.recordHlae()` and `viewerSession()`; failure is best-effort because direct `spec_player <slot>` commands still run.
- `mirv_script_spec_lock.js` details:
  - `mirv_script_spec_lock <i>` takes the **player controller entity index** (`user_id + 1`), not a 0-based userinfo slot or a display name; `mirv_script_spec_lock 0` disables; `mirv_script_spec_lock list` loops `mirv.getEntityFromIndex(i + 1)` for `i = 0..63` and prints controller entity indices and sanitized names.
  - It stores a closure `idx`; on `mirv.events.clientFrameStageNotify.on(id, cb)` after-frame events (`!e.isBefore`) it executes `mirv.exec("spec_player ${idx}")` every frame.
  - It registers the event callback under a fixed id (`mirv_script_spec_lock/c4104f7d-...`). HLAE's event source `on(name, callback)` replaces a callback with the same priority/name, so repeated `0`/new-slot commands do not leak listeners; however reloading the script unregisters the command object but does not call `.off`, so an old listener closure can remain active until the command is invoked again in the new script. Be deliberate when unloading/reloading camera scripts.
  - Because the lock calls `spec_player` every frame, any cinematic camera movement must own the lock state explicitly: disable it before a free/chase cut; re-enable only when returning to a locked player POV.
- `mirv_script_record_name.js` shows the available `mirv.events` style and `mirv.getEntityFromSplitScreenPlayer`/handle APIs; useful as a reference if custom camera snippets are later needed.

### Spec targeting and modes

- Demo `user_id` (demoparser `parseTicks` property) is the 0..63 userinfo/user slot (`CMsgPlayerInfo.userid & 0xff`); the player controller entity index is `user_id + 1`. This is the number `spec_player <slot>` and `mirv_script_spec_lock <slot>` use. A player who reconnects can get a new `user_id`, so `core.rounds[].roster[steamid].userId` is stored per round and `playerIdentity.js` resolves the slot for the clip's round.
- `spec_player` does **not** accept SteamID64 directly. `spec_lock_to_accountid` takes a Steam account ID (`SteamID64 - 76561197960265728`) but is unreliable in CS2 demos (Valve issue #3747, CS:DM issue #775); DemoLab's manifest keeps the account ID mapping for diagnostics/future use but does not rely on it for targeting.
- Display names are fragile (Unicode/emoji such as `KÁZSÉ♿♿` could fail or target the wrong player); DemoLab uses numeric slots and keeps a sanitized name only as a fallback for old/partial data.
- `spec_mode` notes:
  - DemoLab currently uses `spec_mode 2` for first-person POV; existing working recordings and community command references identify mode 2 as first-person (a Chinese command list describes 2 = first-person, 3 = third-person, 4 = free camera).
  - HLAE issue #1172 (CS2 build 14162 / patch 1.41.6.2) reports `spec_mode 1` still gives in-eye first person, `spec_mode 4` no longer means in-eye, and `spec_player <slot>` ignored its slot argument there; the reporter confirmed `mirv_script_spec_lock` as a workaround. This shows command semantics have changed across CS2 builds. **Validate mode numbers and targeting behavior against the friend's current CS2/HLAE build before adding new camera phases.**
  - DemoLab schedules `spec_mode 2` (at `seg.start - 64`) before `spec_player <slot>` / lock (at `seg.start - 60`); CS:DM explicitly warns to set `spec_mode` before `spec_player` or `spec_player` may not work. `cs-demodesk` waits a quarter second of demo time after `spec_mode` because observer-mode changes are asynchronous (`spec_mode 1` at setup tick, `spec_player` at setup + tickrate/4, still inside its protected preroll); DemoLab's 4-tick gap at 4× may need re-validation for a camera-switch schedule.
  - CS2 can auto-switch the spectated player when the observed player dies (CS:DM issue #1444 / `playback_player_lock.cpp`); `mirv_script_spec_lock` continually restores the slot lock. A post-kill death cam must therefore intentionally release the lock at the right tick rather than fighting it.
  - `spec_goto <x> <y> <z> <pitch> <yaw>` is a known console camera placement command; CS:DM also notes a 2026-10-14 CS2 update required `cl_demo_freecam 0` before `spec_goto` because the demo free camera ignored placement (from its source comments). Treat free-camera commands as build-sensitive.
- HLAE camera tools beyond spectator commands (`mirv_camimport`/camera paths and mirv-script view/point/aim snippets) exist in the HLAE ecosystem, but their exact pinned-version command surface and deterministic playback behavior are **not validated yet**; do not design the first implementation around an unverified HLAE command.

### `mirv_cmd`, ticks and timing

- `mirv_cmd addAtTick <tick> <command>` schedules a command; HLAE's `CommandSystem::OnExecuteCommands()` executes commands whose tick falls in `[m_LastTick, currentTick)` as the demo advances. Same-tick insertion order is preserved for sequentially increasing inserts (the tree is degenerate/insertion-ordered for sorted ticks). `mirv_cmd clear` clears the command maps but does not reset `m_LastTick`; `OnLevelInitPreEntity` resets it.
- DemoLab currently sends `demo_gototick` directly over the console while paused and recreates the `mirv_cmd` schedule for each segment. For a second take at the same/earlier tick, `demo_gototick` backward behavior and `m_LastTick` state are not something to rely on; prefer separate recording passes or a single-pass switch.
- `demo_timescale 4` during the 3 s lead-in is used to settle seek/camera; `demo_timescale 1` at `seg.start - 32` ensures the last half second before recording is real-time. `demo_pause` at `seg.end` plus an `echo DEMOLAB_DONE_<id>` marker synchronizes the Node recorder with CS2.
- `mirv_streams` settings configure a fixed-fps screen/ffmpeg recording that keeps rendering while the CS2 window is behind other windows or minimized; `mirv_streams record start/end`, `startMovieWav 1`, and `mirv_streams record name` are used in `Record`/`Recorder`. Slow-motion via `demo_timescale < 1` would change how many frames are rendered per demo tick and interacts with the schedule/marker timing; **post-process slow-mo in ffmpeg first** and only consider in-engine slow-mo if visual quality requires it.
- `spec_player` should not be scheduled on the same tick as `demo_gototick` (CS:DM/issue #1343 notes early ticks and command timing); current DemoLab schedules targeting one second before clip start and seeks 4 s earlier.

### Current camera/preset-adjacent modules

- `src/lib/recordingEngine.js` / `src/lib/recordingRun.js` — sidecar client, `RecordingRequest` mapping, finalization; `src/lib/recordingPresets.js` — declarative preset model/storage. The sidecar owns HLAE spec commands/locks/recording.
- `src/lib/highlightAnalysis.js` — `toHighlightView` candidates → view, now exposes `actionWindow`, `clipLimits`, `demoId`, `tickrate` and recomputes segments with `clipTiming`.
- `src/lib/clipTiming.js` — timing bounds, recomputation, same-demo recording-risk detection.
- `src/lib/share.js` — ffmpeg export filters including slow-motion around a kill timestamp; reusable pattern for clip post effects.
- `src/lib/library.js` — clip metadata storage; `Recorder.finish()` saves `kills` time offsets, `duration`, `candidateId`, etc.
- `src/lib/playerIdentity.js` / `src/lib/demo.js` — SteamID/accountId/`user_id`/slot mapping.
- `src/lib/hlae.js` — pinned HLAE session/install; `src/main.js` `viewerSession`/`record:start` orchestration.
- `src/renderer/app.js` / `highlights.js` — queue cards, shared `confirmRecord` preflight (`clipTiming` inputs + overlap warning), clip library UI.

## Proposed UX (future)

- **Per-clip selector:** on queued/highlight items, default `POV only`; e.g. `Camera: POV only / Victim reaction / Death orbit / Slow zoom-out`.
- **Preflight batch apply:** shared `confirmRecord` can offer an optional “apply this look to selected clips” control; individual clips can retain their per-clip override.
- **Preset manager:** a small local library (Settings/Clips or a dedicated section) for built-in + user presets; editing values is explicit and persistent in `<userData>/camera-presets.json` (no migration burden per fork policy; breaking schema changes are fine).
- **Reproducibility:** save `presetId` + resolved parameters/timing + camera phases with clip library metadata; include in optional editor handoff manifest. If a preset needs post-processing, either re-encode clip output or keep raw HLAE takes for re-rendering.
- **Guardrails:** typed/numeric/whitelisted preset fields rather than arbitrary console command strings where possible; validate map/position bounds; fall back to POV if an anchor/target is unavailable (e.g. no victim death or target not in the demo).
- **No full NLE:** this remains a focused recording/effect preset layer; final cuts, color, audio and pacing stay in DaVinci/another NLE.

## Phased implementation sketch

1. **Post-only looks (low risk, no HLAE camera work):**
   - add preset selection/metadata and ffmpeg post processing (slow-mo ramp after kill, crop/zoom, fade/dip);
   - reuse saved `kills` timestamps and `share.js` filter patterns; add pure unit tests for timing/duration math;
   - keep raw takes optional for re-rendering.
2. **Engine camera cuts / cutaways (medium risk):**
   - extend clip/segment model to carry a camera plan / per-take target + mode;
   - record a victim/killer POV or CS2 chase/death camera as a second take; release `mirv_script_spec_lock` at the transition and re-lock only for POV;
   - add forward-only pass planning for overlapping/same-window takes (or validate single-pass switching);
   - Windows validation of camera modes, transition timing, death-cam behavior.
3. **Parametric free-camera presets (harder):**
   - generate orbit/pan/FOV keyframes from `track`/`snapshots`/kill positions and angles;
   - choose HLAE camera path/camimport or `spec_goto` command strategy after pinned-version testing;
   - add wall/geometry checks/caveats and map fallbacks.
4. **Utility-style custom camera presets (optional later):**
   - local preset library + editing/recording workflow;
   - normalize recorded motion to relative/world-space keyframes with anchor attachment;
   - preview/validation workflow, map-tag gating and audio/transition options.

## Open questions / validation checklist

- Which CS2 spectator camera modes/commands work on the pinned HLAE 2.193.2 + friend's current CS2 build: `spec_mode` values, `spec_player` slot behavior, death/chase camera, `spec_goto`, `mirv_camimport`? Do not rely on HLAE master/newer `mirv_pov`.
- How does CS2's automatic death camera behave during a locked demo, and what exact tick should release `mirv_script_spec_lock` to cut cleanly?
- Can HLAE `mirv_streams` record multiple streams/angles in one pass, or is a second take/reload mandatory? If mandatory, how should recording passes be grouped/restarted?
- Is the recorder's direct `demo_gototick` backward-safe/reload-safe for repeated takes, or should overlapping/adjacent jobs always be split into passes?
- Slow-motion quality: ffmpeg post-process (simple/deterministic) vs in-engine `demo_timescale` (smoother? affects audio/scheduling?) — prefer post first.
- Orbit/pan collision and occlusion: can static `geometry.js` meshes prevent camera-through-wall artifacts, or should default presets stick to engine death/chase cameras and post zoom/slow-mo? (Current pinned sidecar only probes `geometryPath` readability; collision filtering is deferred.)
- What should be stored in the clip library and DaVinci manifest: preset ID, version, resolved parameters, raw take paths, rendered effect settings?
- Preset scope: single preset per clip vs separate independent camera + tempo/effect layers? Start with one per clip plus built-in composition; avoid a full node editor.
- Localization: every preset label, tooltip, warning and empty/error state must go into `src/locales/en-hu.json` with both EN and HU copy when implemented.

## Related docs

- [`highlight-pipeline.md`](highlight-pipeline.md) — candidate/ranking and recording model.
- [`architecture.md`](architecture.md) — module map and runtime.
- [`references.md`](references.md) — HLAE issue #1172, CS:DM and cs-demodesk source links.
- [`TODO.md`](TODO.md) — future work tracker.
