# 3D replay

Open `Start 3D Replay.bat` on Windows, or run `replay/target/release/dust-replay` on Linux, or
drop an uncompressed CS2 `.dem` onto it. Open another demo with Ctrl+O or drop it onto the
window. Playback starts paused at the end of the first freeze time.

The viewer runs locally without Electron, Steam or CS2 running. It needs the **installed** game
files and a desktop OpenGL 4.2 GPU with BPTC support. It looks for the Steam library automatically
(native, Flatpak and Snap on Linux; Program Files and Steam drives on Windows). If needed, choose
the `game/csgo` folder containing the map package `maps/<map>.vpk` and `pak01_dir.vpk` (shared
materials, textures, models, sounds and HUD assets), or set `CS2_GAME_DIR` to that folder (or
`DEMOLAB_STEAM_DIR` to a Steam root).

Maps are **generic and descriptor-driven** (`replay/src/map.rs`): the map name comes from the
demo header (or `--map <name>` override, which must match the header when both are present).
Supported descriptors currently cover all 18 standard maps in `src/renderer/radar/maps.json`:
`ar_baggage`, `ar_shoots`, `ar_shoots_night`, `cs_italy`, `cs_office`, `de_ancient`,
`de_ancient_night`, `de_ancient_v1`, `de_anubis`, `de_cache`, `de_dust2`, `de_inferno`,
`de_mirage`, `de_nuke`, `de_overpass`, `de_train`, `de_vertigo`, `rush_001`. Each descriptor
centralizes the map VPK path, world/entities/lightmap paths, per-map radar overview transform
and texture asset paths, skybox prefab lookup from the map's `skybox_reference` entity, sky
material selection from its `env_sky`/`env_cubemap_fog` entities, sun direction from
`light_environment` angles, and the per-map mesh cache filename/key (`<map>-mesh.lz4`). Unknown
or malformed map names fail with a clear unsupported-map error listing the supported maps.

## Controls

| Input                | Action                                                        |
| -------------------- | ------------------------------------------------------------- |
| Space                | Play or pause                                                 |
| Left / Right         | Seek five seconds                                             |
| Shift + Left / Right | Pause and step one tick                                       |
| Up / Down            | Previous or next round                                        |
| Drag the timeline    | Scrub anywhere in the match                                   |
| Click a red tick     | Go to the attacker's POV two seconds before the kill          |
| ⏮ ⏪ ⏸ ⏩ ⏭          | Previous round, back 5 s, play/pause, forward 5 s, next round |
| 1 through 0          | Choose a player in dropdown order                             |
| [ / ]                | Previous or next living player                                |
| Hold Tab             | Scoreboard                                                    |
| Shift + F2           | Show or hide playback controls while keeping the match HUD    |
| F                    | Toggle free camera at the current eye position                |
| Drag in free camera  | Look around                                                   |
| WASD, Q / E, Shift   | Fly, descend / ascend, boost                                  |
| H / F11              | Toggle cinema mode / fullscreen                               |

Turn off **Follow alive** to stay with the selected player after death. Use the speed buttons
to play at 0.25× through 8×.

## Build and check

The launcher builds the executable if absent. Linux and Windows builds are checked by CI
(`.github/workflows/replay.yml`, pinned Rust `1.100.1` from `replay/rust-toolchain.toml`): formatting,
Clippy, non-ignored unit tests and a release build; ignored tests that need a local demo, installed
CS2 assets or a GPU stay opt-in (CI needs no CS2 install or GPU). For a fresh **Windows** build, install Rust stable
with the MSVC toolchain and Visual Studio C++ Build Tools, then run these commands from `replay`:

```powershell
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo build --locked --release
cargo test --locked
$env:DUST_TEST_DEMO = 'D:\Demos\match.dem'
$env:CS2_GAME_DIR = 'D:\SteamLibrary\steamapps\common\Counter-Strike Global Offensive\game\csgo'
$env:DUST_MUTE = '1'
cargo test --locked --release -- --ignored
.\target\release\dust-replay.exe --benchmark --window-pos '-1900,380' "$env:DUST_TEST_DEMO"
```

