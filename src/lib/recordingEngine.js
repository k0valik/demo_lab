// Client and request builder for the FragLight fork headless sidecar (`fraglight-engine`).
// The sidecar speaks newline-delimited JSON over stdio: requests carry an `id`, responses echo it
// with `ok`/`result` or `ok:false`/`error`, and async events carry `event` + `params`.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { StringDecoder } = require('string_decoder');
const { normalizeSlot, safeConsoleName, accountIdOf, accountIdNumber } = require('./playerIdentity');
const { resolveJobPreset, cameraOfPreset, CAMERA_SPEED_DEFAULT } = require('./recordingPresets');
const { needsCameraAnchors, normalizeCameraAnchors } = require('./recordingAnchors');

const ENGINE_NAME = 'fraglight-engine';
const EFFECTS_V2_FEATURE = 'effects.v2';
const CAMERA_V2_FEATURE = 'camera.v2';
const HUD_NONE_FEATURE = 'hud.none';
const SLICE5_EFFECT_FIELDS = Object.freeze(['potato', 'motionBlur', 'viewmodelFov']);
const DEFAULT_REQUEST_TIMEOUT_MS = 30000;
const DEFAULT_REQUEST_TIMEOUTS = Object.freeze({
  hello: 15000,
  'record.start': 120000,
  'record.cancel': 5000,
  shutdown: 5000,
  'assets.status': 30000,
  'assets.check': 30000,
  'assets.update': 600000
});

function engineName(platform = process.platform) {
  return platform === 'win32' ? `${ENGINE_NAME}.exe` : ENGINE_NAME;
}

// Slice 5 look effects are gated by the sidecar `effects.v2` hello feature. Requests that use
// them fail early against an older sidecar instead of being silently stripped. Default/off values
// (`potato: false`, `motionBlur: "off"`) keep old behavior and do not require the feature.
function effectsNeedV2(effects) {
  if (!effects || typeof effects !== 'object' || Array.isArray(effects)) return false;
  if (effects.potato === true) return true;
  if (effects.motionBlur === 'smooth' || effects.motionBlur === 'cinematic') return true;
  return typeof effects.viewmodelFov === 'number' && Number.isFinite(effects.viewmodelFov);
}

function requestNeedsEffectsV2(request) {
  if (!request || !Array.isArray(request.jobs)) return false;
  for (const job of request.jobs) {
    if (!job || !Array.isArray(job.clips)) continue;
    for (const clip of job.clips) {
      if (effectsNeedV2(clip?.preset?.effects)) return true;
    }
  }
  return false;
}

function missingEffectsV2Error(hello) {
  const features = Array.isArray(hello?.features) ? hello.features.join(', ') : '';
  const error = new Error(
    `The recording engine sidecar does not support Slice 5 effects (potato, motionBlur, viewmodelFov) (features: ${features || 'none'}). Update the FragLight sidecar.`
  );
  error.code = 'EFFECTS_V2_UNSUPPORTED';
  error.requiredFeature = EFFECTS_V2_FEATURE;
  return error;
}

function assertEffectsV2Supported(request, hello) {
  if (!requestNeedsEffectsV2(request)) return;
  const features = Array.isArray(hello?.features) ? hello.features : [];
  if (!features.includes(EFFECTS_V2_FEATURE)) throw missingEffectsV2Error(hello);
}

function cameraBagList(camera) {
  if (!camera || typeof camera !== 'object' || Array.isArray(camera)) return [];
  if (Array.isArray(camera.phases)) return camera.phases.filter(phase => phase && typeof phase === 'object' && !Array.isArray(phase) && typeof phase.mode === 'string' && phase.mode.trim());
  return typeof camera.mode === 'string' && camera.mode.trim() ? [camera] : [];
}

