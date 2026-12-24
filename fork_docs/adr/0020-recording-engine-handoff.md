# ADR-0020: Delegate clip recording to the FragLight fork sidecar

Status: accepted (2026-12-24).

## Context

Highlight studio currently records clips through `src/lib/hlae.js` + `src/lib/recorder.js`: DemoLab launches HLAE/CS2, drives the console over netcon, schedules `mirv_cmd`/`mirv_streams` on demo ticks and post-processes segments with ffmpeg. That code owns the HLAE lifecycle, targeting, recording windows, cancellation and raw clip output.

We want a first-party recording/direction app built around predefined camera positions, post effects, HUD options and reusable per-clip presets. Prior-art inspection (see [`references.md`](../references.md)) found that `BeanDx/FragLight` (MIT) already implements the closest recording engine, and `Wockstajit/SourceMVM` (MIT) is the best reference for camera-direction semantics. The active fork lives at `k0vaclanker/FragLight`.

Maintaining a second, parallel recorder in DemoLab would duplicate HLAE/CS2 orchestration, config generation, POV targeting, ffmpeg effects and CS2 lifecycle handling. The existing recording queue must keep working (multi-demo/multi-player queue, numeric slot targeting, clip timing, cancel/progress, target-size fitting, thumbnails, clip-library metadata).

## Decision

1. **One recording engine.** All highlight recording/direction is delegated to a native sidecar built from the `k0vaclanker/FragLight` fork. DemoLab does not keep a second HLAE recording implementation. `src/lib/recorder.js`'s HLAE recording path is removed in favour of the sidecar adapter; `hlae.js` remains only for HLAE installation/version/pinned-archive helpers; non-recording HLAE sessions (Watch/Practice/scenario/training) stay on DemoLab's existing `hlaeSession.js` implementation as-is (no sidecar `session.*` migration).
2. **DemoLab owns the workflow; the sidecar owns the recording engine.**
   - DemoLab/Electron owns: review/candidate detection, job construction, clip timing/preflight, queue UI, settings, localization, CS2/HLAE/FFmpeg path discovery, pinned downloads, library metadata, output naming, target-MB encoding, thumbnails and sharing/export.
   - The sidecar owns: HLAE/CS2 process lifecycle during a render, demo-path preparation for `playdemo`, `mirv_cmd`/`mirv_streams`/camera-path config generation, POV targeting/locking, recording execution, camera/effect implementation and ffmpeg post-processing/effects, cancellation and progress reporting.
3. **Native sidecar, not WASM.** The engine needs process spawning, filesystem access, Windows APIs, HLAE hook loading and native ffmpeg/Node tooling, which a WASM sandbox in Electron cannot provide. The boundary is newline-delimited JSON over stdio (`fraglight-engine`), spawned and supervised by the Electron main process; the renderer talks through preload/IPC only.
4. **Hard fork, pinned revision, no inherited network behaviour.** The fork is pinned by commit/version and does not track upstream `BeanDx/FragLight`. The sidecar must never self-update, download HLAE/FFmpeg/ReShade/Source2Viewer, or make hidden network calls. HLAE, FFmpeg and other assets are supplied by DemoLab from its pinned/configured paths. Attribution/licence notices stay in `THIRD-PARTY-NOTICES.md`.
5. **No compatibility/migration layer** (see ADR-0002). The sidecar protocol is a clean contract; breaking changes are allowed while it is internal. The old recorder code is deleted once the handoff lands, rather than kept behind a flag.

## Consequences

- DemoLab's recording queue gains FragLight's recording engine options (HUD modes, post-effects, victim POV, camera paths, etc.) incrementally without reimplementing HLAE config generation in JS.
- The sidecar needs its own pinned build/package step and a clear resource layout (binary, `res/pov` hook if/when game-HUD/camera features are enabled, parser helper only when HUD/fix-demo scripts need it).
- Existing recording capabilities must be explicitly preserved by the handoff (parity checklist in [`recording-engine.md`](../recording-engine.md)).
- Full recording remains Windows-only; Linux can still run protocol/request-mapping tests with a fake sidecar and may run non-HLAE parts of the engine for development.
- Future camera presets (post-kill orbit, victim POV, follow/attach) are implemented once in the sidecar and exposed as request presets/metadata, rather than in DemoLab JS.

## References

- [`recording-engine.md`](../recording-engine.md) — contracts, parity checklist and implementation slices.
- [`clip-camera-presets.md`](../clip-camera-presets.md) — camera-preset UX/design notes.
- [`references.md`](../references.md) — FragLight/SourceMVM prior-art provenance and licences.


## Addendum (2026-12-24): non-recording sessions stay in DemoLab; Phase B dropped

The former Phase B plan to migrate Watch/Practice/training/scenario HLAE lifecycle to the sidecar `session.*` protocol is **dropped/out of scope**. Those low-use inherited flows keep their existing DemoLab `hlaeSession.js` implementation unchanged and are not a validation target. The Phase A single-owner guard (`cs2Ownership.js`) remains only to prevent CS2 ownership conflicts while highlight recording runs. Active development focus is demo parsing/intelligence, highlight creation/review/queueing, recording through the sidecar, preparing highlight clips for post-processing/editing, and coherent UI/UX.
