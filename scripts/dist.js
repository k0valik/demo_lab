// Builds the current platform's DemoLab package with electron-builder:
//   Windows: dist/CS2-DemoLab-Setup-<version>.exe (NSIS, per-user, bundled pinned FFmpeg)
//   Linux:   dist/CS2-DemoLab-<version>.AppImage (or dist/linux-unpacked with --dir)
// FFmpeg comes from the pinned, SHA-256-verified archives in vendor/ffmpeg (see PIN.json).
//   pnpm run dist
//   pnpm run dist -- --dir   (unpacked build for local validation)
const fs = require('fs');
const path = require('path');
const { extractAsset } = require('./ffmpeg-vendor');

const root = path.join(__dirname, '..');
const isWindows = process.platform === 'win32';
const dirOnly = process.argv.includes('--dir') || process.env.DEMOLAB_DIST_DIR === '1';
const out = path.join(root, 'build', 'ffmpeg');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const ffmpeg = extractAsset(isWindows ? 'win32' : 'linux', out);
console.log('ffmpeg:', ffmpeg.binary, `(${ffmpeg.commit}, sha256 ${ffmpeg.sha256.slice(0, 12)}…)`);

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

builder
  .build(options)
  .then(files => console.log('Built:\n ' + files.join('\n ')))
  .catch(e => {
    console.error(e);
    process.exit(1);
  });
