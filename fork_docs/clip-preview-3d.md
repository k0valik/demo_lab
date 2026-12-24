# Clip preview / 3D look-ahead for preset selection

Status: **local MVP implemented (2026-12-24).** Animated 3D blockout look-ahead is available from the Recording director and Highlight studio queue; real CS2 map export/mesh fidelity, authoritative sidecar `planHash` parity, video-file export and Windows/HLAE runtime validation remain deferred. This is a planning/look-ahead aid for choosing a camera/effect preset for a queued highlight clip; it is **not** an interactive 3D editor and it is not recording/HLAE/CS2 runtime validation.

## Scope clarification (2026-12-24)

The preview does **not** need free-camera navigation, full editing controls or live preset tuning, but it should be a **rendered animated look-ahead**: a short 3D blockout sequence/short preview clip showing how the selected clip would play under the selected preset — not just a static screenshot or keyframe contact sheet. A simple timeline/scrubber or play/pause control is welcome where practical, but the baseline requirement is an auto-playing/looping rendered sequence (video-like preview) that lets you judge camera framing/motion and whether a preset (`orbit`/`pan`/`zoom`/`static`/`chase`) suits the moment.

- Rendered/preview playback, not a single still: a frame-animated view or short preview video/GIF covering the clip window; optional simple timeline play/pause/scrub, no free-camera editor or editing timeline.
- Preset selection happens in the existing director/queue controls; changing preset regenerates the preview.
- Existing primitives (parser tracks, `recordingAnchors`, `track.js`, radar replay, preset camera fields/planner, renderer modal/UI, `ffmpeg.js`) can be reused or adapted as needed.
- Preview is advisory only; actual HLAE/CS2 camera playback/FOV/easing/inserts still need real Windows validation.

## Implemented local MVP (2026-12-24)

- **Preview plan + camera timeline:** `src/lib/clipPreview.js` (pure browser/Node module) consumes the same `highlight`, `player`, `recordingMetadata`/`cameraAnchors` and preset objects as recording, decodes the cached packed replay track (`lib/track.js` v2 via `lib/replayData.js`), and emits a deterministic frame timeline across the full clip window. It includes POV baseline poses, preset camera poses for `orbit`/`pan`/`zoom`/`static`/`chase` using preview-only math mirroring `sidecar/src/camera.rs` (defaults/clamps, anchor/window clamping, easing, push-in, FOV ramp, look-at), player transforms/teams/alive/health/names, kill/shot/tracer/grenade markers, and fallback warnings for missing/invalid anchors, gameTimeOffset, coverage gaps, empty/short windows, missing track/map. Preview plans are explicitly labelled `authority: 'preview-approximation'`, `previewOnly: true`, with synthetic-map/preview-approximation notices; they are not the authoritative recording plan or `planHash`.
- **Main/preload seam:** `preview:plan` / `api.previewPlan` builds the existing `buildRecordingJob`/`extractCameraAnchors` metadata (cached parsed facts/candidate pool/track, no new parsing pipeline, no network/asset downloads) and returns the replay payload + job metadata. It never claims the CS2 owner, requires Windows capabilities, launches HLAE/CS2, or starts recording.
- **Animated 3D blockout renderer:** `src/lib/clipPreviewRender.js` is a deterministic software-projection SVG frame generator (perspective camera view, synthetic floor grid/walls, team-colored player proxies with names/health/POV ring, tracers, grenade flights/effects, kill markers, camera path/frustum cone + 2D radar minimap inset, HUD/time/frame/APPROX BLOCKOUT overlay). `renderFrames` produces 8–48 frames spanning the clip (default ~12 fps target, capped); no GPU/Canvas/WebGL or new npm dependencies required, works in Electron and Node tests. Map/mesh input is isolated behind `syntheticMapProvider`/`resolveMapBlockout` and the `options.mapProvider` seam (accepts custom `stats`, `walls`, optional `triangles`); the default remains the synthetic fallback so no Valve assets or downloads are involved. No preview files are committed; a short video/GIF export remains optional/deferred.
- **UI look-ahead:** `src/renderer/clip-preview.js` opens a wide modal from **Preview** buttons in the Recording director queue and Highlight studio queue. It auto-plays/loops the rendered frames, provides play/pause, restart and a simple frame-index range slider (seek bar only; no free camera/editing timeline), a preset selector that regenerates the preview, preset summary chips, camera plan/window/FOV info, localized fallback warnings/notes, and Apply to queue / Close actions. Fully localized EN/HU (`clipPreview.*` keys), 1100×680-friendly layout, read-only (no recording/job execution).
- **Tests/validation:** `tests/clip-preview.test.js` covers camera spec parity/clamping, POV and all built-in camera modes, deterministic multi-frame plans, motion/static assertions, marker coverage, missing-anchor/track/map fallbacks, deterministic SVG output, locale keys and read-only wiring; opt-in real-demo test + `scripts/validate-clip-preview.js --local-demos` validated 48-frame deterministic plans/rendered SVGs for the local three-demo corpus across `pov-only`, `death-orbit`, `death-pan`, `kill-zoom`, `static-angle`, `killer-chase`.
- **Still deferred:** authoritative shared sidecar camera planner / `planHash` integration and shared golden parity; real CS2/FragLight `map.bin` or awpy-data mesh/texture/model rendering (synthetic blockout + cached-geometry notice only); optional ffmpeg preview video/GIF caching/export; full video-editing/free-camera UI; Windows/HLAE runtime validation of actual camera framing/easing/FOV/inserts.
- **Local real-map export follow-up (not part of this MVP):** the user has cloned ValveResourceFormat at `prior-art/ValveResourceFormat` (commit `549c84106`, read-only prior art) and is downloading CS2 on this PC. Later a local map provider can export the installed game's map assets (e.g. `world.vwrld_c` → glb via Source2Viewer/VRF → FragLight `slim-map.cjs` `map.bin` S3D2, or direct `.vpk` reading by `feat/linux-3d-replay`) and plug into `ClipPreviewRender`'s `options.mapProvider` hook. No VRF/S2V/download integration, no bundled/committed map assets and no network asset fetches were added for this local MVP.