Geometry/asset validation without a GPU or a complete install (for example with a partial Steam
download that has `maps/<map>.vpk` but lacks `pak01_dir.vpk`):

```powershell
.\target\release\dust-replay.exe --list-maps
.\target\release\dust-replay.exe --check-map de_dust2 --csgo "$env:CS2_GAME_DIR"
.\target\release\dust-replay.exe --check-map de_inferno --csgo "$env:CS2_GAME_DIR"
```

For **Linux (Ubuntu)** install Rust stable, the linker and the ALSA development headers (the audio
backend uses cpal/ALSA), then run these commands from `replay`:

```bash
sudo apt install -y build-essential pkg-config libasound2-dev xvfb
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo build --locked --release
cargo test --locked
export DUST_TEST_DEMO=/path/to/match.dem
export CS2_GAME_DIR="$HOME/snap/steam/common/.local/share/Steam/steamapps/common/Counter-Strike Global Offensive/game/csgo"
export DUST_MUTE=1
cargo test --locked --release -- --ignored
./target/release/dust-replay --benchmark "$DUST_TEST_DEMO"
```

Local geometry/cache validation works with partial installs (no `pak01_dir.vpk`, no GPU):

```bash
./target/release/dust-replay --list-maps
DUST_REPLAY_CACHE_DIR=/tmp/replay-cache \
  ./target/release/dust-replay --check-map de_dust2 --csgo "$CS2_GAME_DIR"
# cached second run reports hit=true; supported locally validated maps:
# de_dust2, de_inferno, de_cache, de_ancient, de_nuke
# ignored Rust test equivalent:
CS2_GAME_DIR="$CS2_GAME_DIR" CS2_MAP=de_inferno \
  cargo test --locked --release installed_map_geometry_and_cache_roundtrip -- --ignored
```

`--check-map` validates the descriptor paths, decodes or loads the compressed mesh cache (raising
the defensive cache limits to 16M vertices / 64M indices for Inferno-scale maps), runs a
write/read cache roundtrip on a miss, loads the map's irradiance and direct-shadow lightmaps,
checks the `skybox_reference` prefab package entries, resolves the sky material and radar overview
image paths, and prints actionable warnings for missing `pak01_dir.vpk`, missing sky material/cube,
missing radar texture or skipped external world models. It never downloads assets. Full `World::load`
still requires `pak01_dir.vpk` for materials, textures, models, audio and HUD assets and fails with
a clear message pointing to `--check-map` when it is missing; `--map <name>` overrides/supplies a
missing demo-header map name (and errors if it conflicts with the header).

CI installs `pkg-config`, `libasound2-dev`, `libx11-dev`, `libxkbcommon-dev` and `libwayland-dev`
on Ubuntu; X11/Wayland are loaded dynamically by `eframe`/`glutin` at runtime. `pnpm run dist` requires
the release binary (`replay/target/release/dust-replay.exe` on Windows, `dust-replay` on Linux) and
fails with a clear message if it is missing; the Windows release workflow builds it before packaging.

The viewer builds with both X11 and Wayland (`eframe` features `x11` and `wayland`), so it runs on
Ubuntu's Wayland desktop and under XWayland/X11. Cross-compiling for Windows needs the MSVC target;
Linux binaries are named `dust-replay` (Windows `dust-replay.exe`).

The benchmark disables VSync, waits for GPU completion each frame, discards 90 warmup
frames and measures the following 900 frames across several player perspectives.
The example position is for a secondary display to the left of the primary. Adjust it for your desktop.
The benchmark exercises the renderer, HUD and a silent 48 kHz stereo mixer. It reports
the number of cues mixed and never opens an audio device. The ignored tests check demo parsing,
animation sound markers and muted audio decoding separately.
It prints load times, frame times and window dimensions to stderr. Interactive playback
uses VSync and stops continuous rendering when paused.

## Headless screenshots and comparison

From the repository root, capture whole-window PNGs without popping a window:

```bash
pnpm run replay:shots -- --ticks 96342,96800
```

