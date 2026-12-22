// Builds the current platform's DemoLab package with electron-builder:
//   Windows: dist/CS2-DemoLab-Setup-<version>.exe (NSIS, per-user, ffmpeg included)
//   Linux:   dist/CS2-DemoLab-<version>.AppImage (or dist/linux-unpacked with --dir)
// ffmpeg is taken from wherever the app itself finds it (PATH / Windows C:\ffmpeg).
//   pnpm run dist
//   pnpm run dist -- --dir   (unpacked build for local validation)
const fs = require('fs');
const path = require('path');
const ffmpeg = require('../src/lib/ffmpeg');

const root = path.join(__dirname, '..');
const isWindows = process.platform === 'win32';
const dirOnly = process.argv.includes('--dir') || process.env.DEMOLAB_DIST_DIR === '1';
const found = ffmpeg.resolve('');
if (!found && isWindows) {
  console.error('ffmpeg not found: install it (see README) before building the installer.');
  process.exit(1);
}
const out = path.join(root, 'build', 'ffmpeg');
fs.mkdirSync(out, { recursive: true });
if (found) {
  if (isWindows) fs.rmSync(path.join(out, 'ffprobe.exe'), { force: true }); // left over from builds before 1.0.6
  const to = path.join(out, isWindows ? 'ffmpeg.exe' : 'ffmpeg');
  const st = fs.statSync(found);
  if (!fs.existsSync(to) || fs.statSync(to).size !== st.size) fs.copyFileSync(found, to);
  if (!isWindows) fs.chmodSync(to, 0o755);
  console.log('ffmpeg:', found);
} else {
  console.warn('ffmpeg not found: building without the bundled ffmpeg; DemoLab can use one from PATH or Settings → Output.');
}

let builder;
try {
  builder = require('electron-builder');
} catch {
  console.error('electron-builder is not installed. Run: pnpm install');
  process.exit(1);
}

const config = require('../package.json').build;
const options = isWindows
  ? { projectDir: root, win: ['nsis'], publish: 'never' }
  : {
      projectDir: root,
      publish: 'never',
      ...(dirOnly ? { dir: true } : { linux: ['AppImage'] }),
      ...(found ? {} : { config: { ...config, linux: { ...config.linux, extraResources: [] } } })
    };

builder
  .build(options)
  .then(files => console.log('Built:\n ' + files.join('\n ')))
  .catch(e => {
    console.error(e);
    process.exit(1);
  });
