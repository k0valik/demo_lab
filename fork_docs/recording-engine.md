# Recording engine handoff (FragLight fork sidecar)

Status: **slices 1, 2 and 3A implemented (2026-12-24); 3B+ pending.** See ADR-0020. This document is the contract between Electron (`demo_lab`) and the headless sidecar in the `k0vaclanker/FragLight` fork.

Implemented in the fork (`k0vaclanker/FragLight` main): `38e333a` (sidecar crate + core bridge) and `5de6bdd` (parity follow-up: `fixDemo:false`, per-demo spec-lock load, POV lock re-issue). Implemented in DemoLab: `7b85545` (client/orchestrator/queue handoff) and `8f16b29` (preset model + request plumbing).

## Goals

- One place implements highlight recording: HLAE/CS2 launch, demo playback/seeking, `mirv_cmd`/`mirv_streams` config generation, POV targeting, camera paths, recording, and ffmpeg effects/assembly.
- DemoLab's existing queue/handoff keeps all capabilities it has today (parity checklist below) and gains richer recording/direction options from the fork.
- Clean boundary: DemoLab sends declarative recording jobs/presets and receives progress/events + rendered clip files; it never sends raw HLAE console scripts from the renderer.
- Sidecar has no hidden network/self-update behaviour and uses only paths/assets supplied by DemoLab.

## Non-goals (for the handoff)

- No WASM build; native sidecar only.
- No in-app NLE/timeline editor; final editing remains external (ADR-0014).
- No candidate detection/ranking/demo parsing in the sidecar. DemoLab keeps parsing, candidates, scoring and review.
- No backwards compatibility/migrations for old protocol or old clip-library shapes (ADR-0002).

## Architecture

```text
Renderer (Highlight studio / future Recording director subpage)
        │ window.api.* IPC
Electron main (job build, queue, settings, localization, library, output naming/fit/thumbnails)
        │ newline-delimited JSON over stdio
fraglight-engine.exe  (headless sidecar built from k0vaclanker/FragLight)
        │ writes cfgs / camera XMLs, spawns
HLAE.exe → CS2.exe + ffmpeg  (recording + post effects/assembly)
```

- Electron main spawns one sidecar process lazily and reuses it (or per run if simpler); only one active recording run at a time.
- Sidecar stdout is reserved for protocol JSON lines. Logs/diagnostics go to stderr. DemoLab maps events to existing `record:update` messages.

## Ownership matrix

| Concern | Owner |
| --- | --- |
| Candidate detection/scoring/review, queue construction, clip timing/preflight | DemoLab |
| DemoLab settings, localization, output folder, library metadata, sharing | DemoLab |
| Pinned HLAE/FFmpeg downloads, install/update checks, path discovery | DemoLab |
| Output file naming, target-MB fit encode, thumbnail, clip library entry | DemoLab |
| Recording job/preset schema + lifecycle | Shared contract (below) |
| HLAE/CS2 launch + lifecycle during recording, demo-path prep for `playdemo` | Sidecar |
| `mirv_cmd`/`mirv_streams`/camera-path config generation, POV targeting/locking | Sidecar |
| Camera/effect implementation, recording, ffmpeg effects/assembly | Sidecar |
| Watch/Practice/scenario/training HLAE sessions | DemoLab `hlae.js` for now; migrate to sidecar later if needed |

## Sidecar protocol v1

Transport: newline-delimited JSON objects (UTF-8), one object per line, over the sidecar's stdin/stdout. Unknown methods return an error. Requests have `id`; responses echo `id`. Async events have no `id`, only `event` + `runId` in `params` (or top-level `runId`).

### Handshake

```json
{"id":1,"method":"hello","params":{}}
{"id":1,"ok":true,"result":{"protocol":1,"engine":"fraglight-sidecar","version":"0.28.0","features":["record","autoStart","pov-target"]}}
```