// Slice 6 `camera.v2` gates explicit `camera.phases` and per-insert speed playback. A single legacy
// camera bag with the default/absent 0.4x speed keeps the old request shape and does not need it.
function cameraNeedsV2(camera) {
  if (!camera || typeof camera !== 'object' || Array.isArray(camera)) return false;
  if (Array.isArray(camera.phases) && camera.phases.length > 0) return true;
  for (const phase of cameraBagList(camera)) {
    const speed = Number(phase.speed);
    if (phase.speed !== undefined && phase.speed !== null && Number.isFinite(speed) && Math.abs(speed - CAMERA_SPEED_DEFAULT) > 1e-9) {
      return true;
    }
  }
  return false;
}

function requestNeedsCameraV2(request) {
  if (!request || !Array.isArray(request.jobs)) return false;
  for (const job of request.jobs) {
    if (!job || !Array.isArray(job.clips)) continue;
    for (const clip of job.clips) {
      if (cameraNeedsV2(clip?.preset?.camera)) return true;
    }
  }
  return false;
}

function missingCameraV2Error(hello) {
  const features = Array.isArray(hello?.features) ? hello.features.join(', ') : '';
  const error = new Error(
    `The recording engine sidecar does not support Slice 6 camera playback (camera.phases, per-insert speed) (features: ${features || 'none'}). Update the FragLight sidecar.`
  );
  error.code = 'CAMERA_V2_UNSUPPORTED';
  error.requiredFeature = CAMERA_V2_FEATURE;
  return error;
}

function assertCameraV2Supported(request, hello) {
  if (!requestNeedsCameraV2(request)) return;
  const features = Array.isArray(hello?.features) ? hello.features : [];
  if (!features.includes(CAMERA_V2_FEATURE)) throw missingCameraV2Error(hello);
}

function requestNeedsHudNone(request) {
  if (!request || typeof request !== 'object') return false;
  if (request.options && request.options.hud === 'none') return true;
  if (!Array.isArray(request.jobs)) return false;
  for (const job of request.jobs) {
    if (!job || !Array.isArray(job.clips)) continue;
    for (const clip of job.clips) {
      if (clip?.preset?.effects?.hud === 'none') return true;
    }
  }
  return false;
}

function missingHudNoneError(hello) {
  const features = Array.isArray(hello?.features) ? hello.features.join(', ') : '';
  const error = new Error(
    `The recording engine sidecar does not support the Slice 6 clean-plate HUD mode (hud: "none") (features: ${features || 'none'}). Update the FragLight sidecar.`
  );
  error.code = 'HUD_NONE_UNSUPPORTED';
  error.requiredFeature = HUD_NONE_FEATURE;
  return error;
}

function assertHudNoneSupported(request, hello) {
  if (!requestNeedsHudNone(request)) return;
  const features = Array.isArray(hello?.features) ? hello.features : [];
  if (!features.includes(HUD_NONE_FEATURE)) throw missingHudNoneError(hello);
}

function resolveEnginePathInfo({
  settings = {},
  env = {},
  resourcesPath = process.resourcesPath,
  platform = process.platform,
  repoRoot = path.join(__dirname, '..', '..'),
  exists = fs.existsSync
} = {}) {
  const name = engineName(platform);
  const candidates = [];
  const add = (candidate, source) => {
    if (!candidate) return;
    const resolved = path.resolve(String(candidate));
    if (!candidates.some(c => c.path === resolved)) candidates.push({ path: resolved, source });
  };
  add(settings?.recordingEnginePath, 'settings.recordingEnginePath');
  add(env?.DEMOLAB_RECORDING_ENGINE, 'DEMOLAB_RECORDING_ENGINE');
  if (env !== process.env) add(process.env.DEMOLAB_RECORDING_ENGINE, 'DEMOLAB_RECORDING_ENGINE');
  add(resourcesPath && path.join(resourcesPath, 'recording-engine', name), 'packaged resources');
  add(path.join(repoRoot, 'build', 'recording-engine', name), 'dev build');
  add(path.join(repoRoot, 'tools', 'recording-engine', name), 'dev tools');
  for (const candidate of candidates) {
    try {
      if (exists(candidate.path)) return { path: candidate.path, source: candidate.source, checked: candidates };
    } catch {}
  }
  const checkedText = candidates.map(c => c.path).join(', ');
  return {
    path: null,
    source: null,
    checked: candidates,
    error: `Recording engine (${name}) was not found. Checked: ${checkedText || '(no candidates)'}. Build/stage the FragLight sidecar or set settings.recordingEnginePath / DEMOLAB_RECORDING_ENGINE.`
  };
}