## What already exists

### 1. FragLight’s own 3D preview (Rust/wgpu, any CS2 map)
`core/src/scene3d.rs` + `src/s3d.rs` / `s3d_gpu.rs` / `s3d_model.rs` / `s3d/full.rs`:
- Exports map geometry from installed CS2 via Source 2 Viewer, compresses it with `slim-map.cjs` into a compact `map.bin` (positions, normals, vertex colors), caches under `%LOCALAPPDATA%/clipforge/maps3d/<map>/`.
- Extracts player tracks (`X,Y,Z,pitch,yaw,alive,duck,hp` at 2-tick cadence), weapon changes, zoom/scope, kills, shots, grenades via `scripts/scene.cjs`.
- Renders the map with team/player models, tracers, grenade flights, player POV and free camera; also has a whole-match mode.
- It is **not** sidecar code and not reusable as a web component: it is iced/wgpu GUI code, Windows-only, depends on CS2 game files + Source2Viewer + Node `scene.cjs`, and is a separate native window/UI.

### 2. DemoLab’s existing 3D replay branch
`origin/feat/linux-3d-replay` is far ahead of the frozen `replay/` in main:
- Advanced Dust II viewer (OpenGL/glow, reads installed CS2 files, awpy/heatel), added smoke/fire, HUD/overlay, camera controls, sounds, Linux/Snap support and comparison tooling.
- Still **Dust II + real game files only**, launched as a separate executable from the existing “3D” mode of the Replay tab (`src/lib/replay3d.js`; args `demo`, `--tick`, `--player`). It does not preview camera presets or clip segments, and it is not embedded in the Electron UI.

## What the preview feature should solve

You currently pick a clip + preset without seeing the result. A useful look-ahead should show, for the selected clip window and preset:

- a short auto-playing/looping 3D blockout sequence/short preview clip of the clip roughly as it would play (animated frames or encoded miniature preview; optionally timeline play/pause/scrub; a static contact sheet is not a substitute);
- the framing/motion of the chosen camera preset (`orbit`/`pan`/`zoom`/`static`/`chase`): anchor/window, camera position/height/distance, look-at target, orbit/pan/FOV/easing motion, POV baseline;
- basic action context: players as team-colored proxies, shots/tracers, kills, grenade arcs/effects, with optional small zoomed 2D radar inset/strip for orientation;
- fallback/warning hints (missing anchors, unsupported map/preview mesh, approximate camera plan) before committing to record;
- regenerate on preset change, then apply/queue as usual. Full interactive time navigation/free camera/live editing is not required, but rendered playback/timeline preview is expected.