`capabilities`/`hello` also reports optional feature flags so DemoLab can version the UI (`record`, `autoStart`, `pov-target`, later `presets.camera`, `effects.*`).

### Record start

```json
{"id":2,"method":"record.start","params": { ... RecordingRequest ... }}
```

Response `{ "id":2, "ok":true, "result":{"runId":"..."} }` means accepted; the render runs asynchronously. If validation/startup fails synchronously, return `{ "id":2, "ok":false, "error":{"code":"...","message":"..."} }`.

### Events

Terminal event is exactly one of `record.done`, `record.error`, `record.cancelled`; progress/log/warning events may precede it.

```json
{"event":"record.progress","params":{"runId":"r1","step":"Recording 1/3: Round 7 – 3K","progress":0.42,"clipIndex":0}}
{"event":"record.log","params":{"runId":"r1","message":"POV target: KÁZSÉ (7656..., slot 3)"}}
{"event":"record.warning","params":{"runId":"r1","message":"..."}}
{"event":"record.done","params":{"runId":"r1","clips":[{"jobId":"job-1","clipId":"clip-1","index":0,"file":"/abs/part_00.mp4"}],"warnings":[]}}
{"event":"record.error","params":{"runId":"r1","message":"...","cancelled":false}}
{"event":"record.cancelled","params":{"runId":"r1","message":"render stopped"}}
```

- `clips` is in the flattened request clip order; each entry identifies the request job/clip and the rendered file path. A missing expected output is an error (or reported in `warnings` with `file:null`; DemoLab treats missing files as failed clip).
- `record.cancelled` is emitted when cancel was requested; DemoLab surfaces the existing cancelled state.

### Cancel / shutdown

```json
{"id":3,"method":"record.cancel","params":{"runId":"r1"}}
{"id":4,"method":"shutdown","params":{}}
```

`record.cancel` is best-effort and idempotent; the engine stops CS2/recording and emits a terminal `record.cancelled` (or `record.error` with `cancelled:true`). `shutdown` asks the sidecar to exit; closing stdin also ends the process.

## RecordingRequest schema

```jsonc
{
  "runId": "string",
  "workDir": "/abs/temp/run-dir",        // sidecar writes intermediate/parts here; DemoLab cleans up
  "hlae": { "exe": "/abs/HLAE.exe", "dir": "/abs/hlae", "width": 1920, "height": 1080, "fps": 60 },
  "ffmpeg": { "path": "/abs/ffmpeg.exe" },
  "cs2": { "dir": "/abs/CS2", "csgoDir": "/abs/CS2/game/csgo" },
  "node": { "path": "/optional/node.exe", "parserDir": "/optional/parser-dir" }, // optional helper for fix-demo/HUD scripts
  "options": {
    "autoStart": true,                  // no F10/manual key; recording starts from demo config
    "closeRunningCs2": true,            // close an existing HLAE/CS2 session before render
    "keepRaw": false,                   // preserve raw takes under workDir/raw (or return rawDir)
    "hud": "full",                      // full | killfeed | game | match
    "xray": false,
    "fov": 90,
    "setupCommands": ["cl_drawhud 1", "cl_draw_only_deathnotices 0"]
  },
  "jobs": [
    {
      "id": "job-1",
      "demoPath": "/abs/my demo.dem",
      "demoId": "content-hash",
      "map": "de_mirage",
      "tickrate": 64,
      "player": { "steamid": "7656119...", "name": "Player", "slot": 3, "accountId": 123 },
      "clips": [
        {
          "id": "clip-1",
          "candidateId": "demoId-r7-...",
          "round": 7,
          "startTick": 1000,
          "endTick": 2000,
          "killTicks": [1200],
          "kills": [
            { "tick": 1200, "victim": "Victim", "victimSteamid": "7656...", "weapon": "ak47", "headshot": true }
          ],
          "preset": { "id": "pov-only", "effects": {} }
        }
      ]
    }
  ]
}
```