function resolveEnginePath(options = {}) {
  return resolveEnginePathInfo(options).path;
}

function splitSetupCommands(value) {
  if (typeof value !== 'string') return [];
  return value
    .split(';')
    .map(s => s.trim())
    .filter(Boolean);
}

function positiveNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function killMetadata(kill, victimSlot = null) {
  const out = {
    tick: kill.tick,
    victim: kill.victim ?? kill.victimName ?? '',
    weapon: kill.weapon ?? kill.weaponName ?? '',
    headshot: !!kill.headshot
  };
  const victimSteamid = kill.victimSteamid ?? kill.victimSteamId;
  if (victimSteamid !== undefined && victimSteamid !== null && victimSteamid !== '') out.victimSteamid = String(victimSteamid);
  const slot = normalizeSlot(victimSlot ?? kill.victimSlot);
  if (slot) out.victimSlot = slot;
  return out;
}

function tickValue(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= 0xffffffff ? n : null;
}

function rosterMetadata(entries) {
  if (!Array.isArray(entries)) return [];
  const teamMap = { T: 2, CT: 3 };
  const out = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const rawSteamid = String(entry.steamid ?? '').trim();
    const steamid = /^\d{17}$/.test(rawSteamid) ? rawSteamid : null;
    const accountId = accountIdNumber(entry.accountId);
    if (!steamid && accountId === null) continue;
    const slot = normalizeSlot(entry.slot);
    const rawTeam = typeof entry.team === 'string' ? entry.team.trim().toUpperCase() : entry.team;
    const team =
      typeof rawTeam === 'string' && Object.prototype.hasOwnProperty.call(teamMap, rawTeam)
        ? teamMap[rawTeam]
        : Number(rawTeam);
    if (!slot || !Number.isInteger(team)) continue;
    const member = { slot, team };
    if (steamid) member.steamid = steamid;
    if (accountId !== null) member.accountId = accountId;
    // Keep a stable, deterministic field order matching the sidecar schema.
    const ordered = {
      ...(member.steamid ? { steamid: member.steamid } : {}),
      ...(member.accountId !== undefined ? { accountId: member.accountId } : {}),
      slot: member.slot,
      team: member.team
    };
    out.push(ordered);
  }
  out.sort((a, b) => a.slot - b.slot || String(a.steamid || '').localeCompare(String(b.steamid || '')));
  return out;
}

function clipHits(entries, startTick, endTick) {
  if (!Array.isArray(entries)) return [];
  const out = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const tick = tickValue(entry.tick);
    if (tick === null || tick < startTick || tick > endTick) continue;
    const raw = Number(entry.dmg);
    if (!Number.isFinite(raw)) continue;
    const dmg = Math.round(raw);
    if (dmg <= 0) continue;
    out.push({ tick, dmg: Math.min(100, dmg), head: !!entry.head });
  }
  out.sort((a, b) => a.tick - b.tick || a.dmg - b.dmg || Number(a.head) - Number(b.head));
  return out;
}

function clipShotTicks(entries, startTick, endTick) {
  if (!Array.isArray(entries)) return [];
  const ticks = new Set();
  for (const entry of entries) {
    const tick = tickValue(entry);
    if (tick !== null && tick >= startTick && tick <= endTick) ticks.add(tick);
  }
  return [...ticks].sort((a, b) => a - b);
}

