// Scripted fake Gegenschlag sidecar for client/service/UI tests: newline-delimited JSON over stdio.
// Shapes mirror the Gegenschlag protocol v0 contract (pinned engine commit f174ce9: TrackedValue snapshot,
// additive team/enemy fields, manual override schema, no-session/historical-session edge behavior).
// Usage: node fake-gegenschlag-engine.js [scenario] [--data-dir <dir>] [--cs2-dir <dir>] [--csgo-dir <dir>] [--port <n>]
// Scenarios: happy (default), no-session, events, crash-after-hello, crash-on-start, exit-on-hello,
//   hello-error, hello-timeout, slow-hello, malformed-hello, oversized-hello, chunked,
//   silent-after-hello, warning
// Env switches: FAKE_GEGENSCHLAG_SCENARIO, FAKE_GEGENSCHLAG_NO_SESSION, FAKE_GEGENSCHLAG_EMPTY,
//   FAKE_GEGENSCHLAG_DISCONNECTED, FAKE_GEGENSCHLAG_FAIL_METHOD, FAKE_GEGENSCHLAG_FAIL_CODE,
//   FAKE_GEGENSCHLAG_FAIL_MESSAGE, FAKE_GEGENSCHLAG_DUMP, FAKE_GEGENSCHLAG_LEAK_TOKEN,
//   FAKE_GEGENSCHLAG_CRASH_ONCE_FILE, FAKE_GEGENSCHLAG_CRASH_AFTER_MS,
//   FAKE_GEGENSCHLAG_HELLO_DELAY_MS, FAKE_GEGENSCHLAG_FEATURES, FAKE_GEGENSCHLAG_OVERRIDES_FILE
const fs = require('fs');
const os = require('os');
const path = require('path');

const START_MS = Date.now();
const LOCAL_STEAMID = '76561198000000001';
const SESSION_ID = 'sess-fake-001';
const HISTORICAL_SESSION_ID = 'sess-fake-old';
const SAFE_SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/;

function parseArgs(argv) {
  const out = { positional: [], flags: {} };
  const valued = new Set(['--data-dir', '--cs2-dir', '--csgo-dir', '--port', '--config', '--scenario']);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq > 0) {
        out.flags[arg.slice(0, eq)] = arg.slice(eq + 1);
      } else if (valued.has(arg)) {
        out.flags[arg] = argv[++i];
      } else {
        out.flags[arg] = true;
      }
    } else {
      out.positional.push(arg);
    }
  }
  return out;
}

const parsed = parseArgs(process.argv.slice(2));
const dataDir = parsed.flags['--data-dir'] || process.env.GEGENSCHLAG_DATA_DIR || path.join(os.tmpdir(), 'fake-gegenschlag');
const scenario =
  parsed.flags['--scenario'] || parsed.positional[0] || process.env.FAKE_GEGENSCHLAG_SCENARIO || 'happy';
const bootPort = Number(parsed.flags['--port']) || 3791;
const envFlag = name => process.env[name] === '1';
const envNumber = (name, fallback) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};
const clone = value => JSON.parse(JSON.stringify(value));

function tv(value, source = 'gsi', confidence = 'high', assumptions) {
  const out = { value, source, confidence };
  if (Array.isArray(assumptions) && assumptions.length) out.assumptions = [...assumptions];
  return out;
}

function unknown(assumptions) {
  return tv(null, 'unknown', 'unknown', assumptions);
}

function normalizeAssumptions(value) {
  if (typeof value === 'string') return value.trim() ? [value.trim()] : [];
  if (Array.isArray(value)) {
    const out = [];
    for (const item of value) {
      if (typeof item !== 'string') continue;
      const trimmed = item.trim();
      if (trimmed && !out.includes(trimmed)) out.push(trimmed);
    }
    return out;
  }
  return [];
}

function normalizeTag(value) {
  if (typeof value !== 'string') return '';
  return value.trim().toLowerCase();
}

function optionalNotes(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function dumpRequest(method, params) {
  const file = process.env.FAKE_GEGENSCHLAG_DUMP;
  if (!file) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify({ method, params })}\n`);
  } catch {}
}

function send(payload, callback) {
  const line = `${JSON.stringify(payload)}\n`;
  if (scenario === 'chunked' && payload.id === 1) {
    process.stdout.write(line.slice(0, 11));
    setTimeout(() => process.stdout.write(line.slice(11), callback), 10);
    return;
  }
  if (callback) process.stdout.write(line, callback);
  else process.stdout.write(line);
}

function ok(id, result = {}) {
  send({ id, ok: true, result });
}

function fail(id, code, message, details) {
  const error = { code, message };
  if (details !== undefined) error.details = details;
  send({ id, ok: false, error });
}

function emitEvent(event, params, seq) {
  const message = { event, params };
  if (seq !== undefined) message.seq = seq;
  send(message);
}

function maybeFail(id, method) {
  if (process.env.FAKE_GEGENSCHLAG_FAIL_METHOD !== method) return false;
  fail(
    id,
    process.env.FAKE_GEGENSCHLAG_FAIL_CODE || 'FAKE_ERROR',
    process.env.FAKE_GEGENSCHLAG_FAIL_MESSAGE || `simulated failure for ${method}`,
    { method }
  );
  return true;
}

const hasSession = scenario !== 'no-session' && !envFlag('FAKE_GEGENSCHLAG_NO_SESSION');
const gsiState = {
  running: true,
  port: bootPort,
  boundAddr: `127.0.0.1:${bootPort}`,
  cfgPath: path.join(
    parsed.flags['--csgo-dir'] ? path.join(parsed.flags['--csgo-dir'], 'cfg') : dataDir,
    'gamestate_integration_Gegenschlag.cfg'
  ),
  cfgInstalled: false,
  cfgMatchesCurrent: false,
  requiresCs2Restart: false,
  observerMode: !!parsed.flags['--observer-mode'],
  localPlayerSteamId: hasSession ? LOCAL_STEAMID : null,
  lastPayloadAtMs: !hasSession || envFlag('FAKE_GEGENSCHLAG_DISCONNECTED') ? null : Date.now() - 500,
  payloadCount: !hasSession || envFlag('FAKE_GEGENSCHLAG_DISCONNECTED') ? 0 : 12,
  connected: hasSession && !envFlag('FAKE_GEGENSCHLAG_DISCONNECTED'),
  sessionId: hasSession ? SESSION_ID : null,
  warnings: []
};
const configureState = {
  port: gsiState.port,
  observerMode: gsiState.observerMode,
  cs2Dir: parsed.flags['--cs2-dir'] || null,
  cfgDir: parsed.flags['--csgo-dir'] ? path.join(parsed.flags['--csgo-dir'], 'cfg') : null
};
let snapshotSeq = 1;
let eventSeq = 0;
let overrides = {};
let overridesUpdatedAtMs = null;
let historicalOverrides = {};
if (process.env.FAKE_GEGENSCHLAG_OVERRIDES_FILE) {
  try {
    overrides = JSON.parse(fs.readFileSync(process.env.FAKE_GEGENSCHLAG_OVERRIDES_FILE, 'utf8')) || {};
    overridesUpdatedAtMs = Date.now();
  } catch {}
}

// --- OBS display-capture (additive slice 3) fake state ---
const CAPTURE_ALLOWED_KINDS = [
  'monitor_capture',
  'xshm_input_v2',
  'xshm_input',
  'display_capture',
  'screen_capture',
  'pipewire-screen-capture-source'
];
const CAPTURE_IMAGE_FORMATS = ['jpg', 'png', 'jpeg', 'bmp'];
let captureSampleImage = null;
try {
  captureSampleImage = fs.readFileSync(path.join(__dirname, 'gegenschlag-capture', 'frame-sample.jpg'));
} catch {}
const captureDefaultConfig = {
  launchMode: 'managed',
  obsExecutable: null,
  obsWebSocketPort: 4460,
  webSocketPasswordConfigured: true,
  profileName: 'GegenschlagCapture',
  collectionName: 'GegenschlagCapture',
  sceneName: 'GegenschlagCapture',
  sourceName: 'GegenschlagDisplay',
  sourceKind: null,
  displayIndex: 0,
  intervalMs: 1000,
  captureOnTransitions: true,
  imageFormat: 'jpg',
  imageWidth: 1280,
  imageCompressionQuality: 80,
  maxFrames: 300,
  skewToleranceMs: 250,
  requireCleanGame: true,
  requestTimeoutMs: 5000,
  startTimeoutMs: 45000
};
const captureConfig = clone(captureDefaultConfig);
const captureFramesBySession = {
  [SESSION_ID]: [],
  [HISTORICAL_SESSION_ID]: []
};
let captureFrameSeq = 0;
let captureTicking = null;

function captureGuardReport() {
  const hlaeDetected =
    scenario === 'capture-hlae' || envFlag('FAKE_GEGENSCHLAG_CAPTURE_HLAE') ? true : false;
  const detected = hlaeDetected
    ? [{ kind: 'process', pid: 4242, processName: 'HLAE.exe', detail: 'HLAE.exe' }]
    : [];
  return {
    cleanGame: !hlaeDetected,
    hlaeDetected,
    requireCleanGame: captureConfig.requireCleanGame,
    checkedAtMs: Date.now(),
    method: 'linux-proc',
    bestEffort: true,
    detected,
    warnings: [],
    limitations: [
      'best-effort process/module/cmdline name match only; renamed or custom HLAE hooks may be missed',
      'no game memory, anti-cheat or VAC integrity verification is performed'
    ]
  };
}

function captureStatusView() {
  return clone(captureStatus);
}

function ensureInitialCaptureStatus() {
  const guard = captureGuardReport();
  return {
    provider: 'obs-websocket-v5',
    state: scenario === 'capture-error' ? 'error' : 'idle',
    running: false,
    connected: false,
    launchMode: captureConfig.launchMode,
    captureMethod: 'obs-display-capture',
    safety: {
      displayCaptureOnly: true,
      gameInjection: false,
      hlaeIntegration: false,
      hlaeGuardBestEffort: true
    },
    obsExecutable: captureConfig.obsExecutable,
    obsRunning: false,
    obsVersion: null,
    obsWebSocketVersion: null,
    obsWebSocketEndpoint: `ws://127.0.0.1:${captureConfig.obsWebSocketPort}`,
    profileName: captureConfig.profileName,
    collectionName: captureConfig.collectionName,
    sceneName: captureConfig.sceneName,
    sourceName: captureConfig.sourceName,
    sourceKind: captureConfig.sourceKind || 'xshm_input_v2',
    displayIndex: captureConfig.displayIndex,
    displaySelected: null,
    intervalMs: captureConfig.intervalMs,
    imageFormat: captureConfig.imageFormat,
    imageWidth: captureConfig.imageWidth,
    imageCompressionQuality: captureConfig.imageCompressionQuality,
    maxFrames: captureConfig.maxFrames,
    skewToleranceMs: captureConfig.skewToleranceMs,
    captureOnTransitions: captureConfig.captureOnTransitions,
    requireCleanGame: captureConfig.requireCleanGame,
    guard,
    sessionId: hasSession ? SESSION_ID : null,
    framesCaptured: 0,
    framesEvicted: 0,
    framesSkipped: 0,
    lastFrame: null,
    lastError: scenario === 'capture-error' ? 'simulated capture error' : null,
    warnings: scenario === 'capture-error' ? [{ code: 'CAPTURE_OBS_CONNECT_FAILED', message: 'could not connect to OBS' }] : []
  };
}
let captureStatus = ensureInitialCaptureStatus();

