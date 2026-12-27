# Linux validation target / dual-OS design

Status: implemented for the Linux validation scope (2026-12-22), extended with the Linux/Snap 3D Dust II viewer and headless replay screenshot harness. Windows remains the friend's recording/release target; Linux is the local validation and development target for demo parsing, analysis, review, the 3D viewer and the future demo-intelligence UI. Do not hardcode any user's home path.

Validated locally: `pnpm check`, the vendored Linux parser binary on a real demo (header, players, deaths), `pnpm run dist -- --dir` and `pnpm run dist` (AppImage), and Electron source/packaged/AppImage startup with `/demos/` parsed, Highlights rendered and Settings gated for Linux. FFmpeg is pinned in `vendor/recording-assets/PIN.json` (FFmpeg-Builds release `autobuild-2026-12-21-12-44`, commit `N-130505-g065ec55e1d`; Windows shared x64 + Linux static x64, SHA-256 verified) and is no longer bundled/downloaded by `scripts/dist.js` (archives are not committed; the sidecar downloads the vetted target at runtime on explicit Windows Install/Update). Linux dev validation used a local/system FFmpeg binary; probe/thumbnail/`pickEncoder('libx264')` were verified on Linux with system FFmpeg 8.0.1 and the earlier build-cache extraction. Demo-folder scanning from CS2's `replays` folder works once CS2 is detected or `cs2Dir` is set; Steam storage units are the inventory feature and stay Windows-gated. `pnpm run screenshots` runs the built `dist/linux-unpacked` headless and writes timestamped screenshots/manifest/logs to gitignored `screenshots/<timestamp>/` (persistent app cache in `screenshots/.userdata/`); validated with all 11 default pages.

## Goal

Run the Electron app on Linux against real demos in gitignored `/demos/` so the parser, derived metrics, candidate/review UI and data model can be validated locally without a Windows VM or Docker. Windows-only recording/Steam features stay intact and are capability-gated on Linux. No schema migrations or compatibility shims; breaking changes are fine.

## Platform capability matrix

| Area                                                                                                 | Linux                       | Windows | Notes                                                                                                                                                  |
| ---------------------------------------------------------------------------------------------------- | --------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Electron UI / renderer                                                                               | Yes                         | Yes     | Same app; Linux needs capability flags to hide/disable Windows-only actions.                                                                           |
| Demo discovery / parsing                                                                             | Yes                         | Yes     | Both NAPI binaries built from the same pinned `LaihoE/demoparser` commit; Linux x64 gnu only initially.                                                |
| Stats / heatmaps / 2D replay / Compare / HLTV / inventory / investments / gallery / sharing / themes | Yes (validate)              | Yes     | Pure JS/network/file paths; theme art needs a valid `csgoDir`.                                                                                         |
| Geometry / line-of-sight / map meshes                                                                | Yes                         | Yes     | Explicit-consent pinned geometry install (`builtin-download`) + local cache works cross-platform.                                                                                        |
| FFmpeg mux/montage/thumbnails                                                                        | Yes if `ffmpeg` is found    | Yes     | Resolve via PATH/`which` on Linux; recording still Windows-only.                                                                                       |
| Steam Community match history sign-in/download                                                       | Yes (validate)              | Yes     | Electron hidden BrowserWindow + persistent partition is cross-platform; keep.                                                                          |
| Valve GC recent-match list                                                                           | No                          | Yes     | `gcWorker.js` + `koffi` loads `steam_api64.dll`; disable source on Linux with a clear note.                                                            |
| Steam storage-unit login/scan                                                                        | Guarded until validated     | Yes     | `steam-user`/`globaloffensive` are JS, but `closeSteam`/CS2 guards are Windows-specific; expose capability and hide/disable on Linux initially.        |
| HLAE / CS2 recording / Watch in CS2 / Practice in CS2                                                | No                          | Yes     | HLAE.exe, `tasklist`/`taskkill`, PowerShell zip extraction, `cs2.exe`; keep code intact and return capability errors on Linux.                         |
| Training / scenarios live in CS2                                                                     | No (keep lineups/quiz)      | Yes     | Scenario recording/launch needs HLAE/CS2; hide/disable live buttons, keep utility lineups/quiz and saved data.                                         |
| 3D Dust II viewer (`replay/`)                                                                        | Yes (Dust II only)          | Yes     | Upstream `feat/3d-replay` viewer vendored (HUD, models, smoke, audio, caching); Linux Snap/Flatpak/native discovery, X11+Wayland, hidden Xvfb capture; Linux+Windows Cargo CI (fmt/clippy/test/release build) and packaging under `resources/replay/`. |
| Updater                                                                                              | No (currently Windows-only) | Yes     | Linux packages are local validation builds for now; self-update stays Windows-only until Linux release artifacts exist.                                |