// Pure mapping from DemoLab record jobs to the sidecar `RecordingRequest` contract. Paths and run
// directories are resolved by the caller (recordingRun.js) and passed through `ctx`.
function buildRecordingRequest({ jobs, settings = {}, ctx = {} } = {}) {
  if (!Array.isArray(jobs) || !jobs.length) throw new Error('Nothing to record.');
  const runId = ctx.runId;
  const workDir = ctx.workDir;
  if (!runId) throw new Error('Recording request is missing runId.');
  if (!workDir) throw new Error('Recording request is missing workDir.');

  const hlaeSettings = settings.hlae || {};
  const hlaeCtx = ctx.hlae && typeof ctx.hlae === 'object' ? ctx.hlae : {};
  const hlaeDir = String(hlaeCtx.dir ?? ctx.hlaeDir ?? hlaeSettings.path ?? '').trim();
  if (!hlaeDir) throw new Error('HLAE folder is not configured.');
  const hlaeExe = String(hlaeCtx.exe ?? ctx.hlaeExe ?? path.join(hlaeDir, 'HLAE.exe')).trim();
  const hlae = {
    exe: hlaeExe,
    dir: hlaeDir,
    width: positiveNumber(hlaeCtx.width ?? hlaeSettings.width, 1920),
    height: positiveNumber(hlaeCtx.height ?? hlaeSettings.height, 1080),
    fps: positiveNumber(hlaeCtx.fps ?? hlaeSettings.fps, 60)
  };

  const ffmpegPath = String(
    (typeof ctx.ffmpeg === 'string' ? ctx.ffmpeg : ctx.ffmpeg?.path) ?? ctx.ffmpegPath ?? ''
  ).trim();
  if (!ffmpegPath) throw new Error('ffmpeg path is not configured.');

  const cs2Ctx = ctx.cs2 && typeof ctx.cs2 === 'object' ? ctx.cs2 : {};
  const csgoDir = String(cs2Ctx.csgoDir ?? ctx.csgoDir ?? '').trim();
  let cs2Dir = String(cs2Ctx.dir ?? ctx.cs2Dir ?? '').trim();
  if (!csgoDir) throw new Error('CS2 game/csgo folder is not configured.');
  if (!cs2Dir) cs2Dir = path.resolve(csgoDir, '..', '..');
  const cs2 = { dir: cs2Dir, csgoDir };

  let node;
  if (ctx.node && typeof ctx.node === 'object' && (ctx.node.path || ctx.node.parserDir)) {
    node = {};
    if (ctx.node.path) node.path = String(ctx.node.path);
    if (ctx.node.parserDir) node.parserDir = String(ctx.node.parserDir);
  }

  const options = {
    autoStart: true,
    closeRunningCs2: true,
    keepRaw: !!settings.keepRaw,
    hud: 'full',
    xray: false,
    fov: 90,
    setupCommands: splitSetupCommands(settings.commands?.setup),
    ...(ctx.options || {})
  };

  const requestJobs = jobs.map((job, jobIndex) => {
    const highlight = job.highlight || {};
    const segments = Array.isArray(highlight.segments) ? highlight.segments : [];
    if (!segments.length) throw new Error(`Highlight job ${jobIndex + 1} has no recording segment.`);
    const customPresets = Array.isArray(ctx.customPresets) ? ctx.customPresets : [];
    const resolvedPreset = resolveJobPreset(job, { customPresets });
    const player = job.player || {};
    const slot = normalizeSlot(player.slot);
    const name = safeConsoleName(player.name);
    if (!slot && !name) throw new Error('The highlighted player has no recording slot or usable name.');
    const steamid = String(player.steamid || '');
    const rawAccountId =
      player.accountId !== undefined && player.accountId !== null ? player.accountId : accountIdOf(steamid);
    const accountId = accountIdNumber(rawAccountId);
    const tickrate = positiveNumber(job.tickrate ?? highlight.tickrate, 64);
    const meta =
      job.recordingMetadata && typeof job.recordingMetadata === 'object' && !Array.isArray(job.recordingMetadata)
        ? job.recordingMetadata
        : Array.isArray(ctx.jobMetadata) && ctx.jobMetadata[jobIndex] && typeof ctx.jobMetadata[jobIndex] === 'object'
          ? ctx.jobMetadata[jobIndex]
          : null;
    const metaKills = Array.isArray(meta?.kills) ? meta.kills : [];
    const metaClips = Array.isArray(meta?.clips) ? meta.clips : [];
    const roster = rosterMetadata(meta?.roster);
    const victimSlotFor = (kill, index) => {
      const direct = normalizeSlot(kill.victimSlot);
      if (direct) return direct;
      const sameIndex = metaKills[index];
      if (sameIndex && typeof sameIndex === 'object') {
        if (sameIndex.tick === undefined || Number(sameIndex.tick) === Number(kill.tick)) {
          const slotFromIndex = normalizeSlot(sameIndex.victimSlot);
          if (slotFromIndex) return slotFromIndex;
        }
      }
      const victimSteamid = String(kill.victimSteamid ?? kill.victimSteamId ?? '').trim();
      for (const item of metaKills) {
        if (!item || typeof item !== 'object' || Number(item.tick) !== Number(kill.tick)) continue;
        const itemSteamid = String(item.victimSteamid ?? '').trim();
        if (victimSteamid && itemSteamid && itemSteamid !== victimSteamid) continue;
        if (!victimSteamid && item.victim && kill.victim && String(item.victim) !== String(kill.victim)) continue;
        const match = normalizeSlot(item.victimSlot);
        if (match) return match;
      }
      return null;
    };
    const hKills = (Array.isArray(highlight.kills) ? highlight.kills : [])
      .map((kill, index) => ({ kill, index }))
      .filter(({ kill }) => kill && Number.isFinite(kill.tick));
    const multi = segments.length > 1;
    const clips = segments.map((seg, segIndex) => {
      const startTick = Number(seg?.start);
      const endTick = Number(seg?.end);
      if (!Number.isFinite(startTick) || !Number.isFinite(endTick)) {
        throw new Error(`Highlight job ${jobIndex + 1} segment ${segIndex + 1} is missing start/end ticks.`);
      }
      if (endTick <= startTick) {
        throw new Error(`Highlight job ${jobIndex + 1} segment ${segIndex + 1} ends before it starts.`);
      }
      const segKills = hKills.filter(({ kill }) => kill.tick >= startTick && kill.tick <= endTick);
      const killTicks = [...new Set(segKills.map(({ kill }) => kill.tick))].sort((a, b) => a - b);
      const clipId = multi ? `clip-${jobIndex + 1}-${segIndex + 1}` : `clip-${jobIndex + 1}`;
      const presetCamera = cameraOfPreset(resolvedPreset);
      const clipPreset = { id: resolvedPreset.id, effects: { ...resolvedPreset.effects } };
      if (presetCamera) clipPreset.camera = presetCamera;
      const clip = {
        id: clipId,
        candidateId: highlight.candidateId ?? highlight.id ?? null,
        round: highlight.round,
        startTick,
        endTick,
        killTicks,
        kills: segKills.map(({ kill, index }) => killMetadata(kill, victimSlotFor(kill, index))),
        preset: clipPreset
      };
      const clipMeta = metaClips[segIndex] && typeof metaClips[segIndex] === 'object' ? metaClips[segIndex] : null;
      if (clipMeta) {
        const hits = clipHits(clipMeta.hits, startTick, endTick);
        if (hits.length) clip.hits = hits;
        const shotTicks = clipShotTicks(clipMeta.shotTicks, startTick, endTick);
        if (shotTicks.length) clip.shotTicks = shotTicks;
        if (typeof clipMeta.endsRound === 'boolean') clip.endsRound = clipMeta.endsRound;
        const respawn = tickValue(clipMeta.respawn);
        if (respawn !== null) clip.respawn = respawn;
        const nextStart = tickValue(clipMeta.nextStart);
        if (nextStart !== null) clip.nextStart = nextStart;
        const tailSecs = tickValue(clipMeta.tailSecs);
        if (tailSecs !== null) clip.tailSecs = Math.min(12, Math.max(1, tailSecs));
        if (presetCamera && needsCameraAnchors({ camera: presetCamera }) && clipMeta.cameraAnchors) {
          const anchors = normalizeCameraAnchors(clipMeta.cameraAnchors);
          if (anchors) clip.cameraAnchors = anchors;
        }
      }
      return clip;
    });
    return {
      id: `job-${jobIndex + 1}`,
      demoPath: job.demoPath || '',
      demoId: job.demoId ?? highlight.demoId ?? '',
      map: job.map || '',
      tickrate,
      player: { steamid, name, slot: slot || 0, accountId },
      ...(roster.length ? { roster } : {}),
      clips
    };
  });

  return {
    runId,
    workDir,
    hlae,
    ffmpeg: { path: ffmpegPath },
    cs2,
    ...(node ? { node } : {}),
    options,
    jobs: requestJobs
  };
}

