# Recording engine handoff (FragLight fork sidecar)

Status: **slices 1, 2, 3A, 3B, 4A, 4B, 5 and 6 sidecar packaging/CI + explicit asset status/update UI/IPC + patched `res/pov` hook packaging + optional recording helper (Node/parser/hud.cjs) packaging implemented (2026-12-24/25); pinned fork main `8de9990` (same sidecar source as `2eea2c4`; main adds exported contract/checks/release workflow scaffold) includes Slice 4C, the strict-curated explicit-target sidecar asset manager, the 2026-12-24 audit fixes (H1/M1–M5/L1–L11), Linux-testable pure sidecar/hud tests, Slice 5 look effects (`effects.v2`: `potato`/`motionBlur`/`viewmodelFov`) and Slice 6 (`camera.v2`: bounded `camera.phases` + per-insert `speed`; `hud.none`: `hud:"none"` clean plate); 4D Windows/HLAE runtime validation pending (checklist: [`windows-runtime-validation.md`](windows-runtime-validation.md)). Slice 5 follow-up Phase A (single-owner CS2 lifecycle guard + shared `hlaeSession.js` session seam) implemented; Watch/Practice/training/scenario stay on DemoLab's `hlaeSession.js` as-is and the former Phase B sidecar `session.*` migration is dropped/out of scope.** See ADR-0020. This document is the contract between Electron (`demo_lab`) and the headless sidecar in the `k0vaclanker/FragLight` fork.