## Already landed: dual parser binaries

- `.github/workflows/parser.yml` builds a matrix from `vendor/demoparser2/BASE_COMMIT` on `windows-latest` and `ubuntu-latest`, with pinned Rust `1.100.1`.
- Outputs: `demoparser2.win32-x64-msvc.node` and `demoparser2.linux-x64-gnu.node`, each uploaded as an artifact with its SHA-256 line.
- `src/lib/parser.js` picks the vendored binary for `win32`/`linux` x64 and falls back to npm `@laihoe/demoparser2`; `DEMOLAB_PARSER=npm` still forces npm.
- `vendor/demoparser2/SHA256SUMS` pins both binaries (`fd33b675…` Windows, `3cdf19a5…` Linux); `tests/parser-pin.test.js` verifies both against the pinned commit/workflow/hashes and loads the platform binary in CI.

## Linux path discovery design

Current `src/lib/steam.js` uses Windows registry `SteamPath` then `C:\Program Files (x86)\Steam`; `findCs2Dir` already walks `steamapps/libraryfolders.vdf` and looks for `steamapps/common/Counter-Strike Global Offensive/game/csgo`.

Implement `findSteamPath()` as a platform branch, never hardcoding a home path:

1. Explicit override first: `settings.cs2Dir` (existing) or a new optional `steamPath` setting/env (`DEMOLAB_STEAM_DIR`) if needed; accept either the CS2 install root (`.../Counter-Strike Global Offensive`) or `.../game/csgo` and normalize both to `{ cs2Dir, csgoDir }`.
2. Linux candidate Steam roots (only existing directories):
   - `~/.steam/steam`
   - `~/.steam/root`
   - `~/.local/share/Steam`
   - Flatpak: `~/.var/app/com.valvesoftware.Steam/.local/share/Steam`
   - Snap: `~/snap/steam/common/.local/share/Steam` (generic Snap layout; no username hardcoded)
3. For each root, parse `steamapps/libraryfolders.vdf` and search every library folder for `steamapps/common/Counter-Strike Global Offensive/game/csgo`; validate with `game/csgo/steam.inf` when present.
4. Read `config/loginusers.vdf` the same way as Windows for the local Steam user/SteamID fallback.
5. Keep `/demos/` and `settings.demoFolders` as direct demo folders; scanning does not require a Steam/CS2 install if folders are configured.
6. Add tests using temporary directories + fixture VDFs (no real user paths).

## Capability flags and UI gating

Add a single capability object from main (included in `env:get` / status payload), e.g.:

```js
capabilities = {
  platform: process.platform,
  recording: process.platform === 'win32', // HLAE/CS2 recording + watch/practice/training live
  hlae: process.platform === 'win32',
  steamGc: process.platform === 'win32',
  steamStorage: process.platform === 'win32', // initially; revisit after Linux validation
  replay3d: process.platform === 'win32' || process.platform === 'linux',
  steamCommunity: true,
  ffmpeg: Boolean(ffmpegFound),
  parser: parser.source // 'vendored' | 'npm'
};
```

- Main process guards service boundaries rather than scattering platform checks in the renderer:
  - `hlae.js`: `isInstalled`/`missingFiles`/`hlaeVersion` safe on Linux; update/install returns `HLAE is only supported on Windows.`; no `tasklist`/`taskkill`/PowerShell spawns.
  - `main.js`: `checkHlaeUpdate`/HLAE schedule skip on Linux; `record:start`, watch/practice, training/scenario recording handlers fail early with capability errors; `gc` download source is `null` on Linux; `storage`/`steamClient` handlers fail early while `steamStorage` is false.
  - `matches.js`/`gcWorker.js`: skip GC source on Linux; keep Steam Community downloads and local demo scanning.
  - `ffmpeg.js`: `resolve` uses `where` on Windows and `which`/PATH on Linux; bundled resource path is platform-specific (`ffmpeg.exe` vs `ffmpeg`); keep local clip/montage utilities usable on Linux.
  - `replay3d.js`: launch `dust-replay.exe` on Windows or `dust-replay` on Linux; report unsupported only on other platforms.
