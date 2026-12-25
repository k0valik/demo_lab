# DemoLab clip-preview map export helper (Rust)

Local-maintainer tool that turns a CS2 map package (`maps/<map>.vpk`) into a plain glTF `.glb`
world geometry mesh for the clip-preview blockout workflow. The exported `.glb` is then shrunk by
FragLight's local `scripts/slim-map.cjs` into the compact S3D2 `map.bin` read by
`src/lib/clipPreviewMap.js`. See [`fork_docs/clip-preview-map-export.md`](../../fork_docs/clip-preview-map-export.md).

It is **not** bundled in DemoLab, never included in installers, and never invoked by the app or
preview IPC path. No Valve assets are committed.

## Provenance / license

- This helper is original DemoLab-fork code (maintainer tooling, not shipped in the app).
- It depends on pinned crates from crates.io (exact versions in `Cargo.toml`; transitive versions
  locked in `Cargo.lock`):
  - [`heatel` 0.2.0](https://github.com/alexstanovoy/heatel) (MIT) — VPK, KV3/vwrld/vwnod and
    `vmdl_c` model readers.
  - [`serde_json` 1.0.157](https://github.com/serde-rs/json) (MIT / Apache-2.0) — glTF JSON writer.
- No ValveResourceFormat (VRF) / Source 2 Viewer code or binaries are copied or required. The
  prior-art VRF clone in `prior-art/ValveResourceFormat` is optional exploration material only.
- The helper does not ship or embed any Valve map/model/texture data; run it locally against your
  own CS2 files and keep generated `.glb` / `map.bin` outside the repository.

## What it does

1. Opens `<csgoDir>/maps/<map>.vpk` read-only and parses `maps/<map>/world.vwrld_c` +
   `maps/<map>/worldnodes/*.vwnod_c` (`m_worldNodes`).
2. Walks `m_sceneObjects` and `m_aggregateSceneObjects` (including aggregate fragment transforms
   and per-fragment draw-call indices), decoding each referenced `worldnodes/*.vmdl_c` model via
   heatel.
3. Bakes all model instances into one world-space triangle mesh in glTF coordinates (metres, Y up)
   using Source→glTF axis conversion, deterministic first-seen model order, unit vertex normals
   and a neutral base material. It writes a valid glTF 2.0 `.glb` and prints a JSON summary
   (counts, bounds, output path) to stdout.
4. Reads the map package first, and falls back to sibling `pak01_dir.vpk` (read-only) for external
   models (props/railings/etc.) when it is present. It also works from a partial Steam
   `downloading/730/game/csgo` folder when the standard CS2 install / `pak01_dir.vpk` is still
   missing: external models not inside the map VPK are then reported as `missingModels` warnings
   rather than failing the export. It does **not** sample materials/textures; with a neutral
   material, `slim-map.cjs` writes neutral gray S3D2 vertex colors. Full material/texture colors
   need the standard install with `pak01_dir.vpk` (use Source 2 Viewer CLI's material export per
   the docs, or a future material-aware extension of this helper).

Why not heatel's high-level `world::export_world`? In heatel 0.2.0 its model validation rejects
CS2 `worldnodes` models whose split vertex streams have mismatched normal/position counts (it
skipped 482 models on `de_dust2`). This helper uses heatel's lower-level world/model readers and
falls back to the model's up axis when a usable normal stream is absent, decoding all 517
`de_dust2` world models.

## Prerequisites

- Local CS2 files containing `<csgoDir>/maps/<map>.vpk` (for example
  `<Steam>/steamapps/common/Counter-Strike Global Offensive/game/csgo` or a read-only partial
  `<Steam>/steamapps/downloading/730/game/csgo`). Do not modify or lock Steam downloads.
- Rust toolchain with Cargo (tested with `rustc 1.100.1` / `cargo 1.100.1`; heatel requires
  Rust 1.88+).
- First build needs the pinned crates in Cargo.lock; with an already populated local Cargo cache
  it builds offline. No network access is used at runtime.
- Node.js (for `slim-map.cjs` and DemoLab scripts) + a local FragLight checkout (read-only; do not
  copy `slim-map.cjs` into DemoLab).

## Build and test

```bash
cd scripts/map-export
cargo test --offline            # 6 unit tests (pure transforms/placements/GLB writer)
cargo build --release --offline # -> target/release/demolab-map-export
```

If the Cargo registry cache is empty, run `cargo build --release` once (fetches the exact pinned
crates from Cargo.lock) instead of `--offline`. `scripts/map-export/target/` is gitignored.

## Usage (local export workflow)

```bash
# 1. Check the source map VPK is structurally complete (read-only; catches partial/corrupt downloads).
node scripts/check-clip-preview-map-source.js \
  --csgo-dir "<csgoDir>" --map de_dust2

# 2. Export real world geometry to glTF (.glb) outside the repo.
cd scripts/map-export
cargo run --release -- "<csgoDir>" de_dust2 "/tmp/map-export/de_dust2/world.glb"

# 3. Shrink with FragLight's read-only slim-map.cjs into S3D2 map.bin in the local cache.
node "<FragLight>/scripts/slim-map.cjs" \
  "/tmp/map-export/de_dust2/world.glb" \
  "<mapsRoot>/de_dust2/map.bin"

# 4. Validate with DemoLab's local loader (read-only).
cd "<repo>"
node scripts/check-clip-preview-map.js --map de_dust2 --maps-root "<mapsRoot>" --json
```

`<csgoDir>` for a Linux partial download can be
`~/.steam/steam/steamapps/downloading/730/game/csgo`; the standard Windows/Linux install path is
`.../steamapps/common/Counter-Strike Global Offensive/game/csgo`. `slim-map.cjs` needs roughly
2 GB RAM for a full `de_dust2` mesh (`node --max-old-space-size=4096` is safe).

## Validated result (2026-12-25, local partial CS2 download)

Validated locally on 2026-12-25 against the partial CS2 download's map VPKs (all passed
`scripts/check-clip-preview-map-source.js` MD5/CRC checks; `pak01_dir.vpk` was still missing so
external models were not available):

| Map | VPK entries | Models decoded | Missing external | Vertices | Triangles | GLB bytes | S3D2 `map.bin` bytes | Export time / RSS |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `de_dust2` | 632 | 517 | 0 | 4,393,127 | 4,545,833 | 159,986,076 | 142,412,552 | ~3 s / ~1.0 GB |
| `de_inferno` | 930 | 817 | 0 | 8,417,639 | 8,419,872 | 303,062,844 | 269,391,260 | ~7 s / ~2.1 GB |
| `de_cache` | 839 | 705 | 65 | 3,606,364 | 3,016,816 | 122,755,552 | 108,329,088 | ~3 s / ~0.9 GB |
| `de_ancient` | 497 | 364 | 6 | 6,662,086 | 8,041,541 | 256,389,592 | 229,740,228 | ~6 s / ~1.8 GB |
| `de_nuke` | 827 | 705 | 1 | 4,167,868 | 3,556,066 | 142,702,656 | 126,030,168 | ~3 s / ~0.8 GB |

`slim-map.cjs` took ~4–13 s (~1.5–2.9 GB RSS) per map; `check-clip-preview-map.js --map <map>
--maps-root ... --json` returned `ok: true` (S3D2, 1200 largest-area sampled triangles, neutral
gray colors) for all five. Source bounds: dust2 `[-4736,-2496,-320]..[3080,4608,1409.219]`;
inferno `[-3548.25,-2787.131,-267.119]..[3960.446,4244.601,1534.825]`; cache
`[-2608,-3664,1524]..[3840,3784.001,3072]`; ancient `[-5104,-4640,-328]..[3224,3800,2029.896]`;
nuke `[-6112.25,-5658.282,-1216]..[6528.75,2494.25,1688.18]` (multi-level vertical range
~2,904 inches). Generated artifacts live outside the repo under
`/home/k0valik/.cache/demolab-map-export/<map>/world.glb` and
`/home/k0valik/.cache/demolab-map-export/maps3d/<map>/map.bin` and are never committed.

## Remaining limitations

- No material/texture/vertex-color fidelity yet: neutral material only (needs `pak01_dir.vpk` /
  standard CS2 install and material export).
- Effect/decal/blocklight world models are included as raw world geometry (no shader filtering
  without material files); the blockout itself ignores them visually via largest-area sampling.
- External non-worldnode models (65 on `de_cache`, 6 on `de_ancient`, 1 on `de_nuke`) are missing
  until `pak01_dir.vpk` exists; the helper tries it automatically when present but this path was
  not testable while `pak01_dir.vpk` is still absent.
- Source 2 Viewer CLI (`Source2Viewer-CLI`) remains optional for full colored material export; it
  requires the .NET SDK version pinned by VRF's `global.json` (`11.0.100`, `net11.0`) and is not
  vendored or downloaded by DemoLab.
