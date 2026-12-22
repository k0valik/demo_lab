# Replay and map strategy

Status: design note for ADR-0012. The standard 2D radar replay is the review replay; the standalone 3D viewer is an inherited/frozen feature, not an active development target.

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

## Standalone 3D viewer (inherited/frozen)

- `replay/` is a separate Rust application (`eframe`/`glow`/`awpy`/`heatel`) that reconstructs Dust II geometry/materials; `replay3d.js`, `Start 3D Replay.bat` and a packaging `extraResources` entry wire it into the app.
- It is Dust II-specific and WIP/noncompiling per upstream commit message; supporting more maps is a much larger effort than 2D radar metadata.
- Current direction: leave it as an inherited/frozen feature (ADR-0015). Do not expand, fix or remove it unless it blocks the core demo workflow or has a security issue; no Cargo CI by default.

## Visibility and geometry caveats

- `geometry.js` downloads an awpy-data `geometry.zip` (about 57 MB) on demand into `<userData>/geometry/`, verifies the SHA-256 when the manifest provides it, and loads per-map `.mesh` files.
- `sight.js`/`integrity.js` cast rays against static collision geometry to estimate line of sight between players. It does **not** model smokes, moving doors, bullet penetration or visibility through effects; when a map mesh is missing, radar spotting (`approximate_spotted_by`) is the fallback and lags quick peeks.
- Therefore reaction time, time-to-damage, crosshair placement and "enemy came into view" signals are estimates. Show confidence/caveats in the UI and never present them as proof of intent or cheating.
- The geometry download currently resolves the latest awpy-data release and checks the manifest SHA-256 when present; future hardening should pin/record the exact release/hash and support an offline cache cleanly (ADR-0009/0012).

## Open questions

- Which maps appear in the group's demos, and are any missing from `maps.json`?
- Is Rush still played? If not, simplify Rush-specific radar/parser handling when rebuilding the parser.
- Should geometry be bundled/pinned for offline use, or remain an explicit on-demand download?
- Leave the 3D viewer dormant as-is? Current preference: keep inherited/frozen, do not iterate (ADR-0015).