### Mapping from DemoLab `record:start` jobs

- Each DemoLab job (`{demoPath, demoId, demoDate, map, player, highlight, video?}`) maps to a request job; each `highlight.segments[]` maps to one clip (current views emit one segment). If a job has multiple segments, sidecar renders them as separate clips under the same job/clip grouping and DemoLab concatenates the finished parts in post-processing (no duplicate HLAE path).
- `player.slot` = numeric 1-based controller slot resolved by `playerIdentity.js`; if missing, send `slot: 0` + sanitized/display `name` and the sidecar falls back to `spec_player "<sanitized name>"` without spec lock, matching current fallback behavior.
- `startTick`/`endTick` = clip timing window from `toHighlightView` (`clipTiming.js`); `killTicks` = member kill ticks inside the clip (plus `kills[]` metadata for sidecar-aware effects/metadata).
- `preset.id` defaults to `"pov-only"` with empty effects for parity.
- `workDir` is a fresh run directory (e.g. under app temp or `outputDir/.fraglight-work`); sidecar writes `parts/part_<index>.mp4` and optional raw takes there. DemoLab finalizes files into `outputDir`.
- `options.setupCommands` comes from the existing `settings.commands.setup` string split on `;` (trimmed, non-empty).

## Sidecar engine requirements (fork)

The fork starts from `k0vaclanker/FragLight` at `0.28.0` and is trimmed/adapted:

- Add a headless `sidecar` workspace crate/binary (`fraglight-engine`) depending on `clipforge-core`; no iced/UI/network dependencies in the sidecar path.
- Add a core bridge exposing a headless render entry over the existing `rec::render` engine:
  - accepts the engine job payload constructed from `RecordingRequest`;
  - auto-start mode: skip manual F10 binding and `exec clipforge_run` from the demo-load schedule (`clipforge_arm.cfg`), preserving manual start for the GUI app;
  - POV parity: load `mirv_script_spec_lock.js`, set `spec_mode 2` before `spec_player <slot>` a few ticks before each clip start (with `mirv_script_spec_lock 0` first, then lock the slot); slot range 1..=64 and sanitized-name fallback when `slot == 0`;
  - explicit `ffmpeg`/`hlae`/`cs2`/`csgo` paths; write `ffmpeg/ffmpeg.ini` in the HLAE dir from the supplied ffmpeg path; never call auto-download/update functions;
  - demo-path prep: if the demo is not already under `csgoDir`, hardlink/copy it to `csgoDir/demolab_tmp/<id>.dem` and pass a `playdemo`-relative path;
  - use the existing per-clip separate-file output mode (`parts_dir` → `part_NN.mp4`) so DemoLab gets one deterministic file per requested clip; set `merge:false`;
  - apply `setupCommands` in the startup cfg;
  - map engine events (`Progress`, `Warning`, `Error`, `Done`, `Toast`, etc.) to the sidecar protocol;
  - cancel: call the existing render cancel path, close CS2, emit `record.cancelled`;
  - close a running CS2 before starting when `closeRunningCs2` is true; return a clear error if not allowed.
- Initial option mapping for parity: `width/height/fps` from `settings.hlae`, output video `fps` = `settings.hlae.fps` (with engine blur/slow-mo multipliers disabled until effects are enabled), `hud: "full"`, `hideDemoUi: true`, `xray: options.xray`, `fov: 90`, `stretch: false`, no skinned demo/reshade/pixel/ReShade/music, no auto-updates.
- Fork resources/packaging: sidecar binary; `res/pov` patched HLAE hook only when game-HUD/camera features are used (pin version + SHA-256, and document whether we ship it); parser/fix-demo Node helper optional for parity with FragLight.
- Fork tests (cargo): auto-start cfg, POV targeting ordering/lock/fallback, part naming mapping, request→engine-job mapping, explicit paths/no-network guarantee.

## DemoLab adapter requirements