function emitCaptureStatusEvent() {
  emitEvent('capture.status', captureStatusView(), ++eventSeq);
}

function emitCaptureWarning(code, message) {
  emitEvent('warning', { code, message }, ++eventSeq);
}

function captureStatusWithConfig() {
  const guard = captureGuardReport();
  Object.assign(captureStatus, {
    launchMode: captureConfig.launchMode,
    obsExecutable: captureConfig.obsExecutable,
    obsWebSocketEndpoint: `ws://127.0.0.1:${captureConfig.obsWebSocketPort}`,
    profileName: captureConfig.profileName,
    collectionName: captureConfig.collectionName,
    sceneName: captureConfig.sceneName,
    sourceName: captureConfig.sourceName,
    sourceKind: captureConfig.sourceKind || 'xshm_input_v2',
    displayIndex: captureConfig.displayIndex,
    intervalMs: captureConfig.intervalMs,
    imageFormat: captureConfig.imageFormat,
    imageWidth: captureConfig.imageWidth,
    imageCompressionQuality: captureConfig.imageCompressionQuality,
    maxFrames: captureConfig.maxFrames,
    skewToleranceMs: captureConfig.skewToleranceMs,
    captureOnTransitions: captureConfig.captureOnTransitions,
    requireCleanGame: captureConfig.requireCleanGame,
    guard
  });
}

function captureConfigInvalid(message) {
  return { code: 'CAPTURE_CONFIG_INVALID', message, details: { reason: message } };
}

function applyCaptureConfigure(params) {
  const next = clone(captureConfig);
  if (params.launchMode !== undefined) {
    if (!['managed', 'existing'].includes(params.launchMode)) return { error: captureConfigInvalid('launchMode must be managed or existing') };
    next.launchMode = params.launchMode;
  }
  if (params.obsExecutable !== undefined) {
    if (typeof params.obsExecutable !== 'string') return { error: captureConfigInvalid('obsExecutable must be a string') };
    next.obsExecutable = params.obsExecutable.trim() || null;
  }
  if (params.obsWebSocketPort !== undefined) {
    if (!Number.isInteger(params.obsWebSocketPort) || params.obsWebSocketPort < 1 || params.obsWebSocketPort > 65535) {
      return { error: captureConfigInvalid('obsWebSocketPort must be 1..65535') };
    }
    next.obsWebSocketPort = params.obsWebSocketPort;
  }
  if (params.webSocketPassword !== undefined) {
    if (typeof params.webSocketPassword !== 'string' || !params.webSocketPassword.length || params.webSocketPassword.length > 256) {
      return { error: captureConfigInvalid('webSocketPassword must be 1..=256 characters') };
    }
    next.webSocketPasswordConfigured = true;
  }
  if (params.sourceKind !== undefined) {
    if (typeof params.sourceKind !== 'string') return { error: captureConfigInvalid('sourceKind must be a string') };
    const kind = params.sourceKind.trim();
    if (!kind) next.sourceKind = null;
    else if (!CAPTURE_ALLOWED_KINDS.includes(kind)) {
      return { error: captureConfigInvalid(`sourceKind '${kind}' is not an allowed display capture kind; allowed: ${CAPTURE_ALLOWED_KINDS.join(', ')}`) };
    } else next.sourceKind = kind;
  }
  if (params.displayIndex !== undefined) {
    if (!Number.isInteger(params.displayIndex) || params.displayIndex < 0 || params.displayIndex > 15) {
      return { error: captureConfigInvalid('displayIndex must be 0..=15') };
    }
    next.displayIndex = params.displayIndex;
  }
  if (params.intervalMs !== undefined) {
    if (!Number.isInteger(params.intervalMs) || params.intervalMs < 250 || params.intervalMs > 60000) {
      return { error: captureConfigInvalid('intervalMs must be 250..=60000') };
    }
    next.intervalMs = params.intervalMs;
  }
  if (params.captureOnTransitions !== undefined) {
    if (typeof params.captureOnTransitions !== 'boolean') return { error: captureConfigInvalid('captureOnTransitions must be a boolean') };
    next.captureOnTransitions = params.captureOnTransitions;
  }
  if (params.imageFormat !== undefined) {
    const format = String(params.imageFormat).trim().toLowerCase();
    if (!CAPTURE_IMAGE_FORMATS.includes(format)) return { error: captureConfigInvalid(`imageFormat must be one of ${CAPTURE_IMAGE_FORMATS.join(', ')}`) };
    next.imageFormat = format;
  }
  if (params.imageWidth !== undefined) {
    if (!Number.isInteger(params.imageWidth) || params.imageWidth < 0 || params.imageWidth > 4096) {
      return { error: captureConfigInvalid('imageWidth must be 8..=4096 or null for full resolution') };
    }
    if (params.imageWidth > 0 && params.imageWidth < 8) return { error: captureConfigInvalid('imageWidth must be 8..=4096 or null for full resolution') };
    next.imageWidth = params.imageWidth === 0 ? null : params.imageWidth;
  }
  if (params.imageCompressionQuality !== undefined) {
    if (!Number.isInteger(params.imageCompressionQuality) || params.imageCompressionQuality < -1 || params.imageCompressionQuality > 100) {
      return { error: captureConfigInvalid('imageCompressionQuality must be -1..=100') };
    }
    next.imageCompressionQuality = params.imageCompressionQuality;
  }
  if (params.maxFrames !== undefined) {
    if (!Number.isInteger(params.maxFrames) || params.maxFrames < 1 || params.maxFrames > 10000) {
      return { error: captureConfigInvalid('maxFrames must be 1..=10000') };
    }
    next.maxFrames = params.maxFrames;
  }
  if (params.skewToleranceMs !== undefined) {
    if (!Number.isInteger(params.skewToleranceMs) || params.skewToleranceMs < 0 || params.skewToleranceMs > 60000) {
      return { error: captureConfigInvalid('skewToleranceMs must be 0..=60000') };
    }
    next.skewToleranceMs = params.skewToleranceMs;
  }
  if (params.requireCleanGame !== undefined) {
    if (typeof params.requireCleanGame !== 'boolean') return { error: captureConfigInvalid('requireCleanGame must be a boolean') };
    next.requireCleanGame = params.requireCleanGame;
  }
  if (params.requestTimeoutMs !== undefined) {
    if (!Number.isInteger(params.requestTimeoutMs) || params.requestTimeoutMs < 500 || params.requestTimeoutMs > 60000) {
      return { error: captureConfigInvalid('requestTimeoutMs must be 500..=60000') };
    }
    next.requestTimeoutMs = params.requestTimeoutMs;
  }
  if (params.startTimeoutMs !== undefined) {
    if (!Number.isInteger(params.startTimeoutMs) || params.startTimeoutMs < 1000 || params.startTimeoutMs > 120000) {
      return { error: captureConfigInvalid('startTimeoutMs must be 1000..=120000') };
    }
    next.startTimeoutMs = params.startTimeoutMs;
  }
  for (const field of ['profileName', 'collectionName', 'sceneName', 'sourceName']) {
    if (params[field] !== undefined) {
      if (typeof params[field] !== 'string' || !/^[A-Za-z0-9 _-]{1,64}$/.test(params[field]) || params[field].includes('..')) {
        return { error: captureConfigInvalid(`${field} must be 1..=64 chars of [A-Za-z0-9 _-] and must not contain '..'`) };
      }
      next[field] = params[field];
    }
  }
  return { next };
}

function captureSessionIdFromParams(params) {
  const sessionId = params?.sessionId;
  if (sessionId === undefined || sessionId === null) return { sessionId: hasSession ? SESSION_ID : null };
  if (typeof sessionId !== 'string') return { error: { code: 'INVALID_REQUEST', message: 'sessionId must be a string' } };
  if (!SAFE_SESSION_ID.test(sessionId)) return { error: { code: 'SESSION_ID_INVALID', message: `invalid session id: ${sessionId}` } };
  if (!hasSession || (sessionId !== SESSION_ID && sessionId !== HISTORICAL_SESSION_ID)) {
    return { error: { code: 'SESSION_NOT_FOUND', message: `session not found: ${sessionId}` } };
  }
  return { sessionId };
}

function captureFrameRecord(trigger = 'manual') {
  const now = Date.now();
  const requestLatencyMs = 20;
  const requestedAtMs = now;
  const responseAtMs = requestedAtMs + requestLatencyMs;
  const capturedAtMs = requestedAtMs + Math.floor(requestLatencyMs / 2);
  const frameId = ++captureFrameSeq;
  const format = captureConfig.imageFormat || 'jpg';
  const ext = format === 'jpeg' ? 'jpg' : format;
  const width = captureConfig.imageWidth || 1920;
  const height = Math.round((width * 9) / 16);
  const tolerance = captureConfig.skewToleranceMs;
  const deltaMs = 10;
  const withinTolerance = Math.abs(deltaMs) <= tolerance;
  return {
    frameId,
    sessionId: SESSION_ID,
    capturedAtMs,
    requestedAtMs,
    responseAtMs,
    requestLatencyMs,
    trigger,
    sourceName: captureConfig.sourceName,
    sourceKind: captureStatus.sourceKind || captureConfig.sourceKind || 'xshm_input_v2',
    displayIndex: captureConfig.displayIndex,
    roi: { x: 0, y: 0, width, height },
    width,
    height,
    format,
    quality: captureConfig.imageCompressionQuality,
    filePath: `capture/frames/frame-${String(frameId).padStart(8, '0')}.${ext}`,
    bytes: captureSampleImage ? captureSampleImage.length : 2048,
    correlation: {
      sessionId: SESSION_ID,
      payloadSeq: 1,
      payloadReceivedAtMs: capturedAtMs - deltaMs,
      deltaMs,
      absDeltaMs: Math.abs(deltaMs),
      skewToleranceMs: tolerance,
      withinTolerance,
      matchQuality: withinTolerance ? 'within_tolerance' : 'outside_tolerance',
      round: 5,
      roundPhase: 'live',
      map: 'de_dust2',
      mapPhase: 'live',
      assumptions: [
        'frame capturedAtMs is the midpoint of the OBS GetSourceScreenshot request/response timestamps',
        'deltaMs = frame.capturedAtMs - gsi.receivedAtMs (signed; positive means frame after payload receipt)',
        'GSI receivedAtMs is the sidecar HTTP listener receipt time; CS2 GSI buffer/throttle can lag game state',
        'nearest payload is chosen by absolute timestamp delta; this is a temporal correlation, not frame-exact game state'
      ]
    }
  };
}

