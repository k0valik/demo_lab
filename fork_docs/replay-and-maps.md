# Replay and map strategy

Status: design note for ADR-0012. The standard 2D radar replay is the review replay; the 3D viewer is now **unfrozen/first-party intended work** (merged from `origin/feat/linux-3d-replay`, branch retained), runs on Windows and Linux, and is the intended primitive base for first-party 3D replay/preview integration. Linux+Windows Cargo CI, release/packaging integration and launcher/status seams are in place; **map-generic descriptor-driven loading landed on `feature/replay-multimap` (2026-12-26)** with local geometry/cache validation for five maps; textured/GPU/Windows validation and deeper 3D preview integration remain next.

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
4. Run the read-only coverage audit (see below) and add a regression test/fixture if a map reveals a coordinate/lower-floor bug.

### Coverage audit (2026-12-26, local 12-demo corpus)

Read-only tooling: `node scripts/audit-radars.js [--demo-dir <dir>|--local-demos] [--positions] [--json] [--out <file>]`.
It validates `maps.json` transforms/rooms, every referenced PNG (existence/PNG header/1024 px size),
unreferenced images, launcher/Rust descriptor consistency, demo-header map resolution (exact entries,
`_(night|v\d+)` fallbacks, unknown maps) and optional sampled world-position bounds/lower-level usage.
The pure resolution/transform/room rules live in `src/lib/radarMaps.js` (shared by the renderer and
the audit script; tests in `tests/radar-maps.test.js` + `tests/map-geometry-ui.test.js`).

- **Local corpus result: covered.** The 12 local demos use 7 maps — `de_dust2` (3), `de_inferno` (2),
  `de_ancient` (2), `de_cache` (2), `de_mirage` (1), `de_anubis` (1), `de_nuke` (1). Every map resolves
  to its exact `maps.json` entry (`0` fallbacks, `0` missing maps/images), with all 18 map entries and
  42 radar PNGs present/referenced. Sampled player positions across all 12 demos are 0 out of bounds
  on the overview rectangle (10,060 position samples); `de_nuke` exercises the lower level (`lowerBelow -495`:
  72/880 samples below threshold; `de_nuke_lower.png` present and selected by `onLower`/`radarFrame`).
  `replay/src/map.rs` (18 descriptors) and `replay3d.MAPS` match `maps.json` with 0 transform drift.
- **Rush support confirmed at the 2D metadata/module level:** `rush_001` has 20 room entries with 20
  room PNGs; `bestRoom` multi-room selection, room frames and whole-hotel fallback are unit-tested;
  all room rectangles are inside the overview except `convoy` (extends 1,204 world units below the
  overview bottom — flagged as a warning; a real Rush demo is still needed to judge whether the
  whole-hotel view should cover it or if convoy rooms always use the room image). No Rush demo is in
  the 12-demo local corpus, so Rush position alignment is not runtime-validated yet.
- **Asset anomaly flagged, not faked:** `rush_001_room401.png` is 1024×1025 (all other 41 PNGs are
  1024×1024); it is drawn scaled into the 1024 px canvas. Regenerate from source rather than editing
  the inherited PNG by hand.
- **Extraction blockers on this Linux host:** `scripts/extract-radars.js` requires
  `Source2Viewer-CLI.exe` (ValveResourceFormat `cli-windows-x64.zip`) and a complete CS2 install with
  `game/csgo/pak01_dir.vpk`. The local partial Steam download only has `pak01_000..382.vpk`/map VPKs
  (no `pak01_dir.vpk`), and no Source2Viewer/VRF CLI is installed, so extraction/regeneration cannot run
  here. Exact command when available (Windows or Wine + complete CS2):
  `node scripts/extract-radars.js <path>\Source2Viewer-CLI.exe "<Steam>/steamapps/common/Counter-Strike Global Offensive/game/csgo"`,
  then re-run `node scripts/audit-radars.js --positions --json` and add a regression test if a map
  reveals a bug. Partial map VPKs present without radar metadata (`de_cbble`, `de_eldorado`,
  `de_poseidon`, `ar_pool_day`, vanity variants) are not used by any local demo; add them via the
  same extraction flow if the friend group plays them.

