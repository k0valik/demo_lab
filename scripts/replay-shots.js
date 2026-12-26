#!/usr/bin/env node
// Headless 3D replay screenshots: runs the Rust viewer with DUST_SHOTS on a hidden
// display (Xvfb via tools/cmp/hidden.sh on Linux, hidden desktop via hidden.ps1 on Windows) and
// saves whole-window PNGs + a manifest under the project-local gitignored screenshots/ folder.
//
//   pnpm run replay:shots -- --ticks 96342,96800
//   pnpm run replay:shots -- --demo demos/dust2.dem --player 7656119... --ticks 1000,2000
//   pnpm run replay:shots -- --cams "mid=96342:100,200,64,0,90:PlayerName"
//   pnpm run replay:shots -- --no-build --visible
//
// The viewer renders the demo's map (from maps/<map>.vpk), HUD, models and effects; it needs the
// installed CS2 game files (auto-detected, including Snap/Flatpak) and OpenGL 4.2 + BPTC.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { binaryName, MAPS } = require('../src/lib/replay3d');

const root = path.join(__dirname, '..');
const replayDir = path.join(root, 'replay');
const args = process.argv.slice(2);
const argValue = name => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};
const hasFlag = name => args.includes(name);

function usage() {
  console.log(`Usage: pnpm run replay:shots -- [options]
  --demo <path>        CS2 .dem (default: DUST_TEST_DEMO or first supported-map demo in demos/)
  --ticks a,b,c        paused True-view ticks to capture (default: from eval/review.json if present)
  --player <id|name>   player to watch at --ticks (default: viewer picks the first living player)
  --cam x,y,z,pitch,yaw  fixed free camera for --ticks
  --cams <spec>        named shots: name=tick:x,y,z,pitch,yaw[:player[:from]];...
  --size <WxH>         viewer window size (default: 1600x900)
  --out <dir>          output folder (default: screenshots/replay-<timestamp>)
  --csgo <game/csgo>   CS2 game folder (default: viewer auto-detects Steam, including Snap)
  --no-build           use the existing replay/target/release binary
  --visible            run on the current desktop instead of a hidden display
  --cinema             hide the viewer's transport bars (like CS2 demo_ui_mode 0)
  --timeout <ms>       kill the viewer after this long (default: 240000)`);
}

if (hasFlag('--help') || hasFlag('-h')) {
  usage();
  process.exit(0);
}

function timestamp() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}
function uniqueDir(base) {
  let dir = base;
  for (let n = 2; fs.existsSync(dir); n++) dir = `${base}-${n}`;
  return dir;
}

function firstSupportedDemo() {
  const dir = path.join(root, 'demos');
  if (!fs.existsSync(dir)) return null;
  let parser;
  try {
    parser = require('../src/lib/parser');
  } catch {
    return null;
  }
  for (const name of fs
    .readdirSync(dir)
    .filter(f => /\.dem$/i.test(f))
    .sort()) {
    try {
      const map = String(parser.parseHeader(path.join(dir, name)).map_name || '').toLowerCase();
      if (MAPS.includes(map)) return path.join(dir, name);
    } catch {}
  }
  return null;
}

function defaultTicks(demo) {
  try {
    const review = JSON.parse(fs.readFileSync(path.join(root, 'eval', 'review.json'), 'utf8'));
    const ticks = [];
    for (const e of review.entries || []) {
      if (e.demo?.file !== path.basename(demo)) continue;
      const tick = e.actionWindow?.endTick ?? e.clipWindow?.endTick;
      if (Number.isFinite(tick) && !ticks.includes(Math.round(tick))) ticks.push(Math.round(tick));
      if (ticks.length >= 3) break;
    }
    return ticks;
  } catch {
    return [];
  }
}

const exe = path.join(replayDir, 'target', 'release', binaryName(process.platform));
if (!hasFlag('--no-build')) {
  const build = spawnSync('cargo', ['build', '--locked', '--release'], { cwd: replayDir, encoding: 'utf8' });
  if (build.status !== 0) {
    process.stderr.write(build.stderr || build.stdout || 'cargo build failed\n');
    process.exit(build.status || 1);
  }
}
if (!fs.existsSync(exe)) {
  console.error(`Viewer binary not found: ${path.relative(root, exe)}. Run without --no-build or build replay/ first.`);
  process.exit(1);
}