function storeCapturedFrame(frame) {
  const list = captureFramesBySession[frame.sessionId] || (captureFramesBySession[frame.sessionId] = []);
  list.push(frame);
  let evicted = 0;
  while (list.length > captureConfig.maxFrames) {
    list.shift();
    evicted += 1;
  }
  captureStatus.sessionId = frame.sessionId;
  captureStatus.framesCaptured = (captureStatus.framesCaptured || 0) + 1;
  captureStatus.framesEvicted = (captureStatus.framesEvicted || 0) + evicted;
  captureStatus.lastFrame = frame;
  captureStatus.lastError = null;
  return frame;
}

function startCaptureTimerIfRequested() {
  if (!envFlag('FAKE_GEGENSCHLAG_CAPTURE_AUTO_FRAME')) return;
  if (captureTicking) clearInterval(captureTicking);
  captureTicking = setInterval(() => {
    if (!captureStatus.running || !captureStatus.connected || !hasSession) return;
    const frame = storeCapturedFrame(captureFrameRecord('timed'));
    emitEvent('capture.frame', clone(frame), ++eventSeq);
  }, Math.max(50, Number(process.env.FAKE_GEGENSCHLAG_CAPTURE_AUTO_FRAME_MS) || 120));
  captureTicking.unref?.();
}

function stopCaptureTimer() {
  if (captureTicking) clearInterval(captureTicking);
  captureTicking = null;
}

function teammateOverrideDocs() {
  return overrides?.teammates && typeof overrides.teammates === 'object' && !Array.isArray(overrides.teammates)
    ? Object.entries(overrides.teammates)
    : [];
}

function localObservedValues() {
  return {
    name: 'alice',
    side: 'CT',
    alive: true,
    health: 100,
    armor: 100,
    helmet: true,
    defuseKit: true,
    money: 3500,
    equipmentValue: 5000,
    weapons: ['weapon_knife', 'weapon_glock']
  };
}

const CALIBRATION_VERSION = 'calibration-2025.12';
const PRICE_TABLE_VERSION = 'cs2-prices-2025.12';

function calibrationProfile() {
  return {
    format: 0,
    version: CALIBRATION_VERSION,
    rulesetVersion: 'cs2-2025.12',
    enemyPriors: {
      pistol: {
        full: 0.15,
        half: 0.25,
        force: 0.35,
        eco: 0.25,
        averageMoney: 800,
        moneySpread: 150,
        equipmentValue: 900,
        equipmentSpread: 800,
        notes: ['pistol/half-start prior']
      },
      early: {
        full: 0.25,
        half: 0.3,
        force: 0.25,
        eco: 0.2,
        averageMoney: 2600,
        moneySpread: 1100,
        equipmentValue: 2200,
        equipmentSpread: 1400,
        notes: []
      },
      mid: {
        full: 0.35,
        half: 0.25,
        force: 0.2,
        eco: 0.2,
        averageMoney: 3600,
        moneySpread: 1200,
        equipmentValue: 2900,
        equipmentSpread: 1500,
        notes: []
      },
      late: {
        full: 0.15,
        half: 0.15,
        force: 0.2,
        eco: 0.5,
        averageMoney: 2200,
        moneySpread: 1500,
        equipmentValue: 2000,
        equipmentSpread: 1700,
        notes: []
      },
      earlyRounds: 2,
      lateRounds: 1
    },
    drop: {
      safetyBuffer: 4000,
      minSurplus: 800,
      weaponPriority: ['AWP', 'AK-47', 'M4A1-S', 'M4A4', 'Galil AR', 'FAMAS', 'MP9', 'MAC-10', 'P90'],
      recipientNeedBelow: 3000
    },
    prices: {},
    rules: {},
    notes: ['default priors are transparent low-confidence heuristics; calibrate with local sessions/corpus']
  };
}

const RULE_CONSTANTS = {
  startMoneyRegulation: 800,
  startMoneyOvertime: 12500,
  moneyCap: 16000,
  winRewardElimination: 3250,
  winRewardObjective: 3500,
  defuserBonus: 300,
  planterBonus: 300,
  tDefusedBonus: 600,
  ctTeamKillBonusPerDeath: 50,
  teamkillPenalty: -300,
  lossLadder: [1400, 1900, 2400, 2900, 3400],
  pistolLossOverride: 1900,
  halfStartRounds: '1, 13, and 25+ every 3 (OT)',
  killAwards: {
    pistolRifleLmgGrenade: 300,
    smg: 600,
    p90: 300,
    shotgun: 900,
    xm1014: 300,
    awpZeus: 100,
    knife: 1500,
    teamkill: -300,
    world: 0
  },
  killAwardOverrides: {}
};

const RULE_TEMPLATES = {
  ct: { full: [[['M4A1-S', 'M4A4', 'AUG']], [['Kevlar', 'Helmet']]], gun: [], force: [] },
  t: { full: [[['AK-47']]], gun: [], force: [] }
};

function priorBucket(round) {
  const n = Number(round);
  if (n === 1) return 'pistol';
  if (n >= 1 && n <= 2) return 'early';
  if (n >= 13) return 'late';
  return 'mid';
}

function buildPriors(round, enemyOv) {
  const profile = calibrationProfile().enemyPriors;
  const bucketName = priorBucket(round);
  const bucket = profile[bucketName] || profile.mid;
  const manualMoney = enemyOv && enemyOv.averageMoney !== undefined ? Number(enemyOv.averageMoney) : null;
  const manualEquip = enemyOv && enemyOv.equipmentValue !== undefined ? Number(enemyOv.equipmentValue) : null;
  const manualTag = normalizeTag(enemyOv?.buyTag);
  const manual = value => (value ? ['manual enemy input overrides prior field'] : []);
  const sourceOf = value => (value ? 'manual' : 'inferred');
  const confidenceOf = value => (value ? 'high' : 'low');
  const moneyValue = manualMoney !== null ? manualMoney : bucket.averageMoney;
  const equipValue = manualEquip !== null ? manualEquip : bucket.equipmentValue;
  const probs = ['full', 'half', 'force', 'eco'];
  let bestTag = probs[0];
  for (const tag of probs) if (bucket[tag] > bucket[bestTag]) bestTag = tag;
  const buyTag = manualTag || bestTag;
  return {
    buyTag: tv(buyTag, manualTag ? 'manual' : 'inferred', confidenceOf(!!manualTag), manualTag ? manual(true) : [`most likely tag from bucket ${bucketName} prior`]),
    averageMoney: tv(moneyValue, sourceOf(manualMoney !== null), confidenceOf(manualMoney !== null), manualMoney !== null ? manual(true) : []),
    equipmentValue: tv(equipValue, sourceOf(manualEquip !== null), confidenceOf(manualEquip !== null), manualEquip !== null ? manual(true) : []),
    moneyRange: {
      min: tv(Math.max(0, bucket.averageMoney - bucket.moneySpread), 'inferred', 'low'),
      max: tv(bucket.averageMoney + bucket.moneySpread, 'inferred', 'low')
    },
    equipmentRange: {
      min: tv(Math.max(0, bucket.equipmentValue - bucket.equipmentSpread), 'inferred', 'low'),
      max: tv(bucket.equipmentValue + bucket.equipmentSpread, 'inferred', 'low')
    },
    buyProbabilities: {
      full: tv(bucket.full, 'inferred', 'low'),
      half: tv(bucket.half, 'inferred', 'low'),
      force: tv(bucket.force, 'inferred', 'low'),
      eco: tv(bucket.eco, 'inferred', 'low')
    },
    context: [`bucket=${bucketName}`, `round=${round}`],
    assumptions: [
      `enemy economy is not exposed by live GSI; prior bucket '${bucketName}' from ${CALIBRATION_VERSION} is transparent/inferred`
    ],
    modelVersion: CALIBRATION_VERSION
  };
}

function buildLoadout(observed, localOv) {
  const weapons = [
    { name: 'weapon_knife', class: 'knife' },
    { name: 'weapon_glock', class: 'pistol' }
  ];
  const affordabilityTag = observed.money >= 4700 ? 'full' : observed.money >= 2350 ? 'half' : 'eco';
  return {
    actual: {
      tag: 'full',
      weapons,
      primaryCount: 0,
      utilityCount: 0,
      hasArmor: true,
      hasHelmet: true,
      hasDefuseKit: true,
      equipmentValue: observed.equipmentValue,
      assumptions: ['observed loadout tag is a structural heuristic, not buy intent']
    },
    affordability: {
      tag: affordabilityTag,
      money: observed.money,
      remainingFullCost: 3700,
      remainingGunCost: 1450,
      remainingForceCost: 1150,
      ownedItems: ['Defuse Kit', 'Helmet', 'Kevlar'],
      assumptions: ['affordability uses versioned template remaining cost; it does not predict intent']
    }
  };
}