class RecordingEngineClient {
  constructor(command, opts = {}) {
    if (!command) throw new Error('Recording engine command is required.');
    this.command = command;
    this.args = Array.isArray(opts.args) ? opts.args : [];
    this.log = typeof opts.log === 'function' ? opts.log : () => {};
    this.spawnImpl = opts.spawnImpl || spawn;
    this.nextId = 0;
    this.pending = new Map();
    this.listeners = new Set();
    this.assetListeners = new Set();
    if (typeof opts.onAssetEvent === 'function') this.assetListeners.add(opts.onAssetEvent);
    this.stdoutBuffer = '';
    this.stdoutDecoder = new StringDecoder('utf8');
    this.stderrBuffer = '';
    this.exited = false;
    this.exitInfo = null;
    this.ending = false;
    this.abortedError = null;
    this.requestTimeoutMs =
      Number.isFinite(opts.requestTimeoutMs) && opts.requestTimeoutMs > 0 ? Number(opts.requestTimeoutMs) : null;
    this.requestTimeouts = {
      ...DEFAULT_REQUEST_TIMEOUTS,
      ...(opts.requestTimeouts && typeof opts.requestTimeouts === 'object' ? opts.requestTimeouts : {})
    };
    this.closed = new Promise(resolve => {
      this._resolveClosed = resolve;
    });

    const spawnOpts = {
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    };
    if (opts.cwd) spawnOpts.cwd = opts.cwd;
    if (opts.env) spawnOpts.env = { ...process.env, ...opts.env };
    try {
      this.child = this.spawnImpl(command, this.args, spawnOpts);
    } catch (error) {
      this._finishExit(null, null, error);
      throw error;
    }
    if (!this.child?.stdin || !this.child?.stdout || !this.child?.stderr) {
      throw new Error('Recording engine process did not expose stdio pipes.');
    }
    this.child.stdout.on('data', chunk => this._onStdout(chunk));
    this.child.stdout.on('end', () => this._flushStdout());
    this.child.stderr.on('data', chunk => this._onStderr(chunk));
    this.child.stderr.on('end', () => this._flushStderr());
    this.child.stdin.on('error', error => this._log(`recording engine stdin error: ${error.message}`));
    this.child.on('error', error => this._finishExit(null, null, error));
    this.child.on('exit', (code, signal) => this._finishExit(code, signal));
    this.child.on('close', (code, signal) => this._finishExit(code, signal));
  }