### Open map work

- Add radar metadata/images for maps outside the 12-demo local corpus if the friend group plays them
  (needs complete CS2 `pak01_dir.vpk` + Source2Viewer-CLI; see blockers above).
- Runtime-validate Rush room alignment and the `convoy` overview-bounds question with a real Rush demo;
  re-check `rush_001_room401.png` dimensions when assets are regenerated. Rush-specific parser/radar
  handling stays for now (do not remove prematurely while parser rebuild depends on it).
- Offline/asset regeneration remains Windows/Source2Viewer-dependent for radar extraction; generated
  assets stay committed (audit tooling runs on Linux).

## Standalone 3D viewer (map-generic, locally validated on five maps)

- `replay/` is a separate Rust application (`eframe`/`glow`/`awpy`/`heatel`/`rodio`/`egui_extras`) vendored from the upstream `feat/3d-replay` branch tip. It reconstructs map geometry, lighting, skinned players/weapons/viewmodels, death clips, HUD/scoreboard/radar, smoke/grenades/impacts and audio, with match and per-map geometry caches. Originally Dust-II-only/hardcoded; now descriptor-driven (`replay/src/map.rs`).
- **Map-generic loading (2026-12-26, branch `feature/replay-multimap`):**
  - Central `map::MapDescriptor` table mirrors the 18 standard map entries from `src/renderer/radar/maps.json` (`ar_baggage`, `ar_shoots`, `ar_shoots_night`, `cs_italy`, `cs_office`, `de_ancient`, `de_ancient_night`, `de_ancient_v1`, `de_anubis`, `de_cache`, `de_dust2`, `de_inferno`, `de_mirage`, `de_nuke`, `de_overpass`, `de_train`, `de_vertigo`, `rush_001`) with normalized safe map names (`[a-z0-9_-]`, max 64, path/traversal rejection), per-map VPK/world/entities/lightmap paths, embedded overview transform `(x, y, scale, lower_below)`, radar overview metadata/texture paths (upper/lower), overview resource path and `<map>-mesh.lz4` cache name. `--list-maps` lists them; unknown maps fail with a clear unsupported-map error listing the supported set. `--map <name>` overrides/supplies a missing header map (errors on mismatch with the demo header); the map is otherwise derived from the demo header (`Demo::resolve_map`/`Demo::load_for`).
  - World/lighting/skybox: lightmaps use `maps/<map>/lightmaps/...`; direct-shadow encoding varies per map (BC4/BC5/BC7) and is loaded/uploaded in its native compression format rather than hardcoding BC7; sun direction comes from each map's `light_environment` angles (Dust II constant is only a labelled fallback for entity-less files); sky material is selected from `env_cubemap_fog`/`env_sky` entities; the skybox prefab is parsed safely from `skybox_reference.targetMapName` (`maps/prefabs/...vmap` -> `.vpk`/resource root) with world nodes derived from `m_worldNodes`; lamps/probes/particles/smoke retain existing fallbacks. Missing models/materials during geometry decode skip with diagnostics and a neutral fallback material; missing `pak01_dir.vpk` is handled with explicit warnings and geometry-only `--check-map` validation (full `World::load` still requires the shared package for materials/textures/models/audio/HUD and says so actionably).
  - Cache: filename/key per map (`<map>-mesh.lz4`, key includes map name/VPK metadata, optional pak01 metadata presence or absence, preprocessing version 5); stale/other-map cache headers rejected; cache limits raised to 16M vertices / 64M indices (Inferno-scale); `DUST_REPLAY_CACHE_DIR` isolates validation caches.
  - HUD/radar: radar transform and upper/lower texture paths from the descriptor (no Dust II `RADAR_POS`); radar images load per map from `pak01_dir.vpk` (`panorama/images/overheadmaps/<map>_radar_psd.vtex_c`/`_tga`, lower images when `lower_below` exists); missing `pak01`/images log a diagnostic and draw markers without an overview texture; per-map bombsite labels are descriptor entries (currently calibrated for Dust II only). `Viewer` carries its map descriptor/radar data and renders the map title dynamically; opening a different-map demo reloads the world/renderer/radar and updates the window title. HUD asset loading keeps its icon/font/avatar fallbacks when package files are absent.
  - Launcher (`src/lib/replay3d.js`): `MAPS` mirrors the descriptor list; status/open support all listed maps (case-normalized), clear unsupported-map error otherwise; `scripts/replay-shots.js` picks the first supported-map demo.
  - **Local validation (Linux, 2026-12-26, partial Steam download without `pak01_dir.vpk`):** `cargo fmt --check`, Clippy `-D warnings`, non-ignored `cargo test --locked` (52 passed / 7 ignored, incl. new descriptor/normalization/cache-key/overview/lit-path/skybox-entity/missing-asset synthetic tests), debug build and `--check-map` geometry/cache validation on `de_dust2` (4,386,818 vertices / 4,541,903 triangles), `de_inferno` (8,411,790 / 8,416,039; exposed the old 8M cache limit and fixed to 16M), `de_cache` (3,599,725 / 3,012,041; 65 external models skipped), `de_ancient` (6,660,491 / 8,040,646; 6 skipped), `de_nuke` (4,167,499 / 3,555,865; 1 skipped). All five passed entities, irradiance + direct-shadow lightmap loading (BC4/BC5/BC7 formats), skybox prefab package entries, sky-material path resolution, mesh-cache write/read roundtrip (`verified=true`) and cache-hit re-read. Expected warnings remain for missing `pak01_dir.vpk` (sky cube, radar image, materials/textures/HUD/audio). Real GPU/textured playback with complete assets was not run; release build and Windows validation are delegated to CI/host.
