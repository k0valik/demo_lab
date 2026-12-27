# Local cached 3D map export for clip preview

Status: **loader/provider + committed helper implemented; real geometry exported and validated
for five maps (`de_dust2`, `de_inferno`, `de_cache`, `de_ancient`, `de_nuke`) from the partial CS2
download (2026-12-25).** Material/texture-colored and desktop/Windows visual validation remain
pending until the standard CS2 install (`pak01_dir.vpk` + material packs) is complete, and the
first-party `replay/` Rust viewer is still Dust-II-only. This is a local-maintainer workflow only:
DemoLab never downloads, commits or bundles Valve map assets and never launches Source 2 Viewer,
CS2, HLAE or the network from the preview path.

## What DemoLab reads

`src/lib/clipPreviewMap.js` looks only for a local compact `map.bin` at:

```
<userData>/maps3d/<map>/map.bin
```

- Windows `<userData>`: `%APPDATA%\cs2-demolab` (or `DEMOLAB_USERDATA` override).
- Linux `<userData>`: Electron `userData` (`~/.config/cs2-demolab` normally, or `DEMOLAB_USERDATA`).
- `<map>` is normalized lowercase (`[a-z0-9_-]`, max 64 chars; workshop/prefix paths take the last
  component, like FragLight's `safe_map`). All standard maps (`de_dust2`, `de_inferno`,
  `de_cache`, `de_ancient`, `de_nuke`, `de_mirage`, `de_train`, `de_overpass`, etc.) work through
  the same generic path; no map-specific loader/renderer code exists.
- Paths are confined under `maps3d/`; no network/search fallback exists.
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

The loader validates magic/truncation/empty/limits (default **1 GiB file, 16M vertices, 64M
indices** — raised twice from real exports: Dust II first needed >4M vertices, then Inferno
8,417,639 vertices / 25,259,616 indices / 257 MiB; Nuke/Ancient/Cache fit with headroom), checks
finite coordinates and index bounds, converts linear vertex colors to sRGB, and samples a bounded
deterministic subset (default 1200 triangles, `sampleStrategy: 'largest-area'`) by 3D triangle area,
tie-breaking by earlier index. Largest-area sampling replaced uniform stride sampling after the
real Dust II export showed stride sampling left the view nearly empty (1200 tiny triangles out of
4.5M); it also preserves multi-level geometry across Nuke's Z bands. Multi-level/negative-Z bounds
are preserved (no floor=0 assumption in the loader or renderer; synthetic grids are disabled when
a local mesh is present). File-level validation can be checked without starting the app:

