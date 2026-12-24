# Third-party notices

CS2 DemoLab includes or redistributes the following third-party components. Their full license texts
are included in the repository and, where applicable, in the built installer (`resources/`).

## FFmpeg

- **Component:** FFmpeg `N-130505-g065ec55e1d` (FFmpeg-Builds `autobuild-2026-12-21-12-44`, Windows
  shared x64 / Linux static x64)
- **Source:** https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/tag/autobuild-2026-12-21-12-44
  (linked from https://ffmpeg.org/download.html)
- **License:** GNU General Public License v3 (see `vendor/ffmpeg/LICENSE.txt`, shipped as
  `resources/ffmpeg/LICENSE.txt`)
- **Pin:** `vendor/ffmpeg/PIN.json` and `vendor/ffmpeg/SHA256SUMS`; downloads are size- and
  SHA-256-verified at build time.

## HLAE (AdvancedFX)

- **Component:** HLAE v2.193.2 portable (`hlae_2_193_2.zip`)
- **Source:** https://github.com/advancedfx/advancedfx/releases/tag/v2.193.2
- **License:** MIT (see `vendor/hlae/LICENSE`, shipped as `resources/hlae/LICENSE`; the archive
  also contains upstream third-party license files under `LICENSES/`)
- **Pin:** `PINNED_RELEASE` in `src/lib/hlae.js`; verified at build/install time.

## FragLight fork (`fraglight-engine` sidecar)

- **Component:** FragLight fork (`k0vaclanker/FragLight`) commit
  `108215a66a490fdb848d67732d5eacdedc552f0a` (v0.28.0, headless recording sidecar
  `fraglight-engine`, workspace member `sidecar`; forked from `BeanDx/FragLight` v0.28.0 commit
  `b2541b257f3183e2e6f9e17cc4c4e19dc0528884`)
- **Source:** https://github.com/k0vaclanker/FragLight (fork of
  https://github.com/BeanDx/FragLight)
- **License:** MIT (see `vendor/fraglight/LICENSE`, shipped as
  `resources/recording-engine/LICENSE`; upstream copyright BeanDx, fork modifications by k0valik)
- **Pin/build:** `vendor/fraglight/PIN.json` records the exact fork commit, sidecar crate/binary,
  targets and Rust toolchain (`1.100.1`). CI builds the sidecar from that pinned commit, stages
  it into `build/recording-engine` with a manifest recording commit/size/SHA-256, and bundles it
  as `resources/recording-engine/fraglight-engine.exe` (+ `manifest.json`, `LICENSE`). The
  binary is not committed or downloaded at runtime.
- **Notes:** DemoLab delegates highlight recording to this sidecar over stdio. The sidecar binary
  is not committed to this repository; its pinned fork revision, build and SHA-256 are recorded
  in the staging manifest when packaged. FragLight's inherited self-update/network behaviour is
  not used; DemoLab supplies pinned HLAE/FFmpeg paths.

## demoparser

- **Component:** Rust NAPI parser built from `LaihoE/demoparser` commit
  `857808f32a57e5d4b3ecc9e2ff3fa308cfdc3a17`
- **Source:** https://github.com/LaihoE/demoparser
- **License:** MIT (see `vendor/demoparser2/LICENSE`)

## Electron and bundled dependencies

Electron and Chromium notices are included by electron-builder as `LICENSE.electron.txt` and
`LICENSES.chromium.html` beside the application executable. Production npm dependencies under
`node_modules/` retain their own license files in the packaged application.
