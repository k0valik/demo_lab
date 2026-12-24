// HLAE/CS2 session driver and pure command builders used by Watch, Practice, training, scenario
// recording and the single-owner lifecycle seam. The HlaeSession class is the same console-port
// driver previously in hlae.js (HLAE launch args, ffmpeg.ini, port reuse, connect/retry, console
// buffer, taskkill fallback); it is injectable so Linux tests can drive it without Windows.
const fs = require('fs');
const path = require('path');
const { spawn: defaultSpawn, execFileSync: defaultExecFileSync } = require('child_process');
const defaultNet = require('net');
const { hlaeFiles, missingFiles: hlaeMissingFiles, cs2Pids: defaultCs2Pids } = require('./hlae');

const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function buildHlaeCmdLine({ port, width, height }) {
  return `-steam -insecure -allow_third_party_software -afxFixNetCon -netconport ${port} -novid -console -window -w ${width} -h ${height} +sv_lan 1`;
}

function buildLaunchArgs({ dir, cs2Dir, port, width, height }) {
  const f = hlaeFiles(dir);
  const cs2exe = path.join(cs2Dir, 'game', 'bin', 'win64', 'cs2.exe');
  return [
    '-customLoader',
    '-noGui',
    '-autoStart',
    '-hookDllPath',
    f.hook,
    '-programPath',
    cs2exe,
    '-cmdLine',
    buildHlaeCmdLine({ port, width, height })
  ];
}

class HlaeSession {
  constructor({
    dir,
    cs2Dir,
    port,
    width,
    height,
    ffmpegPath,
    log = () => {},
    platform = process.platform,
    spawn = defaultSpawn,
    execFileSync = defaultExecFileSync,
    net = defaultNet,
    sleep = defaultSleep,
    now = () => Date.now(),
    pids = defaultCs2Pids,
    missingFiles = directory => hlaeMissingFiles(directory, platform),
    startTimeoutMs = 240000,
    startPollMs = 2000
  }) {
    Object.assign(this, {
      dir,
      cs2Dir,
      port,
      width,
      height,
      ffmpegPath,
      log,
      platform,
      spawn,
      execFileSync,
      net,
      sleep,
      now,
      pids,
      missingFiles,
      startTimeoutMs,
      startPollMs
    });
    this.sock = null;
    this.buf = '';
    this.seen = 0; // characters received since the start (buf only keeps the end)
    this.launched = false;
  }

  // HLAE reads the ffmpeg location from ffmpeg/ffmpeg.ini.
  writeFfmpegIni() {
    const ini = hlaeFiles(this.dir).ini;
    fs.mkdirSync(path.dirname(ini), { recursive: true });
    fs.writeFileSync(ini, `[Ffmpeg]\r\nPath=${this.ffmpegPath}\r\n`);
  }

  connectOnce() {
    return new Promise(resolve => {
      const s = this.net.connect(this.port, '127.0.0.1');
      s.setEncoding('utf8');
      s.once('error', () => resolve(false));
      s.once('connect', () => {
        this.sock = s;
        s.on('data', d => {
          this.buf = (this.buf + d).slice(-2_000_000);
          this.seen += d.length;
        });
        s.on('close', () => {
          if (this.sock === s) this.sock = null;
        });
        s.on('error', () => {});
        resolve(true);
      });
    });
  }

  // Reuses a CS2 that HLAE already started (console port answering); otherwise launches one.
  async start(isCancelled = () => false) {
    if (this.platform !== 'win32') throw new Error('HLAE recording is only supported on Windows.');
    if (this.missingFiles(this.dir).length) throw new Error(`HLAE not found in ${this.dir}. Set its folder in Settings → Recording.`);
    if (await this.connectOnce()) {
      this.log('Reusing the running HLAE CS2 session');
      return { launched: false };
    }
    if (this.pids().length)
      throw new Error(
        'CS2 is already running normally. Close it so DemoLab can start it through HLAE (needed to record clips and to open demos at a given moment).'
      );

    this.writeFfmpegIni();
    const f = hlaeFiles(this.dir);
    const child = this.spawn(f.exe, buildLaunchArgs({ dir: this.dir, cs2Dir: this.cs2Dir, port: this.port, width: this.width, height: this.height }), {
      cwd: this.dir,
      detached: true,
      stdio: 'ignore'
    });
    child?.unref?.();
    this.launched = true;

    const until = this.now() + this.startTimeoutMs;
    while (this.now() < until) {
      if (isCancelled()) return { launched: true };
      if (await this.connectOnce()) return { launched: true };
      await this.sleep(this.startPollMs);
    }
    throw new Error('CS2 did not open its console port within 4 minutes. Is HLAE up to date with the latest CS2 update?');
  }