function buildLedgerEntry(localMoney, localEquip, localName, roundNumber) {
  const incomeLine = {
    code: 'win.round',
    label: 'Round win (bomb objective)',
    amount: tv(3500, 'rules', 'high'),
    assumptions: ['objective win reward inferred from observed bomb state/win reason']
  };
  const playerLine = {
    code: 'win.round',
    label: 'Round win (bomb objective)',
    amount: tv(3500, 'rules', 'high')
  };
  const reconciliation = {
    expectedIncome: tv(3250, 'inferred', 'medium'),
    observedDelta: tv(1400, 'gsi', 'medium'),
    difference: tv(-1850, 'inferred', 'low'),
    note: 'residual may reflect kill awards, planter/defuser bonuses, timing, manual overrides or GSI section gaps'
  };
  return {
    round: roundNumber,
    winner: tv('CT', 'gsi', 'medium', ['observed from round.phase=over/win_team']),
    localSide: tv('CT', 'gsi', 'medium'),
    localOutcome: tv('win', 'gsi', 'medium', ['observed from round winner and local side']),
    observedMoneyDelta: tv(1400, 'gsi', 'medium', ['computed from observed money at round end and next round first payload']),
    estimatedIncome: tv(3250, 'inferred', 'medium', ['sum of versioned rules income lines; unobserved optional bonuses may be excluded']),
    notes: ['derived deterministically from stored raw GSI payloads via the versioned ruleset'],
    reason: tv('bomb_defused', 'inferred', 'medium', ['inferred/observed from round winner and bomb state']),
    planted: tv(true, 'inferred', 'medium', ['observed from bomb/round state when present']),
    defused: tv(true, 'inferred', 'medium', ['observed from bomb/round state when present']),
    bombState: tv('defused', 'gsi', 'high'),
    incomeLines: [incomeLine],
    players: [
      {
        steamId: LOCAL_STEAMID,
        name: tv(localName, 'gsi', 'high'),
        side: tv('CT', 'gsi', 'high'),
        alive: tv(true, 'gsi', 'high'),
        source: 'gsi',
        won: tv(true, 'inferred', 'medium'),
        roundKills: tv(0, 'gsi', 'high'),
        incomeLines: [playerLine],
        estimatedIncome: tv(3500, 'inferred', 'medium'),
        observedMoneyDelta: tv(1400, 'gsi', 'medium'),
        estimatedNextMoney: tv(localMoney + 3500, 'inferred', 'medium'),
        reconciliation: {
          expectedIncome: tv(3500, 'inferred', 'medium'),
          observedDelta: tv(1400, 'gsi', 'medium'),
          difference: tv(-2100, 'inferred', 'low'),
          note: 'residual may reflect kill awards, planter/defuser bonuses, timing, manual overrides or GSI section gaps'
        },
        assumptions: ['defuser identity not observable from live GSI; defuser +$300 excluded unless manual/observed']
      }
    ],
    reconciliation,
    assumptions: ['round end reason not observable from default live GSI; elimination/time reward assumption applied']
  };
}

