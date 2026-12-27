// Electron main-process lifecycle owner for the Gegenschlag live-economy sidecar.
// Lazy-starts on the first Economy open/connect, keeps the sidecar alive for the app lifetime,
// restarts after a crash with backoff, and stops on app quit/window-all-closed. Caches the last
// status/snapshot/warnings and forwards sanitized events to the renderer (never tokens).
const path = require('path');
const fs = require('fs');
const {
  GegenschlagEngineClient,
  resolveEnginePathInfo,
  DEFAULT_REQUEST_TIMEOUTS
} = require('./gegenschlagEngine');
const { resolveRuntimePath } = require('./runtimePaths');
const {
  captureSupportedFromHello,
  captureGuardState,
  captureError,
  normalizeCaptureConfigureInput,
  normalizeCaptureFramesInput,
  normalizeCaptureFrameGetInput,
  sanitizeCapturePreflight,
  safeCaptureError
} = require('./gegenschlagCapture');
const {
  economyFeaturesFromHello,
  economyUnsupportedError,
  safeEconomyError,
  normalizeEstimateInput,
  normalizeForecastInput,
  normalizeObserveInput,
  normalizeStrategyInput,
  normalizeSmoothInput,
  normalizeSessionSmoothInput
} = require('./gegenschlagEconomy');

const DATA_DIR_NAME = 'gegenschlag';
const GSI_SECTIONS = new Set([
  'provider',
  'map',
  'map_round_wins',
  'round',
  'player_id',
  'player_state',
  'player_match_stats',
  'player_weapons',
  'player_position',
  'phase_countdowns',
  'allplayers_id',
  'allplayers_state',
  'allplayers_match_stats',
  'allplayers_weapons',
  'allplayers_position',
  'allgrenades',
  'bomb',
  'tournamentdraft'
]);
const SECRET_KEY = /token|secret|password|authorization|api_?key/i;

function codedError(message, code = 'INVALID_REQUEST') {
  const error = new Error(message);
  error.code = code;
  return error;
}

function redactText(value) {
  return String(value ?? '')
    .replace(/("(?:[^"]*token[^"]*)"\s*:\s*)"(?:[^"\\]|\\.)*"/gi, '$1"[redacted]"')
    .replace(/\b((?:auth[_-]?)?token)\s*[=:]\s*[^\s,;]+/gi, '$1=[redacted]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [redacted]');
}

// Deep clone JSON-like data while dropping credential-like keys and redacting token-shaped strings.
// Used for everything sent to the renderer or logged so the GSI token can never leak.
function sanitizeValue(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return redactText(value);
  if (typeof value !== 'object') return value;
  if (depth > 40) return null;
  if (Array.isArray(value)) return value.map(item => sanitizeValue(item, depth + 1));
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (SECRET_KEY.test(key)) continue;
    out[key] = sanitizeValue(item, depth + 1);
  }
  return out;
}

function normalizePort(value, { required = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw codedError('port is required');
    return undefined;
  }
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw codedError('port must be an integer between 1 and 65535');
  return n;
}

function normalizeConfigureInput(raw) {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw codedError('GSI configuration must be an object');
  const out = {};
  if (Object.prototype.hasOwnProperty.call(raw, 'port')) {
    const port = normalizePort(raw.port);
    if (port !== undefined) out.port = port;
  }
  if (Object.prototype.hasOwnProperty.call(raw, 'observerMode')) {
    if (typeof raw.observerMode !== 'boolean') throw codedError('observerMode must be a boolean');
    out.observerMode = raw.observerMode;
  }
  if (Object.prototype.hasOwnProperty.call(raw, 'sections')) {
    if (!Array.isArray(raw.sections)) throw codedError('sections must be an array');
    const sections = [];
    for (const item of raw.sections) {
      if (typeof item !== 'string') throw codedError('sections must contain strings');
      const name = item.trim().toLowerCase();
      if (!GSI_SECTIONS.has(name)) throw codedError(`Unknown GSI section: ${item}`);
      if (!sections.includes(name)) sections.push(name);
    }
    if (sections.length > 32) throw codedError('Too many GSI sections');
    out.sections = sections;
  }
  return out;
}

function cleanStringField(value, name, maxLength) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw codedError(`${name} must be a string`);
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > maxLength) throw codedError(`${name} is too long (max ${maxLength} characters)`);
  return trimmed;
}

function cleanMoneyField(value, name) {
  if (value === undefined || value === null || value === '') return undefined;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(n) || n < 0 || n > 1000000) throw codedError(`${name} must be a whole number between 0 and 1000000`);
  return n;
}

function cleanBoolField(value, name) {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'boolean') throw codedError(`${name} must be true or false`);
  return value;
}

function cleanSideField(value) {
  const text = cleanStringField(value, 'side', 4);
  if (!text) return undefined;
  const side = text.toUpperCase();
  if (side !== 'T' && side !== 'CT') throw codedError('side must be T or CT');
  return side;
}

function cleanBuyTag(value) {
  const text = cleanStringField(value, 'buyTag', 32);
  if (!text) return undefined;
  if (!/^[a-z0-9_-]+$/i.test(text)) throw codedError('buyTag contains unsupported characters');
  return text.toLowerCase();
}

function cleanWeapons(value) {
  if (value === undefined || value === null || value === '') return undefined;
  const items = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,\n]/) : null;
  if (!items) throw codedError('weapons must be an array or comma-separated string');
  const out = [];
  for (const item of items) {
    if (typeof item !== 'string') throw codedError('weapons must contain strings');
    const weapon = item.trim();
    if (!weapon) continue;
    if (weapon.length > 64) throw codedError('weapon name is too long');
    if (!out.includes(weapon)) out.push(weapon);
    if (out.length > 16) throw codedError('too many weapons (max 16)');
  }
  return out.length ? out : undefined;
}

function cleanPlayerFields(raw, name) {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw codedError(`${name} overrides must be an object`);
  const out = {};
  const label = cleanStringField(raw.name ?? raw.label, `${name}.name`, 80);
  if (label !== undefined) out.name = label;
  const side = cleanSideField(raw.side);
  if (side !== undefined) out.side = side;
  const money = cleanMoneyField(raw.money, `${name}.money`);
  if (money !== undefined) out.money = money;
  const equipmentValue = cleanMoneyField(raw.equipmentValue, `${name}.equipmentValue`);
  if (equipmentValue !== undefined) out.equipmentValue = equipmentValue;
  const buyTag = cleanBuyTag(raw.buyTag);
  if (buyTag !== undefined) out.buyTag = buyTag;
  const weapons = cleanWeapons(raw.weapons);
  if (weapons !== undefined) out.weapons = weapons;
  const armor = cleanMoneyField(raw.armor, `${name}.armor`);
  if (armor !== undefined) {
    if (armor > 100) throw codedError(`${name}.armor must be between 0 and 100`);
    out.armor = armor;
  }
  const health = cleanMoneyField(raw.health, `${name}.health`);
  if (health !== undefined) {
    if (health > 1000) throw codedError(`${name}.health must be between 0 and 1000`);
    out.health = health;
  }
  for (const field of ['helmet', 'alive']) {
    const flag = cleanBoolField(raw[field], `${name}.${field}`);
    if (flag !== undefined) out[field] = flag;
  }
  const defuseKit = cleanBoolField(raw.defuseKit ?? raw.kit, `${name}.defuseKit`);
  if (defuseKit !== undefined) out.defuseKit = defuseKit;
  const notes = cleanStringField(raw.notes, `${name}.notes`, 1000);
  if (notes !== undefined) out.notes = notes;
  return Object.keys(out).length ? out : undefined;
}