  async send(cmds) {
    if (!this.sock) throw new Error('Lost the connection to CS2 (did it close or crash?).');
    for (const c of [].concat(cmds)) {
      if (!this.sock) throw new Error('Lost the connection to CS2 (did it close or crash?).');
      this.sock.write(c + '\r\n');
      await this.sleep(40);
    }
  }

  // Current value of a console variable (CS2 prints "name = value" when given just the name), or null.
  async query(cvar, ms = 3000) {
    const from = this.buf.length;
    await this.send([cvar]);
    const re = new RegExp(`\\b${cvar}\\s*=\\s*"?(-?[\\d.]+)`);
    const until = this.now() + ms;
    while (this.now() < until) {
      const m = re.exec(this.buf.slice(from));
      if (m) return m[1];
      await this.sleep(100);
    }
    return null;
  }

  mark() {
    this.buf = '';
  }

  // The console text received after this.seen was `from` (what is still in buf of it).
  since(from) {
    const n = this.seen - from;
    return n <= 0 ? '' : this.buf.slice(-Math.min(n, this.buf.length));
  }

  async waitFor(re, ms, isCancelled = () => false) {
    const until = this.now() + ms;
    while (this.now() < until) {
      const m = re.exec(this.buf);
      if (m) return m;
      if (typeof isCancelled === 'function' && isCancelled()) return null;
      if (!this.sock) throw new Error('CS2 closed or crashed during recording.');
      await this.sleep(200);
    }
    return null;
  }

  // Always closes CS2 afterwards: an -insecure HLAE session must never be used to queue for matches.
  async quit({ timeoutMs = 12000 } = {}) {
    const pids = this.pids();
    try {
      await this.send(['quit']);
    } catch {}
    const until = this.now() + timeoutMs;
    while (this.now() < until && this.pids().some(p => pids.includes(p)))
      await this.sleep(Math.min(250, Math.max(0, until - this.now())));
    // CS2 sometimes hangs while quitting; force-close the session we drove.
    for (const pid of this.pids().filter(p => pids.includes(p))) {
      try {
        this.execFileSync('taskkill', ['/PID', String(pid), '/F'], { windowsHide: true });
        this.log('CS2 hung while quitting, force-closed it');
      } catch {}
    }
    this.sock?.destroy();
    this.sock = null;
  }
}

// Opens a map in the HLAE CS2 and waits until the player is in it: getpos answers with a setpos line.
async function loadMap(session, map, cmd = `map ${map}`, cancelled = () => false, { pollMs = 3000 } = {}) {
  await session.send([cmd]);
  for (const until = Date.now() + 150000; Date.now() < until; ) {
    await new Promise(r => setTimeout(r, pollMs));
    if (cancelled()) return false;
    session.mark();
    await session.send(['sv_cheats 1', 'getpos']);
    if (await session.waitFor(/setpos(?:_exact)?\s+-?\d/, 2500, () => false)) return true;
  }
  throw new Error(`CS2 did not finish loading ${map} within 2.5 minutes.`);
}

// A private practice server: no bots, infinite grenades, grenade trajectory preview, buy anywhere.
const PRACTICE = [
  'sv_cheats 1',
  'bot_kick',
  'mp_warmup_end',
  'mp_freezetime 0',
  'mp_roundtime_defuse 60',
  'mp_buy_anywhere 1',
  'mp_buytime 9999',
  'mp_maxmoney 60000',
  'mp_startmoney 60000',
  'sv_infinite_ammo 1',
  'ammo_grenade_limit_total 5',
  'sv_grenade_trajectory_prac_pipreview 1',
  'mp_restartgame 1'
];
const GIVE = { smoke: 'weapon_smokegrenade', flash: 'weapon_flashbang', he: 'weapon_hegrenade', molotov: 'weapon_molotov' };

function watchStartTick(tick, lead = 0) {
  return Math.max(1, Math.round(tick - lead * 64));
}