- It runs on both Windows (`dust-replay.exe`) and Linux (`dust-replay`, native/Flatpak/Snap Steam discovery, X11 + Wayland); `replay3d.js`, `Start 3D Replay.bat` and packaging `extraResources` wire it into the app. `pnpm run replay:shots` captures hidden-desktop/Xvfb screenshots for testing.
- **CI/build (2026-12-25; tests updated 2026-12-26):** `.github/workflows/replay.yml` runs on relevant replay/launcher/packaging changes and manual dispatch on `ubuntu-latest` + `windows-latest`, pinned to Rust `1.100.1` (`replay/rust-toolchain.toml`): `cargo fmt --check`, `cargo clippy --locked --all-targets -- -D warnings`, `cargo test --locked` (non-ignored; 52 unit tests locally on Linux, 7 asset/GPU/demo tests stay ignored) and `cargo build --locked --release`, then verifies/uploads the Linux and Windows release binaries. Linux installs `pkg-config`, `libasound2-dev`, `libx11-dev`, `libxkbcommon-dev`, `libwayland-dev`; Windows uses the MSVC toolchain. No CS2 install, GPU, HLAE or real demo is needed in CI; opt-in ignored tests stay manual (`DUST_TEST_DEMO`, `CS2_GAME_DIR`, `CS2_MAP`, `DUST_MUTE`, `--ignored`). Both matrix jobs passed in CI run [51702420952](https://github.com/k0valik/demo_lab/actions/runs/51702420952) (commit `d77a278`) before this change; this branch's CI run remains to be observed after push.
- **Packaging/release:** `package.json` `extraResources` packages `replay/target/release/dust-replay.exe` (Windows) and `dust-replay` (Linux) into `resources/replay/`. `scripts/dist.js` fails clearly if that binary is missing, and `.github/workflows/release.yml` builds/verifies the Windows viewer before `pnpm run dist` (sharing the pinned Rust `1.100.1` toolchain/cache with the FragLight sidecar build). `src/lib/replay3d.js` resolves packaged or source binaries for both platforms, reports status (`ready`/`buildable`/`building`/`running`), supports all descriptor maps, forwards `--tick`/`--player` and an optional `--csgo` folder; launcher/packaging tests cover both platforms (`tests/replay3d.test.js`; main CI covers renderer changes). Release-workflow replay wiring is static/test-only here; no tag, installer build or release dry-run was run.
- Current direction (2026-12-25/26): unfrozen/first-party intended work merged into the long-standing feature branch (`origin/feat/linux-3d-replay` retained); keep Linux and Windows support, Cargo CI for both platforms, integrate into first-party 3D replay/preview, and validate remaining maps. **What remains environment-dependent:** real CS2/Vulkan/OpenGL GPU playback, installed CS2 assets (`pak01_dir.vpk` materials/textures/models, HUD icons/fonts/radar images, avatars, sky cubes), real demo parsing/audio, per-map lighting/effects calibration and headless screenshot comparison are not validated in CI; they need a machine with the installed game, a GPU/display (or Xvfb/llvmpipe) and gitignored local demos. Full `World::load` currently fails clearly without `pak01_dir.vpk`; use `--check-map` on partial installs. Non-Dust-II shader assumptions (fixed exposure scale, lightmap shadow channel/lamp semantics, downlight direction, bombsite markers) remain approximate pending GPU validation.

### First-party 3D preview integration seams (2026-12-25)

Inspected `replay/src` primitives and the existing launcher contract; no viewer rewrite or Electron embedding was done. Concrete seams and next steps:

- **Launcher contract (`replay3d.js` ↔ `replay/src/main.rs`/`viewer.rs`):** `Replay3d.open()` spawns the viewer with `demo --tick <n> --player <steamid> [--csgo <game/csgo>]` (`--size WxH`, `--window-pos x,y`, `--map <name>` also exist). `Viewer::start_at` clamps the tick and resolves a SteamID64 or case-insensitive player name; `status()` exposes `maps` (the full descriptor list, no longer `['de_dust2']`), `platformSupported`, `supported` (per normalized map), `ready`, `buildable`, `building`, `running`. Packaged path is `resources/replay/dust-replay(.exe)`; development fallback is `replay/target/release/`. This is already a clean preview-entry seam: pass the candidate's tick/player and optional CS2 path; later add explicit preview flags (e.g. `--size`, clip window/camera preset) without embedding the viewer.
- **Recorded camera/true-view primitives (`camera.rs`):** `camera::read` expands recorded pawn/controller fields into `Track` poses once at import: eye height, crouch (`duck`), FOV zoom start/target/time/rate (smoothstep over demo ticks), view-punch decay marker and gloves per side. Any preview that needs faithful POV/zoom/punch should consume these same `Pose` fields rather than re-deriving approximations; line-of-sight/timing previews can share the semantics if the camera logic is later extracted into a reusable module (it is currently crate-private and depends on `awpy`).
- **HUD/data extraction (`hudinfo.rs`, `hudassets.rs`, `hud.rs`, `overlay.rs`):** `hudinfo::read` parses demo-only HUD facts (player competitive colors/clans, place names, weapon item/clip/reserve/paint) with its own cache; `hudassets` loads local CS2 HUD icons/portraits/font/radar and optional DemoLab-saved avatars; `hud.rs`+`hudassets` draw score bar, player plate, kill feed, weapon/ammo, radar and Tab scoreboard; `overlay.rs` projects living-player tags and grenade trails. No network requests are made. Preview integration can reuse screenshot output or later expose selected HUD facts, but should keep CS2 asset loading local and fall back cleanly when assets are absent.
- **Score/history math (`stats.rs`):** `History::new`/`at` computes per-tick kills/assists/deaths/headshots/damage (enemy health actually lost, excluding overkill/friendly damage, resolving side at each event). It is currently `pub(super)` inside `viewer`; if preview/launcher UI needs tick-accurate scoreboards outside the viewer, promote a small pure API/test fixture rather than duplicating damage attribution.
- **World/map primitives (`world.rs`, `world/cache.rs`, `world/probes.rs`, `world/skybox.rs`, `map.rs`):** `World::load(dir, map)` reads the descriptor's installed `maps/<map>.vpk` + optional `pak01_dir.vpk` (required for full load; geometry-only `World::check` works without it), decodes map geometry/materials/lightmaps/skybox/probes/particles with fallbacks for missing materials/models, writes a compressed per-map mesh cache (`<map>-mesh.lz4`) keyed by map name/VPK/optional pak metadata + preprocessing version, and resolves skybox/sky material/sun from the map's entities. `Demo::resolve_map`/`load_for`, `locate()`, `main.rs` UI/CLI and `hud.rs`/`hudassets.rs` radar transform/assets are map-generic with safe name normalization and clear unsupported/missing-asset errors. The old Dust II constants (`world::MAP`, `maps/de_dust2` lightmap/skybox/sky material paths, `RADAR_POS`, `dust2-mesh.lz4`, `MAPS = ['de_dust2']`) are removed/deprecated; `--check-map`/`--list-maps` and ignored test `installed_map_geometry_and_cache_roundtrip` replace manual checks. Local geometry/cache validation covers dust2/inferno/cache/ancient/nuke on partial assets; textured/GPU per-map lighting/skybox/radar image validation remains. The old `non-Dust-II` caveat now only covers shader/lamp/exposure/bombsite calibration and complete-install assets.
- **Capture/headless seam (`viewer.rs` `DUST_SHOTS`/`DUST_SHOT_CAMS`/`DUST_SHOT_CAM`/`DUST_SHOT_FROM`/`DUST_SHOT_CINEMA`, `DUST_CAPTURE*`):** the viewer can already render paused true-view or fixed free-camera frames with HUD/effects at explicit ticks and save PNGs, then exit (wrapped by `scripts/replay-shots.js` on Xvfb/hidden desktop). This is the readiest first-party real-map preview primitive for Electron: an opt-in "real map look-ahead" that shells out to the viewer hidden and returns frames, clearly labelled as requiring installed CS2/GPU. It is not a live embedded preview; for faster/no-asset preview keep `clipPreview.js` SVG/synthetic/local `map.bin` blockout. Reuse `RecordingPlan`/camera fields when adding a preview camera path so framing stays aligned with the sidecar planner.
- **Suggested next steps (smallest first):** (1) wire the existing `replay3d.open` status/error and `--csgo` path into the first-party preview UI/action; (2) add a small deterministic CLI/JSON preview contract (camera path, tick range, player, optional HUD/cinema flag) to the viewer and consume captured frames or exported pose/score facts; (3) validate complete-install GPU playback/textured assets and per-map lighting/radar/HUD fidelity beyond the five locally geometry-validated maps; (4) only then consider embedding/offscreen streaming or shared planner code. Keep GPU/CS2 asset validation manual/opt-in and do not add network/asset downloads.

## Visibility and geometry caveats

- `geometry.js` reads per-map `.mesh` files only from the local `<userData>/geometry/` cache. The optional awpy-data `geometry.zip` (pinned release `2000955`, ~45 MiB) is installed only on explicit first-use consent or from Settings → Dependencies through the verified `builtin-download` executor (size/SHA-256 checked; legacy local cache accepted); skipping keeps the radar fallback and analysis never downloads.
- `sight.js`/`integrity.js` cast rays against static collision geometry to estimate line of sight between players. It does **not** model smokes, moving doors, bullet penetration or visibility through effects; when a map mesh is missing, radar spotting (`approximate_spotted_by`) is the fallback and lags quick peeks.
- Therefore reaction time, time-to-damage, crosshair placement and "enemy came into view" signals are estimates. Show confidence/caveats in the UI and never present them as proof of intent or cheating.
- The geometry pack is pinned/recorded exactly in the unified runtime manifest (`vendor/runtime-dependencies/PIN.json`, release `2000955` + SHA-256) and served from the local offline cache; no latest-release lookup or hidden download exists (ADR-0009/0012).

## Open questions

- Which maps appear in the group's demos, and are any missing from `maps.json`?
- Is Rush still played? If not, simplify Rush-specific radar/parser handling when rebuilding the parser.
- Should geometry be bundled/pinned for offline use, or remain an explicit on-demand download?
- Complete real GPU/CS2-asset validation for the map-generic 3D replay (five maps validated locally for geometry/cache/lightmaps/skybox/entities; textured playback, complete-install radar/HUD/sky cubes, per-map lighting fidelity and Windows behavior remain) and use the documented preview seams next.
- Which map's assets/demos are available on the Windows validation host for real GPU/CS2 replay and screenshot comparison? (Remains environment-dependent.)