function cleanTeamFields(raw, name, { enemy = false } = {}) {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw codedError(`${name} overrides must be an object`);
  const out = {};
  const label = cleanStringField(raw.label ?? raw.name, `${name}.label`, 80);
  if (label !== undefined) out.label = label;
  const side = cleanSideField(raw.side);
  if (side !== undefined) out.side = side;
  const averageMoney = cleanMoneyField(raw.averageMoney ?? raw.money, `${name}.averageMoney`);
  if (averageMoney !== undefined) out.averageMoney = averageMoney;
  const equipmentValue = cleanMoneyField(raw.equipmentValue, `${name}.equipmentValue`);
  if (equipmentValue !== undefined) out.equipmentValue = equipmentValue;
  const buyTag = cleanBuyTag(raw.buyTag);
  if (buyTag !== undefined) out.buyTag = buyTag;
  const weapons = cleanWeapons(raw.weapons);
  if (weapons !== undefined) out.weapons = weapons;
  const armor = cleanMoneyField(raw.armor, `${name}.armor`);
  if (armor !== undefined) {
    if (armor > 100) throw codedError(`${name}.armor must be between 0 and 100`);
    out.armor = armor;
  }
  for (const field of ['helmet', 'alive']) {
    const flag = cleanBoolField(raw[field], `${name}.${field}`);
    if (flag !== undefined) out[field] = flag;
  }
  const defuseKit = cleanBoolField(raw.defuseKit ?? raw.kit, `${name}.defuseKit`);
  if (defuseKit !== undefined) out.defuseKit = defuseKit;
  const notes = cleanStringField(raw.notes, `${name}.notes`, 1000);
  if (notes !== undefined) out.notes = notes;
  if (enemy && raw.players !== undefined && raw.players !== null) {
    if (typeof raw.players !== 'object' || Array.isArray(raw.players)) throw codedError(`${name}.players must be an object`);
    const players = {};
    let count = 0;
    for (const [key, value] of Object.entries(raw.players)) {
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(key)) throw codedError(`${name}.players key contains unsupported characters`);
      const clean = cleanPlayerFields(value, `${name}.players.${key}`);
      if (clean) {
        players[key] = clean;
        count += 1;
      }
      if (count > 10) throw codedError(`too many ${name} players (max 10)`);
    }
    if (count) out.players = players;
  }
  return Object.keys(out).length ? out : undefined;
}

function cleanTeammatesMap(raw) {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw codedError('teammates overrides must be an object');
  const out = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw)) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(key)) throw codedError('teammates key contains unsupported characters');
    const clean = cleanPlayerFields(value, `teammates.${key}`);
    if (clean) {
      out[key] = clean;
      count += 1;
    }
    if (count > 10) throw codedError('too many teammate overrides (max 10)');
  }
  return count ? out : undefined;
}

function normalizeManualOverrides(raw) {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw codedError('overrides must be an object');
  const out = {};
  const local = cleanPlayerFields(raw.localPlayer ?? raw.local, 'localPlayer');
  if (local) out.localPlayer = local;
  const enemy = cleanTeamFields(raw.enemyTeam ?? raw.enemy, 'enemyTeam', { enemy: true });
  if (enemy) out.enemyTeam = enemy;
  const team = cleanTeamFields(raw.team, 'team');
  if (team) out.team = team;
  const teammates = cleanTeammatesMap(raw.teammates);
  if (teammates) out.teammates = teammates;
  if (raw.assumptions !== undefined && raw.assumptions !== null) {
    if (typeof raw.assumptions === 'string') {
      const text = cleanStringField(raw.assumptions, 'assumptions', 1000);
      if (text !== undefined) out.assumptions = text;
    } else if (Array.isArray(raw.assumptions)) {
      const list = [];
      for (const item of raw.assumptions) {
        const text = cleanStringField(item, 'assumptions item', 300);
        if (text !== undefined) list.push(text);
        if (list.length > 8) throw codedError('too many assumptions (max 8)');
      }
      if (list.length) out.assumptions = list;
    } else {
      throw codedError('assumptions must be a string or array of strings');
    }
  }
  if (raw.notes !== undefined && raw.notes !== null) {
    const text = cleanStringField(raw.notes, 'notes', 1000);
    if (text !== undefined) out.notes = text;
  }
  return out;
}

function normalizeManualSetInput(raw) {
  if (raw === undefined || raw === null) throw codedError('overrides are required');
  if (typeof raw !== 'object' || Array.isArray(raw)) throw codedError('manual override request must be an object');
  const out = {};
  if (raw.sessionId !== undefined && raw.sessionId !== null && raw.sessionId !== '') {
    const sessionId = cleanStringField(raw.sessionId, 'sessionId', 100);
    if (sessionId !== undefined) out.sessionId = sessionId;
  }
  const hasOverridesKey = Object.prototype.hasOwnProperty.call(raw, 'overrides');
  const hasDirectKeys = ['localPlayer', 'enemyTeam', 'team', 'teammates', 'notes', 'assumptions', 'local', 'enemy'].some(key =>
    Object.prototype.hasOwnProperty.call(raw, key)
  );
  if (hasOverridesKey) out.overrides = normalizeManualOverrides(raw.overrides);
  else if (hasDirectKeys) out.overrides = normalizeManualOverrides(raw);
  else throw codedError('overrides are required');
  return out;
}

function normalizeSessionOptions(raw) {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw codedError('options must be an object');
  const sessionId = cleanStringField(raw.sessionId, 'sessionId', 100);
  return sessionId !== undefined ? { sessionId } : {};
}

function buildEngineArgs({ dataDir, cs2Dir, csgoDir, port } = {}) {
  const args = ['--stdio'];
  if (dataDir) args.push('--data-dir', String(dataDir));
  const normalizedPort = normalizePort(port);
  if (normalizedPort !== undefined) args.push('--port', String(normalizedPort));
  if (cs2Dir) args.push('--cs2-dir', String(cs2Dir));
  if (csgoDir) args.push('--csgo-dir', String(csgoDir));
  return args;
}

function unwrapSnapshot(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'object' || Array.isArray(value)) return null;
  if (value.snapshot && typeof value.snapshot === 'object' && !value.localPlayer && !value.match) return value.snapshot;
  if (value.state && typeof value.state === 'object' && !value.localPlayer && !value.match) return value.state;
  return value;
}