It builds the release viewer unless `--no-build` is passed, picks the first supported-map demo in
`demos/` (or pass `--demo` / `DUST_TEST_DEMO`), and writes PNGs plus `manifest.json` under the
gitignored `screenshots/replay-<timestamp>/` folder. On Linux it uses `xvfb-run`
(`sudo apt install xvfb`) through `tools/cmp/hidden.sh`; on Windows it uses the hidden desktop in
`tools/cmp/hidden.ps1`. Useful options: `--player <steamid|name>`, `--cam x,y,z,pitch,yaw`,
`--cams name=tick:...`, `--size 1600x900`, `--cinema`, `--visible` (current desktop instead of hidden),
`--csgo <game/csgo>`, `--timeout <ms>`. Linux software rendering via Xvfb/llvmpipe works but is slower
than a GPU; hardware GPU runs use the normal desktop or an X11/Wayland session.

`tools/cmp/cmp.py` compares reference CS2 clips (recorded on Windows with `cs2rec.js` through HLAE)
with viewer shots on either OS. See `tools/cmp/README.md` for details.

## What the viewer reconstructs

Awpy decodes the demo into per-player tracks, rounds, events, item drops and projectile
positions. The viewer interpolates recorded position and eye angles between ticks.
True view also reads eye height, crouch amount, zoom levels and view punch from
the recorded player and camera fields. Zoom uses the recorded start, target and
duration with a smooth interpolation curve. Missing fields fall back to estimated
eye height, a single zoom level and event-based camera motion.

**Models and animation.** Players use the recorded character definition for each round, resolved
through the installed item catalog. Missing definitions use Phoenix for T or SAS for CT.
The bodies, first-person sleeves and gloves are skinned on the GPU, driven by CS2's AnimGraph 2 locomotion graphs from demo velocity, stance,
air time and aim pitch, with draw, reload and shoot layers timed from demo events. True view
shows the first-person arms, gloves and viewmodel animations. Weapons use the game's
models, including knife variants and Dual Berettas, without skins. Dead players play one
of CS2's death clips, chosen by the direction of the fatal hit, at ragdoll pace and stay down
until the round ends.
Dropped weapons and grenades, defuse kits from dead CTs and the dropped or planted C4 lie
on the ground with their game models until picked up or the next round.

**Grenades.** Projectiles fly with their game models, interpolated per tick. Smoke
fills the 32x32x32 voxel grid (20 units per cell) that CS2 records on the smoke
projectile: its open cells and emission seeds. Demos without that data fall back to a
grid flood-filled from the map's triangles. A ray marcher uses the
installed smoke material and its 3D noise texture, with a procedural fallback. Scene
depth clips the smoke at walls and players. Spectator X-ray outlines remain visible
through dense smoke. Growth, fading and disturbance are reconstructed from demo time,
so seeking directly to a tick produces the same cloud. HE grenades leave
a brief wake in smoke. At detonation a flash lights the cloud before a larger gap
opens and sunlight reaches the floor through it. The gap closes after about three seconds, with the top of the cloud recovering
last. Smoke reaches cells behind a corner only by flowing around it. A short march towards the sun
shades each billow and the folds between them. Gunfire leaves channels that stay open for about half a second, based on recorded impacts near the shooter's
aim, or the aim direction when impacts are missing. The recorded fade flag ends the cloud. The simulation approximates CS2's
flow, team tint, lighting and timing. The demo records which cells smoke may reach, not
a density field for each frame. Flashbangs flare and a flashed POV fades back in using the recorded blind
duration. Deployed decoys emit sparks and wisps of smoke. Their simulated bursts use an
estimated cadence because the demo omits individual decoy shots.

Molotovs and incendiaries use separate flame sheets from the installed game. The viewer
reads where and when each patch of fire ignited from the demo and estimates the spread
when those fields are missing. HE blasts and ground fire light nearby surfaces and leave
scorch marks. Individual particles are reconstructed from demo time so seeking back
repeats the same effect.

**Shots and damage.** Shots show muzzle
flashes and tracers. Sparks and wall marks use recorded impact coordinates when available,
otherwise a ray from the player's recorded aim. The fallback misses spread and penetration.
Hit spray and nearby stains follow damage events. Punch recovery, damage shake
and the scope mask are approximations.