function buildSnapshot(seq = snapshotSeq, options = {}) {
  const now = Date.now();
  const sessionId = options.sessionId || SESSION_ID;
  const mapName = options.mapName || 'de_dust2';
  const disconnected = options.disconnected !== undefined ? options.disconnected : envFlag('FAKE_GEGENSCHLAG_DISCONNECTED');
  const replyOverrides = options.overrides !== undefined ? options.overrides : overrides;
  const replyAssumptions = normalizeAssumptions(replyOverrides.assumptions);
  const observed = localObservedValues();
  const localOv = replyOverrides.localPlayer && typeof replyOverrides.localPlayer === 'object' ? replyOverrides.localPlayer : null;
  const enemyOv = replyOverrides.enemyTeam && typeof replyOverrides.enemyTeam === 'object' ? replyOverrides.enemyTeam : null;
  const teamOv = replyOverrides.team && typeof replyOverrides.team === 'object' ? replyOverrides.team : null;
  const conflicts = [];

  const compareLocal = (field, actual, manual) => {
    if (manual === undefined || manual === null) return;
    const differs = Array.isArray(actual)
      ? [...actual].sort().join(',') !== [...manual].sort().join(',')
      : actual !== manual;
    if (differs) {
      conflicts.push({
        path: `localPlayer.${field}`,
        gsi: actual,
        manual,
        message: 'GSI direct fact takes precedence; manual value is ignored for this field'
      });
    }
  };
  if (localOv) {
    for (const field of ['name', 'side', 'alive', 'health', 'armor', 'helmet', 'defuseKit', 'money', 'equipmentValue']) {
      if (localOv[field] !== undefined) compareLocal(field, observed[field], localOv[field]);
    }
    if (localOv.weapons !== undefined)
      compareLocal('weapons', observed.weapons, Array.isArray(localOv.weapons) ? localOv.weapons : []);
  }

  const localMoney = observed.money;
  const localEquip = observed.equipmentValue;
  const localManualBuyTag = normalizeTag(localOv?.buyTag);
  const localBuyTagValue = localManualBuyTag
    ? tv(localManualBuyTag, 'manual', 'high', ['manual local buy tag override'])
    : tv('full', 'inferred', 'low', ['heuristic from observed equipmentValue/loadout']);
  const localNotes = optionalNotes(localOv?.notes);

  const weaponsTracked = tv(
    [
      { name: 'weapon_knife', class: 'knife' },
      { name: 'weapon_glock', class: 'pistol' }
    ],
    'gsi',
    'high'
  );
  const localPlayer = {
    steamId: tv(LOCAL_STEAMID, 'gsi', 'high'),
    name: tv(observed.name, 'gsi', 'high'),
    side: tv(observed.side, 'gsi', 'high'),
    watching: tv(false, 'gsi', 'high'),
    alive: tv(observed.alive, 'gsi', 'high'),
    health: tv(observed.health, 'gsi', 'high'),
    armor: tv(observed.armor, 'gsi', 'high'),
    helmet: tv(observed.helmet, 'gsi', 'high'),
    defuseKit: tv(observed.defuseKit, 'gsi', 'high'),
    money: tv(localMoney, 'gsi', 'high'),
    equipmentValue: tv(localEquip, 'gsi', 'high'),
    roundKills: tv(0, 'gsi', 'high'),
    roundHeadshotKills: tv(0, 'gsi', 'high'),
    matchStats: tv({ kills: 5, assists: 1, deaths: 2, mvps: 1, score: 16 }, 'gsi', 'high'),
    weapons: weaponsTracked,
    buyTag: localBuyTagValue,
    loadout: buildLoadout(observed, localOv),
    ...(localNotes ? { notes: localNotes } : {})
  };

  const manualPlayer = (key, doc) => {
    const tag = normalizeTag(doc.buyTag);
    const notes = optionalNotes(doc.notes);
    const side = typeof doc.side === 'string' ? doc.side.toUpperCase() : null;
    const money = doc.money !== undefined ? Number(doc.money) : null;
    const actualTag = tag || (money !== null && money >= 4000 ? 'full' : money !== null && money >= 2000 ? 'half' : 'eco');
    const affordTag = money !== null && money >= 4700 ? 'full' : money !== null && money >= 2350 ? 'half' : 'eco';
    return {
      steamId: /^7656\d{13}$/.test(key) ? key : null,
      name: tv(doc.name || key, 'manual', 'high', doc.name ? [] : ['override key used as player label']),
      source: 'manual',
      side: side === 'T' || side === 'CT' ? tv(side, 'manual', 'high') : unknown(),
      alive: doc.alive !== undefined ? tv(!!doc.alive, 'manual', 'high') : unknown(),
      money: doc.money !== undefined ? tv(money, 'manual', 'high') : unknown(),
      equipmentValue: doc.equipmentValue !== undefined ? tv(Number(doc.equipmentValue), 'manual', 'high') : unknown(),
      buyTag: tag ? tv(tag, 'manual', 'high', ['manual buy tag override']) : unknown(),
      weapons: Array.isArray(doc.weapons)
        ? tv(doc.weapons.map(name => ({ name })), 'manual', 'high')
        : unknown(),
      actualBuyTag: tv(tag || actualTag, tag ? 'manual' : 'inferred', tag ? 'high' : 'low'),
      affordabilityBuyTag: tv(affordTag, 'inferred', 'low'),
      ...(notes ? { notes } : {})
    };
  };

  const localTeamPlayer = {
    steamId: LOCAL_STEAMID,
    name: tv(observed.name, 'gsi', 'high'),
    source: 'gsi',
    side: tv(observed.side, 'gsi', 'high'),
    alive: tv(observed.alive, 'gsi', 'high'),
    money: tv(localMoney, 'gsi', 'high'),
    equipmentValue: tv(localEquip, 'gsi', 'high'),
    buyTag: localBuyTagValue,
    weapons: weaponsTracked,
    actualBuyTag: tv('full', 'inferred', 'low'),
    affordabilityBuyTag: tv('half', 'inferred', 'low'),
    ...(localNotes ? { notes: localNotes } : {})
  };
  const manualTeammates = teammateOverrideDocs()
    .filter(([key]) => key !== LOCAL_STEAMID)
    .map(([key, doc]) => manualPlayer(key, doc));
  const teamPlayers = [localTeamPlayer, ...manualTeammates];
  const knownCount = teamPlayers.length;
  const effectiveSide = observed.side;

  const teamSideManual = typeof teamOv?.side === 'string' ? teamOv.side.toUpperCase() : null;
  if (teamSideManual && teamSideManual !== effectiveSide && (teamSideManual === 'T' || teamSideManual === 'CT')) {
    conflicts.push({
      path: 'team.side',
      gsi: effectiveSide,
      manual: teamSideManual,
      message: 'GSI local side takes precedence; manual team side is ignored for this field'
    });
  }
  const teamMoney = teamOv?.averageMoney !== undefined
    ? tv(Number(teamOv.averageMoney), 'manual', 'high', ['manual team average money estimate'])
    : unknown();
  const teamEquip = teamOv?.equipmentValue !== undefined
    ? tv(Number(teamOv.equipmentValue), 'manual', 'high', ['manual team equipment value estimate'])
    : tv(localEquip, 'gsi', 'low', ['only local player observed']);
  const teamBuyTag = normalizeTag(teamOv?.buyTag)
    ? tv(normalizeTag(teamOv.buyTag), 'manual', 'high', ['manual team buy tag estimate'])
    : tv('full', 'inferred', 'low');
  const actualTags = teamPlayers.map(player => (player.actualBuyTag && player.actualBuyTag.value) || 'unknown');
  const affordabilityTags = teamPlayers.map(player => (player.affordabilityBuyTag && player.affordabilityBuyTag.value) || 'unknown');
  const distribution = tags => {
    const out = {};
    for (const tag of tags) out[tag] = (out[tag] || 0) + 1;
    return out;
  };
  const actualTeamTag = actualTags[0] || 'unknown';
  const affordabilityTeamTag = affordabilityTags[0] || 'unknown';
  const team = {
    side: tv(effectiveSide, 'gsi', 'high'),
    players: teamPlayers,
    knownPlayers: tv(knownCount, 'gsi', 'high'),
    unknownSlots: tv(Math.max(0, 5 - knownCount), 'inferred', 'medium'),
    averageMoney: teamMoney,
    equipmentValue: teamEquip,
    buyTag: teamBuyTag,
    label: teamOv?.label ? tv(String(teamOv.label), 'manual', 'high', ['manual team label']) : unknown(),
    weapons: Array.isArray(teamOv?.weapons)
      ? tv(teamOv.weapons, 'manual', 'high', ['manual team weapons'])
      : unknown(),
    armor: teamOv?.armor !== undefined ? tv(Number(teamOv.armor), 'manual', 'high', ['manual team armor estimate']) : unknown(),
    helmet: teamOv?.helmet !== undefined ? tv(!!teamOv.helmet, 'manual', 'high', ['manual team helmet estimate']) : unknown(),
    defuseKit: teamOv?.defuseKit !== undefined
      ? tv(!!teamOv.defuseKit, 'manual', 'high', ['manual team defuse kit estimate'])
      : unknown(),
    alive: teamOv?.alive !== undefined ? tv(!!teamOv.alive, 'manual', 'high', ['manual team alive estimate']) : unknown(),
    ...(optionalNotes(teamOv?.notes) ? { notes: optionalNotes(teamOv.notes) } : {}),
    assumptions: replyAssumptions,
    actualBuyTag: tv(actualTeamTag, 'inferred', 'low', ['team actual loadout tag derived from known player actual tags']),
    affordabilityBuyTag: tv(affordabilityTeamTag, 'inferred', 'low', ['team affordability tag derived from known player template capability']),
    buyMetrics: {
      knownPlayers: knownCount,
      actualTags,
      affordabilityTags,
      actualTeamTag,
      affordabilityTeamTag,
      actualDistribution: distribution(actualTags),
      affordabilityDistribution: distribution(affordabilityTags),
      assumptions: [
        'actual observed loadout and affordability are separate; affordability is not intent',
        `only ${knownCount} of 5 team players known; team metrics are partial`
      ]
    }
  };

  const currentRound = 5;
  const priors = buildPriors(currentRound, enemyOv);
  const enemyAssumptions = enemyOv
    ? [
        ...replyAssumptions,
        'enemy estimate comes from manual input and is fed into suggestions/projection as an inferred input; direct GSI facts are never overwritten'
      ]
    : [...replyAssumptions, 'live GSI does not expose enemy economy; add a manual estimate to feed calculations'];
  let enemyTeam;
  let enemyEstimates;
  if (enemyOv) {
    const hasManualEnemy = ['averageMoney', 'equipmentValue', 'buyTag', 'label', 'side', 'weapons', 'armor', 'helmet', 'defuseKit', 'alive', 'notes'].some(
      key => enemyOv[key] !== undefined
    ) || (enemyOv.players && Object.keys(enemyOv.players).length);
    const enemyMoney = enemyOv.averageMoney !== undefined
      ? tv(Number(enemyOv.averageMoney), 'manual', 'high', ['manual enemy average money estimate'])
      : unknown();
    const enemyEquip = enemyOv.equipmentValue !== undefined
      ? tv(Number(enemyOv.equipmentValue), 'manual', 'high', ['manual enemy equipment value estimate'])
      : unknown();
    const enemyTag = normalizeTag(enemyOv.buyTag);
    const enemyBuy = enemyTag ? tv(enemyTag, 'manual', 'high', ['manual enemy buy tag estimate']) : unknown(['enemy buy tag unknown; add a manual enemy buy tag estimate']);
    const enemyPlayers = enemyOv.players && typeof enemyOv.players === 'object' && !Array.isArray(enemyOv.players)
      ? Object.entries(enemyOv.players).map(([key, doc]) => manualPlayer(key, doc))
      : [];
    enemyTeam = {
      known: hasManualEnemy ? tv(true, 'manual', 'high', ['enemy data supplied via manual overrides']) : tv(false, 'unknown', 'unknown'),
      estimatedAverageMoney: enemyMoney,
      estimatedEquipmentValue: enemyEquip,
      buyTag: enemyBuy,
      side: enemyOv.side
        ? tv(String(enemyOv.side).toUpperCase(), 'manual', 'high', ['manual enemy side estimate'])
        : unknown(),
      label: enemyOv.label ? tv(String(enemyOv.label), 'manual', 'high', ['manual enemy label']) : unknown(),
      weapons: Array.isArray(enemyOv.weapons)
        ? tv(enemyOv.weapons, 'manual', 'high', ['manual enemy weapons'])
        : unknown(),
      armor: enemyOv.armor !== undefined ? tv(Number(enemyOv.armor), 'manual', 'high', ['manual enemy armor estimate']) : unknown(),
      helmet: enemyOv.helmet !== undefined ? tv(!!enemyOv.helmet, 'manual', 'high', ['manual enemy helmet estimate']) : unknown(),
      defuseKit: enemyOv.defuseKit !== undefined
        ? tv(!!enemyOv.defuseKit, 'manual', 'high', ['manual enemy defuse kit estimate'])
        : unknown(),
      alive: enemyOv.alive !== undefined ? tv(!!enemyOv.alive, 'manual', 'high', ['manual enemy alive estimate']) : unknown(),
      ...(optionalNotes(enemyOv?.notes) ? { notes: optionalNotes(enemyOv.notes) } : {}),
      assumptions: enemyAssumptions,
      players: enemyPlayers,
      priors: clone(priors)
    };
    enemyEstimates = {
      buyTag: clone(enemyBuy),
      averageMoney: clone(enemyMoney),
      equipmentValue: clone(enemyEquip),
      assumptions: enemyAssumptions,
      feedsInto: ['suggestions', 'projection'],
      priors: clone(priors)
    };
  } else {
    enemyTeam = {
      known: tv(false, 'unknown', 'unknown'),
      estimatedAverageMoney: unknown(),
      estimatedEquipmentValue: unknown(),
      buyTag: unknown(),
      side: unknown(),
      label: unknown(),
      weapons: unknown(),
      armor: unknown(),
      helmet: unknown(),
      defuseKit: unknown(),
      alive: unknown(),
      assumptions: enemyAssumptions,
      players: [],
      priors: clone(priors)
    };
    enemyEstimates = {
      buyTag: unknown(),
      averageMoney: unknown(),
      equipmentValue: unknown(),
      assumptions: enemyAssumptions,
      feedsInto: ['suggestions', 'projection'],
      priors: clone(priors)
    };
  }

  const projection = {
    nextRound: {
      roundNumber: tv(6, 'rules', 'high'),
      isHalfStart: tv(false, 'rules', 'high'),
      startMoney: tv(null, 'rules', 'high'),
      ifWin: {
        outcome: 'win',
        side: tv('CT', 'gsi', 'high'),
        totalMoney: tv(localMoney + 3250, 'inferred', 'medium'),
        lines: [
          {
            code: 'win.round',
            label: 'Round win (elimination/time)',
            amount: tv(3250, 'rules', 'high'),
            assumptions: ['assumes elimination/time win; objective (bomb detonated/defused) win pays $3,500']
          }
        ],
        assumptions: ['assumes local side wins the current round']
      },
      ifLoss: {
        outcome: 'loss',
        side: tv('CT', 'gsi', 'high'),
        totalMoney: tv(localMoney + 1400, 'inferred', 'medium'),
        lines: [
          {
            code: 'loss.bonus',
            label: 'Loss bonus',
            amount: tv(1400, 'inferred', 'medium'),
            assumptions: ['derived from observed completed-round loss-bonus tracker']
          }
        ],
        assumptions: ['assumes local side loses the current round']
      },
      expected: unknown(),
      assumptions: [
        'projection is a rules-based estimate; unknown kill awards/objective details are called out per line',
        'round.bomb may be absent for live players with default GSI sections'
      ]
    },
    local: {
      savedEquipmentValue: tv(localEquip, 'gsi', 'low', ['treated as saved equipment value carried into next round']),
      purchasingPower: tv(localMoney + localEquip, 'inferred', 'low'),
      nextRoundMoneyIfWin: tv(localMoney + 3250, 'inferred', 'medium'),
      nextRoundMoneyIfLoss: tv(localMoney + 1400, 'inferred', 'medium'),
      assumptions: ['purchasing power is cash + saved equipment value; not a guarantee of buy capacity']
    },
    summary: {
      roundsRecorded: tv(1, 'gsi', 'medium'),
      wins: tv(1, 'gsi', 'medium'),
      losses: tv(0, 'gsi', 'medium'),
      totalEstimatedIncome: tv(3500, 'inferred', 'medium'),
      totalObservedMoneyDelta: tv(1400, 'gsi', 'medium')
    },
    ledger: [buildLedgerEntry(localMoney, localEquip, observed.name, currentRound)]
  };

  const enemyInput = clone(enemyEstimates.buyTag);
  const enemyPriorTag = clone(priors.buyTag);
  delete enemyPriorTag.assumptions;
  const commonInputs = {
    enemyBuyTag: enemyInput,
    enemyPriorBuyTag: enemyPriorTag,
    round: tv(currentRound, 'gsi', 'high'),
    lossStreak: tv(0, 'gsi', 'high'),
    teamBuyTag: clone(teamBuyTag),
    teamAffordabilityTag: tv(affordabilityTeamTag, 'inferred', 'low'),
    teamActualTag: tv(actualTeamTag, 'inferred', 'low'),
    teamPlayersKnown: tv(knownCount, 'inferred', 'medium')
  };
  const suggestions = [
    {
      id: 'team-buy',
      kind: 'buy',
      target: 'team',
      title: 'Team buy guidance',
      recommendation: tv('half_buy', 'inferred', 'medium', [
        'classify_individual() affordability tag=half; remaining full-buy template cost=$3700'
      ]),
      rationale: `Local player money $${localMoney} supports a half buy suggestion based on remaining-cost templates. Enemy economy unknown; inferred prior: ${enemyPriorTag.value}.`,
      assumptions: [
        'affordability heuristic uses versioned template prices; it does not predict buy intent',
        "enemy prior buy tag 'force' (inferred, never overrides GSI/manual facts)"
      ],
      inputs: commonInputs,
      side: tv('CT', 'gsi', 'high'),
      context: [`round=${currentRound}`, `enemy_prior=${enemyPriorTag.value}`]
    },
    {
      id: 'team-drop',
      kind: 'drop',
      target: 'team',
      title: 'Team drop guidance',
      recommendation: unknown(['no teammate donor/recipient pairing available']),
      rationale:
        'Local player has $3500; teammate economy is not observed by default live GSI, so no drop is suggested yet.',
      assumptions: [
        'drop suggestions require teammate economy data (manual teammate overrides now, vision later)',
        'no known teammate recipients in slice 1'
      ],
      inputs: commonInputs,
      safetyBuffer: tv(4000, 'inferred', 'medium', ['safety buffer from calibration-2025.12 ($4000)']),
      weaponPriority: ['AWP', 'AK-47', 'M4A1-S', 'M4A4', 'Galil AR', 'FAMAS', 'MP9', 'MAC-10', 'P90'],
      side: tv('CT', 'gsi', 'high'),
      context: [`round=${currentRound}`, `enemy_prior=${enemyPriorTag.value}`]
    },
    {
      id: 'team-force',
      kind: 'buy',
      target: 'team',
      title: 'Team force / save guidance',
      recommendation: tv('half_buy', 'inferred', 'low', [
        'affordability tag=half money=$3500; force template remaining cost=$1150'
      ]),
      rationale: `Local player money $${localMoney} supports half buy (half capability); ${knownCount} known team player(s).`,
      assumptions: [
        'force vs save guidance is an affordability/context heuristic, not buy intent prediction',
        "enemy prior buy tag 'force' (inferred, never overrides GSI/manual facts)"
      ],
      inputs: commonInputs,
      side: tv('CT', 'gsi', 'high'),
      context: [`round=${currentRound}`, 'team_affordability=half']
    }
  ];

  const unknowns = [];
  if (enemyTeam.estimatedAverageMoney.value === null || enemyTeam.estimatedAverageMoney.value === undefined) {
    unknowns.push({
      path: 'enemyTeam.estimatedAverageMoney',
      reason: 'live GSI does not expose enemy economy',
      hint: 'Add a manual enemy estimate in the live UI'
    });
  }
  if (!enemyTeam.buyTag.value) {
    unknowns.push({
      path: 'enemyTeam.buyTag',
      reason: 'live GSI does not expose enemy economy',
      hint: 'Add a manual enemy estimate in the live UI'
    });
  }
  if ((team.unknownSlots.value || 0) > 0) {
    unknowns.push({
      path: 'team.unknownSlots',
      reason: 'live GSI exposes only the local player by default',
      hint: 'Add manual teammate estimates or enable observer sections'
    });
  }

  const result = {
    rulesetVersion: 'cs2-2025.12',
    calibrationVersion: CALIBRATION_VERSION,
    calibrationSource: 'builtin',
    protocol: 0,
    engineVersion: '0.1.0',
    sessionId,
    seq,
    atMs: now,
    gsi: {
      connected: disconnected ? false : true,
      lastPayloadAtMs: gsiState.lastPayloadAtMs,
      payloadCount: gsiState.payloadCount,
      payloadAgeMs: gsiState.lastPayloadAtMs ? Math.max(0, now - gsiState.lastPayloadAtMs) : null
    },
    match: {
      map: tv(mapName, 'gsi', 'high'),
      mode: tv('competitive', 'gsi', 'high'),
      phase: tv('live', 'gsi', 'high'),
      round: tv(currentRound, 'gsi', 'high'),
      roundPhase: tv('live', 'gsi', 'high'),
      score: { ct: tv(3, 'gsi', 'high'), t: tv(1, 'gsi', 'high') },
      lossStreak: {
        ct: tv(0, 'gsi', 'high', ['from map.team_ct.consecutive_round_losses']),
        t: tv(1, 'gsi', 'high', ['from map.team_t.consecutive_round_losses'])
      },
      winTeam: unknown(),
      bomb: tv('none', 'gsi', 'medium', ['round.bomb is not populated for live players with default sections'])
    },
    localPlayer,
    team,
    enemyTeam,
    projection,
    suggestions,
    enemyEstimates,
    overrides: {
      active: Object.keys(replyOverrides).length > 0,
      updatedAtMs: replyOverrides === overrides ? overridesUpdatedAtMs : Date.now(),
      summary: clone(replyOverrides),
      conflicts
    },
    unknowns,
    warnings:
      gsiState.requiresCs2Restart
        ? [{ code: 'GSI_CFG_RESTART_NEEDED', message: 'Restart CS2 to load the GSI config' }]
        : []
  };
  return result;
}