  _log(message) {
    try {
      this.log(message);
    } catch {}
  }

  onEvent(listener) {
    if (typeof listener !== 'function') return () => {};
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // Asset progress/log events stay on their own channel so a recording run listener never treats
  // them as record events (and vice versa).
  onAssetEvent(listener) {
    if (typeof listener !== 'function') return () => {};
    this.assetListeners.add(listener);
    return () => this.assetListeners.delete(listener);
  }

  _onStdout(chunk) {
    this.stdoutBuffer += this.stdoutDecoder.write(chunk);
    let index;
    while ((index = this.stdoutBuffer.indexOf('\n')) >= 0) {
      let line = this.stdoutBuffer.slice(0, index);
      this.stdoutBuffer = this.stdoutBuffer.slice(index + 1);
      if (line.endsWith('\r')) line = line.slice(0, -1);
      if (line.trim()) this._handleLine(line);
    }
  }

  _flushStdout() {
    this.stdoutBuffer += this.stdoutDecoder.end();
    if (this.stdoutBuffer.trim()) this._handleLine(this.stdoutBuffer.replace(/\r$/, ''));
    this.stdoutBuffer = '';
  }

  _onStderr(chunk) {
    this.stderrBuffer += chunk.toString('utf8');
    this._flushStderrLines();
  }

  _flushStderrLines() {
    let index;
    while ((index = this.stderrBuffer.indexOf('\n')) >= 0) {
      let line = this.stderrBuffer.slice(0, index);
      this.stderrBuffer = this.stderrBuffer.slice(index + 1);
      if (line.endsWith('\r')) line = line.slice(0, -1);
      if (line.trim()) this._log(line);
    }
  }

  _flushStderr() {
    if (this.stderrBuffer.trim()) this._log(this.stderrBuffer.replace(/\r$/, ''));
    this.stderrBuffer = '';
  }

  _handleLine(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      this._log(`recording engine: ignoring malformed stdout line: ${line.slice(0, 200)}`);
      return;
    }
    if (!message || typeof message !== 'object' || Array.isArray(message)) {
      this._log(`recording engine: ignoring invalid stdout message: ${line.slice(0, 200)}`);
      return;
    }
    if (message.id !== undefined && message.id !== null) {
      const pending = this.pending.get(message.id);
      if (!pending) {
        this._log(`recording engine: ignoring response for unknown request id ${message.id}`);
        return;
      }
      this.pending.delete(message.id);
      if (pending.timer) clearTimeout(pending.timer);
      if (message.ok === true) {
        pending.resolve(message.result ?? {});
      } else {
        const error = message.error && typeof message.error === 'object' ? message.error : { message: String(message.error || '') };
        const err = new Error(error.message || error.code || `${pending.method} failed`);
        if (error.code) err.code = error.code;
        pending.reject(err);
      }
      return;
    }
    if (typeof message.event === 'string') {
      if (message.event === 'assets.progress' || message.event === 'assets.log') {
        if (message.event === 'assets.log' && message.params && message.params.message !== undefined) {
          this._log(String(message.params.message));
        }
        for (const listener of [...this.assetListeners]) {
          try {
            listener(message);
          } catch (error) {
            this._log(`recording engine asset event listener error: ${error.message}`);
          }
        }
        return;
      }
      for (const listener of [...this.listeners]) {
        try {
          listener(message);
        } catch (error) {
          this._log(`recording engine event listener error: ${error.message}`);
        }
      }
      return;
    }
    this._log(`recording engine: ignoring unknown stdout message: ${line.slice(0, 200)}`);
  }