// Commands that jump a loaded demo to `tick` in a player's eyes, optionally pausing on the tick.
function prepareWatchCommands({ tick, lead = 0, slot = 0, who = '', pause = false }) {
  const start = watchStartTick(tick, lead);
  const spec = slot ? `spec_player ${slot}` : who ? `spec_player "${who}"` : null;
  return [
    'demo_pause',
    'mirv_cmd clear',
    'demo_timescale 1',
    `mirv_cmd addAtTick ${start + 32} mirv_script_spec_lock 0`,
    ...(spec
      ? [
          `mirv_cmd addAtTick ${start + 32} spec_mode 2`,
          `mirv_cmd addAtTick ${start + 36} ${spec}`,
          ...(slot ? [`mirv_cmd addAtTick ${start + 36} mirv_script_spec_lock ${slot}`] : [])
        ]
      : []),
    ...(pause ? [`mirv_cmd addAtTick ${Math.round(tick)} demo_pause`] : []),
    `demo_gototick ${start}`,
    'demo_resume'
  ];
}

function preparePracticeLoadCommands() {
  return ['game_type 0', 'game_mode 0'];
}

function preparePracticeServerCommands(side) {
  return [...PRACTICE, `jointeam ${side === 'CT' ? 3 : 2} 1`];
}

function preparePracticeGotoCommands({ from, angle, type, side }) {
  const ang = Array.isArray(angle) && angle.every(Number.isFinite) ? angle : [0, 0];
  const give = type === 'molotov' && side === 'CT' ? 'weapon_incgrenade' : GIVE[type];
  return [
    ...(give ? [`give ${give}`, `use ${give}`] : []),
    `setpos_exact ${from.map(v => v.toFixed(2)).join(' ')}`,
    'noclip 0',
    `setang_exact ${ang[0]} ${ang[1]} 0`
  ];
}

// Owns the shared Watch/Practice/training/scenario HLAE session state ({ session, demo, map }),
// lazily starting it with the startup wait and spec-lock script, and awaiting quit on stop.
class Cs2SessionManager {
  constructor({ createSession, startupWaitMs = 0, log = () => {}, sleep = defaultSleep, loadMapFn = loadMap } = {}) {
    if (typeof createSession !== 'function') throw new Error('Cs2SessionManager needs a createSession factory.');
    Object.assign(this, { createSession, startupWaitMs, log, sleep, loadMapFn });
    this.state = { session: null, demo: null, map: null };
    this.pending = null;
    this.stopping = false;
  }

  get viewer() {
    return this.state;
  }

  get current() {
    return this.state.session;
  }

  async session(isCancelled = () => false) {
    const existing = this.state.session;
    if (existing?.sock) return existing;
    if (this.pending) return this.pending;
    const task = (async () => {
      const session = this.createSession();
      const { launched } = await session.start(isCancelled);
      this.state = { session, demo: null, map: null };
      const wait = typeof this.startupWaitMs === 'function' ? this.startupWaitMs() : this.startupWaitMs;
      if (launched && wait > 0) await this.sleep(wait);
      await session.send(['mirv_script_load "mirv_script_spec_lock.js"']).catch(() => {});
      return session;
    })();
    this.pending = task;
    try {
      return await task;
    } finally {
      if (this.pending === task) this.pending = null;
    }
  }

  async stop({ timeoutMs } = {}) {
    const session = this.state.session;
    this.state = { session: null, demo: null, map: null };
    if (!session) return false;
    this.stopping = true;
    try {
      await session.quit(timeoutMs === undefined ? {} : { timeoutMs });
      return true;
    } finally {
      this.stopping = false;
    }
  }

  invalidate() {
    const previous = this.state.session;
    this.state = { session: null, demo: null, map: null };
    return previous;
  }

  isActive() {
    return !!(this.state.session && this.state.session.sock);
  }

  isBusy() {
    return !!(this.pending || this.stopping || this.isActive());
  }

  async loadMap(map, cmd = `map ${map}`, cancelled = () => false) {
    const session = await this.session();
    return this.loadMapFn(session, map, cmd, cancelled);
  }
}

module.exports = {
  HlaeSession,
  Cs2SessionManager,
  ViewerSession: Cs2SessionManager,
  buildHlaeCmdLine,
  buildLaunchArgs,
  loadMap,
  PRACTICE,
  GIVE,
  watchStartTick,
  prepareWatchCommands,
  preparePracticeLoadCommands,
  preparePracticeServerCommands,
  preparePracticeGotoCommands
};