function gsiStatusView() {
  return { ...gsiState, warnings: [...gsiState.warnings] };
}

function engineStatusView() {
  const result = {
    engineVersion: '0.1.0',
    protocol: 0,
    rulesetVersion: 'cs2-2025.12',
    dataDir,
    calibration: {
      version: CALIBRATION_VERSION,
      source: 'builtin',
      rulesetVersion: 'cs2-2025.12',
      priceTableVersion: PRICE_TABLE_VERSION
    },
    retention: { maxSessions: null },
    gsi: gsiStatusView(),
    capture: captureStatusView(),
    session: {
      currentSessionId: hasSession ? SESSION_ID : null,
      sessionCount: hasSession ? 2 : 0
    },
    warnings: []
  };
  if (envFlag('FAKE_GEGENSCHLAG_LEAK_TOKEN')) {
    result.auth = { token: 'fake-secret-token-12345' };
    result.gsi.token = 'fake-secret-token-12345';
  }
  return result;
}

function sessionSummary(id) {
  if (id === HISTORICAL_SESSION_ID) {
    return {
      sessionId: HISTORICAL_SESSION_ID,
      mapName: 'de_inferno',
      mode: 'competitive',
      createdAtMs: START_MS - 3600000,
      updatedAtMs: START_MS - 2400000,
      lastPayloadAtMs: START_MS - 2400000,
      payloadCount: 1,
      roundsSeen: 24,
      localSteamId: LOCAL_STEAMID,
      side: 'CT',
      endedAtMs: START_MS - 2400000,
      rulesetVersion: 'cs2-2025.12',
      engineVersion: '0.1.0'
    };
  }
  return {
    sessionId: SESSION_ID,
    mapName: 'de_dust2',
    mode: 'competitive',
    createdAtMs: START_MS - 60000,
    updatedAtMs: Date.now(),
    lastPayloadAtMs: gsiState.lastPayloadAtMs,
    payloadCount: gsiState.payloadCount,
    roundsSeen: 5,
    localSteamId: LOCAL_STEAMID,
    side: 'CT',
    endedAtMs: null,
    rulesetVersion: 'cs2-2025.12',
    engineVersion: '0.1.0'
  };
}

function sessionList() {
  if (!hasSession) return { sessions: [] };
  return { sessions: [sessionSummary(SESSION_ID), sessionSummary(HISTORICAL_SESSION_ID)] };
}

function replayResult(id) {
  if (!SAFE_SESSION_ID.test(id)) {
    const error = { code: 'SESSION_ID_INVALID', message: `invalid session id: ${id}` };
    return { error };
  }
  if (!hasSession || (id !== SESSION_ID && id !== HISTORICAL_SESSION_ID)) {
    const error = { code: 'SESSION_NOT_FOUND', message: `session not found: ${id}` };
    return { error };
  }
  const meta = sessionSummary(id);
  const snapshot =
    id === SESSION_ID
      ? buildSnapshot(++snapshotSeq, { sessionId: id, mapName: 'de_dust2' })
      : buildSnapshot(++snapshotSeq, {
          sessionId: id,
          mapName: 'de_inferno',
          overrides: historicalOverrides,
          disconnected: true
        });
  const frame = {
    seq: 1,
    receivedAtMs: meta.lastPayloadAtMs || Date.now() - 500,
    map: meta.mapName,
    mode: meta.mode,
    mapPhase: snapshot.match.phase.value,
    round: snapshot.match.round.value,
    roundPhase: snapshot.match.roundPhase.value,
    winner: null,
    bomb: snapshot.match.bomb.value || 'none',
    scoreCt: snapshot.match.score.ct.value,
    scoreT: snapshot.match.score.t.value,
    localSteamId: LOCAL_STEAMID,
    localSide: snapshot.localPlayer.side.value,
    localAlive: snapshot.localPlayer.alive.value,
    localWatching: snapshot.localPlayer.watching.value,
    localMoney: snapshot.localPlayer.money.value,
    localEquipmentValue: snapshot.localPlayer.equipmentValue.value,
    events: ['payload.received', 'round.started']
  };
  const events = [
    { type: 'session.created', atMs: meta.createdAtMs, sessionId: meta.sessionId },
    {
      type: 'payload.received',
      seq: 1,
      receivedAtMs: frame.receivedAtMs,
      map: meta.mapName,
      round: frame.round,
      mapPhase: frame.mapPhase,
      roundPhase: frame.roundPhase
    },
    {
      type: 'round.recorded',
      payloadSeq: 2,
      receivedAtMs: (meta.lastPayloadAtMs || Date.now()) + 100,
      round: frame.round,
      detail: 'CT',
      winner: 'CT',
      bomb: 'defused'
    }
  ];
  const summary = {
    sessionId: meta.sessionId,
    mapName: meta.mapName,
    mode: meta.mode,
    payloadCount: meta.payloadCount,
    frames: 1,
    events: events.length,
    localSide: meta.side || 'CT',
    rulesetVersion: meta.rulesetVersion,
    calibrationVersion: CALIBRATION_VERSION,
    rounds: {
      roundsObserved: 1,
      wins: 1,
      losses: 0,
      totalEstimatedIncome: tv(3500, 'inferred', 'medium'),
      totalObservedMoneyDelta: tv(1400, 'gsi', 'medium')
    }
  };
  return {
    result: {
      sessionId: id,
      meta,
      payloadCount: meta.payloadCount,
      snapshot,
      summary,
      frames: [frame],
      events,
      rounds: snapshot.projection.ledger,
      captureFrames: clone(captureFramesBySession[id] || [])
    }
  };
}

function currentSnapshot() {
  if (!hasSession) return null;
  if (envFlag('FAKE_GEGENSCHLAG_EMPTY') && !Object.keys(overrides || {}).length) return null;
  return buildSnapshot();
}

function emitEventsAfterGsiStatus() {
  setTimeout(() => {
    const status = gsiStatusView();
    status.payloadCount += 1;
    status.lastPayloadAtMs = Date.now();
    emitEvent('gsi.status', status, ++eventSeq);
    gsiState.payloadCount = status.payloadCount;
    gsiState.lastPayloadAtMs = status.lastPayloadAtMs;
    emitEvent('economy.snapshot', buildSnapshot(++snapshotSeq), ++eventSeq);
    emitEvent('warning', { code: 'GSI_CFG_RESTART_NEEDED', message: 'Restart CS2 to load the GSI config' }, ++eventSeq);
  }, 10);
}