- Renderer reads `state.env.capabilities` (no direct `process.platform` assumptions):
  - Top status bar: omit or show "Recorder: Windows only" on Linux; show CS2 path status and ffmpeg.
  - Highlights/record queue, Watch in CS2, Practice in CS2, live Training/scenario buttons: disabled with tooltip or hidden.
  - Settings: hide/disable HLAE recording/update controls on Linux; keep demo folders, output folder, ffmpeg path, themes, display/overview settings.
  - Downloads: show Steam Community sign-in/checks; explain Valve match list requires Windows.
  - Keep read-only analysis/review features and gallery/HLTV/inventory/Compare fully visible.

## Dual build/packaging design

- Keep `pnpm start` working from source on Linux (electron devDependency installs the Linux Electron binary locally).
- Add platform-aware `scripts/dist.js`:
  - Windows: existing NSIS target; pinned FragLight sidecar/helper extra resources and app files including `vendor/recording-assets/**` (HLAE/FFmpeg are not bundled; runtime-downloaded managed components on explicit Install/Update), plus the vendored `dust-replay.exe` first-party 3D replay binary.
  - Linux: `electron-builder` Linux target (initial choice: `AppImage` or unpacked `dir` for local validation; add `.deb` later if useful); bundle or locate Linux `ffmpeg`; include the Linux `dust-replay` first-party 3D replay binary; do not include Windows HLAE binaries in the Linux package.
  - Include both vendored parser binaries or filter per platform; `vendor/demoparser2/SHA256SUMS` remains the pin source.
- Keep `electron-builder` exact-pinned before the first packaged build; Windows release CI/tag/OIDC plan remains ADR-0018. A separate Linux CI build can be added for validation artifacts without changing the Windows release target.
- Do not add Linux HLAE/CS2 recording or Windows containers. Windows runtime validation remains deferred until after core demo-intelligence work.

## Execution slices (landed)

1. [x] Linux Steam/CS2 path discovery (native/Flatpak/Snap candidates, `libraryfolders.vdf`, `DEMOLAB_STEAM_DIR`, custom `cs2Dir` normalization) + fixture tests.
2. [x] Main-process capability flags/guards (`capabilities.js`; HLAE/recording/GC/3D/updater/storage units) and Linux-safe `ffmpeg.resolve`.
3. [x] Renderer gating for recording/3D/updater/download info/settings; Linux status shows Parser; generic analysis/highlights UI remains usable; `fileUrl` fixed cross-platform.
4. [x] Validated locally on Linux with `/demos/` (app parsed a demo, overview + Highlights + Settings rendered; parser smoke-tested directly; vendored FFmpeg probe/thumbnail/encoder verified).
5. [x] Platform-aware `scripts/dist.js` + pinned `electron-builder@26.18.0`; Linux AppImage and unpacked `dir` builds started successfully with pinned FFmpeg bundled.
6. [ ] Keep Windows runtime/recording validation deferred until after demo-intelligence work; static Windows paths preserved.
7. [x] Vendor upstream `feat/3d-replay` Rust viewer into `replay/` (GPU-skinned models/animations, HUD, smoke/grenades, effects, audio, mesh cache); adapt Linux/Snap Steam discovery (shared with `src/lib/steam.js` roots), Wayland+X11, Linux avatar cache path and ALSA build dependency (`libasound2-dev`).
8. [x] Validate the 3D viewer on Linux with a real Dust II demo: Wayland, X11 and hidden Xvfb (`pnpm run replay:shots`) captures rendered the map, HUD, models and viewmodels; Electron capability flags and `replay3d.js` enable Linux `dust-replay`, and Linux packaging stages it as an extra resource.
9. [ ] Multi-map 3D replay remains next: the viewer still hardcodes Dust II (`maps/de_dust2.vpk`, Dust II lightmap paths and map check); adapt map name/package paths and per-map validation after the Linux baseline. See integration seams in [`replay-and-maps.md`](replay-and-maps.md).
10. [x] Add Linux+Windows Cargo CI for `replay/` (`.github/workflows/replay.yml`, pinned Rust `1.100.1`, fmt/clippy/non-ignored tests/release build, Linux apt deps incl. ALSA/X11/Wayland dev libs), release Windows replay build before packaging, `scripts/dist.js` missing-binary guard, and launcher/packaging tests covering both platforms. Local Linux `cargo test --locked` passed 42 tests (6 ignored) with local/extracted `pkg-config`+`libasound2-dev` (system packages missing on the laptop); release build/Clippy/Windows compile and real GPU/CS2 replay remain CI/manual validation (`ci-validation.md`, `replay-and-maps.md`).
