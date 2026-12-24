// Builds the current platform's DemoLab package with electron-builder:
//   Windows: dist/CS2-DemoLab-Setup-<version>.exe (NSIS, per-user, bundled pinned FFmpeg + HLAE)
//   Linux:   dist/CS2-DemoLab-<version>.AppImage (or dist/linux-unpacked with --dir)
// FFmpeg and HLAE come from pinned, SHA-256-verified upstream archives (vendor/ffmpeg/PIN.json,
// src/lib/hlae.js PINNED_RELEASE), downloaded into build/ caches at build time and never committed.
// The FragLight sidecar is pinned in vendor/fraglight/PIN.json and staged from a local/CI build into
// build/recording-engine (scripts/recording-engine.js); it is never downloaded at runtime. The optional
// recording helper (pinned Node.js + scripts/hud.cjs + vendored demoparser2) is staged into
// build/recording-helper by scripts/recording-helper.js; Node.js itself is build-time downloaded and
// SHA-256 verified via scripts/node-vendor.js (cache under build/node/).
//   pnpm run dist
//   pnpm run dist -- --dir   (unpacked build for local validation)
const fs = require('fs');
const path = require('path');
const { extractAsset } = require('./ffmpeg-vendor');
const { stageHlae } = require('./hlae-vendor');
const { ensureStagedRecordingEngine } = require('./recording-engine');
const { ensureStagedRecordingHelper } = require('./recording-helper');

const root = path.join(__dirname, '..');
const isWindows = process.platform === 'win32';
const dirOnly = process.argv.includes('--dir') || process.env.DEMOLAB_DIST_DIR === '1';

async function main() {
  const engine = ensureStagedRecordingEngine({ platform: process.platform, requireBinary: isWindows });
  if (engine) {
    const commit = engine.commit ? `${engine.commit.slice(0, 12)}…` : 'unrecorded';
    console.log('recording-engine:', engine.path, `(commit ${commit}, sha256 ${engine.sha256.slice(0, 12)}…)`);
  } else {
    // Keep the extraResources source directory present for electron-builder even when Linux does
    // not bundle the Windows-only recording sidecar.
    fs.mkdirSync(path.join(root, 'build', 'recording-engine'), { recursive: true });
    console.log('recording-engine: not staged for Linux; packaging without the sidecar.');
  }

  const helper = await ensureStagedRecordingHelper({ platform: process.platform, requireHelper: isWindows });
  if (helper) {
    console.log(
      'recording-helper:',
      helper.stageDir,
      `(node ${helper.node?.version || '?'}, sha256 ${String(helper.node?.sha256 || '').slice(0, 12)}…)`
    );
  } else {
    // Keep the extraResources source directory present for electron-builder when Linux does not
    // bundle the Windows-only recording helper.
    fs.mkdirSync(path.join(root, 'build', 'recording-helper'), { recursive: true });
    console.log('recording-helper: not staged for Linux; packaging without the helper.');
  }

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