Implemented in the fork (`k0vaclanker/FragLight` main; current pin `8de9990`): `38e333a` (sidecar crate + core bridge), `5de6bdd` (parity follow-up: `fixDemo:false`, per-demo spec-lock load, POV lock re-issue), `19da4b1` (Slice 3B per-clip preset effects/whitelist/warnings), `db9b2f3`/`461323c`/`108215a`/`48d8fb7` (Slice 4B camera parser/planner, `mirv_campath` insert mapping, core FOV restore/`rec_mult`, Slice 4C forward-only pass planner) and `b6aedf4`/`1252634` (Slice 5 explicit asset management protocol/updater + merge of Slice 4C), plus `ca9544f`..`727a0b1` (audit fixes: camera `gameTimeOffset`/fail-soft/coverage, asset busy/partial-failure handling, voice masks, `keepRaw`, POV hash check, tickrate/progress/shutdown/stdio hardening, `post-zoom` removal) and `89134c2` (Linux CI helper/hud tests + core-independent pure sidecar lib) and `376b16c` (explicit vetted target contract for `assets.check`/`assets.update`: local-only target comparison, official allowlist/size/SHA/layout validation, no upstream-latest lookup, `assets/PINS.json` reduced to engine metadata) and `ff313ee` (Slice 5 per-clip `potato`/`motionBlur`/`viewmodelFov` effects + `effects.v2` feature) and `2eea2c4` (Slice 6 bounded `camera.phases`/per-insert playback `speed` + `camera.v2`/`hud.none` clean-plate HUD). Implemented in DemoLab: `7b85545` (client/orchestrator/queue handoff), `8f16b29` (preset model + request plumbing), `3fd1401` (recording director UI/IPC), `23f40be` (request-metadata enrichment: victim slots, roster, hits, shot ticks, round tail metadata), `74277a1`/`51f9e82` (Slice 4A camera presets, director camera editor, anchor extraction, camera metadata), `c659476` (Slice 5 look effects integration: preset version 3, `effects.v2` gating, editor/summaries/locales, tests), Slice 5 packaging/CI + explicit asset status/update UI/IPC and the Slice 6 integration on branch `slice6/demolab-integration` (preset version 4, `camera.v2`/`hud.none` gating, clean-plate built-in, bounded phases editor, metadata preservation, tests) pinned to fork main `8de9990bfd3c14c33771028feb99509e2a8f7e96` (sidecar source equivalent to `2eea2c437e2505f1970d7e1ebb5aaddc2cf9f0e0` plus contract/release scaffold; see [Sidecar packaging and CI](#sidecar-packaging-and-ci-slice-5-implemented) and [Slice 6 camera phases, per-insert speed and clean-plate HUD](#slice-6-camera-phases-per-insert-speed-and-clean-plate-hud-camerav2hudnone-implemented-2026-12-25)).

## Goals

- One place implements highlight recording: HLAE/CS2 launch, demo playback/seeking, `mirv_cmd`/`mirv_streams` config generation, POV targeting, camera paths, recording, and ffmpeg effects/assembly.
- DemoLab's existing queue/handoff keeps all capabilities it has today (parity checklist below) and gains richer recording/direction options from the fork.
- Clean boundary: DemoLab sends declarative recording jobs/presets and receives progress/events + rendered clip files; it never sends raw HLAE console scripts from the renderer.
- Sidecar has no hidden network/self-update behaviour during recording and uses only paths/assets supplied by DemoLab for `record.start`; only explicit `assets.check`/`assets.update` requests may contact official upstream sources.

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
| Explicit asset local check + verified update mechanics (supplied vetted target; official upstream allowlist; SHA-256/size/layout verified; atomic managed install) | FragLight sidecar (`assets.status` / `assets.check` / `assets.update`) |
| Single vetted asset manifest (`vendor/recording-assets/PIN.json`), target selection, status/update UI/one-click components flow & managed path resolution | DemoLab |
| Output file naming, target-MB fit encode, thumbnail, clip library entry | DemoLab |
| Recording job/preset schema + lifecycle | Shared contract (below) |
| HLAE/CS2 launch + lifecycle during recording, demo-path prep for `playdemo` | Sidecar |
| `mirv_cmd`/`mirv_streams`/camera-path config generation, POV targeting/locking | Sidecar |
| Camera/effect implementation, recording, ffmpeg effects/assembly | Sidecar |
| Watch/Practice/scenario/training HLAE sessions | DemoLab `src/lib/hlaeSession.js` (`HlaeSession` + `Cs2SessionManager`) behind the single-owner guard `src/lib/cs2Ownership.js`; former sidecar `session.*` migration is dropped/out of scope |

## Sidecar protocol v1

Transport: newline-delimited JSON objects (UTF-8), one object per line, over the sidecar's stdin/stdout. Unknown methods return an error. Requests have `id`; responses echo `id`. Async events have no `id`, only `event` + `runId` in `params` (or top-level `runId`).

### Handshake

```json
{"id":1,"method":"hello","params":{}}
{"id":1,"ok":true,"result":{"protocol":1,"engine":"fraglight-sidecar","version":"0.28.0","features":["record","autoStart","pov-target","assets","effects.v2","camera.v2","hud.none"]}}
```

`capabilities`/`hello` also reports optional feature flags so DemoLab can version the UI (`record`, `autoStart`, `pov-target`, `assets`, `effects.v2`, `camera.v2`, `hud.none`). Protocol stays `1`; `effects.v2` gates `potato`/`motionBlur`/`viewmodelFov`; `camera.v2` gates explicit `camera.phases` and non-default per-insert playback `speed`; `hud.none` gates `hud:"none"` clean-plate mode (per-clip `preset.effects.hud` or job-wide `options.hud`). DemoLab checks features after `hello` and fails early with coded/localized errors (`EFFECTS_V2_UNSUPPORTED`, `CAMERA_V2_UNSUPPORTED`, `HUD_NONE_UNSUPPORTED`) when active fields target a sidecar lacking the required feature, without sending `record.start`; requests using only old/default/off fields stay compatible.

### Explicit recording assets (Slice 5, model A)

DemoLab is the single vetting/approval authority: `vendor/recording-assets/PIN.json` pins HLAE/FFmpeg exactly, and DemoLab passes the relevant vetted `target`/`targets` with each explicit sidecar request. The sidecar owns only the verified download/install mechanics because it owns recording; it has no floating upstream pin and never queries upstream latest. Sidecar default managed root is `%LOCALAPPDATA%/clipforge`; DemoLab passes `assetsDir: app.getPath('userData')` so managed folders align with `<userData>/hlae` and `<userData>/ffmpeg`. Checks/updates are explicit user actions (no background asset downloads; `assets.check` is local-only).

```json
{"id":3,"method":"assets.status","params":{"assetsDir":"/userData","hlaeDir":"/userData/hlae","ffmpegPath":"/userData/ffmpeg/bin/ffmpeg.exe"}}
{"id":3,"ok":true,"result":{"assetsDir":"/userData","hlae":{"dir":"/userData/hlae","path":"/userData/hlae/HLAE.exe","installed":true,"version":"v2.193.2","source":"managed","usable":true},"ffmpeg":{"path":"/userData/ffmpeg/bin/ffmpeg.exe","installed":true,"version":"N-130505-g065ec55e1d","source":"managed","usable":true},"pov":{"available":true,"path":".../resources/recording-engine/pov/AfxHookSource2.dll"}}}
```

- `assets.status` params `{ assetsDir?, hlaeDir?, ffmpegPath? }` is local-only (no network). The result is `{ assetsDir, hlae: { dir, path, installed, version, source, usable }, ffmpeg: { path, installed, version, source, usable }, pov: { available, path } }`. Managed layout is `<assetsDir>/hlae` (`HLAE.exe`, `x64/AfxHookSource2.dll`, `clipforge_version.txt`, optional `ffmpeg/`) and `<assetsDir>/ffmpeg` (FFmpeg-Builds layout `bin/ffmpeg.exe` + DLLs + `LICENSE.txt`, plus `clipforge_version.txt`; legacy flattened `<root>/ffmpeg/ffmpeg.exe` is still detected). `source` is `managed`/`custom`/`unknown`; `installed` means the executable exists, `usable` means its required files (HLAE hook/FFmpeg executable) are present. `pov` is the patched hook next to the sidecar executable (`pov/AfxHookSource2.dll`) or dev `res/pov`; its SHA-256 `3f4bbbef...` is pinned in FragLight `assets/PINS.json` and never downloaded.
- `assets.check` params `{ asset?: "hlae"|"ffmpeg"|"all", target?, targets?, assetsDir?, hlaeDir?, ffmpegPath? }` (renderer IPC to DemoLab only accepts `asset`; paths/targets are main-resolved) compares the installed copy with the supplied vetted target **locally** (no network, no GitHub/upstream-latest query) and returns per-requested-key `{ current, latest, updateAvailable, url, sha256, size, verifiedBy: "vetted_target", error? }` (`all` has both, a single asset has only that key). `target` carries one asset's target (`version`, official HTTPS `url`, `size`, `sha256`, `platform`, layout `files`/`executable`/`archive`/`root` as needed); `targets` is `{ hlae?, ffmpeg? }` with both required for `"all"`. Missing/malformed/non-official targets fail as `invalid_request`.
- `assets.update` params `{ asset?: "hlae"|"ffmpeg"|"all", target?, targets?, assetsDir?, hlaeDir?, ffmpegPath?, force? }` performs an explicit verified update. It **writes only under the managed root** (`<assetsDir>/hlae`, `<assetsDir>/ffmpeg`); `hlaeDir`/`ffmpegPath` are inspection overrides carried into the returned status and never overwritten. The target URL must start with the official `advancedfx/advancedfx` or `FFmpeg-Builds/FFmpeg-Builds` release-download prefix; version/URL must be non-placeholder, size positive, SHA-256 64 non-zero hex, platform matching the host, layout paths safe relative and required layout files present (`HLAE.exe` + `x64/AfxHookSource2.dll`; FFmpeg executable from `assets/PINS.json` layout + `LICENSE.txt` + target files). It downloads only that exact URL to a temp sibling, verifies size/SHA-256 before extract, validates extracted files/executable/version metadata (`clipforge_version.txt`, HLAE changelog version), atomically swaps dirs preserving HLAE `ffmpeg/bin` + `ffmpeg.ini`, and emits `assets.log` / `assets.progress` before responding; success returns flattened `{ assetsDir, hlae, ffmpeg, pov, updated: [...], skipped: [...], failed?: [{asset,error}], managed: {...} }`; errors use `asset_update_failed`/`invalid_request`/`busy`.
- Sidecar `assets/PINS.json` (schema 2) keeps only engine-owned metadata: patched `pov.sha256` and required layout/file validation expectations (`layout.hlae.requiredFiles`, `layout.ffmpeg.{requiredFiles,executables}`). It contains no HLAE/FFmpeg release version/URL pins; the patched `res/pov` hook is never downloaded from third parties (packaged with the sidecar). No upstream latest lookup/automatic latest download exists in the sidecar asset path.
- DemoLab adapter: `RecordingEngineClient` exposes `assetsStatus`/`assetsCheck`/`assetsUpdate` and routes `assets.progress`/`assets.log` to asset listeners/log, never record listeners. `src/lib/recordingAssets.js` spawns a short-lived sidecar per operation via `resolveEnginePathInfo` (clear errors `SIDECAR_MISSING`/`ASSETS_UNSUPPORTED`). `src/lib/recordingAssetPins.js` is the pure manifest loader/validator/target mapper; `src/lib/recordingAssetBridge.js` wires IPC/events, resolves manifest `target`/`targets` main-side, and legacy `hlae:check`/`hlae:update` delegate to the sidecar only (no bundled archive fallback/download).
- DemoLab IPC/preload: `assets:status`, `assets:check`, `assets:update`, event `assets:update` (`api.assetsStatus`, `api.assetsCheck`, `api.assetsUpdate`, `api.onAssetsUpdate`); legacy `hlae:check`, `hlae:update` (`api.hlaeCheck`, `api.hlaeUpdate`) delegate to the sidecar chain (the unreachable `hlae:update-available`/`onHlaeUpdate` surface was removed). Renderer params are whitelisted at the IPC/bridge boundary to `{ asset, force }` only; `assetsDir`/`hlaeDir`/`ffmpegPath`/targets are always resolved main-side and renderer-supplied path/target fields are ignored. Updates are refused while a recording is active or CS2 is running; after an update DemoLab re-resolves `ffmpeg`/`hlae` paths, refreshes status/encoder and emits the new status. `hlae:check`/`hlae:update` expose sidecar `verifiedBy`/`error`/`size` fields alongside the legacy compatibility fields.
- Path resolution: managed `<userData>/hlae` and `<userData>/ffmpeg/bin/ffmpeg(.exe)` are primary (legacy flattened managed `<userData>/ffmpeg/ffmpeg.exe` remains a detection/resolution fallback for FFmpeg; dev `tools/hlae`/`build/hlae` and dev `build/ffmpeg`/PATH fallbacks only when managed is absent); no packaged `resources/hlae`/`resources/ffmpeg` fallback. Saved legacy `settings.hlae.path`/`settings.ffmpegPath` are ignored (warned via `env.assetOverrideWarning`); explicit developer overrides are env-only (`DEMOLAB_HLAE_DIR`, `DEMOLAB_FFMPEG_PATH`) and warned. Resolved paths are passed to sidecar recording requests and used for finalization/thumbnails; after a managed update the next run uses them immediately. No bundled `clipforge_version.txt` staging exists; the sidecar writes it when installing/updating managed FFmpeg/HLAE.
- Settings → Recording/Output UI (EN/HU in `src/locales/en-hu.json` `recordingAssets` group, `src/renderer/recording-assets.js`): HLAE and FFmpeg status (installed/version/path/source/usable), pinned target versions (`env.assetPins`), explicit local Check and per-asset Install/Update buttons, combined **Install / update recording components** action for missing/outdated HLAE/FFmpeg, per-asset/combined progress/log/partial-failure/error states, override warning, and patched `res/pov` hook availability/path/warning status; no normal-user HLAE/FFmpeg Browse or path override controls. Sidecar `"all"` partial results (`failed:[{asset,error}]`) surface failure feedback instead of a false success toast, and `busy` errors are surfaced. Known sidecar asset step enums (`check`/`download`/`verify`/`extract`/`verify_executable`/`install`/`complete`/`error`) map to localized `recordingAssets.step_*` keys (unknown steps keep the raw fallback); known log lines (`updating asset(s): …`, `update failed: …`) are localized and other sidecar log text is labeled as raw. Recording preflight `HLAE_MISSING`/`FFMPEG_MISSING` errors point to the one-click combined install flow; the modal install button calls pinned `assets.update` and retries.
- Curated manifest: `vendor/recording-assets/PIN.json` (schema 1) + licenses/README is the single DemoLab source of truth for HLAE/FFmpeg pins; `src/lib/recordingAssetPins.js` validates schema/official host prefixes/hashes/sizes/layout/placeholders and maps to sidecar targets. Duplicate pins (`vendor/ffmpeg`, `vendor/hlae`, `src/lib/hlae.js` download code) were retired.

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
{"event":"record.done","params":{"runId":"r1","clips":[{"jobId":"job-1","clipId":"clip-1","index":0,"file":"/abs/part_00.mp4","camera":{"mode":"orbit","anchorTick":1200,"target":"victim","takeMode":"insert","fallback":false,"geometryUsed":false,"planHash":"...","warnings":[]}}],"warnings":[]}}
{"event":"record.error","params":{"runId":"r1","message":"...","cancelled":false}}
{"event":"record.cancelled","params":{"runId":"r1","message":"render stopped"}}
```

- `clips` is in the flattened request clip order; each entry identifies the request job/clip and the rendered file path. DemoLab treats a missing/unusable output (`file` missing/null or file absent on disk) as a failed clip: other valid clips are still finalized/reported, failed clips are reported distinctly in the log and `run.failures`, and the work directory (parts/raw) is preserved for partial/finalization failures (explicit `discard()` cleans it; full success or full cancel/error cleanup retains existing behavior).
- Each `clips[]` entry may carry optional `camera` metadata returned by the sidecar camera planner (Slice 4B/6): mode, resolved anchor tick, target, window, fov, distance, height, orbit/pan, easing, speed, take mode, fallback, geometry used, plan hash and warnings. For explicit `camera.phases` the metadata additionally includes a `phases[]` array (per-phase metadata in request order with per-phase `planHash`/`warnings`) and a combined deterministic top-level `planHash`; warnings/fallbacks are preserved in `cameraPlan`. DemoLab tolerates `camera` being absent (effects-only/POV-only requests and older sidecar results) and never fails finalization because it is missing. `geometryUsed` only records that the optional cached mesh path was readable/probed; the pinned sidecar does not yet perform mesh collision/occlusion filtering.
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
    "keepRaw": false,                   // mapped to sidecar job.keepRaw; raw takes in workDir/raw/take_NN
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
      "roster": [ // optional, for per-clip voice team/enemy masks
        { "steamid": "7656...", "accountId": 123, "slot": 3, "team": 2 }
      ],
      "clips": [
        {
          "id": "clip-1",
          "candidateId": "demoId-r7-...",
          "round": 7,
          "startTick": 1000,
          "endTick": 2000,
          "killTicks": [1200],
          "kills": [
            { "tick": 1200, "victim": "Victim", "victimSteamid": "7656...", "victimSlot": 7, "weapon": "ak47", "headshot": true }
          ],
          "hits": [ { "tick": 1190, "dmg": 42, "head": false } ], // optional, damage numbers
          "shotTicks": [1180, 1190], // optional, editFx shot shake (absolute ticks)
          "endsRound": true, // optional round-tail metadata, see below
          "respawn": 2500,
          "nextStart": 3460,
          "tailSecs": 4, // optional; DemoLab omits it and uses the sidecar default
          "preset": { "id": "pov-only", "effects": {} } // or { id, effects, camera? }; optional cameraAnchors documented below
        }
      ]
    }
  ]
}
```

### Mapping from DemoLab `record:start` jobs

- Each DemoLab job (`{demoPath, demoId, demoDate, map, player, highlight, video?}`) maps to a request job; each `highlight.segments[]` maps to one clip (current views emit one segment). If a job has multiple segments, sidecar renders them as separate clips under the same job/clip grouping and DemoLab concatenates the finished parts in post-processing (no duplicate HLAE path).
- `player.slot` = numeric 1-based controller slot resolved by `playerIdentity.js`; if missing, send `slot: 0` + sanitized/display `name` and the sidecar falls back to `spec_player "<sanitized name>"` without spec lock, matching current fallback behavior.
- `startTick`/`endTick` = clip timing window from `toHighlightView` (`clipTiming.js`); `killTicks` = member kill ticks inside the clip (plus `kills[]` metadata for sidecar-aware effects/metadata). `tickrate` must be omitted or `64`; the pinned sidecar rejects other tickrates as `invalid_request` (all bundled HUD/camera/core timing assumes 64-tick demos).
- `preset.id` defaults to `"pov-only"` with empty effects for parity; normalized presets are schema `version: 4` and `clip.preset.effects` carries `potato`/`motionBlur`/`viewmodelFov`/`hud:"none"` when requested. When the resolved preset has a sanitized `camera` bag (Slice 4A) or bounded `camera.phases`/`speed` (Slice 6) the clip carries `preset.camera`; POV-only/effects-only requests keep the exact `{ id, effects }` shape with no `camera` or `cameraAnchors` keys, and legacy single-phase camera requests keep the same top-level camera bag shape with no `phases` key. `post-zoom` is removed from the DemoLab camera whitelist/editor/docs and deferred (not implemented); a preset with that mode normalizes to POV-only/no camera. The pinned sidecar (`8de9990`, same source as `2eea2c4`) also does not accept it (unknown mode => POV-only).
- **Raw takes / `keepRaw` semantics (pinned sidecar `8de9990`, source equivalent to `2eea2c4`):** the sidecar maps `options.keepRaw` to `job.keepRaw`; core preserves raw takes deterministically under `workDir/raw/take_NN` (independent of the old free-space `.clipforge_last` cache heuristic), and a fresh `keepRaw` run clears `workDir/raw`. On a successful run DemoLab moves `workDir/raw` into `outputDir/_raw/<runId>` when `keepRaw` is enabled, then removes the run directory; on partial/finalization failure the whole `workDir` (parts/raw) is left in place for inspection/retry unless `discard()` is called.
- `workDir` is a fresh run directory (e.g. under app temp or `outputDir/.fraglight-work`); sidecar writes `parts/part_<index>.mp4` and optional raw takes there. DemoLab finalizes files into `outputDir`. On partial missing output or finalization failure the work directory is preserved (not deleted); on full success it is cleaned unless `keepRaw` is set, and on full cancel/error it keeps the prior cleanup behavior.
- `options.setupCommands` comes from the existing `settings.commands.setup` string split on `;` (trimmed, non-empty).

### Optional request metadata derived from demo facts (`src/lib/recordingMetadata.js`)

`main.js` `record:start` calls the pure `buildRecordingJob` helper (`src/lib/recordingJob.js`) with the cached `core` (`parseDemo`) and cached `events` (`store.readEvents(store.idOf(demoPath))`; no demo is re-parsed). It attaches `job.recordingMetadata`; `buildRecordingRequest` maps/sanitizes it and tolerates missing or malformed metadata. When no metadata is supplied the request keeps the original default `pov-only` shape (only required fields), and the sidecar ignores optional fields that are absent.

- **Kill identity:** `toHighlightView` now also carries `victimSteamid`/`attackerSteamid` on each kill (display-name `victim`, `weapon`, `headshot`, `flags` stay unchanged). `recordingMetadata.js` resolves each victim's 1-based slot with `resolvePlayerIdentity(core, { steamid: victimSteamid, name: victim }, highlight.round)`; `kills[].victimSlot` is sent only when valid `1..64`, while `victimSteamid` and the display-name fallback remain. This makes `camVictim` use real victim slots instead of fragile sanitized display names.
- **Roster / voice:** `job.roster[]` comes from the highlight round's `core.rounds[].roster`: `{ steamid, accountId (numeric), slot (resolved for that round), team }` for entries with a valid slot/team. DemoLab `T`/`CT` map to CS2 `team_num` values `2`/`3`. This supplies `voice: "team"|"enemy"` masks; `none`/`all` need no roster.
- **Damage numbers:** `clip.hits[]` is derived from `events.damage` where `attacker` is the highlighted player, the victim is not the attacker, and the tick is inside `[startTick, endTick]`. Rows with the same tick+victim are merged, `dmg` is clamped to `1..100`, and `head` is `hitgroup === 'head'`. If cached events are unavailable it is omitted and the sidecar warns for `damage`.
- **Shot shake:** `clip.shotTicks[]` is derived from `events.shots` tuples `[tick, round, steamid, ...]` filtered to the highlighted player and clip window, sorted and unique, as absolute demo ticks (the sidecar filters to the clip window again).
- **Round tail (`voiceTail`) metadata:** `endsRound` is true when the clip end reaches the round end (`endTick >= round.endTick`); `respawn` is the next round's `round_start` tick (`round.nextStartTick` / next round `startTick`), matching FragLight's `respawn` semantics; `nextStart` is the next round's `freezeEndTick` (the sidecar clamps the tail to stop before the next round goes live). `respawn` is sent only when a next-round start tick exists (`round.nextStartTick` or the next round's `startTick`), and `nextStart` only when the next round's `freezeEndTick` is present; on the last round or missing round/next-round facts they are omitted, never invented, so the sidecar warns and skips the reaction tail. DemoLab does not send `tailSecs` (sidecar default 4 s, clamped 1–12).
- **Account/team numeric types:** the sidecar expects numeric JSON integers for `player.accountId`/`roster[].accountId` and `roster[].team`; DemoLab converts its decimal identity strings to integers and omits invalid values. (A string `accountId` would fail sidecar deserialization.)
- **Node helper:** DemoLab stages and packages the optional helper (`resources/recording-helper/`: pinned official Node.js `22.12.0` `node.exe`, FragLight `scripts/hud.cjs`, vendored demoparser2 behind an `@laihoe/demoparser2` shim, licenses, `manifest.json`). Electron-as-Node was evaluated on 2026-12-25 and rejected on runtime metrics (higher CPU/RSS/startup for identical output; disk size out of scope), so the pinned Node runtime stays ([`runtime-performance.md`](runtime-performance.md)). `src/lib/recordingHelper.js` resolves it locally (explicit `settings.recordingHelperPath`/`DEMOLAB_RECORDING_HELPER_DIR`, packaged `resources/recording-helper`, dev `build/recording-helper`; no downloads/PATH probing), and `main.js` `record:start` passes `{ path, parserDir }` via request `node` when present or logs `recording helper not found; hud:"match"/keys will warn and fall back`. POV recordings never require the helper and `fixDemo:false` behaviour is unchanged. Missing/invalid helper still warns/falls back in the sidecar; `hud: "game"` uses the patched `res/pov` hook packaged under `resources/recording-engine/pov/` next to the sidecar and otherwise warns/falls back to `full`.

### Camera preset fields and optional `clip.cameraAnchors` (Slice 4A)

`preset.camera` is a sanitized, whitelisted bag (never raw XML or console commands); bounded numbers are clamped, enums lowercased and unknown keys stripped. A camera bag without a valid `mode` is dropped (POV-only). Fields: `mode` (`orbit|pan|zoom|static|chase`; `post-zoom` was deferred/removed), `anchor` (`last-kill|victim-death|target-death|clip-end|round-end|respawn`), `target` (`victim|killer|pov-player|world`), `startDelaySec` 0..1, `durationSec` 0.4..3.0, `distance` 40..250, `height` 0..150, `orbitDeg` -180..180, `yawOffsetDeg` -90..90, `panDeg` 30..180, `fovStart`/`fovEnd` 40..110, `easing` (`linear|ease-in|ease-out|ease-in-out`), `speed` 0.25..1 (default `0.4`, now honored per insert in core playback), `pushIn` 0.7..1. Slice 6 adds optional `camera.phases`: a non-empty array of 1..=3 independent phase bags (same fields/defaults/bounds, no inheritance; entries at raw index >= 3 ignored with sidecar warning; invalid/non-object phases skipped with warnings; if no phase is valid the valid top-level single camera bag is used with a warning, else POV fallback); omitted `phases` keeps the legacy single-phase shape. Built-in camera presets are `death-orbit`, `death-pan`, `kill-zoom`, `static-angle` and `killer-chase`; `pov-only` and the effects-only built-ins have no `camera`; `clean-plate` is the effects-only `hud:"none"` built-in. Custom presets in `<userData>/camera-presets.json` round-trip the sanitized `camera`/`phases`.

At `record:start`, DemoLab resolves presets (`recordingJob.js` / `main.js`), extracts optional anchors for camera presets (all remaining camera modes and any valid multi-phase bag need world/player samples; removed `post-zoom` normalizes away), and `recordingEngine.js` attaches them as `clip.cameraAnchors`. For multi-phase presets anchor extraction unions sample windows and roles across phases (primary phase still provides the deterministic `anchor` metadata), while sidecar phase planning maps each accepted phase to its own `clip.inserts` item. POV-only/effects-only requests are byte-shape identical to the previous request (no `preset.camera`, no `clip.cameraAnchors`). `target-death` resolves the target identity per role (`victim`/`killer`/`pov-player`; `world` has no single target and stays absent) and looks up that player's death in clip kills or matching round core kills inside the clip segment; deaths outside the clip window are ignored. `clip-end`/`round-end`/`respawn` use their actual window anchor tick even when a kill exists as context (`anchor.killTick` stays the selected kill tick per schema).

Exact `clip.cameraAnchors` request schema expected by the sidecar:

```jsonc
{
  "version": 1,
  "anchor": {
    "killTick": 1200,                 // selected kill tick (or resolved anchor tick if no kill)
    "attackerSteamid": "7656...",     // '' when unavailable
    "victimSteamid": "7656...",       // '' when unavailable
    "attackerSlot": 3,                // 0 when unresolved
    "victimSlot": 7,                  // 0 when unresolved
    "killIndex": 0                    // clip-local kill index, -1 when no kill
  },
  "round": { "startTick": 640, "freezeEndTick": 1280, "endTick": 2600, "nextStartTick": 3000 },
  "gameTimeOffset": 0.125,            // optional; omitted if game_time is unavailable
  "stepTicks": 2,
  "players": [
    {
      "steamid": "7656...",
      "slot": 3,
      "role": "pov",                  // pov | victim | killer (only required roles)
      "samples": [[1200, 123.4, -56.7, 64, 90.1, -2.5, 1, 0]] // [tick, x, y, z, yaw, pitch, alive, duck]
    }
  ],
  "geometryPath": "/abs/userData/geometry/de_mirage.mesh" // optional cached awpy AWMH mesh only
}
```

- Extraction is parser-backed through the existing `parserAdapter.parseTicks` seam using `X`, `Y`, `Z`, `pitch`, `yaw`, `is_alive`, `duck_amount` and optional `game_time`; it takes a 2-tick cadence around the anchor window with an explicit exact kill/anchor-tick sample. Samples are normalized/rounded, `alive` is numeric `0|1`, `duck` is `0..1`, and `yaw` precedes `pitch` in the tuple.
- Slots and roles resolve via `playerIdentity.js` (`resolvePlayerIdentity`); only the roles needed by the selected mode/target/anchor are included (`pov` plus target/anchor roles such as `victim`/`killer`).
- `geometryPath` is emitted only when `<userData>/geometry/<map>.mesh` already exists (plain existence check); recording never calls `ensureGeometry` and never downloads geometry. The pinned sidecar probes path readability only (no collision/occlusion filtering yet; unreadable paths warn and continue without collision checks).
- `gameTimeOffset` is derived as `game_time(anchorTick) - anchorTick / tickrate` when the parser exposes a finite `game_time`; if the property is missing/unsupported the parser is retried without `game_time` and the field is omitted. The pinned sidecar requires `gameTimeOffset` for a usable camera plan: absent/null fails soft to POV (`used:false`, `fallback:true`, `take:"pov"`, no insert) with an explicit `record.warning` mentioning `gameTimeOffset` instead of assuming `0.0`. Local 12-demo contract validation (2026-12-26) confirms `game_time` is present on all 12 demos and linear with `tick/64` plus a constant per-demo offset (source: `net_tick as f32 / 64.0`), so `gameTimeOffset` is well-defined; sidecar/HLAE campath timing still needs Windows runtime validation (ADR-0017).
- Extraction failures, missing files, missing anchors (e.g. kill anchor without a kill, last-round `respawn`) or malformed parser rows leave `clip.cameraAnchors` absent without failing recording; the sidecar is expected to fall back to POV with a warning. `killIndex` is the index in the request clip's `kills[]`.

`finalizeJob` persists the resolved `preset.camera` as `presetCamera` (or `null`) and the sidecar-returned `clips[].camera` as `cameraPlan` (or `null`) in clip-library metadata alongside `presetId`/`presetVersion`/`presetEffects`; for multi-phase presets `presetCamera.phases` and `cameraPlan.phases`/combined `planHash`/warnings are preserved verbatim, and `presetVersion` is `4`. Missing sidecar camera metadata is tolerated and does not fail finalization.

## Recording director ↔ sidecar compatibility (Slice 3B audit)

The full chain works end-to-end: Recording director UI selection -> Highlight studio queue item (`presetId`) -> `main.js` `record:start` (job `preset`) -> `recordingPresets.js` `resolveJobPreset` (built-in or `<userData>/camera-presets.json` custom) -> per-clip `preset: { id, effects, camera? }` -> sidecar `preset.rs`/`camera.rs` whitelist -> `Clip.fx` / `Clip.clean` / `clip.cine` / `clip.tail` / `clip.voice` / `clip.inserts`. Queue selections survive re-render/order by `queueKey`; missing/invalid custom presets resolve to `pov-only`; custom preset storage uses the same `app.getPath('userData')` directory for catalog IPC and recording (`paths.presetDir`). `tests/recording-sidecar-contract.test.js` locks the DemoLab `EFFECT_FIELDS` keys/types/enums/ranges (including `potato`/`motionBlur`/`viewmodelFov`/`hud:'none'`) and camera whitelist/phases/speed against the pinned sidecar `8de9990` contract (source equivalent to `2eea2c4`) (`post-zoom` removed/deferred on both sides), and `tests/recording-director.test.js` keeps the renderer fallback whitelist in sync. `tests/recording-camera-anchors.test.js` covers anchor extraction/request metadata including the target-death identity/role matrix, core-kill death lookup and multi-phase unions. The sidecar camera parser/planner (4B), pass planner (4C), audit fixes, Slice 5 look effects and Slice 6 camera phases/speed/clean HUD are implemented in the pinned fork commit `8de9990` (source equivalent to `2eea2c4`); tickrate is limited to `64`/omitted (other values return `invalid_request`), `record.progress` includes `step`/`clipIndex`, and `shutdown` during a run emits a terminal `record.cancelled`. Preset schema `PRESET_VERSION` is `4`; old stored v1/v2/v3 presets normalize to v4 with missing Slice 5/6 fields absent/defaulted and no migration layer. 4D Windows/HLAE runtime validation remains pending.

| Effect / preset | Sidecar mapping | DemoLab request support / remaining prerequisite |
| --- | --- | --- |
| `slowmo` | `clip.fx.slowmo` (3x capture + post slow-mo around `killTicks`) | Ready (uses `killTicks`). |
| `damage` | `clip.fx.damage` + `clip.hits` drawtext | Ready: real per-clip hits from `events.damage`; warns and renders empty overlay if events were unavailable. |
| `xray` | `clip.fx.xray` | Ready. |
| `hud`: `full` / `killfeed` | `clip.fx.hud` (`cl_draw_only_deathnotices`) | Ready. |
| `hud: none` (clean plate) | `clip.fx.hud`/`clip.clean` (`cl_drawhud 0` clean plate; skips HUD frames; clean state preserved across camera-insert restore cfgs; `keys` still works via helper when requested; job-wide `options.hud:"none"` accepted with per-clip override) | Ready statically (Slice 6, `hud.none`); no helper/hook required for a plain clean plate, HUD restored for following clips; Windows runtime HUD/keys/restore validation pending. |
| `hud: match` | `clip.fx.hud` + `scripts/hud.cjs` frames | Ready statically: recording helper (pinned Node.js + `scripts/hud.cjs` + demoparser2) staged into `resources/recording-helper/` and resolved by `recordingHelper.js`; missing/mismatched helper still warns and falls back to `full` HUD. Windows runtime validation pending; `hud.cjs` assumes 64-tick demos and a 1:55 round timer. |
| `hud: game` | `clip.fx.hud` + patched `mirv_pov` hook | Ready statically: pinned patched `res/pov` hook is staged into `resources/recording-engine/pov/` and verified in the staging manifest; degrades with warning to `full` HUD if the hook is missing/mismatched (Windows runtime validation pending). |
| `keys` | `clip.fx.keys` + `scripts/hud.cjs` frames | Same recording helper as `hud: match`; otherwise warns and disables keys. |
| `camVictim` | `clip.cine` from `clip.kills[]` | Ready: `victimSlot` preferred (resolved per round); display-name fallback remains for missing/unknown victims (sidecar warns). |
| `replayMark` | `clip.fx.replayMark` overlay on replay segment | Ready when `camVictim` produced a replay; no effect alone. |
| `replayVoice` | `clip.fx.replayVoice` | Ready; only affects replay audio (pairs with `camVictim`). |
| `voiceTail` | `clip.tail` from `endsRound`/`respawn`/`nextStart`/`tailSecs` | Ready for clips reaching round end with a next round; warns/skips for non-ending clips, last round or missing round facts. Requires a non-`none` `voice` mode. |
| `killFlash` / `flashColor` | `clip.fx.killFlash` / `clip.fx.flashColor` | Ready (defaults `pink` when flash is enabled without a colour). |
| `hsZoom` | `clip.fx.hsZoom` + `hsTicks` from `kills[].headshot` | Ready; warns if no headshot kill metadata is in the clip. |
| `editFx` | `clip.fx.editFx` + `clip.shotTicks` | Ready: real shot ticks from `events.shots`; shot-shake part warns if no shot metadata exists. |
| `voice`: `none` / `all` / `team` / `enemy` | `clip.voice` mask; `team`/`enemy` use `job.roster[]` | Ready with roster metadata; `team`/`enemy` warn and fall back to `none` if roster/team is missing. |
| `fov` (integer 60..120) | `clip.fx.fov` | Ready (clamped/rounded by DemoLab and revalidated by the sidecar). |
| `potato` (boolean) | `clip.fx.potato`; core `POTATO_CMDS` at clip start + `POTATO_GRADE` before HUD; mixed jobs restore normal cvars (`mat_fullbright 0`, `mat_disable_normal_mapping 0`, `r_texture_stream_mip_bias 0`, `sc_force_lod_level 0`) | Ready statically (Slice 5, `effects.v2`); DemoLab sends explicit boolean, default off; Windows runtime cvar/grade restore validation pending. |
| `motionBlur` (`off` / `smooth` / `cinematic`) | `off` -> `clip.fx.blur=false`; `smooth` -> `blur=true, blurSamples=3, blurShort=false`; `cinematic` -> `blur=true, blurSamples=12, blurShort=true`; core records at max required `rec_mult` (capped 960 FPS) and applies per-clip `tmix` | Ready statically (Slice 5, `effects.v2`); DemoLab normalizes enum; capture FPS/disk/VRAM/performance and mixed blur runtime validation pending. |
| `viewmodelFov` (number rounded/clamped 54..68, default 68) | `clip.fx.viewmodelFov`; core emits per-clip `viewmodel_fov` override and restores job baseline (`68`) for clips without override | Ready statically (Slice 5, `effects.v2`); DemoLab clamps/rounds to integer; mixed-clip restore runtime validation pending. |

Sidecar warnings/events surface: `record.warning` events and terminal `record.done` `warnings[]` are forwarded by `recordingRun.js` as `{ log: "Warning: ..." }` entries, deduplicated by warning text so a warning sent both live and in `done` is logged once. Sidecar warning text stays English/raw (no extra UI relocalization). `record.progress` uses the documented `{ runId, step, progress, clipIndex }` shape; DemoLab forwards `step`/`progress`/`clipIndex` and tolerates a missing `step` (the currently pinned sidecar emits only `{ runId, progress }` until the next FragLight pin bump adds `step`/`clipIndex`; fake fixtures and UI tests use the documented shape). `record.log`/terminal events keep their existing handling. `pov-only` (empty effects) remains identical to the Slice 1 parity request.

## Slice 5 look effects (`effects.v2`, implemented 2026-12-24)

- **Pins/features:** FragLight `ff313ee2a5d8bd6001d293951bf3a5ceb4420367` (protocol `1`, features
  `record`, `autoStart`, `pov-target`, `assets`, `effects.v2`; version `0.28.0` unchanged) is the
  pinned sidecar; `vendor/recording-helper/PIN.json` stays on the same commit with unchanged
  `scripts/hud.cjs` hash. Pinned HLAE `v2.193.2` and assets are unchanged; no new hook/resource/network.
- **Preset/request contract:** DemoLab `PRESET_VERSION = 3`; `EFFECT_FIELDS` appends
  `potato` `{type:'boolean'}`, `motionBlur` `{type:'enum', values:['off','smooth','cinematic']}`,
  `viewmodelFov` `{type:'number', min:54, max:68, integer:true}` in sidecar order. Sanitization
  strips unknown/wrong-type values, lowercases enums, rounds/clamps `viewmodelFov`; absent fields
  stay absent (sidecar/core defaults: `potato:false`, `blur:false`, `blurSamples:3`,
  `blurShort:false`, `vmFov:68`), keeping old presets/requests `pov-only` byte-shape/behavior.
  Built-ins `cinematic-pop` (`slowmo`, `killFlash`, `motionBlur:'cinematic'`, `viewmodelFov:60`) and
  `potato-pop` (`potato:true`) are read-only/code-defined with EN/HU name/description; `pov-only`
  remains default.
- **Capability gating:** `recordingEngine.js` exposes `effectsNeedV2`/`requestNeedsEffectsV2`/
  `assertEffectsV2Supported`; `recordingRun.js` calls the check after `hello` and before
  `record.start`. Active Slice 5 fields (`potato:true`, `motionBlur:'smooth'|'cinematic'`, finite
  `viewmodelFov`) against a sidecar without `effects.v2` throw coded `EFFECTS_V2_UNSUPPORTED` with a
  clear message (main localizes it via `trMain`/`recordingEngine.effects_v2_unsupported`), without
  sending `record.start`; old/default/off presets still run. Fake sidecar advertises `effects.v2`
  unless `FAKE_ENGINE_NO_EFFECTS_V2=1`.
- **UI/metadata/tests:** Recording director renders generic boolean/enum/number controls with new
  localized labels/values/hints (motion-blur capture-cost/default-off hint; viewmodelFov 54–68
  default-68 hint; potato tooltip); summaries include the new fields; `preset.effects` flows into
  request `clip.preset.effects` and `finalizeJob` persists `presetVersion:3`/`presetEffects` plus
  existing camera metadata. No new DemoLab metadata extraction is required (static cfg/ffmpeg only).
  Validation: `node --check` on changed JS, `node scripts/test.js` 443 tests (441 pass, 2 skipped),
  `node scripts/check-fraglight-contract.js` matches `ff313ee` (18 effects, 15 camera fields,
  protocol 1, features incl. `effects.v2`).

## Slice 6 camera phases, per-insert speed and clean-plate HUD (`camera.v2`/`hud.none`, implemented 2026-12-25)

- **Pins/features:** FragLight main `8de9990bfd3c14c33771028feb99509e2a8f7e96` (protocol `1`, version `0.28.0`, features `record`, `autoStart`, `pov-target`, `assets`, `effects.v2`, `camera.v2`, `hud.none`; same sidecar source as `2eea2c4` plus exported contract/checks/release workflow scaffold) is the pinned sidecar; `vendor/recording-helper/PIN.json` matches the same fork commit with unchanged `scripts/hud.cjs` SHA-256. Pinned HLAE `v2.193.2` and assets are unchanged; no new hook/resource/network surface. `scripts/hud.cjs` behavior/manifest stay unchanged.
- **Preset/request contract:** DemoLab `PRESET_VERSION = 4`; `EFFECT_FIELDS.hud` enum adds `none`, and `camera` accepts optional bounded `phases` (1..=3 independent sanitized phase bags, same `CAMERA_FIELDS`/bounds/defaults, no inheritance; raw index >= 3 ignored with warning; invalid phases skipped; all-invalid falls back to valid top-level bag else POV; legacy request shape unchanged when `phases` absent). Per-insert `speed` is optional numeric clamped `0.25..1.0` (default `0.4`; omitted in sidecar inserts when default), already part of `CAMERA_FIELDS`. Built-ins keep existing IDs/contents and add `clean-plate` (`{ hud: 'none' }`, no camera bag); no multi-phase built-in example is added.
- **Capability gating:** `recordingEngine.js` exposes `cameraNeedsV2`/`requestNeedsCameraV2`/`assertCameraV2Supported` and `requestNeedsHudNone`/`assertHudNoneSupported`; `recordingRun.js` checks them after `hello` and before `record.start`. Explicit `camera.phases` or non-default per-insert speed without `camera.v2` throws coded `CAMERA_V2_UNSUPPORTED`; clean-plate clips or job-wide `options.hud:'none'` without `hud.none` throws coded `HUD_NONE_UNSUPPORTED`. `main.js` localizes those coded errors via `trMain` (`recordingEngine.camera_v2_unsupported`/`hud_none_unsupported`) without sending `record.start`; default/legacy single-camera and non-`none` HUD requests remain compatible. Fake sidecar advertises both features unless `FAKE_ENGINE_NO_CAMERA_V2=1`/`FAKE_ENGINE_NO_HUD_NONE=1`.
- **Anchors/metadata/UI:** `recordingAnchors.js` extracts anchors for valid phase bags and unions sample ticks/roles/windows across phases deterministically while keeping primary-phase anchor metadata compatibility. Recording director renders multi-phase camera editor (bounded add/remove up to 3, per-phase mode/fields, switch between single and phases, first phase preserved when collapsing) and clean-plate HUD option/hint with EN/HU labels/summaries. `finalizeJob`/library metadata persists `presetVersion:4`, `presetEffects` (incl. `hud:'none'`), `presetCamera` (incl. `phases`), and sidecar `cameraPlan` (`phases[]`, combined `planHash`, warnings/fallbacks).
- **Validation (static/local):** `node --check` on changed JS; `node scripts/test.js` 481 tests (479 pass, 2 environment-skipped, after merging `feature/recording-engine-handoff` `17a1c48` cleanly with preview/editor-handoff preserved); `node scripts/check-fraglight-contract.js` matches sibling `FragLight @ 2eea2c4` (18 effects, 15 camera fields, protocol `1`, features incl. `camera.v2`/`hud.none`, phases/speed contract); DemoLab CI run `51692759497` and Recording engine sidecar workflow run `51692759580` succeeded for `8819752` (workflow smoke expects the new features/pin). Windows/HLAE runtime validation of multi-phase inserts/backward seeks, per-insert speed timing/audio/`rec_mult`, clean-HUD render/restore/keys/hook fallback and phase `planHash` metadata remains deferred/unchecked in [`windows-runtime-validation.md`](windows-runtime-validation.md); no Windows runtime validation is claimed.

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
  - resolve sidecar path (`settings.recordingEnginePath` or env override or packaged `resources/recording-engine/fraglight-engine(.exe)`); spawn with no shell, pipes; line-buffered JSON parser; request/response IDs; event subscription; per-request timeout handling (clear timeout error, abort pending requests, kill unresponsive sidecar) and process exit cleanup;
  - expose `hello()`, `recordStart(request)`, `cancel(runId)`, `close()`;
  - `buildRecordingRequest(jobs, ctx)` pure helper covering the schema above and preserving all current job/player/segment/timing fields;
  - tests with a fake Node sidecar fixture over stdio (handshake, progress events, done clip mapping, error, cancel, invalid JSON handling).
- `src/lib/recordingRun.js` (orchestrator used by main):
  - accepts DemoLab jobs + settings/env + emit callback; builds request, spawns/reuses sidecar, forwards progress/log events as `record:update` messages, maps terminal events to resolved clips / `Cancelled` / error;
  - finalizes sidecar part files using existing `ffmpeg.js` (`probe`, `encodeClip`/target-MB fit, `thumbnail`) and existing naming/metadata logic (title/tags/score/round/side/weapons/kills/demoId/steamid/candidateId/date/duration/createdAt/width/height/fps), concatenating multi-segment parts if present; finalizes/reports valid clips on partial missing output or per-clip finalization failure, reports failed clips distinctly, preserves `workDir` on partial/finalization failures (explicit `discard()` clears it), and cleans up on full success (moving raw when `keepRaw`) or full cancel/error;
  - exposes `cancel()` that forwards to sidecar.
- `src/main.js` `record:start` switches to the new orchestrator and stops using `Recorder`; `record:cancel` forwards cancel. Remove `src/lib/recorder.js`'s HLAE recording path (keep only `demoRef` where still needed for Watch or move it to a shared helper). Update `tests/recorder-target.test.js`/`tests/highlights-recording.test.js` accordingly: target/spec parity now asserted in sidecar tests + request schema tests.
- `src/lib/hlae.js` stays for installation/version/pinned archive; Watch/Practice/scenario/training sessions stay on DemoLab's `src/lib/hlaeSession.js` behind the single-owner `src/lib/cs2Ownership.js` guard as-is (sidecar `session.*` migration dropped/out of scope).
- Packaging: add sidecar binary to `electron-builder` extraResources for Windows (`recording-engine/fraglight-engine.exe` plus required resources) once the fork build/CI produces it; document exact pinned commit/hash and licence notices (`THIRD-PARTY-NOTICES.md`). No sidecar download at runtime.

## Parity checklist (must not regress when switching the queue to the sidecar)

Checked items are verified statically/with Node/fake-sidecar tests (2026-12-24); final Windows/HLAE runtime validation remains 4D pending.

- [x] Multiple demos in one queue run and multiple players/clips in one demo (`recordingRun`/request tests).
- [x] Numeric 1-based slot targeting, `spec_mode 2` before `spec_player`, spec lock loaded/locked/unlocked; sanitized-name fallback when no slot; Unicode/emoji names never passed raw to `spec_player` (DemoLab request + sidecar fork cfg tests; runtime pending).
- [x] Per-clip before/after timing from `clipTiming.js` is respected; multiple segments per highlight still combine into one library clip.
- [x] Progress/log output and cancellation close CS2 and clean temp files; error surfaces to existing `record:update` error state (partial/finalization failures preserve workDir; full cancel/error cleanup verified with fake sidecar; runtime pending).
- [x] Clip files land in `outputDir` with existing human-readable naming/deduplication; library entries keep all metadata and kill timestamps.
- [x] Target-MB / fixed height / fps / bitrate fitting via existing `ffmpeg.encodeClip`; thumbnails generated via `ffmpeg.thumbnail`.
- [x] `keepRaw`, `settings.hlae.width/height/fps`, `settings.commands.setup` respected (raw semantics documented above; runtime pending).
- [x] Watch/Practice/scenario/training keep working via the shared `hlaeSession.js` seam (Phase A; those sessions remain on DemoLab `hlaeSession.js`, former Phase B sidecar migration dropped/out of scope).
- [x] No hidden network/self-updates in sidecar record path; pinned HLAE/FFmpeg only (static guard broadened in `727a0b1`; inherited GUI network surface documented in the fork audit and upstream self-update/auto-fetch paths disabled).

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

### Slice 3 — Direction/effect options in the sidecar (3A/3B implemented; helper packaging implemented in Slice 5 follow-up)

- Expose FragLight's existing options via preset schema: victim POV replay, HUD modes, slow-mo, kill flash/colour, headshot zoom, key/speed overlay, damage/xray/voice/transition, per-clip output overrides.
- Add the recording director subpage/UX in Highlight studio (localized EN/HU, minimum 1100×680 check) with presets persistable in `camera-presets.json` per `clip-camera-presets.md` (implemented in DemoLab `src/lib/recordingPresets.js` + `src/lib/presetCatalog.js` + `src/renderer/recording-director.js`; sidecar effects in FragLight `19da4b1`; request metadata in DemoLab `recordingMetadata.js`/`recordingJob.js`).
- Sidecar resource packaging for patched `res/pov` hook where needed; pin/verify and log in references/packaging docs.
- Tests for preset→request mapping and config generation; golden fixtures for generated HLAE cfg/ffmpeg plans.

### Slice 4 — Camera direction presets (SourceMVM-informed)

- Add parametric presets (victim death orbit/pan/zoom, follow/chase where supported) using pinned HLAE `mirv_campath` / `mirv_cmd` first; evaluate SourceMVM's `mirv_filmmaker follow` command surface only if we decide to ship a custom pinned HLAE hook build.
- Forward-only pass planner for second angles/overlapping takes; store resolved preset/camera plan in request/result and clip metadata.
- Runtime Windows/HLAE validation checklist; fallback to `pov-only` when anchor/camera data unavailable.

### Slice 5 — Sidecar packaging/CI, explicit asset status/update UI/IPC + pov hook (implemented) and single-owner HLAE lifecycle guard (Phase A implemented)

- [x] Final packaging/CI for the sidecar binary: pinned fork revision/toolchain in `vendor/fraglight/PIN.json`, local/CI staging script with SHA-256 manifest, electron-builder `extraResources` (`resources/recording-engine/fraglight-engine.exe`), release workflow build step and dedicated sidecar CI workflow; licence notices updated. No runtime download.
- [x] Keep Watch/Practice/scenario/training on DemoLab's existing HLAE console sessions without sidecar lifecycle ownership: single-owner guard `cs2Ownership.js` + shared `hlaeSession.js` driver/manager (`HlaeSession`, `Cs2SessionManager`), `hlae.js` reduced to install/version helpers, awaited viewer stop before recording, asset-update ownership guard. The former Phase B sidecar `session.*` migration is dropped/out of scope (not planned/validated).

## Single-owner session seam (Slice 5 follow-up Phase A implemented)

DemoLab's remaining non-recording HLAE sessions are now separated from HLAE install/version helpers and share one owner guard, without introducing the sidecar session protocol yet:

- `src/lib/hlae.js` is reduced to local file/version/process helpers (`hlaeFiles`, `hlaeVersion`, `missingFiles`, `isInstalled`, `cs2Pids`). It no longer contains `HlaeSession`, net/socket console code, download/install/PIN helpers or session imports; `hlae:check`/`hlae:update` delegate to the pinned sidecar only.
- `src/lib/hlaeSession.js` owns the former `HlaeSession` driver unchanged (Windows-only guard + missing-files check, `-customLoader -noGui -autoStart ...` launch args, `ffmpeg.ini`, port reuse, connect/retry with timeout, `buf`/`seen`/`mark`/`since`/`waitFor`/`query`, `quit` with `taskkill` fallback for only the original PIDs). It is injectable (`platform`, `spawn`, `execFileSync`, `net`, `sleep`, `now`, `pids`, `missingFiles`, `startTimeoutMs`, `startPollMs`) so Linux tests can exercise launch/reuse/query/disconnect/quit. Pure `buildLaunchArgs`/`buildHlaeCmdLine`, `loadMap`, watch/practice command builders (`prepareWatchCommands`, `preparePracticeLoadCommands`, `preparePracticeServerCommands`, `preparePracticeGotoCommands`, `PRACTICE`, `GIVE`) live here too. `Cs2SessionManager` (`ViewerSession`) owns `{ session, demo, map }` with lazy `session()` (startup wait + spec-lock script), awaited `stop({ timeoutMs })`, `isActive()`, `isBusy()`. Unused `invalidate()`/manager `loadMap()` wrappers were removed (the shared `loadMap()` helper stays for main/training/practice); unused `FFMPEG_OPTS` was removed from `hlae.js`.
- `src/lib/cs2Ownership.js` is a pure single-owner state machine with modes `idle | watch | practice | training | scenarioRecord | recording | assetUpdate` and explicit `claim`/`release`/`assert` transitions; no two owners can overlap. Main wires it as: `record:start` rejects active training/scenario recording, claims `recording`, awaits `sessions.stop({ timeoutMs: 1500 })` (best-effort log) before the sidecar starts (keeping `closeRunningCs2: true` as the sidecar backstop), and releases in finally; `demo:watch` rejects training/recording/watching/practice and claims `watch`; `practice:goto` rejects training/recording/watching and claims `practice`; training and scenario recording reject any other owner and are mutually exclusive (`training` / `scenarioRecord`); explicit asset updates claim `assetUpdate` through the asset bridge plus the `hlae.cs2Pids()` secondary safety; `env:get`, storage status, `isGameRunning` and the asset bridge's `getCs2Running` all derive from `isCs2Running()` (owner state + active viewer session + `hlae.cs2Pids()`). F3/practice close, `finishNow`, scenario close and `window-all-closed` use the manager's awaited `stop`.
- `startTraining`/`startRecorder` claim `training`/`scenarioRecord` synchronously right after `canClaim` (before `await gsiServer().start()`/GSI install) and release on synchronous failure; the async runner releases in its `finally`. Training/scenario flows still use the existing `training.js` session interface (`send`/`buf`/`seen`/`since`/`sock`/`quit` unchanged); `demoRef` remains for Watch in Phase A. Tests: `tests/hlae-session.test.js` and `tests/cs2-ownership.test.js`; `tests/hlae-shutdown.test.js` targets the new module; `tests/hlae-pin.test.js` asserts `hlae.js` no longer contains the session/net driver.
- **Out of scope:** the former Phase B sidecar `session.*` protocol migration for Watch/Practice/training/scenario is dropped; those sessions remain on DemoLab's `hlaeSession.js` implementation as-is. The sidecar owns recording runs only.

## Sidecar packaging and CI (Slice 5 implemented)

- **Local/CI validation additions (2026-12-24):** `scripts/validate-recording-demo.js` + `src/lib/realDemoValidation.js` + `tests/recording-real-demo.test.js` provide a repeatable opt-in real-demo harness (header/map, `extractDemo`, `parseHealth`, snapshots, kill moves, candidate ranking, POV + `death-orbit` jobs/requests, `gameTimeOffset`/sample shape/roles; skipped when no demo path is supplied; 3/3 local ESL demos passed in ~25 s). `tests/ffmpeg-synthetic-media.test.js` executes `resolve`/`probe`/`concat`/`thumbnail`/`encodeClip`/`fitToSize`/`mux`/`montage` against synthetic lavfi clips and skips cleanly without a system ffmpeg (verified with system ffmpeg 8.0.1 locally). `scripts/check-fraglight-contract.js` compares DemoLab preset/camera whitelists and PIN features/protocol basics against a sibling/`FRAGLIGHT_DIR` checkout when present (skips otherwise). Real-demo event finding: tested CS2 GOTV demos omit `player_blind` and legacy `bullet_damage`; extraction now stores real `fire_bullets` data (`events.fireBullets`, DATA_VERSION 5) with health/test coverage. 4D manual Windows/HLAE validation is drafted in [`windows-runtime-validation.md`](windows-runtime-validation.md) and remains pending/not executed.

- **Pin (`vendor/fraglight/PIN.json`):** repository `k0vaclanker/FragLight`, exact commit
  `8de9990bfd3c14c33771028feb99509e2a8f7e96`, version `0.28.0`, crate/binary `fraglight-engine`
  (workspace member `sidecar`, protocol `1`, features `record`/`autoStart`/`pov-target`/`assets`/`effects.v2`/`camera.v2`/`hud.none`), MIT,
  Rust toolchain `1.100.1`, build command `cargo build --release -p fraglight-engine`, Windows x64
  target `target/release/fraglight-engine.exe` and optional Linux target
  `target/release/fraglight-engine`. `vendor/fraglight/LICENSE` stays in the repo and is copied
  into the packaged resources. Updating the fork revision is a PIN bump (+ docs/notices) because
  the workflows read repository/commit/toolchain from `PIN.json`.
- **Staging (`scripts/recording-engine.js`):** resolves the fork checkout from `FRAGLIGHT_DIR` (or
  `DEMOLAB_FRAGLIGHT_DIR`) or the sibling `../FragLight` checkout, verifies `git rev-parse HEAD`
  equals the pinned commit, requires the built `target/release/<binary>`, and copies the binary,
  MIT `LICENSE` and a `manifest.json` (commit/version/platform/toolchain/size/SHA-256) into
  `build/recording-engine/`. `--verify` requires `manifest.json` and checks the staged binary/license, commit/version/repository/source, size/SHA-256 and patched `pov/` files/checksum against the pin (no manifest-less acceptance); `--ensure` reuses a valid staged copy or stages when available; there is no download path. Both `--platform win32` and `--platform=win32` CLI forms are parsed, with missing/conflicting/unsupported values rejected.
  Missing checkout/build/binary or a mismatched revision fails with a clear error.
- **Packaging (`package.json` / `scripts/dist.js`):** Windows and Linux `extraResources` map
  `build/recording-engine` → `resources/recording-engine` (`fraglight-engine.exe`/`fraglight-engine`,
  `manifest.json`, `LICENSE`, `pov/**`), matching `resolveEnginePathInfo`'s packaged path
  `resources/recording-engine/fraglight-engine(.exe)` and the sidecar's `pov/` lookup next to its
  exe. `scripts/dist.js` runs `ensureStagedRecordingEngine` before electron-builder: Windows
  packaging fails clearly when the sidecar is missing, while Linux stays optional (recording
  capability is Windows-only) and keeps the resource directory present.
- **Patched `res/pov` hook staging:** `scripts/recording-engine.js` copies the pinned FragLight
  checkout's `res/pov/` (`AfxHookSource2.dll`, `LICENSE-HLAE.txt`, plus `README.md` and
  `clipforge-parts.patch` when present) into `build/recording-engine/pov/`, verifies the hook
  SHA-256 against FragLight `assets/PINS.json` (`3f4bbbef...`), records per-file size/SHA-256 plus
  the hook digest and `pinnedSha256` in `manifest.json`, and verifies presence/checksums in
  `--verify`. Both workflows run an explicit staged pov presence check after `--verify`; the
  sidecar workflow smoke test also asserts `hello.features` includes `assets`, `effects.v2`, `camera.v2` and `hud.none`. DemoLab's old
  bundled HLAE/FFmpeg vendor/build logic (`vendor/ffmpeg`, `vendor/hlae`, `scripts/ffmpeg-vendor.js`,
  `scripts/hlae-vendor.js`, download/install code in `src/lib/hlae.js`) was removed; the installer
  no longer bundles HLAE/FFmpeg and packages `vendor/recording-assets/**` (vetted manifest +
  licenses). The sidecar's explicit vetted-target asset manager is the only asset download/update
  path.