function normalizeManualResult(result, fallbackSnapshot) {
  if (result === null || result === undefined) {
    return { overrides: fallbackSnapshot?.overrides || {}, snapshot: fallbackSnapshot || null };
  }
  if (typeof result !== 'object' || Array.isArray(result)) {
    return { overrides: fallbackSnapshot?.overrides || {}, snapshot: fallbackSnapshot || null };
  }
  const isSummaryOverrides = value =>
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    (typeof value.active === 'boolean' || Object.prototype.hasOwnProperty.call(value, 'summary'));
  if (Object.prototype.hasOwnProperty.call(result, 'snapshot')) {
    const snapshot = unwrapSnapshot(result.snapshot);
    const rawCandidate =
      result.overrides !== undefined && result.overrides !== null
        ? result.overrides
        : snapshot && snapshot.overrides !== undefined
          ? snapshot.overrides
          : null;
    const candidate = rawCandidate && typeof rawCandidate === 'object' && !Array.isArray(rawCandidate) ? rawCandidate : null;
    const overrides = candidate && !isSummaryOverrides(candidate) ? candidate : {};
    return { overrides, snapshot };
  }
  const looksLikeSnapshot = ['localPlayer', 'match', 'teams', 'team', 'enemyTeam', 'projection', 'roundLedger', 'sessionId'].some(key =>
    Object.prototype.hasOwnProperty.call(result, key)
  );
  if (looksLikeSnapshot) {
    const candidate = result.overrides && typeof result.overrides === 'object' && !Array.isArray(result.overrides) ? result.overrides : null;
    return { overrides: candidate && !isSummaryOverrides(candidate) ? candidate : {}, snapshot: result };
  }
  if (Object.prototype.hasOwnProperty.call(result, 'overrides')) {
    const overrides = result.overrides && typeof result.overrides === 'object' && !Array.isArray(result.overrides) && !isSummaryOverrides(result.overrides)
      ? result.overrides
      : {};
    return { overrides, snapshot: fallbackSnapshot || null };
  }
  return { overrides: result, snapshot: fallbackSnapshot || null };
}

function overridesDocFromSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return null;
  const overrides = snapshot.overrides;
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) return null;
  if (overrides.summary && typeof overrides.summary === 'object' && !Array.isArray(overrides.summary)) {
    return overrides.summary;
  }
  if (typeof overrides.active === 'boolean') return {};
  // Tolerate a direct override document in legacy/simplified snapshots.
  if (overrides.localPlayer || overrides.enemyTeam || overrides.team || overrides.teammates || overrides.notes || overrides.assumptions) {
    return overrides;
  }
  return null;
}

function normalizeWarning(raw, atMs = Date.now()) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string') {
    const message = redactText(raw).trim();
    return message ? { code: null, message: message.slice(0, 1000), atMs } : null;
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) return null;
  const message = redactText(raw.message ?? raw.msg ?? raw.code ?? '').trim();
  if (!message) return null;
  const warning = { code: typeof raw.code === 'string' && raw.code ? raw.code : null, message: message.slice(0, 1000), atMs };
  if (raw.details !== undefined) warning.details = sanitizeValue(raw.details);
  return warning;
}

function warningKey(warning) {
  return `${warning?.code || ''}|${warning?.message || ''}`;
}