- `src/lib/recordingEngine.js` (client + request builder):
  - resolve sidecar path (`settings.recordingEnginePath` or env override or packaged `resources/recording-engine/fraglight-engine(.exe)`); spawn with no shell, pipes; line-buffered JSON parser; request/response IDs; event subscription; timeout/error handling; process exit cleanup;
  - expose `hello()`, `recordStart(request)`, `cancel(runId)`, `close()`;
  - `buildRecordingRequest(jobs, ctx)` pure helper covering the schema above and preserving all current job/player/segment/timing fields;
  - tests with a fake Node sidecar fixture over stdio (handshake, progress events, done clip mapping, error, cancel, invalid JSON handling).
- `src/lib/recordingRun.js` (orchestrator used by main):
  - accepts DemoLab jobs + settings/env + emit callback; builds request, spawns/reuses sidecar, forwards progress/log events as `record:update` messages, maps terminal events to resolved clips / `Cancelled` / error;
  - finalizes sidecar part files using existing `ffmpeg.js` (`probe`, `encodeClip`/target-MB fit, `thumbnail`) and existing naming/metadata logic currently in `Recorder.finish` (title/tags/score/round/side/weapons/kills/demoId/steamid/candidateId/date/duration/createdAt/width/height/fps), concatenating multi-segment parts if present, and cleaning up `workDir` (unless `keepRaw`);
  - exposes `cancel()` that forwards to sidecar.
- `src/main.js` `record:start` switches to the new orchestrator and stops using `Recorder`; `record:cancel` forwards cancel. Remove `src/lib/recorder.js`'s HLAE recording path (keep only `demoRef` where still needed for Watch or move it to a shared helper). Update `tests/recorder-target.test.js`/`tests/highlights-recording.test.js` accordingly: target/spec parity now asserted in sidecar tests + request schema tests.
- `src/lib/hlae.js` stays for installation/version/pinned archive and Watch/Practice/training sessions until a later slice migrates those to the sidecar too.
- Packaging: add sidecar binary to `electron-builder` extraResources for Windows (`recording-engine/fraglight-engine.exe` plus required resources) once the fork build/CI produces it; document exact pinned commit/hash and licence notices (`THIRD-PARTY-NOTICES.md`). No sidecar download at runtime.

## Parity checklist (must not regress when switching the queue to the sidecar)

- [ ] Multiple demos in one queue run and multiple players/clips in one demo.
- [ ] Numeric 1-based slot targeting, `spec_mode 2` before `spec_player`, spec lock loaded/locked/unlocked; sanitized-name fallback when no slot; Unicode/emoji names never passed raw to `spec_player`.
- [ ] Per-clip before/after timing from `clipTiming.js` is respected; multiple segments per highlight still combine into one library clip.
- [ ] Progress/log output and cancellation close CS2 and clean temp files; error surfaces to existing `record:update` error state.
- [ ] Clip files land in `outputDir` with existing human-readable naming/deduplication; library entries keep all metadata and kill timestamps.
- [ ] Target-MB / fixed height / fps / bitrate fitting via existing `ffmpeg.encodeClip`; thumbnails generated via `ffmpeg.thumbnail`.
- [ ] `keepRaw`, `settings.hlae.width/height/fps`, `settings.commands.setup` respected.
- [ ] Watch/Practice/scenario/training keep working via existing `hlae.js` during the transition.
- [ ] No hidden network/self-updates in sidecar; pinned HLAE/FFmpeg only.

## Implementation slices

### Slice 1 — Engine fork sidecar foundation (implemented)