```bash
node scripts/check-clip-preview-map.js --map de_dust2 --userdata <userData> --json
# or point directly at the cache folder:
node scripts/check-clip-preview-map.js --map de_inferno --maps-root <cacheRoot>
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
Validated 2026-12-25 on the local download: `de_dust2` 632, `de_inferno` 930, `de_cache` 839,
`de_ancient` 497, `de_nuke` 827, `de_mirage` 711, `de_overpass` 957, `de_vertigo` 536,
`de_anubis` 650, `de_train` 1872 entries — all passed MD5/CRC/world-entry checks (`pak01_dir.vpk`
still missing). Partial files can change while Steam writes; re-run the checker after downloads
settle.

## Local export options

### Option A — committed Rust helper `scripts/map-export/` (works from partial map VPKs)

`scripts/map-export` is a small maintainer-only Rust crate (original fork code, NOT bundled in
DemoLab) pinned to `heatel = 0.2.0` (MIT VPK/KV3/vmdl reader) and `serde_json = 1.0.157`. It reads
`<csgoDir>/maps/<map>.vpk` read-only, walks `world.vwrld_c` → `worldnodes/*.vwnod_c` placements and
models, bakes world-space geometry + unit normals into a glTF `.glb` with a neutral material, and
prints a JSON summary. It tries sibling `pak01_dir.vpk` read-only for external non-worldnode models
when present; otherwise those are reported as `missingModels` without failing. It works while the
standard CS2 install / `pak01_dir.vpk` material packs are still missing (materials/textures are not
sampled; colors are neutral gray after `slim-map.cjs`). See
[`scripts/map-export/README.md`](../scripts/map-export/README.md) for provenance/license, tests and
details.

```bash
# 0. Check the map VPK and offline-build/test the helper.
node scripts/check-clip-preview-map-source.js --csgo-dir "<csgoDir>" --map de_inferno
cd scripts/map-export
cargo test --offline
cargo build --release --offline   # first build needs Cargo.lock crates cached; drop --offline to fetch

# 1. Export real world geometry to glTF binary (outside repo).
./target/release/demolab-map-export "<csgoDir>" de_inferno "/tmp/map-export/de_inferno/world.glb"

# 2. Shrink with FragLight's read-only slim-map.cjs into S3D2 (outside repo/cache).
cd "<repo>"
node --max-old-space-size=4096 "<FragLight>/scripts/slim-map.cjs" \
  "/tmp/map-export/de_inferno/world.glb" \
  "<userData>/maps3d/de_inferno/map.bin"

# 3. Validate the cached map with DemoLab's loader.
node scripts/check-clip-preview-map.js --map de_inferno --userdata <userData> --json
```

`<csgoDir>` can be a read-only partial `<Steam>/steamapps/downloading/730/game/csgo` or the
standard install's `.../game/csgo` once complete. Do not modify/lock Steam files.

### Option B — Source 2 Viewer CLI + FragLight `slim-map.cjs` (optional, full material export)

Use this on a completed install when you want real material/texture-sampled vertex colors (not
needed for the blockout loader validation). It requires external local tools not committed or
invoked by DemoLab:

- Installed CS2 with `...\Counter-Strike Global Offensive\game\csgo\maps\<map>.vpk` and
  `...\game\csgo\pak01_dir.vpk` (materials/textures + external models).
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
$map   = "de_inferno"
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

## Per-map validation results (2026-12-25, Linux host, partial download)

All five map VPKs passed `scripts/check-clip-preview-map-source.js` MD5/CRC/world-entry checks.
Helper export uses `scripts/map-export` release build; slim uses FragLight `slim-map.cjs`
(read-only, outside repo); loader check uses `scripts/check-clip-preview-map.js --json`.

| Map | VPK entries | Helper models (missing external) | Vertices / indices / triangles | S3D2 `map.bin` | Loader time / RSS | GLB export | Demo-validated frames |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `de_dust2` | 632 | 517 (0) | 4,393,127 / 13,637,499 / 4,545,833 | 142,412,552 B | ~0.35 s / 196 MB | 159,986,076 B | 3 presets × 48 frames, 66–740 polys, 80–178 ms |
| `de_inferno` | 930 | 817 (0) | 8,417,639 / 25,259,616 / 8,419,872 | 269,391,260 B | ~0.95 s / 320 MB | 303,062,844 B | 3 presets × 48 frames, 46–732 polys, 113–230 ms |
| `de_cache` | 839 | 705 (65) | 3,606,364 / 9,050,448 / 3,016,816 | 108,329,088 B | ~0.43 s / 162 MB | 122,755,552 B | 3 presets × 48 frames, 77–727 polys, 76–148 ms |
| `de_ancient` | 497 | 364 (6) | 6,662,086 / 24,124,623 / 8,041,541 | 229,740,228 B | ~0.98 s / 281 MB | 256,389,592 B | 3 presets × 48 frames, 183–348 polys, 94–164 ms |
| `de_nuke` | 827 | 705 (1) | 4,167,868 / 10,668,198 / 3,556,066 | 126,030,168 B | ~0.50 s / 181 MB | 142,702,656 B | no demo; 5 synthetic multi-level views, 264–984 polys |

Bounds (Source inches, `min .. max`):

- `de_dust2`: `[-4736, -2496, -320] .. [3080, 4608, 1409.219]`
- `de_inferno`: `[-3548.25, -2787.131, -267.119] .. [3960.446, 4244.601, 1534.825]`
- `de_cache`: `[-2608, -3664, 1524] .. [3840, 3784.001, 3072]`
- `de_ancient`: `[-5104, -4640, -328] .. [3224, 3800, 2029.896]`
- `de_nuke`: `[-6112.25, -5658.282, -1216] .. [6528.75, 2494.25, 1688.18]` (multi-level vertical range ~2,904 in)

### Generic issues found/fixed in this pass

1. **Loader limits still rejected Inferno** (`too_many_vertices`: 8,417,639 > 8,000,000;
   indices 25,259,616 and file 257 MiB fit the previous 30M/512 MiB caps). Raised defaults again
   to 1 GiB / 16M vertices / 64M indices and added non-Valve synthetic regression checks for
   Dust II/Inferno-scale headers. All five maps now pass `check-clip-preview-map.js` with defaults.
2. **Helper skipped external non-worldnode models on Cache/Ancient/Nuke** (65/6/1) because it only
   opened the map VPK and `pak01_dir.vpk` is absent. Added read-only optional `pak01_dir.vpk`
   fallback for model lookup, separate `missingModels` vs `decodeErrors` summary/warnings, and
   `pak01DirFound`; still cannot fetch external models while `pak01_dir.vpk` is missing.
3. **Multi-level/negative-Z and differing bounds confirmed generic:** Nuke Z histogram spans
   `-1280..1536` bins with distinct lower/upper floors; synthetic views from five Z bands
   (camera positions derived from largest horizontal triangles) rendered 264–984 polygons each,
   including lower-level and upper-level geometry. Cache's elevated Z origin (`1524..3072`) aligns
   with its demo players (`z 1684–1956`); all demo player/camera positions stayed inside map XY
   bounds (0 out-of-bounds of 528 positions per preset) for Dust II/Inferno/Cache/Ancient.
4. **Map-name normalization/VPK structure:** same loader/helper path handled 497–1872-entry VPKs,
   negative/positive Z, different bounds and all validated standard map names (`de_cache`, `de_nuke`,
   `de_mirage`, `de_train`, `de_overpass`, `de_anubis` added to synthetic normalization tests).
5. **No additional renderer code bug found** for these maps: local-mesh HUD badge already fixed;
   largest-area sampling remains readable across maps; no `dust2`/fixed-map assumption exists in
   `clipPreviewMap.js`/`clipPreviewRender.js`/`clipPreview.js`. `replay/` is still Dust-II-only
   (see gaps below).

### Exact validation performed

- `check-clip-preview-map-source.js` read-only header/tree/MD5/CRC/world check on the map VPKs.
- `scripts/map-export` release export → GLB; FragLight `slim-map.cjs` → S3D2 `map.bin` (all
  artifacts outside repo in `/home/k0valik/.cache/demolab-map-export/`; no Valve assets committed).
- `node scripts/check-clip-preview-map.js --map <map> --maps-root <cache> --json` on all five real
  S3D2 files (`ok: true`, neutral gray colors `107,107,107` linear, zero/zero bad normals on all
  five, 1200 largest-area sampled triangles).
- Temp Node validation script built real plans from local gitignored demos matching four maps
  (`natus-vincere-vs-furia-m1-dust2.dem`, `m3-inferno.dem`, `m4-cache.dem`, `m2-ancient.dem`) for
  presets `pov-only`, `death-orbit`, `static-angle`; rendered 48 SVG frames per preset at 720×405
  with the real local mesh; sample frames frame 0/24 converted to PNG with system `ffmpeg` and
  visually inspected (map blockout recognizable, players/markers/radar intact, HUD full). No
  desktop Electron app/Windows/HLAE validation was run.
- Nuke has no local demo: exact renderer/loader validation was synthetic multi-level views from
  the real Nuke mesh (saved under `/home/k0valik/.cache/demolab-map-export/render/de_nuke/`).
- Local artifacts (outside repo, not committed):
  - `/home/k0valik/.cache/demolab-map-export/<map>/world.glb` + `export.json` + `export.log`
  - `/home/k0valik/.cache/demolab-map-export/maps3d/<map>/map.bin`
  - `/home/k0valik/.cache/demolab-map-export/render/<map>/*.svg` / `*.png`
  - Temporary copies under `/tmp/map-export/` (may be cleared).

## Remaining steps / gaps

1. **Standard CS2 install completion is still needed** for `pak01_dir.vpk` (materials/textures,
   full color fidelity, and the 65/6/1 external Cache/Ancient/Nuke models) and for the Windows-side
   Source 2 Viewer CLI material export. Geometry/blockout validation does not need it. Once the
   install is complete, re-run `scripts/check-clip-preview-map-source.js` and the helper (it will
   auto-read `pak01_dir.vpk`), then add material sampling or run Option B and validate colored
   maps.
2. **`replay/` itself still hardcodes Dust II** and is not map-generic yet: `replay/src/world.rs`
   `MAP = "maps/de_dust2.vpk"`, Dust II lighting/skybox paths/labels, `replay/src/demo.rs` map
   check ("This viewer supports Dust II"), `replay/src/main.rs` map hardcoding/UI, `replay/src/hudassets.rs`
   radar path, `replay/src/hud.rs` overview transform, `replay/src/world/cache.rs` `dust2-mesh.lz4`,
   `replay/src/world/skybox.rs` `de_dust2_skybox`; DemoLab's `src/lib/replay3d.js` also has
   `MAPS = ['de_dust2']`. Pushing toward a generic 3D replayer will need map-parameterized world/
   lighting/skybox/radar/cache loading and per-map validation (not part of the clip-preview map
   loader).
3. Open the DemoLab Electron Preview modal on a desktop host with real maps in `<userData>/maps3d`
   and validate localized notices/colored mesh/responsiveness; Windows/HLAE recording/camera
   framing validation remains separately deferred in [`windows-runtime-validation.md`](windows-runtime-validation.md).
4. Optional: export more source-validated maps (`de_mirage`, `de_overpass`, `de_train`, ...) when
   wanted; source checking already passes for ten maps, and the helper/loader are map-agnostic.