- **CI workflows:** `.github/workflows/recording-engine.yml` builds the pinned fork sidecar on
  `windows-latest` for relevant path changes/`workflow_dispatch` (Rust `1.100.1`,
  `Swatinem/rust-cache`, stage/verify, `hello`/`shutdown` stdio smoke test, staged artifact) without
  publishing releases. `.github/workflows/release.yml` checks out the fork at the PIN commit into
  `_fraglight`, builds `cargo build --release -p fraglight-engine` with the pinned toolchain/cache,
  stages/verifies `build/recording-engine` and only then runs `pnpm run dist`; existing OIDC
  attestation/publication steps are unchanged. `pnpm run check` covers the new packaging tests.
- **Remaining prerequisites/risks:**
  - `hud: "game"` now has the patched `mirv_pov` HLAE hook (`res/pov/AfxHookSource2.dll` +
    `LICENSE-HLAE.txt` + README/patch provenance from HLAE `v2.193.2` + `advancedfx#1174` +
    `clipforge-parts.patch`) staged and packaged under `resources/recording-engine/pov/` with
    manifest SHA-256 verification; runtime Windows CS2 validation of the game HUD hook is still
    deferred (ADR-0017). If the hook is missing/mismatched, the sidecar warns and falls back to
    `full` HUD.
  - `hud: "match"` and `keys` now have the optional recording helper staged/packaged (see
    [Recording helper packaging](#recording-helper-packaging-slice-5-follow-up)); missing/mismatched
    helpers still warn/fall back or disable keys. No runtime download is added. The bundled
    `scripts/hud.cjs` assumes 64-tick demos and a 1:55 round timer (`TICKRATE=64`, `ROUND_SECS=115`,
    `BOMB_SECS=40`), so 128-tick demos or custom round times are not accurately modelled yet; real
    Windows/CS2 validation of `hud: match`/`keys` remains deferred.
  - The FragLight pin (`vendor/fraglight/PIN.json`) now points at main `8de9990bfd3c14c33771028feb99509e2a8f7e96` (same sidecar source as `2eea2c437e2505f1970d7e1ebb5aaddc2cf9f0e0`; adds exported contract/checks/release workflow scaffold)
    (sidecar explicit vetted-target `assets` protocol/manager + Slice 4C + Slice 5 look effects
    `effects.v2` + Slice 6 `camera.v2`/`hud.none` + patched `res/pov` hook pinned in `assets/PINS.json`; no upstream-latest lookup).
    Future fork bumps follow the same PIN bump + re-stage/re-verify flow.
  - HLAE/CS2 injection with `-insecure` is the expected recording setup and not a blocker; never
    join VAC-protected servers with the injected session.
  - Slice 4C forward-only pass planner, Slice 5 look effects and Slice 6 camera phases/speed/clean HUD are included in the pinned fork commit `8de9990` (source equivalent to `2eea2c4`); Slice 4D/6
    Windows/HLAE runtime validation remains pending. The built binary SHA-256 is recorded per build
    in the staging manifest (there is no committed binary hash; reproducibility relies on pinned
    commit/toolchain/lockfile and runner provenance).

## Recording helper packaging (Slice 5 follow-up)

- **Purpose:** optional helper for the sidecar's `hud: "match"` and `keys` effects. The sidecar
  invokes `node.path` on `scripts/hud.cjs` (resolved from `parserDir/scripts/hud.cjs` in release
  builds) with `parserDir` holding `node.exe`, `scripts/hud.cjs`, and `node_modules/@laihoe/demoparser2`
  (a tiny shim requiring the platform `.node` package). POV-only recordings and `fixDemo:false`
  never depend on it.
- **Pins/vendor:**
  - `vendor/node/PIN.json`: official Node.js `22.12.0` win-x64 `node.exe`, URL
    `https://nodejs.org/dist/v22.12.0/win-x64/node.exe`, exact size `82818704`, SHA-256
    `b3b117a08ee61efee09e6fd523ab33c0c018da1b570bde08e4fd914dc1170ed6` (also checked against the
    official `SHASUMS256.txt`). `vendor/node/LICENSE` is the official Node license/third-party
    notice file (MIT, shipped as `LICENSE-NODE.txt`). `scripts/node-vendor.js` downloads only when
    missing into gitignored `build/node/`, verifies exact size + SHA-256 (or verifies `NODE_EXE`),
    supports `DEMOLAB_NODE_CACHE`/`NODE_CACHE_DIR` overrides for tests, and has no runtime path.
  - `vendor/demoparser2/SHA256SUMS` already pins `demoparser2.win32-x64-msvc.node`
    (`fd33b67503e5712a8bb8d9029179093417f91ed92503ea29ab0437c7d82ea6c7`) and
    `demoparser2.linux-x64-gnu.node` (`3cdf19a5f7cfc2aefce497763f0ff8fa6eb19dbfb4be4822b1c1c35909f1ce40`).
  - `vendor/recording-helper/PIN.json` pins the FragLight repository/commit
    (`8de9990bfd3c14c33771028feb99509e2a8f7e96`, source equivalent to `2eea2c437e2505f1970d7e1ebb5aaddc2cf9f0e0`) plus the exact `scripts/hud.cjs` SHA-256
    `6061cf469fcd2e7353eb3d4fc87bf39ea3558f201f1d0b8e2f9ff97889c60fff`. A FragLight pin bump requires an
    explicit helper pin/hash update; the workflow fails if the checkout commit or `hud.cjs` hash
    does not match.
- **Staging (`scripts/recording-helper.js`):** `--stage`/`--verify`/`--ensure` (platform-aware;
  Windows required target, Linux optional for local tests) resolves the pinned FragLight checkout
  (`FRAGLIGHT_DIR`/`DEMOLAB_FRAGLIGHT_DIR`/sibling `../FragLight`), verifies `git rev-parse HEAD`,
  copies `scripts/hud.cjs` verbatim, copies the vendored parser binary into
  `node_modules/@laihoe/demoparser2-<platform>/` with minimal `package.json`, writes the
  `node_modules/@laihoe/demoparser2/{index.js,package.json}` shim, copies pinned `node.exe` (or the
  verified Linux `NODE_EXE`/`process.execPath` as `node`), copies
  `LICENSE-NODE.txt`/`LICENSE-DEMOPARSER2.txt`/`LICENSE-FRAGLIGHT.txt`, and writes `manifest.json`
  (platform, FragLight commit, node version/size/SHA-256/source/pin, parser binary SHA-256 +
  expected SHA-256 from SHA256SUMS, hud SHA-256 + pinned hash, licenses, full file list with
  size/SHA-256). `--verify` checks presence/non-empty files, manifest hashes, the pinned
  `hud.cjs` hash, the parser `.node` hash against `vendor/demoparser2/SHA256SUMS`, and on Windows
  the node binary against `vendor/node/PIN.json`; it never downloads. `--ensure` reuses a valid
  staged helper or stages when available.
- **Staged layout (`build/recording-helper/` → `resources/recording-helper/`):** `node.exe`,
  `scripts/hud.cjs`, `node_modules/@laihoe/demoparser2/index.js`,
  `node_modules/@laihoe/demoparser2/package.json`,
  `node_modules/@laihoe/demoparser2-win32-x64-msvc/{package.json,demoparser2.win32-x64-msvc.node}`,
  `LICENSE-NODE.txt`, `LICENSE-DEMOPARSER2.txt`, `LICENSE-FRAGLIGHT.txt`, `manifest.json`. Linux
  optional layout uses `node` and
  `node_modules/@laihoe/demoparser2-linux-x64-gnu/demoparser2.linux-x64-gnu.node`.
- **Runtime resolution (`src/lib/recordingHelper.js`):** pure resolver with injectable `exists`;
  order is explicit `settings.recordingHelperPath`/`env.DEMOLAB_RECORDING_HELPER_DIR`, then packaged
  `resources/recording-helper`, then dev `build/recording-helper`. A candidate is accepted only when
  it contains the node executable, `scripts/hud.cjs`, and the parser module/binary. No download,
  PATH probing or mutation. `main.js` `record:start` resolves it, logs
  `record: recording helper <nodePath> (<source>)` or
  `recording helper not found; hud:"match"/keys will warn and fall back`, and passes `node` paths to
  `runRecording` only when found; POV recordings stay unaffected. `env:get` exposes a small
  `recordingHelper: { available, source?, nodePath?, parserDir?, error? }` readiness summary for
  logs/diagnostics (no new UI).
- **Packaging/CI:** electron-builder `extraResources` bundles `build/recording-helper` →
  `recording-helper` (`node.exe`/`node`, `scripts/**`, `node_modules/**`, `LICENSE*`,
  `manifest.json`) on Windows and Linux. `scripts/dist.js` calls `ensureStagedRecordingHelper`
  alongside `ensureStagedRecordingEngine`; Windows packaging fails clearly when the helper is
  missing, Linux stays optional and keeps the resource folder present. `.github/workflows/release.yml`
  and `.github/workflows/recording-engine.yml` stage + verify the helper after the pinned FragLight
  checkout (using pinned Node `22.12.0`; `scripts/node-vendor.js` downloads/verifies `node.exe` at
  build time), then smoke-check `node.exe --version`, `node --check scripts/hud.cjs`, and loading the
  `@laihoe/demoparser2` shim on Windows. The sidecar CI workflow also uploads the staged helper
  artifact. `THIRD-PARTY-NOTICES.md` records Node.js MIT + bundled notices and FragLight
  `scripts/hud.cjs` MIT attribution.

## Open questions / validation

- Sidecar packaging strategy is resolved by Slice 5: DemoLab CI checks out the pinned fork source,
  builds it with the pinned Rust toolchain and stages the binary; no runtime download.
- Custom HLAE hook build: resolved for Slice 5 — ship the pinned patched `res/pov` hook (HLAE
  `v2.193.2` + `advancedfx#1174` + `clipforge-parts.patch`) under
  `resources/recording-engine/pov/` for `hud: "game"`; runtime validation remains deferred.
- Exact fixed capture fps mapping: FragLight's blur/slow-mo recording multiplier vs DemoLab's fixed fps; parity slice disables multiplier until post effects are enabled.
- `keepRaw`/raw-take semantics are explicit at pin `8de9990` (source equivalent to `2eea2c4`): sidecar maps `options.keepRaw` to `job.keepRaw`, preserves raw takes under `workDir/raw/take_NN`, and DemoLab moves them to `outputDir/_raw/<runId>` on success or preserves `workDir` on partial/finalization failures.
- `fix-demo.cjs`/HUD Node helper packaging: resolved for HUD/keys with the optional recording
  helper above; sidecar parity keeps `fixDemo:false` so it never modifies original demos or requires
  Node. Windows/CS2 runtime validation of `hud: match`/`keys`, and the bundled `hud.cjs` 64-tick /
  1:55 round-time assumptions, remain deferred.

- **12-demo local corpus validation (2026-12-26, `feature/local-corpus-validation`):** the existing recording handoff validator/tests pass 12/12 local demos (`scripts/validate-recording-demo.js` ~128 s; `tests/recording-real-demo.test.js` with the raised 15-min opt-in timeout ~161 s alongside the local-corpus test) with health ok, snapshots/moves/candidates, POV + `death-orbit` jobs/requests and `gameTimeOffset` present. `scripts/validate-local-corpus.js` reruns the pipeline with a shared cache and sanitized report; see [`ci-validation.md`](ci-validation.md). JSON output of `validate-recording-demo.js` and `validate-clip-preview.js` is now pure JSON under `--json`.
