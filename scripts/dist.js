// Builds the current platform's DemoLab package with electron-builder:
//   Windows: dist/CS2-DemoLab-Setup-<version>.exe (NSIS, per-user)
//   Linux:   dist/CS2-DemoLab-<version>.AppImage (or dist/linux-unpacked with --dir)
// The installer ships the app code plus small app-coupled artifacts: the pinned FragLight sidecar
// (vendor/fraglight/PIN.json, staged into build/recording-engine via scripts/recording-engine.js,
// including the patched pov hook), the optional recording helper (pinned Node.js + scripts/hud.cjs
// + vendored demoparser2 staged into build/recording-helper via scripts/recording-helper.js; Node.js
// is build-time downloaded/verified via scripts/node-vendor.js), and vendor/recording-assets/**
// (vetted manifest + licenses). HLAE and FFmpeg are NOT bundled or downloaded at build time: the
// sidecar downloads exactly the DemoLab-pinned targets at runtime on explicit Install/Update.
//   pnpm run dist
//   pnpm run dist -- --dir   (unpacked build for local validation)
const fs = require('fs');
const path = require('path');
const { ensureStagedRecordingEngine } = require('./recording-engine');
const { ensureStagedRecordingHelper } = require('./recording-helper');
const { binaryName } = require('../src/lib/replay3d');

const root = path.join(__dirname, '..');
const isWindows = process.platform === 'win32';
const dirOnly = process.argv.includes('--dir') || process.env.DEMOLAB_DIST_DIR === '1';

function ensureReplayBinary() {
  const binary = path.join(root, 'replay', 'target', 'release', binaryName(process.platform));
  if (!fs.existsSync(binary) || !fs.statSync(binary).isFile() || fs.statSync(binary).size === 0) {
    console.error(`3D replay viewer binary missing: ${path.relative(root, binary)}`);
    console.error('Build it first: cd replay && cargo build --locked --release');
    process.exit(1);
  }
  return binary;
}

async function main() {
  const replay = ensureReplayBinary();
  console.log('replay:', path.relative(root, replay), `(${fs.statSync(replay).size} bytes)`);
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
