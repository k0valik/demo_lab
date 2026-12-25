# Replay and map strategy

Status: design note for ADR-0012. The standard 2D radar replay is the review replay; the 3D viewer is now **unfrozen/first-party intended work** (merged from `origin/feat/linux-3d-replay`, branch retained), runs on Windows and Linux (Dust II only), and is the intended primitive base for first-party 3D replay/preview integration. Linux+Windows Cargo CI, release/packaging integration and launcher/status seams are in place; multi-map support and deeper 3D preview integration are next.

## Standard 2D radar replay (keep)

- The renderer draws player positions, kills, grenades, shots and bomb events on bundled radar images using per-map overview metadata.
- `src/renderer/radar/maps.json` currently has **18 map entries** (for example Dust II, Mirage, Inferno, Ancient, Anubis, Nuke, Train, Overpass, Vertigo, Cache, Italy, Office, Rush). The folder also includes lower-floor images and Rush room close-ups.
- `scripts/extract-radars.js` regenerates the assets from a local CS2 install using Source2Viewer-CLI:
  - decompiles `panorama/images/overheadmaps/` and `resource/overviews/` from `pak01_dir.vpk`;
  - copies radar PNGs;
  - writes `maps.json` entries with `x`, `y`, `scale` (world-to-image transform), `lowerBelow` for multi-floor maps, and `rooms` for Rush.
- Per-demo replay track data is built once into `<id>.track.bin` by `track.js`/`parseWorker.js`; it is not tied to a specific map beyond the map metadata lookup.
- The replay is therefore map-independent at the code level. Adding a map is primarily an asset/metadata task, not new replay logic.

### Adding/validating a map

1. Run `node scripts/extract-radars.js <Source2Viewer-CLI.exe> [<CS2 game/csgo folder>]` on Windows with the map installed.
2. Confirm `maps.json` has the map and its `x`/`y`/`scale`; check `lowerBelow` for multi-floor maps and `rooms` for Rush if relevant.
3. Parse a real demo on that map and verify positions, round boundaries and replay alignment.
4. Add a small regression test/fixture if a map reveals a coordinate/lower-floor bug.

### Open map work

- Validate coverage against the friend group's actual map pool/demo corpus; add any missing maps via the extraction script.
- Decide whether Rush support is needed for this group; if not, the Rush-specific radar/patch surface can potentially shrink later (do not remove prematurely while parser rebuild depends on it).
- Confirm offline/asset regeneration workflow for development on Linux (radar extraction itself requires CS2/Source2Viewer on Windows, but generated assets are committed).

## Standalone 3D viewer (revived, Dust II only)