  _finishExit(code, signal, error) {
    if (this.exited) return;
    this.exited = true;
    this._flushStderr();
    this.exitInfo = { code, signal, error: error || null };
    const reason = error
      ? error.message
      : `Recording engine exited${code !== null && code !== undefined ? ` with code ${code}` : signal ? ` (${signal})` : ''}.`;
    for (const pending of this.pending.values()) {
      if (pending.timer) clearTimeout(pending.timer);
      const err = new Error(`${reason.replace(/\.$/, '')} while waiting for ${pending.method}.`);
      if (error?.code) err.code = error.code;
      pending.reject(err);
    }
    this.pending.clear();
    this._resolveClosed(this.exitInfo);
  }

  _timeoutFor(method, options = {}) {
    if (Number.isFinite(options.timeoutMs) && options.timeoutMs > 0) return Number(options.timeoutMs);
    if (this.requestTimeoutMs) return this.requestTimeoutMs;
    const configured = this.requestTimeouts[method];
    if (Number.isFinite(configured) && configured > 0) return configured;
    const fallback = this.requestTimeouts.default;
    return Number.isFinite(fallback) && fallback > 0 ? fallback : DEFAULT_REQUEST_TIMEOUT_MS;
  }

  _onRequestTimeout(id, method, timeoutMs) {
    const timedOut = this.pending.get(id);
    if (!timedOut) return;
    const base = `Recording engine request "${method}" timed out after ${timeoutMs} ms.`;
    const error = new Error(base);
    error.code = 'REQUEST_TIMEOUT';
    error.method = method;
    error.timeoutMs = timeoutMs;
    this.abortedError = error;
    const entries = [...this.pending.entries()];
    this.pending.clear();
    for (const [pendingId, pending] of entries) {
      if (pending.timer) clearTimeout(pending.timer);
      if (pendingId === id) {
        pending.reject(error);
      } else {
        const aborted = new Error(`${base} Aborted pending ${pending.method} request.`);
        aborted.code = 'REQUEST_TIMEOUT';
        aborted.method = pending.method;
        aborted.timeoutMs = timeoutMs;
        pending.reject(aborted);
      }
    }
    this.ending = true;
    try {
      this.child.stdin.end();
    } catch {}
    try {
      this.child.kill();
    } catch {}
  }

