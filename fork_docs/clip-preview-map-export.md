# Local cached 3D map export for clip preview

Status: **loader/provider + committed helper implemented; real `de_dust2` geometry exported and
validated locally from the partial CS2 download (2026-12-25).** Material/texture-colored and
desktop/Windows visual validation remain pending until the standard CS2 install (`pak01_dir.vpk`
+ material packs) is complete. This is a local-maintainer workflow only: DemoLab never downloads,
commits or bundles Valve map assets and never launches Source 2 Viewer, CS2, HLAE or the network
from the preview path.

## What DemoLab reads

`src/lib/clipPreviewMap.js` looks only for a local compact `map.bin` at:

```
<userData>/maps3d/<map>/map.bin
```

- Windows `<userData>`: `%APPDATA%\cs2-demolab` (or `DEMOLAB_USERDATA` override).
- Linux `<userData>`: Electron `userData` (`~/.config/cs2-demolab` normally, or `DEMOLAB_USERDATA`).
- `<map>` is normalized lowercase (`[a-z0-9_-]`, max 64 chars; workshop/prefix paths take the last
  component, like FragLight's `safe_map`). Paths are confined under `maps3d/`; no network/search
  fallback exists.
- Missing/invalid/empty files are non-fatal: the preview falls back to the synthetic blockout and
  reports localized notices/warnings (`clipPreview.warn_local_map_*`).

### `map.bin` S3D2 format (FragLight `core/src/scene3d.rs` + `scripts/slim-map.cjs`)

Little-endian binary, all meshes merged, positions in Source coordinates (inches, z up):

| Offset | Contents |
| --- | --- |
| 0 | magic `S3D2` (or older colorless `S3D1`), 4 ASCII bytes |
| 4 | `uint32 vertexCount` |
| 8 | `uint32 indexCount` (must be a multiple of 3) |
| 12 | `uint32 reserved` (ignored) |
| 16 | `float32[3 * vertexCount]` positions |
| `16 + 12V` | `int8[4 * vertexCount]` normals (x, y, z, 0; normalized in `[-127, 127]`) |
| `16 + 16V` | `uint8[4 * vertexCount]` linear RGB vertex colors + 0 (`S3D2` only) |
| `16 + 20V` | `uint32[indexCount]` triangle indices |

The loader validates magic/truncation/empty/limits (default 512 MiB file, 8M vertices, 30M
indices — sized for the real `de_dust2` export below with headroom), checks finite coordinates and
index bounds, converts linear vertex colors to sRGB, and samples a bounded deterministic subset
(default 1200 triangles, `sampleStrategy: 'largest-area'`) by 3D triangle area, tie-breaking by
earlier index. Largest-area sampling replaced uniform stride sampling after the real export showed
stride sampling left the view nearly empty (1200 tiny triangles out of 4.5M). File-level
validation can be checked without starting the app:

```bash
node scripts/check-clip-preview-map.js --map de_dust2 --userdata <userData> --json
# or point directly at the cache folder:
node scripts/check-clip-preview-map.js --map de_dust2 --maps-root <userData>/maps3d
```

## Source map VPK prerequisite check (read-only, no game launch)

Partial Steam downloads contain map packages before the rest of CS2 finishes and can occasionally
be incomplete/corrupt. Check the local map VPK first:

```bash
node scripts/check-clip-preview-map-source.js \
  --csgo-dir "<Steam>/steamapps/common/Counter-Strike Global Offensive/game/csgo" \
  --map de_dust2 --json
# or directly:
node scripts/check-clip-preview-map-source.js --vpk "<path>/maps/de_dust2.vpk"
```

It validates the VPK v2 header/section sizes, directory tree, tree/archive MD5s, local entry
CRC32s (use `--no-crc` for a fast header/tree/MD5/world-entry-only check), presence of
`maps/<map>/world.vwrld_c` + `worldnodes/*.vwnod_c`, and reports whether sibling `pak01_dir.vpk`
exists (warning only: geometry export works without it). It never writes or converts assets.

## Local export options

### Option A — committed Rust helper `scripts/map-export/` (works from partial map VPKs)

`scripts/map-export` is a small maintainer-only Rust crate (original fork code, NOT bundled in
DemoLab) pinned to `heatel = 0.2.0` (MIT VPK/KV3/vmdl reader) and `serde_json = 1.0.157`. It reads
`<csgoDir>/maps/<map>.vpk` read-only, walks `world.vwrld_c` → `worldnodes/*.vwnod_c` placements and
models, bakes world-space geometry + unit normals into a glTF `.glb` with a neutral material, and
prints a JSON summary. It reads only the map package, so it works while the standard CS2 install /
`pak01_dir.vpk` material packs are still missing (materials/textures are not sampled; colors are
neutral gray after `slim-map.cjs`). See [`scripts/map-export/README.md`](../scripts/map-export/README.md)
for provenance/license, tests and details.

```bash
# 0. Check the map VPK and offline-build/test the helper.
node scripts/check-clip-preview-map-source.js --csgo-dir "<csgoDir>" --map de_dust2
cd scripts/map-export
cargo test --offline
cargo build --release --offline   # first build needs Cargo.lock crates cached; drop --offline to fetch

# 1. Export real world geometry to glTF binary (outside repo).
./target/release/demolab-map-export "<csgoDir>" de_dust2 "/tmp/map-export/de_dust2/world.glb"

# 2. Shrink with FragLight's read-only slim-map.cjs into S3D2 (outside repo/cache).
cd "<repo>"
node --max-old-space-size=4096 "<FragLight>/scripts/slim-map.cjs" \
  "/tmp/map-export/de_dust2/world.glb" \
  "<userData>/maps3d/de_dust2/map.bin"

# 3. Validate the cached map with DemoLab's loader.
node scripts/check-clip-preview-map.js --map de_dust2 --userdata <userData> --json
```

`<csgoDir>` can be a read-only partial `<Steam>/steamapps/downloading/730/game/csgo` or the
standard install's `.../game/csgo` once complete. Do not modify/lock Steam files.

### Option B — Source 2 Viewer CLI + FragLight `slim-map.cjs` (optional, full material export)

Use this on a completed install when you want real material/texture-sampled vertex colors (not
needed for the blockout loader validation). It requires external local tools not committed or
invoked by DemoLab:

- Installed CS2 with `...\Counter-Strike Global Offensive\game\csgo\maps\<map>.vpk` and
  `...\game\csgo\pak01_dir.vpk` (materials/textures).
- Source 2 Viewer CLI (`Source2Viewer-CLI.exe`) from ValveResourceFormat. The prior-art clone in
  this repo (`prior-art/ValveResourceFormat`, commit `549c84106`) is read-only reference only — no
  VRF code/binaries are vendored. Its `global.json` pins .NET SDK `11.0.100` (`net11.0`); no
  `dotnet` or `Source2Viewer-CLI` was installed locally during validation, so the C# build/CLI was
  not attempted (would require installing that SDK and restoring NuGet packages). If you choose to
  build it locally from a VRF checkout: install .NET SDK `11.0.100`, then
  `dotnet build CLI/CLI.csproj -c Release` (or `dotnet publish`), and run the produced
  `Source2Viewer-CLI`. Do not add its download or binaries to DemoLab.
- Node.js for `slim-map.cjs` (`FragLight/scripts/slim-map.cjs` from the local FragLight checkout;
  do not copy it or its assets into DemoLab). Keep the exported `.glb` + PNG textures together
  while `slim-map.cjs` runs.

Commands (PowerShell / cmd on Windows; adjust paths):

```powershell
$cs2   = "C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive"
$map   = "de_dust2"
$raw   = "$env:TEMP\demolab-map\$map\raw"
$cache = "$env:APPDATA\cs2-demolab\maps3d\$map"
New-Item -ItemType Directory -Force -Path $raw, $cache | Out-Null

& "<path>\Source2Viewer-CLI.exe" `
  -i "$cs2\game\csgo\maps\$map.vpk" `
  -f "maps/$map/world.vwrld_c" `
  -o "$raw" `
  --gltf_export_format glb `
  --gltf_export_materials `
  -d

# Source 2 Viewer writes a .glb plus texture PNGs in $raw; identify the main .glb
# (ignore any *_physics.glb).

node "<path-to-FragLight>\scripts\slim-map.cjs" `
  "<path-to-exported-main>.glb" `
  "$cache\map.bin"

node scripts\check-clip-preview-map.js --map $map --userdata "$env:APPDATA\cs2-demolab" --json
```

`Source2Viewer-CLI` prints `no files matched` / exit 1 if the `-f` path does not start with
`maps/<map>/world.vwrld_c`; `slim-map.cjs` prints a JSON summary like
`{"vertices":...,"triangles":...}` and exits non-zero on bad glTF/indices. Remove the temporary
`$raw` folder afterwards; only `map.bin` is needed in DemoLab's cache.

## Validation results (2026-12-25, Linux host, partial download)

### Local source state observed

- Steam partial download folder: `~/.steam/steam/steamapps/downloading/730/game/csgo/` (read-only;
  Steam still running, download incomplete/stalled at validation).
- `de_dust2.vpk`: 262,476,433 bytes, 632 entries all local (`archiveIndex 0x7fff`), tree/archive
  MD5s valid, all 632 entry CRC32s valid; 1,062 trailing bytes after the declared sections
  (consistently present in CS2 map VPKs; header/tree/data/CRC all valid). Contains
  `maps/de_dust2/world.vwrld_c` + `maps/de_dust2/worldnodes/n0.vwnod_c` and 570 world-node models.
- `de_cache.vpk`: 325,374,268 bytes, 839 entries all CRC/MD5 valid.
- `de_inferno.vpk`: initially (earlier inspection) had 21 CRC mismatches while Steam was still
  writing; later re-read showed 930/930 CRC valid and MD5s valid (partial files can change while
  Steam works — re-run the source checker).
- Materials/textures are **not** available yet: `csgo/pak01_dir.vpk` is missing, many
  `pak01_*.vpk` parts are partially zero/sparse, and
  `steamapps/common/Counter-Strike Global Offensive/` is still empty at validation time.

### Toolchain findings

- No `dotnet`, `Source2Viewer-CLI` or `vrf` binary in PATH/local search; prior-art VRF is source
  only and requires .NET SDK `11.0.100` (`net11.0`). It was not built (no SDK, avoid huge installs).
- The existing `replay` crate already depends on `heatel 0.2.0`, whose crate is present in the
  local Cargo cache; used that pinned crate to implement the committed helper above (no VRF code).
- `scripts/map-export` tests: 6/6 pass; release export of `de_dust2` completed in ~3 s (~1 GB RSS).

### Real export (`de_dust2`, Option A)

- `scripts/map-export` decoded 517 world models (0 skipped) → `.glb` 159,986,076 bytes,
  4,393,127 vertices, 4,545,833 triangles (bounds glTF metres `[-63.40, -8.13, -120.29] .. [117.04, 35.79, 78.23]`).
- FragLight `scripts/slim-map.cjs` → S3D2 `map.bin` **142,412,552 bytes** (136 MiB), 4,393,127
  vertices, 13,637,499 indices / 4,545,833 triangles (~6 s, ~1.6 GB RSS).
- Loader check before fixes: rejected as `too_many_vertices` (4,393,127 > 4,000,000; indices
  13,637,499 > 12,000,000). Defaults raised to 512 MiB / 8M vertices / 30M indices; then
  `node scripts/check-clip-preview-map.js --map de_dust2 --maps-root <cache> --json` returns
  `ok: true`, `format: S3D2`, bounds `[-4736, -2496, -320] .. [3080, 4608, 1409.219]` Source inches,
  1200 sampled triangles, `sampleStrategy: "largest-area"`. Default loader parse/load ~0.5 s.
- Normals are real and unit-length (0 zero normals / 0 non-unit normals; sampled stored vs
  face-normal mean `|dot|` ≈ 0.968, median 0.994), confirming S3D2 normal/axis assumptions.
- Colors are neutral only (all bytes linear `107,107,107` → sRGB `#aeaeae`) because the helper
  writes a neutral material with no `pak01` textures. Color conversion/cache path still covered by
  synthetic color fixtures; real texture-colored validation is pending standard install.

### Loader/renderer validation done (exact scope)

- `node scripts/check-clip-preview-map.js --map de_dust2 --maps-root <cache> --json` on the real
  S3D2 file (above), including parser validation, top-area sampling and stats.
- A temp Node script built real clip-preview plans from the local Dust II demo
  (`/home/k0valik/projects/demo_lab/demos/natus-vincere-vs-furia-m1-dust2.dem`, gitignored) for
  presets `pov-only`, `death-orbit`, `static-angle`, injected the real local blockout via
  `mapProvider`, rendered 48 SVG frames at 720×405 per preset and converted sample frames to PNG
  with system `ffmpeg svg_pipe`. Results: 48/48 frames contained `LOCAL MESH`, 66–740 polygons per
  frame, 80–200 ms per 48 frames; frame 1/24 inspected visually (recognizable Dust II walls/ground
  blockout, players/markers/radar intact; HUD badge widened so `LOCAL MESH · APPROX BLOCKOUT` is
  no longer clipped). This is SVG/PNG blockout validation, not Electron app/desktop/Windows/HLAE
  validation.
- Renderer issue found/fixed from the real mesh: uniform stride sampling of 4.5M triangles produced
  a nearly empty view (293 tiny scattered polygons); largest-area sampling made the map readable.
- Local artifacts (outside repo, not committed):
  - `/home/k0valik/.cache/demolab-map-export/de_dust2/world.glb` (153 MiB) + `export.json`
  - `/home/k0valik/.cache/demolab-map-export/maps3d/de_dust2/map.bin` (136 MiB)
  - `/home/k0valik/.cache/demolab-map-export/render/de_dust2/*.svg` / `*.png` (sample frames)
  - Temporary explorer copy also at `/tmp/map-export/` (may be cleared).

## Remaining steps once CS2 finishes downloading

1. Confirm the standard install is complete (`steamapps/common/Counter-Strike Global Offensive/game/csgo/pak01_dir.vpk`
   plus `maps/de_dust2.vpk` / other map VPKs; re-run `scripts/check-clip-preview-map-source.js`
   to verify CRC/MD5 and `pak01Dir.exists: true`). If still incomplete, re-run the helper from the
   read-only `downloading/730/game/csgo` map VPKs as above.
2. For full material colors, either run Option B (Source 2 Viewer CLI with material export after
   installing .NET SDK `11.0.100` / building VRF CLI) or extend the helper to read `pak01_dir.vpk`
   materials/textures; re-export `de_dust2` to `/tmp`/`<userData>/maps3d` and validate vertex
   colors/normals + `check-clip-preview-map.js` again. Do not commit the produced `map.bin`/GLB/PNG.
3. Open a Dust II clip in the DemoLab **Preview** modal on a desktop host and capture localized
   notices/visual screenshots (confirm `local_map_loaded`, colored mesh, player/markers/radar and
   frame-loop responsiveness).
4. Keep missing-map/corrupt-map fallback checks green (`clip-preview-map.test.js`) and run full
   `node scripts/test.js`. Windows/HLAE recording/camera framing validation remains separately
   deferred in [`windows-runtime-validation.md`](windows-runtime-validation.md).
