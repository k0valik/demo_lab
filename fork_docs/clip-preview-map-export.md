# Local cached 3D map export for clip preview

Status: **tooling/loader implemented; real CS2 map export/visual validation pending** (CS2 is still
being downloaded on this machine, so no standard map assets are available locally yet). This is a
local-maintainer workflow only: DemoLab never downloads, commits or bundles Valve map assets and
never launches Source 2 Viewer, CS2, HLAE or the network from the preview path.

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
| `16 + 16V` | `uint8[4 * vertexCount]` linear RGB vertex colors + 0 (`S3D2` only; `S3D1` uses the neutral mockup color) |
| `16 + 20V` | `uint32[indexCount]` triangle indices |

The loader validates magic/truncation/empty/limits (default 256 MiB file, 4M vertices, 12M indices),
checks finite coordinates and index bounds, converts linear vertex colors to sRGB, and samples a
bounded deterministic triangle subset (default 1200) for the SVG renderer. File-level validation can
be checked without starting the app:

```bash
node scripts/check-clip-preview-map.js --map de_mirage --userdata <userData> --json
# or point directly at the cache folder:
node scripts/check-clip-preview-map.js --map de_mirage --maps-root <userData>/maps3d
```

## Explicit local export from installed CS2 (Windows host, run manually)

This mirrors FragLight's local export path (`core/src/s3d.rs` / `scripts/slim-map.cjs`). It uses
external local tools that are **not** committed or invoked by DemoLab:

- Installed CS2 with `...\Counter-Strike Global Offensive\game\csgo\maps\<map>.vpk`.
- Source 2 Viewer CLI (ValveResourceFormat) available locally. FragLight pins version `20.1`
  (`Source2Viewer-CLI.exe` from the `ValveResourceFormat` `20.1` Windows x64 release; prior-art clone
  in this repo is read-only at commit `549c84106`, no VRF code is vendored). Get/build the CLI
  yourself; do not add its download to DemoLab.
- Node.js available locally for `slim-map.cjs` (`FragLight/scripts/slim-map.cjs` from the local
  FragLight checkout; do not copy it or its assets into DemoLab).
- Keep the exported `.glb`/PNG textures together in a temporary folder while `slim-map.cjs` runs
  (it samples material textures into vertex colors).

Commands (PowerShell / cmd on the Windows host; adjust paths):

```powershell
# 1. Export the map world mesh + materials to glTF binary.
$cs2   = "C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive"
$map   = "de_mirage"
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
# (ignore any *_physics.glb). Expected files: $raw\...\*.glb + *.png.

# 2. Shrink the .glb into compact S3D2 map.bin (positions/normals/vertex colors).
node "<path-to-FragLight>\scripts\slim-map.cjs" `
  "<path-to-exported-main>.glb" `
  "$cache\map.bin"

# 3. Verify the loader can read the cached map.
node scripts\check-clip-preview-map.js --map $map --userdata "$env:APPDATA\cs2-demolab" --json
```

`Source2Viewer-CLI` prints `no files matched` / exit 1 if the `-f` path does not start with
`maps/<map>/world.vwrld_c`; `slim-map.cjs` prints a JSON summary like
`{"vertices":...,"triangles":...}` and exits non-zero on bad glTF/indices. Remove the temporary
`$raw` folder afterwards; only `map.bin` is needed in DemoLab's cache.

## Remaining real-asset validation (pending CS2 download completion)

Once CS2's standard maps are installed, validate locally/Windows-side:

1. Export one map (e.g. `de_mirage`) with the commands above and run
   `scripts/check-clip-preview-map.js` to confirm `OK` with sane vertex/triangle counts.
2. Open a queued clip on that map in DemoLab **Preview**: confirm the notice says the local cached
   map mesh loaded (not synthetic), triangles are colored/shaded, players/markers still render and
   the frame loop stays responsive.
3. Confirm missing map (`maps3d/<other>/map.bin` absent) and corrupt/truncated `map.bin` still fall
   back to the synthetic blockout with localized warnings/notices.
4. Capture visual screenshots/notes if needed; do not commit exported `map.bin`/glTF/texture assets.