Blockout fidelity is sufficient: simple player proxies + simplified/colored map geometry (or a synthetic blockout/radar plane fallback) are enough for framing decisions; full CS2 textures/models are not required.

## Recommended architecture (phased)

### Phase 1 — Preview plan builder (implemented as local preview-only approximation)
Build a deterministic preview plan for a selected clip + preset without starting CS2/HLAE/recording:
- Reuse DemoLab’s existing extraction/metadata primitives: candidate/clip window, parser `parseTicks` / `recordingAnchors` / `track.js` data, kills/shots/grenades from cached events/facts, roster/player slots.
- Resolve the preset camera fields (`recordingPresets.js`) and compute/prepare preview camera poses for `pov-only`, effects-only and camera modes over the clip window; include anchor/window/fallback warnings and a preset summary.
- Ideally consume the sidecar’s pure camera planner (`sidecar/src/camera.rs` via a local-only `preview.plan`/camera-plan method or shared pure math) so preview framing matches the recording plan (`planHash`, FOV ramp, fallback). For the local Linux MVP, where the Windows sidecar binary cannot run, a clearly-labelled preview-only approximation built from the same preset fields/anchors is acceptable if regression-tested; it must not be presented as the authoritative recording plan.
- Output compact preview data: timeline of camera poses (position/look-at/FOV), player transforms, event markers, clip duration and warnings.

### Phase 2 — Rendered 3D blockout look-ahead / playback (local MVP — implemented, see status above)
Show a rendered, animated preview inside Highlight studio / Recording director:
- Render a short 3D blockout sequence / miniature preview clip from the preview plan: simplified map mesh or synthetic floor/walls/radar plane, team-colored player proxies, tracers/kill markers, grenade arcs/effects, camera path/frustum as needed.
- Display it in a preview modal/drawer as an animated rendered view (auto-playing/looping frames or a short preview video/GIF), with optional simple timeline scrubber/play-pause. Do not fall back to a static screenshot as the only preview. User selects a preset (existing controls), clicks **Preview** / changes preset, preview regenerates; show camera fallback warnings and a short preset summary; buttons to apply/queue or close.
- Renderer options:
  - lightweight WebGL/Canvas/JS software blockout renderer in the renderer (preferred for local MVP; no new npm dependencies, works in Electron/headless screenshots), playing deterministic preview frames;
  - or an offline frame generator (pure JS/SVG/PNG/headless Electron canvas) producing a deterministic animated frame sequence or a short MP4/WebM/GIF via `ffmpeg.js`, optionally cached under `<userData>`. A contact sheet/keyframe strip may be an extra summary only, never the primary preview.
- Map geometry:
  - optional local compact mesh (FragLight `map.bin` format or cached geometry `.mesh`) if already present; exported locally from installed CS2 on Windows by explicit setup later;
  - fallback synthetic/radar-based blockout so previews still work locally without CS2 game files (Linux dev/CI/tests);
  - never commit/redistribute Valve assets; no hidden downloads.
- UI placement: **Preview** action from a queued highlight row/Recording director editor opens the preview modal; EN/HU copy, works at 1100×680, follows existing modal/toast/layout styles.
- Read-only: no `record.start`, no CS2/HLAE spawn, no asset downloads.

### Phase 3 — Optional high-fidelity native preview
If blockout preview proves useful but real map/texture fidelity is wanted:
- **Option A:** extract a headless/small preview companion from FragLight’s `scene3d.rs` + `s3d_gpu` (WGPU) that renders the same map/models/camera path; separate native window (like the existing 3D replay exe) or offscreen frame streaming into an Electron canvas. Maximum fidelity, same camera planner as recording, any map; heavier cross-repo/GPU work and Windows-only.
- **Option B:** extend `origin/feat/linux-3d-replay` Dust II viewer with `--clip-start/--clip-end`, camera preset/path preview and a clip-preview mode; fastest path to real-map Dust II preview, but Dust II-only and separate window. Could be an optional “Real map preview” for Dust II while blockout covers all maps.

## Primitives available / adaptable