function crashOnceIfNeeded() {
  const marker = process.env.FAKE_GEGENSCHLAG_CRASH_ONCE_FILE;
  if (!marker) return false;
  try {
    if (fs.existsSync(marker)) return false;
    fs.writeFileSync(marker, 'crashed');
  } catch {
    return false;
  }
  setTimeout(() => process.exit(9), envNumber('FAKE_GEGENSCHLAG_CRASH_DELAY_MS', 20));
  return true;
}

if (scenario === 'crash-on-start') process.exit(9);
if (process.env.FAKE_GEGENSCHLAG_CRASH_AFTER_MS) {
  setTimeout(() => process.exit(9), envNumber('FAKE_GEGENSCHLAG_CRASH_AFTER_MS', 20));
}
const crashOnceArmed = crashOnceIfNeeded();
if (process.env.FAKE_GEGENSCHLAG_LEAK_TOKEN) process.stderr.write('debug token=fake-secret-token-12345\n');

process.stdin.setEncoding('utf8');
let buffer = '';
process.stdin.on('data', chunk => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (line) handleLine(line);
  }
});
process.stdin.on('end', () => process.exit(0));

function handleLine(line) {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  const { id, method, params = {} } = message;
  dumpRequest(method, params);
  if (scenario === 'silent-after-hello' && method !== 'hello') return;
  if (method === 'hello') {
    if (scenario === 'exit-on-hello') {
      process.exit(7);
      return;
    }
    if (scenario === 'hello-timeout') return;
    if (scenario === 'hello-error') {
      fail(id, 'HELLO_FAILED', 'fake hello failed');
      return;
    }
    if (scenario === 'malformed-hello') process.stdout.write('this is not json\n');
    if (scenario === 'oversized-hello') process.stdout.write(`${'x'.repeat(4096)}\n`);
    if (scenario === 'warning') {
      emitEvent('warning', { code: 'GSI_CFG_RESTART_NEEDED', message: 'Restart CS2 to load the GSI config' }, ++eventSeq);
    }
    const features = (
      process.env.FAKE_GEGENSCHLAG_FEATURES ||
      'gsi,sessions,economy-ledger,suggestions,manual-overrides,vision-stub,rules-parity,replay-frames,enemy-priors,calibration,enemy-economy,obs-capture,economy-foundation,economy-forecast,economy-observations,economy-adaptive'
    )
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)
      .filter(feature => !(feature === 'obs-capture' && (scenario === 'capture-unsupported' || envFlag('FAKE_GEGENSCHLAG_CAPTURE_UNSUPPORTED'))));
    const result = {
      engine: 'gegenschlag-engine',
      engineVersion: '0.1.0',
      protocol: 0,
      rulesetVersion: 'cs2-2025.12',
      features,
      modes: ['live']
    };
    if (crashOnceArmed) {
      ok(id, result);
      return;
    }
    if (scenario === 'crash-after-hello') {
      ok(id, result);
      setTimeout(() => process.exit(9), 15);
      return;
    }
    const delay = envNumber('FAKE_GEGENSCHLAG_HELLO_DELAY_MS', scenario === 'slow-hello' ? 500 : 0);
    if (delay > 0) setTimeout(() => ok(id, result), delay);
    else ok(id, result);
    return;
  }
  if (maybeFail(id, method)) return;
  if (method === 'engine.status') {
    ok(id, engineStatusView());
    return;
  }
  if (method === 'gsi.status') {
    const result = gsiStatusView();
    ok(id, result);
    if (scenario === 'events') emitEventsAfterGsiStatus();
    return;
  }
  if (method === 'gsi.configure') {
    const nextPort = params.port === undefined || params.port === null ? configureState.port : Number(params.port);
    if (!Number.isInteger(nextPort) || nextPort < 0 || nextPort > 65535) {
      fail(id, 'INVALID_REQUEST', 'port must be 1..65535');
      return;
    }
    const boundPort = nextPort === 0 ? 40000 : nextPort;
    const next = {
      port: boundPort,
      observerMode: params.observerMode === undefined ? configureState.observerMode : !!params.observerMode,
      cs2Dir: params.cs2Dir ?? configureState.cs2Dir,
      cfgDir: params.cfgDir ?? configureState.cfgDir
    };
    const changed = JSON.stringify(next) !== JSON.stringify(configureState);
    Object.assign(configureState, next);
    gsiState.port = next.port;
    gsiState.boundAddr = `127.0.0.1:${next.port}`;
    gsiState.observerMode = next.observerMode;
    if (next.cfgDir) gsiState.cfgPath = path.join(next.cfgDir, 'gamestate_integration_Gegenschlag.cfg');
    gsiState.cfgInstalled = true;
    gsiState.cfgMatchesCurrent = true;
    gsiState.requiresCs2Restart = changed;
    gsiState.warnings = changed
      ? [{ code: 'GSI_CFG_RESTART_NEEDED', message: 'Restart CS2 to load the GSI config' }]
      : [];
    const result = { ...gsiStatusView(), changed };
    ok(id, result);
    emitEvent('gsi.status', gsiStatusView(), ++eventSeq);
    if (changed) emitEvent('warning', { code: 'GSI_CFG_RESTART_NEEDED', message: 'Restart CS2 to load the GSI config' }, ++eventSeq);
    return;
  }
  if (method === 'gsi.uninstall') {
    const removed = gsiState.cfgInstalled;
    gsiState.cfgInstalled = false;
    gsiState.cfgMatchesCurrent = false;
    gsiState.requiresCs2Restart = removed;
    ok(id, { ...gsiStatusView(), removed });
    return;
  }
  if (method === 'economy.getState') {
    const sessionId = params.sessionId;
    if (sessionId === undefined || sessionId === null) {
      ok(id, currentSnapshot());
      return;
    }
    if (typeof sessionId !== 'string') {
      fail(id, 'INVALID_REQUEST', 'sessionId must be a string');
      return;
    }
    const replay = replayResult(sessionId);
    if (replay.error) fail(id, replay.error.code, replay.error.message);
    else ok(id, replay.result.snapshot);
    return;
  }
  if (method === 'manual.get') {
    const sessionId = params.sessionId;
    if (sessionId !== undefined && sessionId !== null) {
      if (typeof sessionId !== 'string') {
        fail(id, 'INVALID_REQUEST', 'sessionId must be a string');
        return;
      }
      if (!SAFE_SESSION_ID.test(sessionId)) {
        fail(id, 'SESSION_ID_INVALID', `invalid session id: ${sessionId}`);
        return;
      }
      if (sessionId === SESSION_ID && hasSession) {
        ok(id, { sessionId, overrides: clone(overrides), updatedAtMs: overridesUpdatedAtMs });
        return;
      }
      if (sessionId === HISTORICAL_SESSION_ID && hasSession) {
        ok(id, { sessionId, overrides: clone(historicalOverrides), updatedAtMs: null });
        return;
      }
      fail(id, 'SESSION_NOT_FOUND', `session not found: ${sessionId}`);
      return;
    }
    if (!hasSession) {
      ok(id, { sessionId: null, overrides: {}, updatedAtMs: null });
      return;
    }
    ok(id, { sessionId: SESSION_ID, overrides: clone(overrides), updatedAtMs: overridesUpdatedAtMs });
    return;
  }
  if (method === 'manual.set' || method === 'manual.clear') {
    if (method === 'manual.set') {
      if (params.overrides === null || params.overrides === undefined) {
        fail(id, 'INVALID_REQUEST', 'overrides is required');
        return;
      }
      if (typeof params.overrides !== 'object' || Array.isArray(params.overrides)) {
        fail(id, 'INVALID_REQUEST', 'overrides must be a JSON object');
        return;
      }
    }
    const nextOverrides = method === 'manual.clear' ? {} : params.overrides;
    if (!hasSession || !gsiState.sessionId) {
      fail(id, 'INVALID_REQUEST', 'no active session; wait for a GSI payload first');
      return;
    }
    if (params.sessionId !== undefined && params.sessionId !== null) {
      if (typeof params.sessionId !== 'string') {
        fail(id, 'INVALID_REQUEST', 'sessionId must be a string');
        return;
      }
      if (!SAFE_SESSION_ID.test(params.sessionId)) {
        fail(id, 'SESSION_ID_INVALID', `invalid session id: ${params.sessionId}`);
        return;
      }
      if (params.sessionId !== SESSION_ID) {
        fail(id, 'SESSION_NOT_FOUND', `active session is ${SESSION_ID}; historical sessions are read-only`);
        return;
      }
    }
    overrides = clone(nextOverrides);
    overridesUpdatedAtMs = Date.now();
    const snapshot = buildSnapshot(++snapshotSeq);
    ok(id, snapshot);
    emitEvent('economy.snapshot', snapshot, ++eventSeq);
    return;
  }
  if (method === 'session.list') {
    ok(id, sessionList());
    return;
  }
  if (method === 'session.replay') {
    if (params.sessionId === undefined || params.sessionId === null) {
      fail(id, 'INVALID_REQUEST', 'sessionId is required');
      return;
    }
    if (typeof params.sessionId !== 'string') {
      fail(id, 'INVALID_REQUEST', 'sessionId must be a string');
      return;
    }
    const replay = replayResult(params.sessionId);
    if (replay.error) fail(id, replay.error.code, replay.error.message);
    else ok(id, replay.result);
    return;
  }
  if (method === 'rules.get') {
    ok(id, {
      rulesetVersion: 'cs2-2025.12',
      priceTableVersion: PRICE_TABLE_VERSION,
      calibrationVersion: CALIBRATION_VERSION,
      calibrationSource: 'builtin',
      sources: [
        'clean-room validation against 12 local CS2 demos (raw demos not committed)',
        'compact anonymized parity fixture fixtures/parity/cs2-2025.12.json'
      ],
      constants: clone(RULE_CONSTANTS),
      prices: { 'AK-47': 2700, 'M4A1-S': 2900, AWP: 4750 },
      templates: clone(RULE_TEMPLATES),
      calibration: calibrationProfile(),
      parityFixture: { path: 'fixtures/parity/cs2-2025.12.json', rulesetVersion: 'cs2-2025.12' },
      ruleTable: {
        rulesetVersion: 'cs2-2025.12',
        startMoneyRegulation: RULE_CONSTANTS.startMoneyRegulation,
        startMoneyOvertime: RULE_CONSTANTS.startMoneyOvertime,
        moneyCap: RULE_CONSTANTS.moneyCap,
        winRewardElimination: RULE_CONSTANTS.winRewardElimination,
        winRewardObjective: RULE_CONSTANTS.winRewardObjective,
        defuserBonus: RULE_CONSTANTS.defuserBonus,
        planterBonus: RULE_CONSTANTS.planterBonus,
        tDefusedBonus: RULE_CONSTANTS.tDefusedBonus,
        ctTeamKillBonusPerDeath: RULE_CONSTANTS.ctTeamKillBonusPerDeath,
        teamkillPenalty: RULE_CONSTANTS.teamkillPenalty,
        lossLadder: RULE_CONSTANTS.lossLadder,
        pistolLossOverride: RULE_CONSTANTS.pistolLossOverride,
        killAwardOverrides: RULE_CONSTANTS.killAwardOverrides
      }
    });
    return;
  }
  if (method === 'capture.status') {
    ok(id, captureStatusView());
    return;
  }
  if (method === 'capture.preflight') {
    const guard = captureGuardReport();
    const resolvedExe = captureConfig.obsExecutable || null;
    const launchPlanError =
      captureConfig.launchMode === 'managed' && !resolvedExe
        ? 'OBS executable not found; configure obsExecutable or GEGENSCHLAG_OBS_EXE (expected OBS Studio 33.0.3)'
        : null;
    ok(id, {
      cleanGame: guard.cleanGame,
      hlaeDetected: guard.hlaeDetected,
      requireCleanGame: guard.requireCleanGame,
      checkedAtMs: guard.checkedAtMs,
      method: guard.method,
      bestEffort: true,
      detected: guard.detected,
      warnings: guard.warnings,
      limitations: guard.limitations,
      launchMode: captureConfig.launchMode,
      obsExecutable: resolvedExe,
      obsConfigRoot: captureConfig.launchMode === 'managed' && resolvedExe ? path.join(dataDir, 'obs', 'config') : null,
      launchPlanError,
      webSocketEndpoint: `ws://127.0.0.1:${captureConfig.obsWebSocketPort}`,
      config: {
        launchMode: captureConfig.launchMode,
        obsWebSocketPort: captureConfig.obsWebSocketPort,
        webSocketPasswordConfigured: captureConfig.webSocketPasswordConfigured,
        intervalMs: captureConfig.intervalMs,
        imageFormat: captureConfig.imageFormat,
        maxFrames: captureConfig.maxFrames,
        skewToleranceMs: captureConfig.skewToleranceMs,
        requireCleanGame: captureConfig.requireCleanGame
      }
    });
    return;
  }
  if (method === 'capture.configure') {
    if (captureStatus.running || captureStatus.connected) {
      fail(id, 'CAPTURE_ALREADY_RUNNING', 'stop capture before changing configuration');
      return;
    }
    const before = JSON.stringify(captureConfig);
    const applied = applyCaptureConfigure(params || {});
    if (applied.error) {
      fail(id, applied.error.code, applied.error.message, applied.error.details);
      return;
    }
    Object.assign(captureConfig, applied.next);
    const changed = JSON.stringify(captureConfig) !== before;
    captureStatusWithConfig();
    captureStatus.state = 'idle';
    captureStatus.lastError = null;
    captureStatus.warnings = [];
    ok(id, { ...captureStatusView(), changed });
    emitCaptureStatusEvent();
    return;
  }
  if (method === 'capture.start') {
    if (captureStatus.running || captureStatus.connected) {
      fail(id, 'CAPTURE_ALREADY_RUNNING', 'capture is already running; stop capture before starting again');
      return;
    }
    const guard = captureGuardReport();
    captureStatusWithConfig();
    captureStatus.guard = guard;
    if (guard.hlaeDetected && captureConfig.requireCleanGame) {
      const message = `HLAE appears to be running/injecting (${guard.detected.length} marker(s)); close HLAE/clean game and retry`;
      captureStatus.state = 'blocked';
      captureStatus.running = false;
      captureStatus.connected = false;
      captureStatus.obsRunning = false;
      captureStatus.lastError = message;
      captureStatus.warnings = [{ code: 'CAPTURE_HLAE_DETECTED', message }];
      fail(id, 'CAPTURE_HLAE_DETECTED', message, { guard });
      emitCaptureStatusEvent();
      emitCaptureWarning('CAPTURE_HLAE_DETECTED', message);
      return;
    }
    const forcedError = process.env.FAKE_GEGENSCHLAG_CAPTURE_START_ERROR;
    if (forcedError) {
      const message = `simulated capture start failure: ${forcedError}`;
      captureStatus.state = 'error';
      captureStatus.running = false;
      captureStatus.connected = false;
      captureStatus.obsRunning = false;
      captureStatus.lastError = message;
      captureStatus.warnings = [{ code: forcedError, message }];
      fail(id, forcedError, message);
      emitCaptureStatusEvent();
      emitCaptureWarning(forcedError, message);
      return;
    }
    const obsVersion = process.env.FAKE_GEGENSCHLAG_OBS_VERSION || '33.0.3';
    const wsVersion = process.env.FAKE_GEGENSCHLAG_OBSWS_VERSION || '5.7.6';
    const versionWarnings = [];
    if (obsVersion !== '33.0.3') {
      versionWarnings.push({
        code: 'OBS_VERSION_UNEXPECTED',
        message: `OBS Studio version ${obsVersion} observed; tested/pinned target is 33.0.3 (obs-websocket 5.7.6)`
      });
    } else if (wsVersion !== '5.7.6') {
      versionWarnings.push({
        code: 'OBS_WEBSOCKET_VERSION_UNEXPECTED',
        message: `obs-websocket version ${wsVersion} observed; OBS 33.0.3 bundles 5.7.6`
      });
    }
    captureStatus.state = 'running';
    captureStatus.running = true;
    captureStatus.connected = true;
    captureStatus.obsRunning = true;
    captureStatus.obsVersion = obsVersion;
    captureStatus.obsWebSocketVersion = wsVersion;
    captureStatus.sourceKind = captureConfig.sourceKind || 'xshm_input_v2';
    captureStatus.displaySelected = `Display ${captureConfig.displayIndex + 1}`;
    captureStatus.guard = guard;
    captureStatus.sessionId = hasSession ? SESSION_ID : null;
    captureStatus.lastError = null;
    captureStatus.warnings = versionWarnings;
    ok(id, captureStatusView());
    emitCaptureStatusEvent();
    for (const warning of versionWarnings) emitCaptureWarning(warning.code, warning.message);
    startCaptureTimerIfRequested();
    return;
  }
  if (method === 'capture.stop') {
    stopCaptureTimer();
    if (captureStatus.running || captureStatus.connected || captureStatus.state === 'running' || captureStatus.state === 'starting') {
      captureStatus.state = 'stopping';
      captureStatus.running = false;
    }
    captureStatus.connected = false;
    captureStatus.obsRunning = false;
    captureStatus.state = 'stopped';
    ok(id, captureStatusView());
    emitCaptureStatusEvent();
    return;
  }
  if (method === 'capture.screenshot') {
    if (!captureStatus.running || !captureStatus.connected) {
      fail(id, 'CAPTURE_NOT_RUNNING', 'OBS capture is not running');
      return;
    }
    if (!hasSession) {
      fail(id, 'NO_ACTIVE_SESSION', 'no active GSI session; wait for a GSI payload first');
      return;
    }
    const forcedError = process.env.FAKE_GEGENSCHLAG_CAPTURE_SCREENSHOT_ERROR;
    if (forcedError) {
      const message = `simulated screenshot failure: ${forcedError}`;
      captureStatus.lastError = message;
      captureStatus.warnings = [{ code: forcedError, message }];
      fail(id, forcedError, message);
      emitCaptureStatusEvent();
      emitCaptureWarning(forcedError, message);
      return;
    }
    const frame = storeCapturedFrame(captureFrameRecord('manual'));
    ok(id, clone(frame));
    emitEvent('capture.frame', clone(frame), ++eventSeq);
    return;
  }
  if (method === 'capture.frames') {
    const resolved = captureSessionIdFromParams(params || {});
    if (resolved.error) {
      fail(id, resolved.error.code, resolved.error.message);
      return;
    }
    if (!resolved.sessionId) {
      fail(id, 'NO_ACTIVE_SESSION', 'no active GSI session; wait for a GSI payload first');
      return;
    }
    const frames = clone(captureFramesBySession[resolved.sessionId] || []);
    ok(id, { sessionId: resolved.sessionId, count: frames.length, frames });
    return;
  }
  if (method === 'capture.frame.get') {
    if (params?.frameId === undefined || params?.frameId === null || params?.frameId === '') {
      fail(id, 'INVALID_REQUEST', 'frameId is required');
      return;
    }
    const frameId = typeof params.frameId === 'number' ? params.frameId : Number(String(params.frameId).trim());
    if (!Number.isInteger(frameId) || frameId < 0) {
      fail(id, 'INVALID_REQUEST', 'frameId must be a non-negative integer');
      return;
    }
    if (params.includeImage !== undefined && params.includeImage !== null && typeof params.includeImage !== 'boolean') {
      fail(id, 'INVALID_REQUEST', 'includeImage must be a boolean');
      return;
    }
    const resolved = captureSessionIdFromParams(params);
    if (resolved.error) {
      fail(id, resolved.error.code, resolved.error.message);
      return;
    }
    if (!resolved.sessionId) {
      fail(id, 'NO_ACTIVE_SESSION', 'no active GSI session; wait for a GSI payload first');
      return;
    }
    const frame = (captureFramesBySession[resolved.sessionId] || []).find(item => item.frameId === frameId);
    if (!frame) {
      fail(id, 'FRAME_NOT_FOUND', `capture frame ${frameId} not found in session ${resolved.sessionId}`);
      return;
    }
    const result = clone(frame);
    if (params.includeImage === true) {
      const b64 = captureSampleImage
        ? captureSampleImage.toString('base64')
        : 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
      result.imageData = `data:image/jpeg;base64,${b64}`;
    }
    ok(id, result);
    return;
  }
  if (method === 'vision.status') {
    ok(id, { available: false, provider: 'stub', capabilities: [] });
    return;
  }
  if (method === 'shutdown') {
    ok(id, { shuttingDown: true });
    setTimeout(() => process.exit(0), 5);
    return;
  }
  fail(id, 'UNKNOWN_METHOD', `Unknown method: ${method}`);
}
