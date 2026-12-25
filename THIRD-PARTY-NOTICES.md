# Third-party notices

CS2 DemoLab includes or redistributes the following third-party components. Their full license texts
are included in the repository and, where applicable, in the built installer (`resources/`).

## FFmpeg

- **Component:** FFmpeg `N-130505-g065ec55e1d` (FFmpeg-Builds `autobuild-2026-12-21-12-44`, Windows
  shared x64 / Linux static x64)
- **Source:** https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/tag/autobuild-2026-12-21-12-44
  (linked from https://ffmpeg.org/download.html)
- **License:** GNU General Public License v3 (license text in
  `vendor/recording-assets/LICENSE-FFMPEG.txt`; the downloaded archive also carries `LICENSE.txt`
  beside the binary in the managed `<userData>/ffmpeg` folder)
- **Pin/runtime:** `vendor/recording-assets/PIN.json` records the exact release, per-platform URL,
  size, SHA-256 and layout. FFmpeg is **not bundled** in the installer and is not downloaded at
  build time; the FragLight sidecar downloads the exact pinned archive only on explicit user
  Install/Update in DemoLab, verifies size/SHA-256 before extraction and installs into the managed
  folder. No background/runtime self-update or upstream-latest lookup is performed.

## HLAE (AdvancedFX)

- **Component:** HLAE v2.193.2 portable (`hlae_2_193_2.zip`)
- **Source:** https://github.com/advancedfx/advancedfx/releases/tag/v2.193.2
- **License:** MIT (license text in `vendor/recording-assets/LICENSE-HLAE.txt`; the downloaded
  archive also contains upstream third-party license files under `LICENSES/`)
- **Pin/runtime:** `vendor/recording-assets/PIN.json` records the exact version, official release
  URL, size and SHA-256. HLAE is **not bundled** in the installer and is not downloaded at build
  time; the FragLight sidecar downloads the exact pinned archive only on explicit user
  Install/Update, verifies size/SHA-256, validates the installed files/changelog version and
  atomically swaps the managed `<userData>/hlae` folder. No upstream-latest lookup is performed.

## FragLight fork (`fraglight-engine` sidecar)

- **Component:** FragLight fork (`k0vaclanker/FragLight`) commit
  `2eea2c437e2505f1970d7e1ebb5aaddc2cf9f0e0` (v0.28.0, headless recording sidecar
  `fraglight-engine`, workspace member `sidecar`; forked from `BeanDx/FragLight` v0.28.0 commit
  `b2541b257f3183e2e6f9e17cc4c4e19dc0528884`)
- **Source:** https://github.com/k0vaclanker/FragLight (fork of
  https://github.com/BeanDx/FragLight)
- **License:** MIT (see `vendor/fraglight/LICENSE`, shipped as
  `resources/recording-engine/LICENSE`; upstream copyright BeanDx, fork modifications by k0valik)
- **Pin/build:** `vendor/fraglight/PIN.json` records the exact fork commit, sidecar crate/binary,
  targets and Rust toolchain (`1.100.1`). CI builds the sidecar from that pinned commit, stages
  it into `build/recording-engine` with a manifest recording commit/size/SHA-256 and the patched
  pov hook hashes, and bundles it as `resources/recording-engine/fraglight-engine.exe`
  (+ `manifest.json`, `LICENSE`, `pov/`). The binary is not committed or downloaded at runtime.
- **Notes:** DemoLab delegates highlight recording and explicit recording-asset management to this
  sidecar over stdio. **Curated vetted manifest + explicit target contract:** DemoLab's single
  manifest `vendor/recording-assets/PIN.json` is the vetted source of truth for HLAE/FFmpeg; each
  explicit `assets.check`/`assets.update` request supplies the exact target (`version`, official
  URL, size, SHA-256, platform layout). `assets.check` is local-only (compares installed vs target;
  no upstream latest lookup); `assets.update` validates the official upstream allowlist, downloads
  only that exact target URL, verifies size/SHA-256 and installs into the managed
  `<userData>/hlae` or `<userData>/ffmpeg` folder. FragLight `assets/PINS.json` keeps only
  engine-owned metadata (patched `pov.sha256` + required layout expectations); no external
  HLAE/FFmpeg pins or floating URLs. DemoLab bundles no HLAE/FFmpeg baseline; the sidecar's
  inherited self-update/network behaviour is not used. Slice 5 look effects (`potato`,
  `motionBlur`, `viewmodelFov`) are advertised by the `effects.v2` hello feature and mapped to
  existing core cfg/ffmpeg filters. Slice 6 adds `camera.v2` (bounded `camera.phases` and
  per-insert playback speed) and `hud.none` (`hud: "none"` clean plate via `cl_drawhud 0`); these
  reuse existing cores/HLAE/FFmpeg paths and add no new hook, asset or network surface.

## Patched HLAE hook (`mirv_pov` / `res/pov`)

- **Component:** `AfxHookSource2.dll` built from HLAE `v2.193.2`
  (https://github.com/advancedfx/advancedfx/releases/tag/v2.193.2, MIT license) with the
  `mirv_pov` commits of https://github.com/advancedfx/advancedfx/pull/1174 applied, plus
  FragLight's `clipforge-parts.patch` (see `README.md` and `clipforge-parts.patch` copied from
  FragLight `res/pov/`).
- **Source:** `k0vaclanker/FragLight` `res/pov/` at the pinned commit in `vendor/fraglight/PIN.json`
  (upstream HLAE copyright AdvancedFX; patch provenance documented in the copied README).
- **License:** MIT / HLAE upstream license (see `LICENSE-HLAE.txt`, shipped as
  `resources/recording-engine/pov/LICENSE-HLAE.txt`).
- **Pin:** FragLight `assets/PINS.json` pins the patched hook SHA-256
  (`3f4bbbefcfb429608bf4fcaebd1e890a0ceb3833c202faf425078567db0f9a10`, also copied from
  FragLight `res/pov/README.md`) plus engine layout expectations only (no external HLAE/FFmpeg
  release pins).
- **Packaging:** `scripts/recording-engine.js` copies `res/pov/` (`AfxHookSource2.dll`,
  `LICENSE-HLAE.txt`, optional `README.md`/`clipforge-parts.patch`) into
  `build/recording-engine/pov/`, verifies the hook SHA-256 against `assets/PINS.json`, records
  per-file size/SHA-256 plus the pinned digest in `manifest.json`, and verifies them before
  packaging; electron-builder bundles it as `resources/recording-engine/pov/` next to
  `fraglight-engine.exe`. It is used only for the `hud: "game"` ("As in game") mode; the user's
  HLAE install is left untouched. No third-party download is performed for this hook.

## Node.js (recording helper)

- **Component:** Node.js `22.12.0` Windows x64 `node.exe` (official build)
- **Source:** https://nodejs.org/dist/v22.12.0/win-x64/node.exe
- **License:** MIT; the official `LICENSE` file (`vendor/node/LICENSE`, shipped as
  `resources/recording-helper/LICENSE-NODE.txt`) also carries the notices for third-party
  components bundled into Node.js.
- **Pin:** `vendor/node/PIN.json` records the exact URL, size (`82818704`) and SHA-256
  (`b3b117a08ee61efee09e6fd523ab33c0c018da1b570bde08e4fd914dc1170ed6`).
  `scripts/node-vendor.js` downloads and verifies it at build time into the gitignored
  `build/node/` cache (or verifies `NODE_EXE`); it is not committed and is never downloaded at
  app runtime.

## Recording helper (`scripts/hud.cjs` + parser shim)

- **Component:** FragLight `scripts/hud.cjs` snapshot from the pinned
  `k0vaclanker/FragLight` commit `2eea2c437e2505f1970d7e1ebb5aaddc2cf9f0e0` (v0.28.0; forked from
  `BeanDx/FragLight`, MIT license, copyright BeanDx, fork modifications by k0valik)
- **Source:** https://github.com/k0vaclanker/FragLight (`scripts/hud.cjs` at the commit pinned in
  `vendor/fraglight/PIN.json`)