  request(method, params = {}, options = {}) {
    return new Promise((resolve, reject) => {
      if (this.exited) {
        reject(new Error(`Recording engine has exited; cannot send ${method}.`));
        return;
      }
      if (this.abortedError) {
        const error = new Error(`Recording engine stopped after request timeout; cannot send ${method}.`);
        error.code = this.abortedError.code;
        reject(error);
        return;
      }
      const id = ++this.nextId;
      const pending = { resolve, reject, method };
      const timeoutMs = this._timeoutFor(method, options);
      if (timeoutMs > 0) {
        pending.timer = setTimeout(() => this._onRequestTimeout(id, method, timeoutMs), timeoutMs);
      }
      this.pending.set(id, pending);
      const line = `${JSON.stringify({ id, method, params })}\n`;
      try {
        this.child.stdin.write(line, error => {
          if (!error) return;
          const entry = this.pending.get(id);
          if (!entry) return;
          this.pending.delete(id);
          if (entry.timer) clearTimeout(entry.timer);
          entry.reject(error);
        });
      } catch (error) {
        this.pending.delete(id);
        if (pending.timer) clearTimeout(pending.timer);
        reject(error);
      }
    });
  }

  hello() {
    return this.request('hello', {});
  }

  recordStart(request) {
    return this.request('record.start', request);
  }

  cancel(runId) {
    return this.request('record.cancel', { runId });
  }

  assetsStatus(params = {}) {
    return this.request('assets.status', params);
  }

  assetsCheck(params = {}) {
    return this.request('assets.check', params);
  }

  assetsUpdate(params = {}) {
    return this.request('assets.update', params);
  }

  shutdown() {
    if (this.exited) return Promise.resolve({});
    return this.request('shutdown', {});
  }

  close() {
    if (this.ending) return;
    this.ending = true;
    try {
      this.child.stdin.end();
    } catch {}
  }
}

module.exports = {
  EFFECTS_V2_FEATURE,
  CAMERA_V2_FEATURE,
  HUD_NONE_FEATURE,
  SLICE5_EFFECT_FIELDS,
  effectsNeedV2,
  requestNeedsEffectsV2,
  missingEffectsV2Error,
  assertEffectsV2Supported,
  cameraNeedsV2,
  requestNeedsCameraV2,
  missingCameraV2Error,
  assertCameraV2Supported,
  requestNeedsHudNone,
  missingHudNoneError,
  assertHudNoneSupported,
  DEFAULT_REQUEST_TIMEOUT_MS,
  DEFAULT_REQUEST_TIMEOUTS,
  RecordingEngineClient,
  resolveEnginePath,
  resolveEnginePathInfo,
  buildRecordingRequest,
  engineName,
  splitSetupCommands
};
