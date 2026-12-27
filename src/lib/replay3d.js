// The 3D replay: a native viewer (replay/, Rust + OpenGL) that draws the match on the real map, with
// its textures and lighting read from the installed CS2. DemoLab only finds it, starts it at the moment
// and in the eyes of the player shown in the 2D replay (--tick, --player), and can build it from source
// when it is missing. Supported maps are loaded generically from maps/<map>.vpk per demo header; it runs
// on Windows and Linux (native X11/Wayland through eframe/glutin).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { resolveRuntimePath } = require('./runtimePaths');

const MAPS = [
  'ar_baggage',
  'ar_shoots',
  'ar_shoots_night',
  'cs_italy',
  'cs_office',
  'de_ancient',
  'de_ancient_night',
  'de_ancient_v1',
  'de_anubis',
  'de_cache',
  'de_dust2',
  'de_inferno',
  'de_mirage',
  'de_nuke',
  'de_overpass',
  'de_train',
  'de_vertigo',
  'rush_001'
];
const normalizeMap = map => String(map || '').trim().toLowerCase();
const SUPPORTED_PLATFORMS = ['win32', 'linux'];
const BINARY_NAMES = { win32: 'dust-replay.exe', linux: 'dust-replay' };
const binaryName = (platform = process.platform) => BINARY_NAMES[platform] || 'dust-replay';
const supportedPlatform = (platform = process.platform) => SUPPORTED_PLATFORMS.includes(platform);
const UNSUPPORTED = 'The 3D replay is only supported on Windows and Linux.';

class Replay3d {
  // root: the project folder (replay/ lives there in a checkout); resources: process.resourcesPath.
  constructor({ root, resources, userData = '', env = process.env, settings = {}, log = () => {}, platform = process.platform, spawn: spawnProcess = spawn }) {
    this.platform = platform;
    this.spawn = spawnProcess;
    this.src = path.join(root, 'replay');
    this.root = root;
    this.resources = resources || '';
    this.userData = userData;
    this.env = env;
    this.settings = settings;
    const exe = binaryName(platform);
    this.paths = [resources && path.join(resources, 'replay', exe), path.join(this.src, 'target', 'release', exe)].filter(
      Boolean
    );
    this.log = log;
    this.child = null;
    this.building = null;
  }

  resolution() {
    return resolveRuntimePath('replay3d', {
      repoRoot: this.root,
      resourcesPath: this.resources,
      userData: this.userData,
      env: this.env,
      settings: this.settings,
      platform: this.platform
    });
  }

  exe() {
    const info = this.resolution();
    return info.path && info.exists ? info.path : null;
  }

  status(map) {
    const supported = supportedPlatform(this.platform) && MAPS.includes(normalizeMap(map));
    return {
      maps: MAPS,
      platformSupported: supportedPlatform(this.platform),
      supported,
      ready: !!this.exe(),
      buildable: fs.existsSync(path.join(this.src, 'Cargo.toml')),
      building: !!this.building,
      running: !!this.child && this.child.exitCode === null
    };
  }

  // Starts the viewer on a demo. One viewer at a time: opening another moment replaces it.
  // csgo optionally points the viewer at the installed CS2 game/csgo folder (--csgo).
  open({ demo, map, tick, steamid, csgo }) {
    if (!supportedPlatform(this.platform)) throw new Error(UNSUPPORTED);
    const mapId = normalizeMap(map);
    if (!MAPS.includes(mapId)) throw new Error(`The 3D replay does not cover ${mapId || 'this map'} yet`);
    const exe = this.exe();
    if (!exe) throw new Error('The 3D viewer is not built yet');
    if (!/\.dem$/i.test(demo || '') || !fs.existsSync(demo)) throw new Error("The 3D replay needs the match's .dem file");
    if (this.child && this.child.exitCode === null) this.child.kill();
    const args = [demo];
    if (Number.isFinite(tick)) args.push('--tick', String(Math.round(tick)));
    if (/^\d{17}$/.test(String(steamid || ''))) args.push('--player', String(steamid));
    if (csgo) args.push('--csgo', String(csgo));
    this.log('replay3d: open', path.basename(demo), args.slice(1).join(' '));
    const child = this.spawn(exe, args, { cwd: path.dirname(exe), stdio: 'ignore', windowsHide: false });
    child.on('error', e => this.log('replay3d:', e.message));
    child.on('exit', code => {
      if (this.child === child) this.child = null;
      if (code) this.log('replay3d: exited', code);
    });
    this.child = child;
    return { started: true };
  }

  // cargo build --release in replay/, at low priority so a game running alongside keeps its frames.
  // onLine gets cargo's progress lines ("Compiling heatel v0.2.1" ...).
  build(onLine = () => {}) {
    if (!supportedPlatform(this.platform)) return Promise.reject(new Error(UNSUPPORTED));
    if (this.building) return this.building;
    if (!fs.existsSync(path.join(this.src, 'Cargo.toml'))) return Promise.reject(new Error('The 3D viewer source (replay/) is not here'));
    this.building = new Promise((resolve, reject) => {
      const child = this.spawn('cargo', ['build', '--locked', '--release'], { cwd: this.src, windowsHide: true });
      try {
        os.setPriority(child.pid, os.constants.priority.PRIORITY_LOW);
      } catch {}
      let tail = '';
      const read = buf => {
        tail += buf.toString();
        const lines = tail.split(/\r?\n/);
        tail = lines.pop();
        for (const l of lines) if (l.trim()) onLine(l.trim());
      };
      child.stdout.on('data', read);
      child.stderr.on('data', read);
      child.on('error', e => reject(new Error(e.code === 'ENOENT' ? 'Rust (cargo) is not installed: see replay/README.md' : e.message)));
      child.on('exit', code =>
        code === 0 && this.exe()
          ? resolve({ built: true })
          : reject(new Error(`The build failed (cargo exit ${code}): ${tail || 'see the log'}`))
      );
    }).finally(() => {
      this.building = null;
    });
    return this.building;
  }
}

module.exports = { Replay3d, MAPS, SUPPORTED_PLATFORMS, binaryName, supportedPlatform };
