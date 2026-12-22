// Builds the current platform's DemoLab package with electron-builder:
//   Windows: dist/CS2-DemoLab-Setup-<version>.exe (NSIS, per-user, bundled pinned FFmpeg + HLAE)
//   Linux:   dist/CS2-DemoLab-<version>.AppImage (or dist/linux-unpacked with --dir)
// FFmpeg and HLAE come from pinned, SHA-256-verified upstream archives (vendor/ffmpeg/PIN.json,
// src/lib/hlae.js PINNED_RELEASE), downloaded into build/ caches at build time and never committed.
//   pnpm run dist
//   pnpm run dist -- --dir   (unpacked build for local validation)
const fs = require('fs');
const path = require('path');
const { extractAsset } = require('./ffmpeg-vendor');
const { stageHlae } = require('./hlae-vendor');

const root = path.join(__dirname, '..');
const isWindows = process.platform === 'win32';
const dirOnly = process.argv.includes('--dir') || process.env.DEMOLAB_DIST_DIR === '1';

async function main() {
  const out = path.join(root, 'build', 'ffmpeg');
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const ffmpeg = await extractAsset(isWindows ? 'win32' : 'linux', out, { log: m => console.log('ffmpeg:', m) });
  console.log('ffmpeg:', ffmpeg.binary, `(${ffmpeg.commit}, sha256 ${ffmpeg.sha256.slice(0, 12)}…)`);

  if (isWindows) {
    const hlaeDir = path.join(root, 'build', 'hlae');
    fs.rmSync(hlaeDir, { recursive: true, force: true });
    const hlae = await stageHlae(hlaeDir, { log: m => console.log('hlae:', m) });
    console.log('hlae:', hlae.archive, `(v${hlae.release.version}, sha256 ${hlae.release.sha256.slice(0, 12)}…)`);
  }

  let builder;
  try {
    builder = require('electron-builder');
  } catch {
    console.error('electron-builder is not installed. Run: pnpm install');
    process.exit(1);
  }

  const options = isWindows
    ? { projectDir: root, win: ['nsis'], publish: 'never' }
    : { projectDir: root, publish: 'never', ...(dirOnly ? { dir: true } : { linux: ['AppImage'] }) };

  const files = await builder.build(options);
  console.log('Built:\n ' + files.join('\n '));
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