const demoArg = argValue('--demo') || process.env.DUST_TEST_DEMO;
const demo = demoArg ? path.resolve(demoArg) : firstSupportedDemo();
if (!demo || !fs.existsSync(demo)) {
  console.error('No supported-map demo found. Pass --demo <path> or set DUST_TEST_DEMO.');
  process.exit(1);
}
const size = argValue('--size') || '1600x900';
if (!/^\d+x\d+$/.test(size)) {
  console.error(`Invalid --size: ${size}. Expected WIDTHxHEIGHT, e.g. 1600x900.`);
  process.exit(1);
}
const ticks = argValue('--ticks') || defaultTicks(demo).join(',');
const cams = argValue('--cams') || '';
if (!ticks && !cams) {
  console.error('No ticks to capture. Pass --ticks a,b,c or --cams ... (eval/review.json has no entries for this demo).');
  process.exit(1);
}
const player = argValue('--player');
const cam = argValue('--cam');
if (cam && !ticks) {
  console.error('--cam needs --ticks.');
  process.exit(1);
}

const shotsRoot = path.join(root, 'screenshots');
const outArg = argValue('--out');
const runDir = outArg ? path.resolve(outArg) : uniqueDir(path.join(shotsRoot, `replay-${timestamp()}`));
fs.mkdirSync(runDir, { recursive: true });

const viewerArgs = [demo, '--size', size];
if (player) viewerArgs.push('--player', player);
const env = {
  ...process.env,
  DUST_SHOTS: runDir,
  DUST_MUTE: '1',
  ...(ticks ? { DUST_SHOT_TICKS: ticks } : {}),
  ...(cams ? { DUST_SHOT_CAMS: cams } : {}),
  ...(cam ? { DUST_SHOT_CAM: cam } : {}),
  ...(hasFlag('--cinema') ? { DUST_SHOT_CINEMA: '1' } : {}),
  ...(argValue('--csgo') ? { CS2_GAME_DIR: path.resolve(argValue('--csgo')) } : {})
};
let cmd = exe;
let hidden = false;
if (!hasFlag('--visible')) {
  if (process.platform === 'win32') {
    cmd = 'powershell';
    viewerArgs.unshift('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(replayDir, 'tools', 'cmp', 'hidden.ps1'), exe);
    hidden = true;
  } else if (process.platform === 'linux') {
    const [w, h] = size.toLowerCase().split('x');
    env.DUST_HIDDEN_SCREEN = argValue('--hidden-screen') || `${w}x${h}x24`;
    cmd = 'bash';
    viewerArgs.unshift(path.join(replayDir, 'tools', 'cmp', 'hidden.sh'), exe);
    hidden = true;
  }
}

const logPath = path.join(runDir, 'run.log');
const out = fs.openSync(logPath, 'w');
const timeoutMs = +(argValue('--timeout') || 240000);
console.log(`Capturing ${path.basename(demo)} at ${ticks || cams} (${size}) → ${path.relative(root, runDir)}`);
const child = require('child_process').spawn(cmd, viewerArgs, {
  cwd: replayDir,
  env,
  stdio: ['ignore', out, out]
});
fs.closeSync(out);
let timedOut = false;
const timer = setTimeout(() => {
  timedOut = true;
  child.kill('SIGTERM');
}, timeoutMs);
child.on('error', err => {
  clearTimeout(timer);
  console.error('Could not start the viewer:', err.message);
  process.exit(1);
});
child.on('close', (code, signal) => {
  clearTimeout(timer);
  const files = fs
    .readdirSync(runDir)
    .filter(f => /^shot_.*\.png$/.test(f))
    .sort()
    .map(f => {
      const file = path.join(runDir, f);
      const b = fs.readFileSync(file);
      const width = b.length >= 24 ? b.readUInt32BE(16) : 0;
      const height = b.length >= 24 ? b.readUInt32BE(20) : 0;
      return { file, bytes: b.length, width, height };
    });
  const manifest = {
    timestamp: path.basename(runDir),
    demo,
    player: player || null,
    ticks: ticks ? ticks.split(',').map(s => Number(s.trim())) : [],
    cams: cams || null,
    size,
    hidden,
    binary: path.relative(root, exe),
    shots: files.map(f => ({ file: path.relative(root, f.file), bytes: f.bytes, width: f.width, height: f.height })),
    exitCode: code,
    signal: signal || null,
    timedOut,
    log: path.relative(root, logPath)
  };
  fs.writeFileSync(path.join(runDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  if (code !== 0 || !files.length || timedOut) {
    console.error(`Replay screenshot run failed (exit ${code ?? signal}; timedOut=${timedOut}; files=${files.length}).`);
    console.error(`See ${path.relative(root, logPath)}`);
    process.exit(1);
  }
  console.log(`Saved ${files.length} screenshot${files.length === 1 ? '' : 's'} in ${path.relative(root, runDir)}:`);
  for (const f of files) console.log(`  ${path.basename(f.file)} (${f.width}x${f.height}, ${Math.round(f.bytes / 1024)} KB)`);
});