- **License:** MIT (see `vendor/fraglight/LICENSE`, shipped as
  `resources/recording-helper/LICENSE-FRAGLIGHT.txt`).
- **Pin/staging:** `vendor/recording-helper/PIN.json` pins the FragLight commit plus the exact
  `scripts/hud.cjs` SHA-256
  (`6061cf469fcd2e7353eb3d4fc87bf39ea3558f201f1d0b8e2f9ff97889c60fff`).
  `scripts/recording-helper.js` copies `scripts/hud.cjs` verbatim, stages the vendored demoparser2
  binary behind minimal `@laihoe/demoparser2` / platform package shims, copies the pinned Node.js
  executable and license files, and records all hashes in `manifest.json`; electron-builder bundles
  this as `resources/recording-helper/`. No helper file is downloaded at runtime.

## demoparser

- **Component:** Rust NAPI parser built from `LaihoE/demoparser` commit
  `857808f32a57e5d4b3ecc9e2ff3fa308cfdc3a17`
- **Source:** https://github.com/LaihoE/demoparser
- **License:** MIT (see `vendor/demoparser2/LICENSE`; the recording helper copies it as
  `resources/recording-helper/LICENSE-DEMOPARSER2.txt`)

## Electron and bundled dependencies

Electron and Chromium notices are included by electron-builder as `LICENSE.electron.txt` and
`LICENSES.chromium.html` beside the application executable. Production npm dependencies under
`node_modules/` retain their own license files in the packaged application.

## Maintainer-only map export helper (`scripts/map-export/`, not bundled)

- **Component:** DemoLab original Rust helper source (`scripts/map-export/`), build-time crates
  pinned in `scripts/map-export/Cargo.toml` + `Cargo.lock`; not compiled into or shipped with the
  DemoLab installer/runtime.
- **Dependencies:** `heatel` 0.2.0 (https://github.com/alexstanovoy/heatel, MIT) and `serde_json`
  1.0.157 (https://github.com/serde-rs/json, MIT / Apache-2.0). Crates are fetched from crates.io
  at maintainer build time only and are not vendored in this repository.
- **Local assets:** The helper reads the maintainer's local CS2 map VPK read-only; no Valve map
  assets, exported `.glb` or `map.bin` files are redistributed in this repository.