- DemoLab: `src/lib/recordingPresets.js` (camera/effect fields), `src/lib/recordingAnchors.js` (2-tick player samples/anchor window/gameTimeOffset), `src/lib/recordingJob.js`/`recordingMetadata.js` (kills/roster/hits/shotTicks/round bounds), `src/lib/parserAdapter.js`/`parser.js`, `src/lib/track.js`/radar maps, `src/lib/ffmpeg.js` (thumbnails/montage/encode if producing a preview file), renderer `h()`/`modal()`/styles, screenshot scripts, existing tests/fixture demos.
- FragLight: `core/src/scene3d.rs` (`map.bin`/mesh format, track/event data), `scripts/scene.cjs`/`slim-map.cjs`/`cam.cjs` semantics (for adapting extraction, not adding Node helper dependency), `sidecar/src/camera.rs` camera planner modes/keyframe math, `res/pov` not needed for preview.
- Local MVP can use real `/demos` demo files for tracks/events and a synthetic/fixture blockout map; real CS2 map export/visual validation comes on the Windows host.

## Local execution slice (first pass)

What can be built and verified on this Linux laptop now:
1. **Preview plan module** from a queued clip/candidate + preset: parse selected demo via existing DemoLab parser/extraction (reuse `recordingJob`/`recordingAnchors`/cached facts; no reparse cache churn where avoidable), build clip timeline camera poses for POV and camera presets with fallback warnings; include pure tests and real-demo smoke checks using the local `/demos` corpus (gitignored, never committed).
2. **Animated blockout renderer**: deterministic frame-sequence generator (plus optional short preview video/GIF via available system `ffmpeg`) with synthetic/fallback map geometry and player/event proxies; playback animation in the preview modal with optional simple timeline/play-pause. Unit tests assert frame/pose determinism, multiple frames spanning the clip window and valid non-empty output; no GPU/Windows requirement for tests.
3. **Recording director / Highlight studio UI**: Preview button + modal/drawer showing the animated look-ahead/timeline playback, preset name/summary/warnings, regenerate when preset changes, EN/HU localization, 1100×680 layout; UI tests with fake data; optionally capture offscreen screenshot for visual review.
4. **Docs/tests**: update this doc status, README/TODO/architecture notes; keep no hidden network/asset downloads, no recording/CS2/HLAE launches.

Not in the local MVP (explicitly deferred):
- authoritative shared sidecar planner integration / `planHash` parity (follow-up/Windows sidecar run; preview approximation must be labelled);
- real CS2 map mesh/texture/model export and real-map fidelity;
- full standalone preview-file export workflow/editing UI or interactive free-camera/editing timeline (a playable preview animation/short preview video inside the modal is in scope; optional simple play/pause/scrub is welcome);
- Windows/HLAE runtime validation of actual camera framing.

## Important design rules

- **No duplicate recording logic.** Preview is derived from the same parsed demo facts/preset definitions; ideally share the sidecar camera planner (local `camera.plan`/preview request or shared pure lib). A local preview approximation must be clearly labelled and tested; never present it as authoritative recording output.
- **Preview is advisory until 4D Windows validation.** Actual CS2/HLAE playback, camera easing/FOV/FOV restore, inserts/seeks, and ffmpeg framing still need real validation; label preview as approximate/blockout.
- **No hidden downloads / no bundled Valve assets.** Map meshes/radar/cached textures come from local CS2 install or explicit setup; cache under `<userData>`; never commit/redistribute game assets; keep existing `geometry.js` policy separate.
- **No Node helper dependency for preview.** DemoLab already has Electron/Node + `@laihoe/demoparser2`; preview extraction belongs in DemoLab JS/cache, not the recording helper.
- **Licensing:** FragLight is MIT; the vendored `origin/feat/linux-3d-replay` viewer comes from upstream/prior art — check licence/provenance before copying code; keep Valve assets local.
- **UI/UX:** preview modal/drawer from a queued clip/director item with a preset selector to regenerate, animated rendered look-ahead (optionally with simple play/pause/scrub), warnings and apply/queue action; no free-camera/editing timeline required; localized EN/HU.

## Reality check

- Phase 1 + local blockout MVP is very doable locally now and immediately useful.
- Phase 2 (embedded animated renderer/timeline playback) is the best long-term UX fit: all-map blockout look-ahead using compact/synthetic map geometry + simple proxies; real CS2 map export is the main Windows-side add-on.
- Phase 3 is larger; treat as optional after MVP if real-map fidelity becomes a real complaint.
- This pairs naturally with camera preset work: preview makes `orbit`/`pan`/`zoom`/`chase` and future `dolly-zoom`/multi-phase ideas much easier to choose in the Recording director.
