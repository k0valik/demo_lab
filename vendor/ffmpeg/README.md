# Vendored FFmpeg builds

Exact-pinned, SHA-256-verified FFmpeg archives from the FFmpeg-Builds project, which is linked from the official FFmpeg download page (`https://ffmpeg.org/download.html`). FFmpeg itself publishes source code, not binaries.

- Release: `https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/tag/autobuild-2026-12-21-12-44`
- FFmpeg commit/version: `N-130505-g065ec55e1d`
- License: GPLv3 (see `LICENSE.txt`; each archive also contains its own `LICENSE.txt`)

| Platform | Archive | Size | SHA-256 |
| --- | --- | ---: | --- |
| Windows x64 | `ffmpeg-N-130505-g065ec55e1d-win64-gpl-shared.zip` | 92,959,975 | `81085b0f9ab1bebfa9cb4431d81a3843213ceac813d132cb05ac94510ae26117` |
| Linux x64 | `ffmpeg-N-130505-g065ec55e1d-linux64-gpl.tar.xz` | 65,144,148 | `097ae9eb4215e26109643a845649faa13fa54777fb9fae33431737f248ae1898` |

`scripts/dist.js` verifies the selected archive's size and SHA-256 before extracting only the needed files into `build/ffmpeg/` and packaging them under `resources/ffmpeg/`. The Windows shared build's DLLs sit beside `ffmpeg.exe` in the same resource folder. `src/lib/ffmpeg.js` resolves the bundled binary first, then `PATH`/legacy paths/custom setting.

To update: deliberately choose a new dated FFmpeg-Builds release, download its archives, verify their published SHA-256 values, replace the files here, and update `PIN.json`/`SHA256SUMS`/this table.
