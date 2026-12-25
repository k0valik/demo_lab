# CS2 comparison tools

Reference clips live in `replay/reference/` (git-ignored): one folder per scene with
`take0000/video.mp4` (1600x900, 64 fps, CS2 with the user's video settings, demo UI hidden,
spectator HUD on), plus `scenes.json` describing each scene.

- `cmp.py <outdir> <scene>=<tick>,...` renders the viewer at the same ticks and camera and writes
  side-by-side PNGs (CS2 left, viewer right). Works on Windows and Linux. Use `--exe` to test a
  viewer built in another checkout, `--demo` (or `$DUST_TEST_DEMO`) to choose the demo, and
  `--ffmpeg` to pick ffmpeg. It starts the viewer on a hidden display by default: hidden.ps1 on
  Windows, hidden.sh (Xvfb) on Linux. Use `--visible` to run on the current desktop instead.
- `hidden.ps1 <exe> [args]` runs a program on a hidden Windows desktop (nothing on the user's screens).
  `hidden.sh <exe> [args]` is the Linux counterpart using Xvfb (`sudo apt install xvfb`); nothing
  appears on the user's screens or taskbar. Both are what `cmp.py` and `pnpm run replay:shots` use.
- `cs2rec.js` is Windows-only and disabled unless `DUST_ALLOW_CS2=1` (the user wants CS2 closed;
  work from the existing clips). It records new reference scenes through HLAE on Windows. Paths can
  be overridden with `--demo`, `--cs2-dir`, `--hlae-dir`, `--ffmpeg`, `--video-config` or
  `DUST_TEST_DEMO`, `DUST_CS2_DIR`, `DUST_HLAE_DIR`, `DUST_FFMPEG`, `DUST_CS2_VIDEO_CONFIG`.
  It drives the CS2 that HLAE started (console port 2121, or `$DUST_CONSOLE_PORT`) and launches one
  if none is running. Only one caller at a time (lock). Add new scenes to `reference/scenes.json`
  and copy their folders into `reference/`.
- `console.js "cmd" ...` sends console commands to that CS2 and prints the reply.

For viewer-only headless screenshots on either OS without CS2 reference clips, use
`pnpm run replay:shots -- --ticks <a,b,c>` (it saves PNGs + manifest under `screenshots/replay-*`).
It runs the viewer on the same hidden display wrapper and needs the installed CS2 files (auto-detected,
including Snap/Flatpak Steam), `libasound2-dev` to build, and `xvfb` on Linux.

CS2 frame i of a scene shows demo tick `start + i + 6` (calibrated: HUD ammo vs weapon_fire).
The upstream test demo is `match730_003859792538030309380_0286489986_447.dem` (Dust II).
Grenade events: HE F3D3_C4RDY 2191 (-1915,1286,35); CT incendiary F3D3_C4RDY 2346 (-1993,1458,32);
smoke Ze-Chrome- 13176 (386,-522,3).