function normalizeEventParams(message) {
  const params = message?.params;
  if (params && typeof params === 'object' && !Array.isArray(params)) return params;
  if (params === undefined || params === null) return {};
  return { value: params };
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

class GegenschlagService {
  constructor(options = {}) {
    this.getSettings = typeof options.getSettings === 'function' ? options.getSettings : () => ({});
    this.getEnv = typeof options.getEnv === 'function' ? options.getEnv : () => ({});
    this.getProcessEnv = typeof options.getProcessEnv === 'function' ? options.getProcessEnv : () => process.env;
    this.getUserData = typeof options.getUserData === 'function' ? options.getUserData : () => '';
    this.getResourcesPath =
      typeof options.getResourcesPath === 'function' ? options.getResourcesPath : () => process.resourcesPath;
    this.getPlatform = typeof options.getPlatform === 'function' ? options.getPlatform : () => process.platform;
    this.getRepoRoot = typeof options.getRepoRoot === 'function' ? options.getRepoRoot : () => path.join(__dirname, '..', '..');
    this.getAppVersion = typeof options.getAppVersion === 'function' ? options.getAppVersion : () => '';
    this.getRecordingActive =
      typeof options.getRecordingActive === 'function' ? options.getRecordingActive : () => false;
    this.getCs2Owner = typeof options.getCs2Owner === 'function' ? options.getCs2Owner : () => 'idle';
    this.log = typeof options.log === 'function' ? options.log : () => {};
    this.emit = typeof options.emit === 'function' ? options.emit : () => {};
    this.fsImpl = options.fsImpl || fs;
    this.now = typeof options.now === 'function' ? options.now : () => Date.now();
    this.resolvePath =
      typeof options.resolvePath === 'function'
        ? options.resolvePath
        : opts => resolveEnginePathInfo(opts);
    this.createClient =
      typeof options.createClient === 'function'
        ? options.createClient
        : (command, clientOpts) => new GegenschlagEngineClient(command, clientOpts);
    this.clientOptions = options.clientOptions && typeof options.clientOptions === 'object' ? options.clientOptions : {};
    this.restartBaseDelayMs = Number.isFinite(options.restartBaseDelayMs) ? options.restartBaseDelayMs : 1000;
    this.restartMaxDelayMs = Number.isFinite(options.restartMaxDelayMs) ? options.restartMaxDelayMs : 30000;
    this.maxRestartAttempts = Number.isFinite(options.maxRestartAttempts) ? options.maxRestartAttempts : 8;
    this.restartResetMs = Number.isFinite(options.restartResetMs) ? options.restartResetMs : 30000;
    this.stopTimeoutMs = Number.isFinite(options.stopTimeoutMs) ? options.stopTimeoutMs : 2000;

    this.client = null;
    this.phase = 'idle';
    this.stopping = false;
    this.stopRequested = false;
    this.startPromise = null;
    this.restartTimer = null;
    this.stableTimer = null;
    this.restartAttempts = 0;
    this.restartState = null;
    this.hello = null;
    this.engineInfo = null;
    this.gsi = null;
    this.capture = null;
    this.captureSupported = false;
    this._lastCaptureFrameKey = '';
    this.economyFeatures = economyFeaturesFromHello(null);
    this.vision = null;
    this.lastObservation = null;
    this.inflight = new Map();
    this.observeChain = Promise.resolve();
    this.observePending = 0;
    this.snapshot = null;
    this.overrides = null;
    this.sessions = null;
    this.warnings = [];
    this.lastUpdateAtMs = 0;
    this.error = null;
    this.errorCode = null;
    this.enginePathInfo = null;
    const userData = this.getUserData();
    this.dataDir = userData ? path.join(userData, DATA_DIR_NAME) : '';
  }

  _log(...parts) {
    try {
      const text = parts
        .map(part => (typeof part === 'string' ? part : part?.message || String(part)))
        .join(' ');
      this.log(`economy: ${redactText(text).slice(0, 2000)}`);
    } catch {}
  }

  _pushWarning(raw) {
    const warning = normalizeWarning(raw, this.now());
    if (!warning) return null;
    const key = warningKey(warning);
    const recent = this.warnings.slice(-5).find(item => warningKey(item) === key);
    if (recent) return recent;
    this.warnings.push(warning);
    if (this.warnings.length > 30) this.warnings = this.warnings.slice(-30);
    return warning;
  }

  _collectWarnings(list, fallbackAtMs) {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      const warning = normalizeWarning(item, fallbackAtMs || this.now());
      if (!warning) continue;
      if (!this.warnings.some(existing => warningKey(existing) === warningKey(warning))) {
        this.warnings.push(warning);
        if (this.warnings.length > 30) this.warnings = this.warnings.slice(-30);
      }
    }
  }

  _captureGuard() {
    let recordingActive = false;
    let cs2Owner = 'idle';
    try {
      recordingActive = !!this.getRecordingActive();
    } catch {}
    try {
      cs2Owner = this.getCs2Owner() || 'idle';
    } catch {}
    return captureGuardState({ recordingActive, cs2Owner });
  }

  _statusRaw() {
    const running = this.phase === 'running' && !!this.client && !this.client.exited;
    return {
      phase: this.phase,
      running,
      starting: this.phase === 'starting',
      engineMissing: this.phase === 'error' && this.errorCode === 'GEGENSCHLAG_ENGINE_MISSING',
      enginePath: this.enginePathInfo?.path || null,
      engineSource: this.enginePathInfo?.source || null,
      engineChecked: Array.isArray(this.enginePathInfo?.checked) ? this.enginePathInfo.checked : [],
      error: this.error,
      errorCode: this.errorCode,
      dataDir: this.dataDir,
      cs2Dir: this.getEnv()?.cs2Dir || null,
      csgoDir: this.getEnv()?.csgoDir || null,
      hello: this.hello,
      engine: this.engineInfo,
      gsi: this.gsi,
      capture: this.capture,
      captureSupported: this.captureSupported,
      captureGuard: this._captureGuard(),
      economyFeatures: this.economyFeatures,
      vision: this.vision,
      lastObservation: this.lastObservation,
      overrides: this.overrides || {},
      warnings: this.warnings,
      restart: this.restartState,
      snapshotAtMs: this.snapshot?.atMs ?? null,
      sessionId:
        this.snapshot?.sessionId ??
        this.gsi?.sessionId ??
        this.engineInfo?.session?.currentSessionId ??
        null,
      lastUpdateAtMs: this.lastUpdateAtMs,
      platform: this.getPlatform()
    };
  }

  getStatus() {
    return sanitizeValue(this._statusRaw());
  }

  _emitUpdate(type, warning, extra = {}) {
    this.lastUpdateAtMs = this.now();
    const payload = { type, status: this._statusRaw(), snapshot: this.snapshot || null };
    if (warning) payload.warning = warning;
    if (extra && typeof extra === 'object') Object.assign(payload, extra);
    try {
      this.emit('economyLive:update', sanitizeValue(payload));
    } catch (error) {
      this._log('update emit failed', error?.message || error);
    }
  }

  latestUpdatePayload(type = 'state') {
    return sanitizeValue({ type, status: this._statusRaw(), snapshot: this.snapshot || null });
  }

  _emitCaptureStatus(status) {
    try {
      this.emit('economyLive:captureStatus', sanitizeValue(status));
    } catch (error) {
      this._log('capture status emit failed', error?.message || error);
    }
  }

  _emitObservation(observation) {
    try {
      this.emit('economyLive:observation', sanitizeValue(observation));
    } catch (error) {
      this._log('observation emit failed', error?.message || error);
    }
  }

  _setCaptureStatus(raw, { emitDedicated = false, type = 'capture.status' } = {}) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const status = sanitizeValue(raw);
    this.capture = status;
    if (emitDedicated) this._emitCaptureStatus(status);
    this._emitUpdate(type, null, { capture: status });
    return status;
  }

  _emitCaptureFrame(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const frame = sanitizeValue(raw);
    const key = `${frame.sessionId || ''}:${frame.frameId ?? ''}:${frame.capturedAtMs ?? ''}`;
    if (key === this._lastCaptureFrameKey) return frame;
    this._lastCaptureFrameKey = key;
    if (this.capture && typeof this.capture === 'object') {
      this.capture = sanitizeValue({ ...this.capture, lastFrame: frame });
    }
    try {
      this.emit('economyLive:captureFrame', frame);
    } catch (error) {
      this._log('capture frame emit failed', error?.message || error);
    }
    this._emitUpdate('capture.frame', null, { frame });
    return frame;
  }

  _clearRestartTimer() {
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
  }

  _clearStableTimer() {
    if (this.stableTimer) {
      clearTimeout(this.stableTimer);
      this.stableTimer = null;
    }
  }

  _scheduleStableReset() {
    this._clearStableTimer();
    if (!(this.restartResetMs > 0)) return;
    this.stableTimer = setTimeout(() => {
      this.stableTimer = null;
      if (this.phase === 'running') this.restartAttempts = 0;
    }, this.restartResetMs);
  }

  _setSnapshot(raw, source = 'refresh') {
    const snapshot = sanitizeValue(unwrapSnapshot(raw));
    if (snapshot === null || typeof snapshot !== 'object') {
      if (source === 'refresh') this.snapshot = null;
      return;
    }
    const current = this.snapshot;
    if (
      current &&
      snapshot.sessionId &&
      current.sessionId &&
      snapshot.sessionId === current.sessionId &&
      Number.isFinite(current.seq) &&
      Number.isFinite(snapshot.seq) &&
      snapshot.seq < current.seq
    ) {
      return;
    }
    this.snapshot = snapshot;
    const overrideDoc = overridesDocFromSnapshot(snapshot);
    if (overrideDoc) this.overrides = sanitizeValue(overrideDoc);
    this._collectWarnings(snapshot.warnings, snapshot.atMs);
  }

  _onEngineEvent(client, message) {
    if (client !== this.client || !message || typeof message !== 'object') return;
    const event = message.event;
    if (typeof event !== 'string') return;
    const params = normalizeEventParams(message);
    if (event === 'economy.snapshot') {
      const snapshot = params.snapshot ?? params.state ?? params;
      this._setSnapshot(snapshot, 'event');
      this._emitUpdate('snapshot');
      return;
    }
    if (event === 'gsi.status') {
      const status = params.status ?? params;
      if (status && typeof status === 'object' && !Array.isArray(status)) {
        this.gsi = sanitizeValue(status);
        this._collectWarnings(this.gsi.warnings);
      }
      this._emitUpdate('gsi');
      return;
    }
    if (event === 'capture.status') {
      this._setCaptureStatus(params, { emitDedicated: true });
      return;
    }
    if (event === 'capture.frame') {
      this._emitCaptureFrame(params);
      return;
    }
    if (event === 'economy.observation') {
      const observation = sanitizeValue(params);
      this.lastObservation = observation;
      this._emitObservation(observation);
      this._emitUpdate('observation', null, { observation });
      return;
    }
    if (event === 'warning') {
      const warning = this._pushWarning(params);
      this._emitUpdate('warning', warning);
      return;
    }
    this._log(`ignoring unknown engine event ${event}`);
  }

  _onClientExit(client, info) {
    if (client !== this.client) return;
    if (this.stopRequested || this.stopping) {
      this.client = null;
      this.capture = null;
      this.captureSupported = false;
      this.phase = 'stopped';
      this._emitUpdate('state');
      return;
    }
    if (this.phase === 'starting') {
      this._log('engine exited during startup', info?.code ?? '', info?.signal ?? '');
      return;
    }
    this._clearStableTimer();
    this.client = null;
    this.hello = null;
    this.engineInfo = null;
    this.capture = null;
    this.captureSupported = false;
    this.economyFeatures = economyFeaturesFromHello(null);
    this.vision = null;
    const reason = info?.error
      ? info.error.message
      : `exited${info?.code !== null && info?.code !== undefined ? ` with code ${info.code}` : info?.signal ? ` (${info.signal})` : ''}`;
    this._log('engine exited unexpectedly:', reason);
    if (this.restartAttempts >= this.maxRestartAttempts) {
      this.phase = 'error';
      this.errorCode = 'GEGENSCHLAG_ENGINE_CRASHED';
      this.error = `Gegenschlag engine stopped after ${this.restartAttempts} restart attempts: ${reason}`;
      this.restartState = null;
      this._emitUpdate('state');
      return;
    }
    this.restartAttempts += 1;
    const delayMs = Math.min(this.restartMaxDelayMs, this.restartBaseDelayMs * 2 ** Math.max(0, this.restartAttempts - 1));
    this.phase = 'restarting';
    this.errorCode = 'GEGENSCHLAG_ENGINE_CRASHED';
    this.error = `Gegenschlag engine exited unexpectedly: ${reason}`;
    this.restartState = { attempt: this.restartAttempts, delayMs, nextAtMs: this.now() + delayMs };
    this._emitUpdate('state');
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (this.stopRequested || this.stopping) return;
      this._beginStart(false);
    }, delayMs);
  }

  _beginStart(resetAttempts) {
    if (this.startPromise) return this.startPromise;
    if (resetAttempts) {
      this.restartAttempts = 0;
      this._clearRestartTimer();
    }
    this.stopRequested = false;
    let promise;
    promise = this._doStart()
      .catch(error => {
        this._log('start failed', error?.message || error);
        this.phase = 'error';
        this.errorCode = error?.code || 'GEGENSCHLAG_START_FAILED';
        this.error = error?.message || String(error);
        this._emitUpdate('state');
        return this.getStatus();
      })
      .finally(() => {
        if (this.startPromise === promise) this.startPromise = null;
      });
    this.startPromise = promise;
    return promise;
  }

  start(options = {}) {
    if (this.startPromise) return this.startPromise;
    if (this.phase === 'running' && this.client && !this.client.exited) {
      this.stopRequested = false;
      return this._refreshFromEngine(this.client, 'state').then(() => this.getStatus());
    }
    if (this.stopping) this.stopping = false;
    return this._beginStart(options?.resetAttempts !== false);
  }

  async _doStart() {
    this._clearRestartTimer();
    this.restartState = null;
    this.error = null;
    this.errorCode = null;
    const settings = this.getSettings() || {};
    const env = this.getProcessEnv() || {};
    let pathInfo;
    try {
      pathInfo = this.resolvePath({
        settings,
        env,
        resourcesPath: this.getResourcesPath(),
        platform: this.getPlatform(),
        repoRoot: this.getRepoRoot()
      });
    } catch (error) {
      pathInfo = { path: null, source: null, checked: [], error: `Could not resolve Gegenschlag engine: ${error.message}` };
    }
    this.enginePathInfo = {
      path: pathInfo?.path || null,
      source: pathInfo?.source || null,
      checked: Array.isArray(pathInfo?.checked) ? pathInfo.checked : [],
      error: pathInfo?.error || ''
    };
    if (!pathInfo?.path) {
      this.phase = 'error';
      this.errorCode = 'GEGENSCHLAG_ENGINE_MISSING';
      this.error =
        pathInfo?.error ||
        'Gegenschlag engine (gegenschlag-engine) was not found. Build/stage the sidecar or set DEMOLAB_GEGENSCHLAG_ENGINE / settings.gegenschlagEnginePath.';
      this._emitUpdate('state');
      return this.getStatus();
    }
    if (!this.dataDir) {
      const userData = this.getUserData();
      this.dataDir = userData ? path.join(userData, DATA_DIR_NAME) : '';
    }
    if (this.dataDir) {
      try {
        this.fsImpl.mkdirSync(this.dataDir, { recursive: true });
      } catch (error) {
        this._log('could not create data dir', error.message);
      }
    }
    const envDirs = this.getEnv() || {};
    let port;
    try {
      port = normalizePort(settings?.economyLive?.gsiPort);
    } catch {
      port = undefined;
    }
    const args = buildEngineArgs({
      dataDir: this.dataDir,
      cs2Dir: envDirs.cs2Dir || undefined,
      csgoDir: envDirs.csgoDir || undefined,
      port
    });
    this.phase = 'starting';
    this.hello = null;
    this.engineInfo = null;
    this.gsi = null;
    this.capture = null;
    this.captureSupported = false;
    this._lastCaptureFrameKey = '';
    this.economyFeatures = economyFeaturesFromHello(null);
    this.vision = null;
    this.lastObservation = null;
    this.inflight.clear();
    this.snapshot = null;
    this._emitUpdate('state');
    let client;
    let obsEnv;
    try {
      const obs = resolveRuntimePath('obs', {
        userData: this.getUserData(),
        platform: this.getPlatform(),
        env,
        settings,
        exists: file => {
          try {
            return !!this.fsImpl.statSync(file);
          } catch {
            return false;
          }
        }
      });
      if (obs.path && obs.exists) obsEnv = { GEGENSCHLAG_OBS_EXE: obs.path };
    } catch {}
    try {
      client = this.createClient(pathInfo.path, {
        args,
        log: message => this._log(message),
        clientVersion: this.getAppVersion(),
        requestTimeouts: DEFAULT_REQUEST_TIMEOUTS,
        ...(obsEnv ? { env: obsEnv } : {}),
        ...this.clientOptions
      });
    } catch (error) {
      this.phase = 'error';
      this.errorCode = error?.code || 'GEGENSCHLAG_SPAWN_FAILED';
      this.error = `Could not start Gegenschlag engine: ${error?.message || error}`;
      this._emitUpdate('state');
      return this.getStatus();
    }
    if (!client) {
      this.phase = 'error';
      this.errorCode = 'GEGENSCHLAG_SPAWN_FAILED';
      this.error = 'Could not start Gegenschlag engine (no client).';
      this._emitUpdate('state');
      return this.getStatus();
    }
    this.client = client;
    if (typeof client.onEvent === 'function') client.onEvent(message => this._onEngineEvent(client, message));
    if (typeof client.onExit === 'function') client.onExit(info => this._onClientExit(client, info));
    else if (client.closed && typeof client.closed.then === 'function')
      client.closed.then(info => this._onClientExit(client, info)).catch(() => {});
    try {
      const hello = await client.hello();
      if (this.stopRequested || client !== this.client) {
        await this._shutdownClient(client, 500);
        if (this.phase !== 'stopped') {
          this.phase = 'stopped';
          this._emitUpdate('state');
        }
        return this.getStatus();
      }
      if (!hello || typeof hello !== 'object' || Array.isArray(hello)) {
        const error = new Error('Gegenschlag engine hello returned an invalid handshake.');
        error.code = 'GEGENSCHLAG_HELLO_INVALID';
        throw error;
      }
      this.hello = sanitizeValue(hello);
      this.captureSupported = captureSupportedFromHello(this.hello);
      this.economyFeatures = economyFeaturesFromHello(this.hello);
      this.phase = 'running';
      this.error = null;
      this.errorCode = null;
      this.restartState = null;
      this._scheduleStableReset();
      this._emitUpdate('state');
      await this._refreshFromEngine(client, 'initial');
      return this.getStatus();
    } catch (error) {
      if (this.stopRequested || client !== this.client) {
        await this._shutdownClient(client, 500);
        if (this.phase !== 'stopped') {
          this.phase = 'stopped';
          this._emitUpdate('state');
        }
        return this.getStatus();
      }
      this._log('handshake failed', error?.message || error);
      if (this.client === client) this.client = null;
      await this._shutdownClient(client, 500);
      this.phase = 'error';
      this.errorCode = error?.code || 'GEGENSCHLAG_HELLO_FAILED';
      this.error = `Gegenschlag engine handshake failed: ${error?.message || error}`;
      this._emitUpdate('state');
      return this.getStatus();
    }
  }

  async _shutdownClient(client, timeoutMs = 500) {
    if (!client) return;
    try {
      if (!client.exited && typeof client.shutdown === 'function') {
        await Promise.race([Promise.resolve(client.shutdown()).catch(() => {}), delay(timeoutMs)]);
      }
    } catch {}
    try {
      client.close?.();
    } catch {}
    if (!client.exited) {
      if (typeof client.kill === 'function') {
        try {
          client.kill();
        } catch {}
      } else {
        try {
          client.child?.kill?.();
        } catch {}
      }
    }
    if (client.closed && typeof client.closed.then === 'function') {
      await Promise.race([client.closed.catch(() => {}), delay(Math.min(timeoutMs, 500))]);
    }
  }

  async _refreshFromEngine(client, type = null) {
    if (!client || client.exited) return;
    const call = async fn => {
      try {
        return { ok: true, value: await fn() };
      } catch (error) {
        const warning = this._pushWarning({ code: error?.code || null, message: error?.message || String(error) });
        this._log('refresh request failed:', error?.message || error);
        return { ok: false, error, warning };
      }
    };
    const engineResult = await call(() => client.engineStatus());
    if (engineResult.ok && engineResult.value && typeof engineResult.value === 'object') {
      this.engineInfo = sanitizeValue(engineResult.value);
      this._collectWarnings(this.engineInfo.warnings);
      if (engineResult.value.capture && typeof engineResult.value.capture === 'object') {
        this.capture = sanitizeValue(engineResult.value.capture);
      }
    }
    if (!this.capture && this.captureSupported && typeof client.captureStatus === 'function') {
      const captureResult = await call(() => client.captureStatus({}));
      if (captureResult.ok && captureResult.value && typeof captureResult.value === 'object') {
        this.capture = sanitizeValue(captureResult.value);
      }
    }
    const gsiResult = await call(() => client.gsiStatus());
    if (gsiResult.ok && gsiResult.value && typeof gsiResult.value === 'object') {
      this.gsi = sanitizeValue(gsiResult.value.status || gsiResult.value);
      this._collectWarnings(this.gsi.warnings);
    }
    const stateResult = await call(() => client.economyGetState({}));
    if (stateResult.ok) this._setSnapshot(stateResult.value, 'refresh');
    if (type) this._emitUpdate(type);
  }

  async _ensureRunning() {
    if (this.client && !this.client.exited && this.phase === 'running') return this.client;
    if (this.phase === 'error' && this.errorCode === 'GEGENSCHLAG_ENGINE_MISSING') {
      const error = new Error(this.error);
      error.code = this.errorCode;
      throw error;
    }
    await this.start();
    if (this.client && !this.client.exited && this.phase === 'running') return this.client;
    const error = new Error(this.error || `Gegenschlag engine is not running (${this.phase}).`);
    if (this.errorCode) error.code = this.errorCode;
    throw error;
  }

  async configureGsi(raw) {
    const clean = normalizeConfigureInput(raw);
    const client = await this._ensureRunning();
    const env = this.getEnv() || {};
    const params = { ...clean };
    if (env.cs2Dir) params.cs2Dir = env.cs2Dir;
    if (env.csgoDir) params.cfgDir = path.join(env.csgoDir, 'cfg');
    let result;
    try {
      result = await client.gsiConfigure(params);
    } catch (error) {
      const warning = this._pushWarning({ code: error?.code || null, message: error?.message || String(error) });
      this._emitUpdate('warning', warning);
      throw error;
    }
    const sanitized = sanitizeValue(result && typeof result === 'object' ? result : {});
    this.gsi = sanitized;
    this._collectWarnings(this.gsi.warnings);
    this._emitUpdate('gsi');
    return sanitized;
  }

  async uninstallGsi() {
    const client = await this._ensureRunning();
    let result;
    try {
      result = await client.gsiUninstall({});
    } catch (error) {
      const warning = this._pushWarning({ code: error?.code || null, message: error?.message || String(error) });
      this._emitUpdate('warning', warning);
      throw error;
    }
    const sanitized = sanitizeValue(result && typeof result === 'object' ? result : {});
    this.gsi = sanitized;
    this._collectWarnings(this.gsi.warnings);
    this._emitUpdate('gsi');
    return sanitized;
  }

  async getState(raw) {
    const options = normalizeSessionOptions(raw);
    const client = await this._ensureRunning();
    const result = await client.economyGetState(options.sessionId ? { sessionId: options.sessionId } : {});
    if (options.sessionId) {
      // Historical/replay lookups are read-only and must not replace live cached state.
      return sanitizeValue(unwrapSnapshot(result));
    }
    this._setSnapshot(result, 'refresh');
    this._emitUpdate('snapshot');
    return sanitizeValue(this.snapshot);
  }

  async sessionReplay(raw) {
    const options = normalizeSessionOptions(raw);
    if (!options.sessionId) {
      const error = new Error('sessionId is required');
      error.code = 'INVALID_REQUEST';
      throw error;
    }
    const client = await this._ensureRunning();
    const result = await client.sessionReplay({ sessionId: options.sessionId });
    return sanitizeValue(result && typeof result === 'object' ? result : {});
  }

  async manualGet(raw) {
    const options = normalizeSessionOptions(raw);
    const client = await this._ensureRunning();
    const result = await client.manualGet(options.sessionId ? { sessionId: options.sessionId } : {});
    const doc =
      result && typeof result === 'object' && result.overrides && typeof result.overrides === 'object' && !Array.isArray(result.overrides)
        ? result.overrides
        : {};
    const snapshotFromResult = result && result.snapshot !== undefined ? unwrapSnapshot(result.snapshot) : null;
    let snapshot = snapshotFromResult;
    if (!snapshot && options.sessionId) {
      snapshot = unwrapSnapshot(await client.economyGetState({ sessionId: options.sessionId }).catch(() => null));
    }
    if (snapshotFromResult) this._setSnapshot(snapshotFromResult, 'manual');
    if (!options.sessionId) this.overrides = sanitizeValue(doc);
    this._emitUpdate('manual');
    return sanitizeValue({
      overrides: sanitizeValue(doc),
      snapshot: snapshot || (options.sessionId ? null : this.snapshot || null),
      sessionId: result?.sessionId ?? null,
      updatedAtMs: result?.updatedAtMs ?? null
    });
  }

  async manualSet(raw) {
    const input = normalizeManualSetInput(raw);
    const client = await this._ensureRunning();
    const params = { overrides: input.overrides, ...(input.sessionId ? { sessionId: input.sessionId } : {}) };
    let result;
    try {
      result = await client.manualSet(params);
    } catch (error) {
      const warning = this._pushWarning({ code: error?.code || null, message: error?.message || String(error) });
      this._emitUpdate('warning', warning);
      throw error;
    }
    const snapshot = sanitizeValue(unwrapSnapshot(result));
    if (snapshot && typeof snapshot === 'object') this._setSnapshot(snapshot, 'manual');
    const overrideDoc = overridesDocFromSnapshot(snapshot);
    this.overrides = sanitizeValue(overrideDoc || input.overrides);
    this._emitUpdate('manual');
    return sanitizeValue({ overrides: this.overrides, snapshot: this.snapshot || null });
  }

  async manualClear(raw) {
    const options = normalizeSessionOptions(raw);
    const client = await this._ensureRunning();
    const params = options.sessionId ? { sessionId: options.sessionId } : {};
    let result;
    try {
      result = await client.manualClear(params);
    } catch (error) {
      const code = String(error?.code || '').toLowerCase();
      if (code === 'unknown_method' || /unknown method/i.test(error?.message || '')) {
        result = await client.manualSet({ ...params, overrides: {} });
      } else {
        const warning = this._pushWarning({ code: error?.code || null, message: error?.message || String(error) });
        this._emitUpdate('warning', warning);
        throw error;
      }
    }
    const snapshot = sanitizeValue(unwrapSnapshot(result));
    if (snapshot && typeof snapshot === 'object') this._setSnapshot(snapshot, 'manual');
    this.overrides = sanitizeValue(overridesDocFromSnapshot(snapshot) || {});
    this._emitUpdate('manual');
    return sanitizeValue({ overrides: this.overrides, snapshot: this.snapshot || null });
  }

  async sessionList() {
    const client = await this._ensureRunning();
    const result = await client.sessionList({});
    const sessions = Array.isArray(result?.sessions) ? result.sessions : Array.isArray(result) ? result : [];
    this.sessions = sanitizeValue(sessions);
    return { sessions: this.sessions };
  }

  async visionStatus() {
    const client = await this._ensureRunning();
    const result = await client.visionStatus({});
    const safe = sanitizeValue(result && typeof result === 'object' ? result : { available: false });
    this.vision = safe;
    return safe;
  }

  _requireEconomyFeature(featureKey, method) {
    if (!this.economyFeatures?.[featureKey]) throw economyUnsupportedError(featureKey, method);
  }

  _economyFailure(error, method) {
    const safe = safeEconomyError(error, 'ECONOMY_REQUEST_FAILED');
    const warning = this._pushWarning({ code: safe.code || null, message: safe.message });
    this._emitUpdate('warning', warning);
    const wrapped = new Error(safe.message);
    wrapped.code = safe.code || 'ECONOMY_REQUEST_FAILED';
    wrapped.method = method;
    return wrapped;
  }

  _inflight(key, fn) {
    const existing = this.inflight.get(key);
    if (existing) return existing;
    let promise;
    promise = Promise.resolve()
      .then(fn)
      .finally(() => {
        if (this.inflight.get(key) === promise) this.inflight.delete(key);
      });
    this.inflight.set(key, promise);
    return promise;
  }

  async economyStrategy(raw = {}) {
    const clean = normalizeStrategyInput(raw);
    const client = await this._ensureRunning();
    this._requireEconomyFeature('adaptive', 'economy.strategy');
    const key = `strategy:${JSON.stringify(clean)}`;
    try {
      return await this._inflight(key, async () => sanitizeValue(await client.economyStrategy(clean)));
    } catch (error) {
      throw this._economyFailure(error, 'economy.strategy');
    }
  }

  async economyEstimate(raw = {}) {
    const clean = normalizeEstimateInput(raw);
    const client = await this._ensureRunning();
    this._requireEconomyFeature('foundation', 'economy.estimate');
    const key = `estimate:${JSON.stringify(clean)}`;
    try {
      return await this._inflight(key, async () => sanitizeValue(await client.economyEstimate(clean)));
    } catch (error) {
      throw this._economyFailure(error, 'economy.estimate');
    }
  }

  async economyForecast(raw = {}) {
    const clean = normalizeForecastInput(raw);
    const client = await this._ensureRunning();
    this._requireEconomyFeature('forecast', 'economy.forecast');
    const key = `forecast:${JSON.stringify(clean)}`;
    try {
      return await this._inflight(key, async () => sanitizeValue(await client.economyForecast(clean)));
    } catch (error) {
      throw this._economyFailure(error, 'economy.forecast');
    }
  }

  economyObserve(raw = {}) {
    const clean = normalizeObserveInput(raw);
    const pending = this.observeChain.then(async () => {
      const client = await this._ensureRunning();
      this._requireEconomyFeature('observations', 'economy.observe');
      return this._runObserve(client, clean);
    });
    this.observeChain = pending.catch(() => {});
    this.observePending += 1;
    pending.finally(() => {
      this.observePending = Math.max(0, this.observePending - 1);
    }).catch(() => {});
    return pending;
  }

  async _runObserve(client, clean) {
    try {
      const result = await client.economyObserve(clean);
      const safe = sanitizeValue(result && typeof result === 'object' ? result : {});
      if (safe.snapshot && typeof safe.snapshot === 'object') this._setSnapshot(safe.snapshot, 'observe');
      if (safe.summary || Array.isArray(safe.reports)) {
        this.lastObservation = sanitizeValue({
          sessionId: safe.sessionId,
          reports: Array.isArray(safe.reports) ? safe.reports : [],
          summary: safe.summary || null,
          updatesScored: safe.updatesScored ?? 0
        });
      }
      this._emitUpdate('snapshot');
      return safe;
    } catch (error) {
      throw this._economyFailure(error, 'economy.observe');
    }
  }

  async economySmooth(raw = {}) {
    const clean = normalizeSmoothInput(raw);
    const client = await this._ensureRunning();
    this._requireEconomyFeature('smooth', 'economy.smooth');
    const key = `smooth:${JSON.stringify(clean)}`;
    try {
      return await this._inflight(key, async () => sanitizeValue(await client.economySmooth(clean)));
    } catch (error) {
      throw this._economyFailure(error, 'economy.smooth');
    }
  }

  async sessionSmooth(raw = {}) {
    const clean = normalizeSessionSmoothInput(raw);
    const client = await this._ensureRunning();
    this._requireEconomyFeature('smoothing', 'session.smooth');
    const key = `sessionSmooth:${JSON.stringify(clean)}`;
    try {
      return await this._inflight(key, async () => sanitizeValue(await client.sessionSmooth(clean)));
    } catch (error) {
      throw this._economyFailure(error, 'session.smooth');
    }
  }

  async _requireCaptureClient() {
    const client = await this._ensureRunning();
    if (!this.captureSupported) {
      throw captureError(
        'CAPTURE_UNSUPPORTED',
        'OBS capture is not supported by this Gegenschlag engine build (missing obs-capture feature).'
      );
    }
    if (!client || typeof client.captureStatus !== 'function') {
      throw captureError('CAPTURE_UNSUPPORTED', 'OBS capture methods are not available in this Gegenschlag engine.');
    }
    return client;
  }

  _captureFailure(error, { warn = true } = {}) {
    const safe = safeCaptureError(error);
    if (warn) {
      const warning = this._pushWarning({ code: safe.code || null, message: safe.message });
      this._emitUpdate('warning', warning);
    }
    return safe;
  }

  _assertCaptureStartAllowed() {
    const guard = this._captureGuard();
    if (guard.startBlocked) {
      throw captureError(guard.reasonCode || 'CAPTURE_BLOCKED_OWNERSHIP', guard.reason || 'Capture start is blocked.');
    }
  }

  async captureStatus() {
    let client;
    try {
      client = await this._requireCaptureClient();
      const result = await client.captureStatus({});
      return this._setCaptureStatus(result, { emitDedicated: true });
    } catch (error) {
      throw this._captureFailure(error, { warn: false });
    }
  }

  async capturePreflight() {
    try {
      const client = await this._requireCaptureClient();
      const result = await client.capturePreflight({});
      return sanitizeCapturePreflight(result);
    } catch (error) {
      throw this._captureFailure(error);
    }
  }

  async captureConfigure(raw) {
    try {
      const input = normalizeCaptureConfigureInput(raw);
      const client = await this._requireCaptureClient();
      const result = await client.captureConfigure(input);
      const safeResult = sanitizeValue(result && typeof result === 'object' ? result : {});
      const changed = safeResult.changed === true;
      const status = { ...safeResult };
      delete status.changed;
      this.capture = sanitizeValue(status);
      this._emitCaptureStatus(this.capture);
      this._emitUpdate('capture.status', null, { capture: this.capture });
      return sanitizeValue({ ...this.capture, changed });
    } catch (error) {
      throw this._captureFailure(error);
    }
  }

  async captureStart() {
    try {
      this._assertCaptureStartAllowed();
      const client = await this._requireCaptureClient();
      const result = await client.captureStart({});
      return this._setCaptureStatus(result, { emitDedicated: true });
    } catch (error) {
      throw this._captureFailure(error);
    }
  }

  async captureStop() {
    try {
      const client = await this._requireCaptureClient();
      const result = await client.captureStop({});
      return this._setCaptureStatus(result, { emitDedicated: true });
    } catch (error) {
      throw this._captureFailure(error);
    }
  }

  async captureScreenshot() {
    try {
      const client = await this._requireCaptureClient();
      const result = await client.captureScreenshot({});
      const frame = sanitizeValue(result && typeof result === 'object' ? result : {});
      this._emitCaptureFrame(frame);
      return frame;
    } catch (error) {
      throw this._captureFailure(error);
    }
  }

  async captureFrames(raw) {
    try {
      const options = normalizeCaptureFramesInput(raw);
      const client = await this._requireCaptureClient();
      const result = await client.captureFrames(options.sessionId ? { sessionId: options.sessionId } : {});
      const safe = sanitizeValue(result && typeof result === 'object' ? result : {});
      const frames = Array.isArray(safe.frames) ? safe.frames : [];
      return { ...safe, frames, count: Number.isFinite(safe.count) ? safe.count : frames.length };
    } catch (error) {
      throw this._captureFailure(error, { warn: false });
    }
  }

  async captureFrameGet(raw) {
    try {
      const options = normalizeCaptureFrameGetInput(raw);
      const client = await this._requireCaptureClient();
      const params = { frameId: options.frameId, includeImage: options.includeImage };
      if (options.sessionId) params.sessionId = options.sessionId;
      const result = await client.captureFrameGet(params);
      return sanitizeValue(result && typeof result === 'object' ? result : {});
    } catch (error) {
      throw this._captureFailure(error, { warn: false });
    }
  }

  async restart() {
    await this.stop({ timeoutMs: 1000 });
    this.restartAttempts = 0;
    return this.start();
  }

  async stop({ timeoutMs = this.stopTimeoutMs } = {}) {
    this.stopping = true;
    this.stopRequested = true;
    this._clearRestartTimer();
    this._clearStableTimer();
    this.restartState = null;
    const client = this.client;
    this.client = null;
    if (client) await this._shutdownClient(client, timeoutMs);
    if (this.startPromise) {
      await Promise.race([this.startPromise.catch(() => {}), delay(Math.min(timeoutMs, 500))]);
    }
    if (this.phase !== 'idle') this.phase = 'stopped';
    this.hello = null;
    this.engineInfo = null;
    this.gsi = null;
    this.capture = null;
    this.captureSupported = false;
    this._lastCaptureFrameKey = '';
    this.economyFeatures = economyFeaturesFromHello(null);
    this.vision = null;
    this.lastObservation = null;
    this.inflight.clear();
    this.observePending = 0;
    this.observeChain = Promise.resolve();
    this.error = null;
    this.errorCode = null;
    this.stopping = false;
    this._emitUpdate('state');
    return this.getStatus();
  }
}

function createGegenschlagService(options = {}) {
  return new GegenschlagService(options);
}

module.exports = {
  DATA_DIR_NAME,
  GSI_SECTIONS,
  GegenschlagService,
  createGegenschlagService,
  redactText,
  sanitizeValue,
  normalizePort,
  normalizeConfigureInput,
  normalizeManualOverrides,
  normalizeManualSetInput,
  normalizeSessionOptions,
  buildEngineArgs,
  unwrapSnapshot,
  normalizeManualResult,
  overridesDocFromSnapshot,
  normalizeWarning
};