**Spectator overlays.** As in CS2's demo spectator view, living players glow in their team color
through walls, with hidden parts darkened, and carry a tag with weapon icon, name and health.
Grenades leave a thin trajectory trail in the thrower's team color for 2.5 s. A hit shows a red glow
on the screen edge facing the attacker. After the spectated player dies, the camera orbits their
corpse, turning with their recorded view, for 3.09 s after the kill. Follow alive then cuts to the
killer, or the next living player if the killer is dead, as CS2's spectator does.
First-person arms wear the player's recorded gloves, without paint kits.

**Lighting.** Each map uses its own baked irradiance and shadow masks (BC6H irradiance; direct
shadow masks may be BC4/BC5/BC7 depending on the map and are uploaded in their native GPU format),
sun direction from its `light_environment` entity, tunnel lamps, vertex-painted materials, cubemap
fog and miniature skyline. Moving models sample local ambient light probes. A static depth map
shadows models and props, and a per-frame player depth map casts shadows onto the map. The
renderer applies the map's filmic curve and colour correction with an exposure scale calibrated
against Dust II frames (approximate for other maps until per-map GPU frame validation). Freeze
time adds a desaturated grade. Lightmap channel/lamp and fog/exposure calibration for maps beyond
Dust II remains approximate/GPU-unvalidated here.

**HUD.** The score bar, player plate and Tab scoreboard share the game's offline replacement
avatars. The viewer never requests Steam profile photos. The HUD shows health, armor, money,
equipment, the round clock and plant or defuse progress. The radar shows positions, facing,
deaths, the C4, smoke and fire. The ammo counter uses recorded post-shot magazine counts.
Before the first shot and after a reload it assumes a full magazine, so partial pickups can
read high. The kill feed uses Panorama icons for weapons, headshots, wallbangs, noscopes,
through-smoke kills, blinded attackers and flash assists. Tab shows K/A/D, ADR, headshot
percentage, money and equipment. ADR counts enemy health actually lost, excluding
overkill and friendly damage. Its denominator advances when the next round goes live.
Text uses the bundled Noto Sans Bold.

**Audio.** The viewer resolves installed sound events for shots, distant variants, surface-specific footsteps,
jumps, landings, hits, deaths, grenade bounces and detonations, planting, defusing, explosions
and accelerating C4 beeps. Draw and reload sounds follow markers in viewmodel clips.
Short Valve CS2 music cues mark round starts and results. World sounds use distance falloff
and stereo pan. Burning areas track camera movement until the recorded end tick.
Seeking into a fire resumes the loop at the matching sample. Smoke and fire have
separate end cues. Pausing holds active sounds and speeds above 2× mute playback.

**Limitations.** The viewer omits client prediction, audio reverb and occlusion,
moving map objects and translucent
overlays. Timers assume standard competitive settings.
Older demos use the currently installed map layout.

## Test switches

These environment variables are for development:

