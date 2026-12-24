# Vetted recording asset manifest

Single DemoLab-owned source of truth for the external recording tools that are **not bundled** in
the installer: HLAE and FFmpeg. `scripts/dist.js`/electron-builder never download or package these
archives; the FragLight sidecar downloads exactly the pinned target supplied by the app on explicit
user Install/Update (`assets.update`) into the managed `<userData>/hlae` and
`<userData>/ffmpeg` folders, verifying size and SHA-256 before extraction. Normal
`assets.check` compares the local install against this manifest without any network request.

- `hlae`: official `advancedfx/advancedfx` portable release `v2.193.2` (MIT, see `LICENSE-HLAE.txt`).
- `ffmpeg`: official `FFmpeg-Builds/FFmpeg-Builds` release `autobuild-2026-12-21-12-44`
  (`N-130505-g065ec55e1d`, GPLv3, see `LICENSE-FFMPEG.txt`) with per-platform archive/layout data.
- Engine-owned metadata (patched hook SHA-256, required layout/file expectations) stays in
  FragLight `assets/PINS.json`; do not duplicate external HLAE/FFmpeg pins there or in code.

To update: run `node scripts/check-recording-assets.js` (maintainer helper; never writes pins or
downloads archives), review upstream release notes, vet the new official archive/URL/size/SHA-256,
edit `PIN.json` deliberately, update the manifest tests, then release DemoLab. The friend gets the
new pins via the DemoLab updater and clicks Install/Update in Settings → Recording.