- `replay/` is a separate Rust application (`eframe`/`glow`/`awpy`/`heatel`/`rodio`/`egui_extras`) vendored from the upstream `feat/3d-replay` branch tip. It reconstructs Dust II geometry, lighting, skinned players/weapons/viewmodels, death clips, HUD/scoreboard/radar, smoke/grenades/impacts and audio, with match and map geometry caches.
- It runs on both Windows (`dust-replay.exe`) and Linux (`dust-replay`, native/Flatpak/Snap Steam discovery, X11 + Wayland); `replay3d.js`, `Start 3D Replay.bat` and packaging `extraResources` wire it into the app. `pnpm run replay:shots` captures hidden-desktop/Xvfb screenshots for testing.
- **CI/build (2026-12-25):** `.github/workflows/replay.yml` runs on relevant replay/launcher/packaging changes and manual dispatch on `ubuntu-latest` + `windows-latest`, pinned to Rust `1.100.1` (`replay/rust-toolchain.toml`): `cargo fmt --check`, `cargo clippy --locked --all-targets -- -D warnings`, `cargo test --locked` (non-ignored; 42 unit tests locally on Linux, 6 asset/GPU/demo tests stay ignored) and `cargo build --locked --release`, then verifies/uploads the Linux and Windows release binaries. Linux installs `pkg-config`, `libasound2-dev`, `libx11-dev`, `libxkbcommon-dev`, `libwayland-dev`; Windows uses the MSVC toolchain. No CS2 install, GPU, HLAE or real demo is needed in CI; opt-in ignored tests stay manual (`DUST_TEST_DEMO`, `CS2_GAME_DIR`, `DUST_MUTE`, `--ignored`). Both matrix jobs passed in CI run [51702420952](https://github.com/k0valik/demo_lab/actions/runs/51702420952) (commit `d77a278`), uploading `dust-replay-linux-x64` and `dust-replay-windows-x64` artifacts; the first run (`884b8b4`) caught Clippy lints that were fixed in `d77a278`.
- **Packaging/release:** `package.json` `extraResources` packages `replay/target/release/dust-replay.exe` (Windows) and `dust-replay` (Linux) into `resources/replay/`. `scripts/dist.js` fails clearly if that binary is missing, and `.github/workflows/release.yml` builds/verifies the Windows viewer before `pnpm run dist` (sharing the pinned Rust `1.100.1` toolchain/cache with the FragLight sidecar build). `src/lib/replay3d.js` resolves packaged or source binaries for both platforms, reports status (`ready`/`buildable`/`building`/`running`), forwards `--tick`/`--player` and an optional `--csgo` folder; launcher/packaging tests cover both platforms (`tests/replay3d.test.js`). Release-workflow replay wiring is static/test-only here; no tag, installer build or release dry-run was run.
- It is still Dust II-specific: `world::MAP`, lightmap paths, `locate()` map check and `Demo::load` map check hardcode `de_dust2`. Supporting other maps means parameterising those and validating per-map geometry/materials/lighting; the upstream map-package layout is otherwise consistent across installed maps.
- Current direction (2026-12-25): unfrozen/first-party intended work merged into the long-standing feature branch (`origin/feat/linux-3d-replay` retained); keep Linux and Windows support, Cargo CI for both platforms, integrate into first-party 3D replay/preview, and adapt more maps next. **What remains environment-dependent:** real CS2/Vulkan/OpenGL GPU playback, installed CS2 assets (Dust II map package, textures, HUD icons/fonts/radar, avatars), real demo parsing/audio and headless screenshot comparison are not validated in CI; they need a machine with the installed game, a GPU/display (or Xvfb/llvmpipe) and gitignored local demos.

### First-party 3D preview integration seams (2026-12-25)

Inspected `replay/src` primitives and the existing launcher contract; no viewer rewrite or Electron embedding was done. Concrete seams and next steps:

- **Launcher contract (`replay3d.js` ↔ `replay/src/main.rs`/`viewer.rs`):** `Replay3d.open()` spawns the viewer with `demo --tick <n> --player <steamid> [--csgo <game/csgo>]` (`--size WxH` and `--window-pos x,y` also exist). `Viewer::start_at` clamps the tick and resolves a SteamID64 or case-insensitive player name; `status()` exposes `maps: ['de_dust2']`, `platformSupported`, `supported` (per map), `ready`, `buildable`, `building`, `running`. Packaged path is `resources/replay/dust-replay(.exe)`; development fallback is `replay/target/release/`. This is already a clean preview-entry seam: pass the candidate's tick/player and optional CS2 path; later add explicit preview flags (e.g. `--size`, clip window/camera preset) without embedding the viewer.
- **Recorded camera/true-view primitives (`camera.rs`):** `camera::read` expands recorded pawn/controller fields into `Track` poses once at import: eye height, crouch (`duck`), FOV zoom start/target/time/rate (smoothstep over demo ticks), view-punch decay marker and gloves per side. Any preview that needs faithful POV/zoom/punch should consume these same `Pose` fields rather than re-deriving approximations; line-of-sight/timing previews can share the semantics if the camera logic is later extracted into a reusable module (it is currently crate-private and depends on `awpy`).
- **HUD/data extraction (`hudinfo.rs`, `hudassets.rs`, `hud.rs`, `overlay.rs`):** `hudinfo::read` parses demo-only HUD facts (player competitive colors/clans, place names, weapon item/clip/reserve/paint) with its own cache; `hudassets` loads local CS2 HUD icons/portraits/font/radar and optional DemoLab-saved avatars; `hud.rs`+`hudassets` draw score bar, player plate, kill feed, weapon/ammo, radar and Tab scoreboard; `overlay.rs` projects living-player tags and grenade trails. No network requests are made. Preview integration can reuse screenshot output or later expose selected HUD facts, but should keep CS2 asset loading local and fall back cleanly when assets are absent.
- **Score/history math (`stats.rs`):** `History::new`/`at` computes per-tick kills/assists/deaths/headshots/damage (enemy health actually lost, excluding overkill/friendly damage, resolving side at each event). It is currently `pub(super)` inside `viewer`; if preview/launcher UI needs tick-accurate scoreboards outside the viewer, promote a small pure API/test fixture rather than duplicating damage attribution.
- **World/map primitives (`world.rs`, `world/cache.rs`, `world/probes.rs`, `world/skybox.rs`):** `World::load` reads installed `maps/de_dust2.vpk` + `pak01_dir.vpk`, decodes map geometry/materials/lightmaps/skybox/probes/particles, writes a compressed mesh cache (`world/cache.rs`) keyed by map/pak size/mtime, and `world.rs` currently hardcodes `MAP`, `maps/de_dust2` lightmap names and `materials/skybox/sky_de_dust2.vmat`. `hudinfo`/`hud.rs` also hardcode Dust II radar transform/asset. **Multi-map next:** derive the map name from the demo header (and/or a `--map`/descriptor), parameterize `world::MAP`, lightmap/skybox paths, radar texture/overview transform and cache filename/cache key, then validate each map's mesh/lighting/materials and adjust `locate()`/`Demo::load` checks; keep a clear unsupported-map error until a map is validated.
- **Capture/headless seam (`viewer.rs` `DUST_SHOTS`/`DUST_SHOT_CAMS`/`DUST_SHOT_CAM`/`DUST_SHOT_FROM`/`DUST_SHOT_CINEMA`, `DUST_CAPTURE*`):** the viewer can already render paused true-view or fixed free-camera frames with HUD/effects at explicit ticks and save PNGs, then exit (wrapped by `scripts/replay-shots.js` on Xvfb/hidden desktop). This is the readiest first-party real-map preview primitive for Electron: an opt-in "real map look-ahead" that shells out to the viewer hidden and returns frames, clearly labelled as requiring installed CS2/GPU. It is not a live embedded preview; for faster/no-asset preview keep `clipPreview.js` SVG/synthetic/local `map.bin` blockout. Reuse `RecordingPlan`/camera fields when adding a preview camera path so framing stays aligned with the sidecar planner.
- **Suggested next steps (smallest first):** (1) wire the existing `replay3d.open` status/error and `--csgo` path into the first-party preview UI/action; (2) add a small deterministic CLI/JSON preview contract (camera path, tick range, player, optional HUD/cinema flag) to the viewer and consume captured frames or exported pose/score facts; (3) parameterize Dust II-specific constants and validate a second map; (4) only then consider embedding/offscreen streaming or shared planner code. Keep GPU/CS2 asset validation manual/opt-in and do not add network/asset downloads.

## Visibility and geometry caveats

- `geometry.js` downloads an awpy-data `geometry.zip` (about 57 MB) on demand into `<userData>/geometry/`, verifies the SHA-256 when the manifest provides it, and loads per-map `.mesh` files.
- `sight.js`/`integrity.js` cast rays against static collision geometry to estimate line of sight between players. It does **not** model smokes, moving doors, bullet penetration or visibility through effects; when a map mesh is missing, radar spotting (`approximate_spotted_by`) is the fallback and lags quick peeks.
- Therefore reaction time, time-to-damage, crosshair placement and "enemy came into view" signals are estimates. Show confidence/caveats in the UI and never present them as proof of intent or cheating.
- The geometry download currently resolves the latest awpy-data release and checks the manifest SHA-256 when present; future hardening should pin/record the exact release/hash and support an offline cache cleanly (ADR-0009/0012).

## Open questions

- Which maps appear in the group's demos, and are any missing from `maps.json`?
- Is Rush still played? If not, simplify Rush-specific radar/parser handling when rebuilding the parser.
- Should geometry be bundled/pinned for offline use, or remain an explicit on-demand download?
- Continue with multi-map 3D replay (Dust II works on Windows and Linux; map package/lightmap parameterisation and per-map validation remain); use the documented preview seams next.
- Which map's assets/demos are available on the Windows validation host for real GPU/CS2 replay and screenshot comparison? (Remains environment-dependent.)