| Variable                                                       | Effect                                                                                                                                                                                                                      |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--window-pos X,Y` / `DUST_REPLAY_POS`                         | Place the window (e.g. on a second monitor)                                                                                                                                                                                 |
| `--size WxH`                                                   | Window inner size in points, e.g. `1600x900`                                                                                                                                                                                |
| `--player NAME`                                                | Open in this player's eyes (name or SteamID64)                                                                                                                                                                              |
| `DUST_SHOTS=<dir>`, `DUST_SHOT_TICKS=a,b,c`                    | Paused True view of `--player` at each tick, following kills like CS2 (death cam, then the killer) (effects at their age then), whole-window PNG with HUD to `<dir>/shot_<tick>.png`, then exit; window opens without focus |
| `DUST_SHOT_CAM=x,y,z,pitch,yaw`                                | With `DUST_SHOTS`: a fixed free camera (eye position) instead of True view                                                                                                                                                  |
| `DUST_SHOT_CAMS=name=tick:x,y,z,pitch,yaw[:player[:from]];...` | With `DUST_SHOTS`: named shots, each with its own camera (and optionally the spectated player for the HUD and `from` below), saved as `shot_<name>.png`                                                                     |
| `DUST_SHOT_FROM=<tick>`                                        | With `DUST_SHOTS`: the tick the CS2 reference recording started from, for HUD that CS2 replays after a demo skip (the round-1 alert)                                                                                        |
| `DUST_SHOT_CINEMA=1`                                           | With `DUST_SHOTS`: hide the viewer's own bars (like CS2 with `demo_ui_mode 0`)                                                                                                                                              |
| `DUST_FPS_CAP=<fps>`                                           | Frame-rate cap (0 = off). Benchmark and screenshot runs default to 60; benchmark times count only work, not the cap's sleep                                                                                                 |
| `DUST_CAPTURE=<dir>`                                           | Benchmark: dump 3D frames as raw RGBA                                                                                                                                                                                       |
| `DUST_CAPTURE_UI=<dir>`                                        | Benchmark: dump whole-window screenshots, HUD included                                                                                                                                                                      |
| `DUST_BENCH_CHASE=1\|top\|victim\|hit\|nade\|fire`             | Benchmark behind the killer, overhead, at a body, in slow motion on hit, following grenades or looking at fire                                                                                                              |
| `DUST_BENCH_CHASE=burst\|smoke`                                | Slow-motion grenade bursts or matching views before, during and after a blast in smoke                                                                                                                                      |
| `DUST_BENCH_CHASE=zoom`                                        | Replay transitions into high magnification in True view                                                                                                                                                                     |
| `DUST_BENCH_LANDED=1`                                          | With `nade`, hold on where the grenade lands                                                                                                                                                                                |
| `DUST_SCOREBOARD=1`                                            | Always show the scoreboard                                                                                                                                                                                                  |
| `DUST_AUTOPLAY=1`                                              | Start playing without taking focus                                                                                                                                                                                          |
| `DUST_MUTE=1`, `DUST_AUDIO_LOG=1`                              | Decode sounds silently, log each cue                                                                                                                                                                                        |
| `--map <name>`                                                  | Explicit map override/hint (must match the demo header when both exist)                                                                                                                                                     |
| `--check-map <name>` / `--list-maps`                           | Geometry/cache/asset validation without a GPU (`--csgo <folder>` selects the game folder) and supported-map listing                                                                                                        |
| `DUST_REPLAY_CACHE_DIR=<dir>`                                  | Override the replay cache directory (useful for isolated local validation)                                                                                                                                                  |

The viewer stores decoded match data, including player names and IDs, and one compressed
geometry cache per map (`<map>-mesh.lz4`, keyed by map/pak metadata and preprocessing version) in
the OS cache directory: `%LOCALAPPDATA%\DustReplay\cache` on Windows or `~/.cache/dustreplay` on
Linux. The viewer rebuilds a map's cache when the map or package index changes. You can delete the
cache with the viewer closed. The installed game files stay in place.

**Map validation and missing assets.** Locally validated geometry + mesh cache roundtrip on the
partial CS2 download (no `pak01_dir.vpk`): `de_dust2` (4,386,818 vertices / 4,541,903 triangles),
`de_inferno` (8,411,790 / 8,416,039; cache limits raised for this scale), `de_cache`
(3,599,725 / 3,012,041; 65 external models skipped), `de_ancient` (6,660,491 / 8,040,646; 6
skipped), `de_nuke` (4,167,499 / 3,555,865; 1 skipped; multi-level radar lower threshold). All
five also passed entities, irradiance/direct-shadow lightmaps and skybox prefab entry checks; sky
material paths resolved without the shared package. Missing `pak01_dir.vpk` degrades optional
resources (neutral material/texture fallbacks, procedural sky, marker-only radar, HUD fallback
fonts) with diagnostics; it never triggers a hidden download. Real textured/GPU playback,
HLAE/Windows validation, radar-image/HUD icon/sky cube loading from a complete install, and exact
per-map lighting/effects fidelity remain blocked on the standard CS2 install/Windows host.
