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
4. Reads only the map package, so it works from a partial Steam `downloading/730/game/csgo`
   folder even when the standard CS2 install and `pak01_dir.vpk` material packs are still missing.
   It does **not** sample materials/textures; with a neutral material, `slim-map.cjs` writes
   neutral gray S3D2 vertex colors. Full material/texture colors need the standard install with
   `pak01_dir.vpk` (use Source 2 Viewer CLI's material export per the docs, or a future
   material-aware extension of this helper).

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

- `de_dust2.vpk`: 632 entries, all CRC32/tree/archive checksums valid; 517 world models decoded,
  0 skipped → `.glb` 159,986,076 bytes, 4,393,127 vertices, 4,545,833 triangles (~3 s, ~1 GB RSS).
- `slim-map.cjs` → S3D2 `map.bin` 142,412,552 bytes in ~6 s (~1.6 GB RSS).
- `check-clip-preview-map.js --map de_dust2 --maps-root ... --json` returns `ok: true`
  (S3D2, 1200 largest-area sampled triangles, neutral gray colors, Source bounds
  `[-4736, -2496, -320] .. [3080, 4608, 1409.219]`).
- Generated artifacts live outside the repo (for example
  `/home/k0valik/.cache/demolab-map-export/de_dust2/world.glb` and
  `/home/k0valik/.cache/demolab-map-export/maps3d/de_dust2/map.bin`) and are never committed.

## Remaining limitations

- No material/texture/vertex-color fidelity yet: neutral material only (needs `pak01_dir.vpk` /
  standard CS2 install and material export).
- Effect/decal/blocklight world models are included as raw world geometry (no shader filtering
  without material files); the blockout itself ignores them visually via largest-area sampling.
- Source 2 Viewer CLI (`Source2Viewer-CLI`) remains optional for full colored material export; it
  requires the .NET SDK version pinned by VRF's `global.json` (`11.0.100`, `net11.0`) and is not
  vendored or downloaded by DemoLab.