Deliverables (in `k0vaclanker/FragLight`):
- `sidecar` workspace member with JSON-lines protocol: `hello`, `record.start`, `record.cancel`, `shutdown`.
- Core headless render bridge + `RecordingRequest`→engine job mapping (`rec/sidecar.rs` or `sidecar/src/...`), explicit paths, no download/update calls.
- Engine changes: auto-start cfg, POV targeting/spec-mode/lock parity, slot 0..=64 + name fallback, setup commands, per-clip parts output, cancel/close handling, event mapping.
- Unit tests for config generation/targeting/auto-start/request mapping; fork README note on sidecar build.
- Acceptance: `hello` works; `record.start` can be planned/validated without CS2; config tests prove auto-start + POV commands; no compile errors on Windows CI/local (we have no local Rust toolchain; rely on fork CI/review).

### Slice 2 — DemoLab adapter + queue handoff (implemented)

Deliverables (in this repo):
- `recordingEngine.js` client + `buildRecordingRequest`, `recordingRun.js` orchestrator + post-finish (naming/fit/thumbnail/metadata), remove `recorder.js` HLAE path and switch `main.js` record queue/cancel.
- Move `demoRef` to shared helper if still needed by Watch; update tests and add fake-sidecar protocol tests; update `THIRD-PARTY-NOTICES.md` (FragLight MIT attribution).
- Acceptance: `pnpm test` covers request mapping/protocol/finalization; no duplicate HLAE recording path remains; existing queue IPC/events and library metadata shape preserved.

### Slice 3 — Direction/effect options in the sidecar (3A implemented, 3B pending)

- Expose FragLight's existing options via preset schema: victim POV replay, HUD modes, slow-mo, kill flash/colour, headshot zoom, key/speed overlay, damage/xray/voice/transition, per-clip output overrides.
- Add the recording director subpage/UX in Highlight studio (localized EN/HU, minimum 1100×680 check) with presets persistable in `camera-presets.json` per `clip-camera-presets.md` (3A added `src/lib/recordingPresets.js`, built-in/custom preset storage, localized keys and request/library metadata; UI + sidecar effect application remain 3B).
- Sidecar resource packaging for patched `res/pov` hook where needed; pin/verify and log in references/packaging docs.
- Tests for preset→request mapping and config generation; golden fixtures for generated HLAE cfg/ffmpeg plans.

### Slice 4 — Camera direction presets (SourceMVM-informed)

- Add parametric presets (victim death orbit/pan/zoom, follow/chase where supported) using pinned HLAE `mirv_campath` / `mirv_cmd` first; evaluate SourceMVM's `mirv_filmmaker follow` command surface only if we decide to ship a custom pinned HLAE hook build.
- Forward-only pass planner for second angles/overlapping takes; store resolved preset/camera plan in request/result and clip metadata.
- Runtime Windows/HLAE validation checklist; fallback to `pov-only` when anchor/camera data unavailable.

### Slice 5 — Consolidate remaining HLAE lifecycle (if worthwhile)

- Migrate Watch/Practice/scenario/training sessions to sidecar (or shared engine module) so only one process owns HLAE/CS2; retire `hlae.js` session driver except install/version helpers.
- Final packaging/CI for sidecar binary (Windows build, pinned SHA, fork revision recorded) and docs/README cleanup.

## Open questions / validation

- Which sidecar packaging strategy: build in fork CI and copy artifact into DemoLab `build/recording-engine` at release time, or vendor source/build in DemoLab CI? (Default: fork CI + pinned artifact/hash; no runtime download.)
- Do we ship a custom HLAE hook build (`res/pov`, maybe later SourceMVM camera features) or stay on upstream pinned HLAE `v2.193.2` for slice 1–3? Default: stay upstream for POV-only/everything not needing `mirv_pov`; decide before game-HUD mode.
- Exact fixed capture fps mapping: FragLight's blur/slow-mo recording multiplier vs DemoLab's fixed fps; parity slice disables multiplier until post effects are enabled.
- How to treat `keepRaw` and raw-take metadata in library/DaVinci manifest.
- `fix-demo.cjs`/HUD Node helper packaging: sidecar parity sets `fixDemo:false` so it never modifies original demos or requires Node; HUD/keys/fix-demo features need the helper packaged when exposed.
