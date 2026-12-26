// OBS display-capture client helpers for the Gegenschlag sidecar (protocol additive slice 3).
// Pure validation/normalization/sanitization used by the Electron main-process service and IPC
// registrars: whitelists capture.configure input, gates on the `obs-capture` feature, keeps
// write-only passwords out of results/logs and maps ownership conflicts to stable codes.
const CAPTURE_FEATURE = 'obs-capture';
const CAPTURE_METHODS = Object.freeze([
  'capture.status',
  'capture.preflight',
  'capture.configure',
  'capture.start',
  'capture.stop',
  'capture.screenshot',
  'capture.frames',
  'capture.frame.get'
]);
const CAPTURE_EVENTS = Object.freeze(['capture.status', 'capture.frame']);
const DISPLAY_CAPTURE_KINDS = Object.freeze([
  'monitor_capture',
  'xshm_input_v2',
  'xshm_input',
  'display_capture',
  'screen_capture',
  'pipewire-screen-capture-source'
]);
const IMAGE_FORMATS = Object.freeze(['jpg', 'png', 'jpeg', 'bmp']);
const OBS_NAME = /^[A-Za-z0-9 _-]{1,64}$/;
const SAFE_FIELDS = Object.freeze({
  launchMode: ['managed', 'existing']
});

function captureError(code, message, details) {
  const error = new Error(message);
  error.code = code;
  if (details !== undefined) error.details = details;
  return error;
}

function invalidConfig(message) {
  return captureError('CAPTURE_CONFIG_INVALID', message);
}

function invalidRequest(message) {
  return captureError('INVALID_REQUEST', message);
}

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function requireObject(raw, label) {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw invalidRequest(`${label} must be an object`);
  return raw;
}

function parseIntValue(value, label, { min, max, allowNegative = false } = {}) {
  let n;
  if (typeof value === 'number') n = value;
  else if (typeof value === 'string' && value.trim() !== '') n = Number(value.trim());
  else throw invalidConfig(`${label} must be an integer`);
  if (!Number.isInteger(n)) throw invalidConfig(`${label} must be an integer`);
  if (allowNegative) {
    if (n < min || n > max) throw invalidConfig(`${label} must be ${min}..=${max}`);
  } else if (n < min || n > max) {
    throw invalidConfig(`${label} must be ${min}..=${max}`);
  }
  return n;
}

function parseBool(value, label) {
  if (typeof value !== 'boolean') throw invalidConfig(`${label} must be true or false`);
  return value;
}

function parseName(value, field) {
  if (typeof value !== 'string') throw invalidConfig(`${field} must be a string`);
  if (!OBS_NAME.test(value) || value.includes('..')) {
    throw invalidConfig(`${field} must be 1..=64 chars of [A-Za-z0-9 _-] and must not contain '..'`);
  }
  return value;
}

function parseString(value, label, maxLength, { allowEmpty = false } = {}) {
  if (typeof value !== 'string') throw invalidConfig(`${label} must be a string`);
  if (value.includes('\0')) throw invalidConfig(`${label} contains unsupported control characters`);
  const text = value.trim();
  if (!allowEmpty && !text) throw invalidConfig(`${label} must not be empty`);
  if (text.length > maxLength) throw invalidConfig(`${label} is too long (max ${maxLength} characters)`);
  return text;
}

function normalizeCaptureConfigureInput(raw) {
  const src = requireObject(raw, 'capture configuration');
  const out = {};
  if (hasOwn(src, 'launchMode')) {
    if (src.launchMode === undefined || src.launchMode === null) {
      // omitted
    } else if (typeof src.launchMode !== 'string' || !SAFE_FIELDS.launchMode.includes(src.launchMode)) {
      throw invalidConfig('launchMode must be managed or existing');
    } else out.launchMode = src.launchMode;
  }
  if (hasOwn(src, 'obsExecutable')) {
    if (src.obsExecutable === undefined || src.obsExecutable === null) {
      // omitted
    } else if (typeof src.obsExecutable !== 'string') {
      throw invalidConfig('obsExecutable must be a string');
    } else if (src.obsExecutable.includes('\0')) {
      throw invalidConfig('obsExecutable contains unsupported control characters');
    } else {
      const trimmed = src.obsExecutable.trim();
      if (trimmed.length > 4096) throw invalidConfig('obsExecutable is too long (max 4096 characters)');
      out.obsExecutable = trimmed;
    }
  }
  if (hasOwn(src, 'obsWebSocketPort') && src.obsWebSocketPort !== undefined && src.obsWebSocketPort !== null) {
    out.obsWebSocketPort = parseIntValue(src.obsWebSocketPort, 'obsWebSocketPort', { min: 1, max: 65535 });
  }
  if (hasOwn(src, 'webSocketPassword') && src.webSocketPassword !== undefined && src.webSocketPassword !== null) {
    if (typeof src.webSocketPassword !== 'string') throw invalidConfig('webSocketPassword must be a string');
    if (src.webSocketPassword.length < 1 || src.webSocketPassword.length > 256) {
      throw invalidConfig('webSocketPassword must be 1..=256 characters');
    }
    out.webSocketPassword = src.webSocketPassword;
  }
  for (const field of ['profileName', 'collectionName', 'sceneName', 'sourceName']) {
    if (hasOwn(src, field) && src[field] !== undefined && src[field] !== null) {
      out[field] = parseName(src[field], field);
    }
  }
  if (hasOwn(src, 'sourceKind') && src.sourceKind !== undefined && src.sourceKind !== null) {
    if (typeof src.sourceKind !== 'string') throw invalidConfig('sourceKind must be a string');
    const kind = src.sourceKind.trim();
    if (!kind) out.sourceKind = '';
    else if (!DISPLAY_CAPTURE_KINDS.includes(kind)) {
      throw invalidConfig(
        `sourceKind '${kind}' is not an allowed display capture kind; allowed: ${DISPLAY_CAPTURE_KINDS.join(', ')}`
      );
    } else out.sourceKind = kind;
  }
  if (hasOwn(src, 'displayIndex') && src.displayIndex !== undefined && src.displayIndex !== null) {
    out.displayIndex = parseIntValue(src.displayIndex, 'displayIndex', { min: 0, max: 15 });
  }
  if (hasOwn(src, 'intervalMs') && src.intervalMs !== undefined && src.intervalMs !== null) {
    out.intervalMs = parseIntValue(src.intervalMs, 'intervalMs', { min: 250, max: 60000 });
  }
  if (hasOwn(src, 'captureOnTransitions') && src.captureOnTransitions !== undefined && src.captureOnTransitions !== null) {
    out.captureOnTransitions = parseBool(src.captureOnTransitions, 'captureOnTransitions');
  }
  if (hasOwn(src, 'imageFormat') && src.imageFormat !== undefined && src.imageFormat !== null) {
    if (typeof src.imageFormat !== 'string') throw invalidConfig('imageFormat must be a string');
    const format = src.imageFormat.trim().toLowerCase();
    if (!IMAGE_FORMATS.includes(format)) {
      throw invalidConfig(`imageFormat must be one of ${IMAGE_FORMATS.join(', ')}`);
    }
    out.imageFormat = format;
  }
  if (hasOwn(src, 'imageWidth') && src.imageWidth !== undefined && src.imageWidth !== null) {
    const width = parseIntValue(src.imageWidth, 'imageWidth', { min: 0, max: 4096 });
    if (width !== 0 && width < 8) {
      throw invalidConfig('imageWidth must be 8..=4096 or 0/null for full resolution');
    }
    out.imageWidth = width;
  }
  if (hasOwn(src, 'imageCompressionQuality') && src.imageCompressionQuality !== undefined && src.imageCompressionQuality !== null) {
    out.imageCompressionQuality = parseIntValue(src.imageCompressionQuality, 'imageCompressionQuality', {
      min: -1,
      max: 100
    });
  }
  if (hasOwn(src, 'maxFrames') && src.maxFrames !== undefined && src.maxFrames !== null) {
    out.maxFrames = parseIntValue(src.maxFrames, 'maxFrames', { min: 1, max: 10000 });
  }
  if (hasOwn(src, 'skewToleranceMs') && src.skewToleranceMs !== undefined && src.skewToleranceMs !== null) {
    out.skewToleranceMs = parseIntValue(src.skewToleranceMs, 'skewToleranceMs', { min: 0, max: 60000 });
  }
  if (hasOwn(src, 'requireCleanGame') && src.requireCleanGame !== undefined && src.requireCleanGame !== null) {
    out.requireCleanGame = parseBool(src.requireCleanGame, 'requireCleanGame');
  }
  if (hasOwn(src, 'requestTimeoutMs') && src.requestTimeoutMs !== undefined && src.requestTimeoutMs !== null) {
    out.requestTimeoutMs = parseIntValue(src.requestTimeoutMs, 'requestTimeoutMs', { min: 500, max: 60000 });
  }
  if (hasOwn(src, 'startTimeoutMs') && src.startTimeoutMs !== undefined && src.startTimeoutMs !== null) {
    out.startTimeoutMs = parseIntValue(src.startTimeoutMs, 'startTimeoutMs', { min: 1000, max: 120000 });
  }
  return out;
}

function normalizeCaptureSessionInput(raw) {
  const src = requireObject(raw, 'capture request');
  if (!hasOwn(src, 'sessionId') || src.sessionId === undefined || src.sessionId === null || src.sessionId === '') return {};
  if (typeof src.sessionId !== 'string') throw invalidRequest('sessionId must be a string');
  const sessionId = src.sessionId.trim();
  if (!sessionId) return {};
  if (sessionId.length > 128) throw invalidRequest('sessionId is too long (max 128 characters)');
  return { sessionId };
}

function normalizeCaptureFramesInput(raw) {
  return normalizeCaptureSessionInput(raw);
}

function normalizeCaptureFrameGetInput(raw) {
  const src = requireObject(raw, 'capture frame request');
  const base = normalizeCaptureSessionInput(src);
  if (!hasOwn(src, 'frameId') || src.frameId === undefined || src.frameId === null || src.frameId === '') {
    throw invalidRequest('frameId is required');
  }
  let frameId;
  if (typeof src.frameId === 'number') frameId = src.frameId;
  else if (typeof src.frameId === 'string' && /^\d+$/.test(src.frameId.trim())) frameId = Number(src.frameId.trim());
  else throw invalidRequest('frameId must be a non-negative integer');
  if (!Number.isInteger(frameId) || frameId < 0 || frameId > 4294967295) {
    throw invalidRequest('frameId must be a non-negative integer');
  }
  let includeImage = false;
  if (hasOwn(src, 'includeImage') && src.includeImage !== undefined && src.includeImage !== null) {
    if (typeof src.includeImage !== 'boolean') throw invalidRequest('includeImage must be a boolean');
    includeImage = src.includeImage;
  }
  return { ...base, frameId, includeImage };
}

function captureSupportedFromHello(hello) {
  return Array.isArray(hello?.features) && hello.features.includes(CAPTURE_FEATURE);
}

function captureGuardState({ recordingActive = false, cs2Owner = 'idle' } = {}) {
  const owner = typeof cs2Owner === 'string' && cs2Owner ? cs2Owner : 'idle';
  const recording = recordingActive === true || owner === 'recording';
  let reasonCode = null;
  let reason = null;
  if (recording) {
    reasonCode = 'CAPTURE_BLOCKED_RECORDING';
    reason = 'Recording is active; stop the recording before starting OBS capture.';
  } else if (owner !== 'idle') {
    reasonCode = 'CAPTURE_BLOCKED_OWNERSHIP';
    reason = `CS2 is busy with ${owner}; wait until it is idle before starting OBS capture.`;
  }
  return { recordingActive: recording, cs2Owner: owner, startBlocked: !!reasonCode, reasonCode, reason };
}

function redactSecrets(value) {
  return String(value ?? '')
    .replace(/("(?:[^"]*(?:token|password|secret)[^"]*)"\s*:\s*)"(?:[^"\\]|\\.)*"/gi, '$1"[redacted]"')
    .replace(/\b((?:auth[_-]?)?token|password|secret)\s*[=:]\s*[^\s,;]+/gi, '$1=[redacted]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [redacted]');
}

function sanitizeDeep(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return redactSecrets(value);
  if (typeof value !== 'object') return value;
  if (depth > 40) return null;
  if (Array.isArray(value)) return value.map(item => sanitizeDeep(item, depth + 1));
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (/token|secret|password|authorization|api_?key/i.test(key)) continue;
    out[key] = sanitizeDeep(item, depth + 1);
  }
  return out;
}

// Remove credential-like keys (including the write-only OBS password) while keeping the harmless
// `passwordConfigured` summary flag the engine exposes as `webSocketPasswordConfigured`.
function sanitizeCapturePreflight(raw) {
  const safe = sanitizeDeep(raw);
  if (!safe || typeof safe !== 'object' || Array.isArray(safe)) return safe;
  const configured = raw?.config && typeof raw.config === 'object' ? raw.config.webSocketPasswordConfigured : undefined;
  if (safe.config && typeof safe.config === 'object' && !Array.isArray(safe.config)) {
    if (typeof configured === 'boolean') safe.config.passwordConfigured = configured;
    delete safe.config.webSocketPasswordConfigured;
  }
  return safe;
}

function safeCaptureError(error) {
  const message = redactSecrets(error?.message || String(error));
  const safe = new Error(message);
  if (error?.code) safe.code = error.code;
  if (error?.method) safe.method = error.method;
  if (error?.remote !== undefined) safe.remote = error.remote;
  if (error?.details !== undefined) safe.details = sanitizeDeep(error.details);
  return safe;
}

module.exports = {
  CAPTURE_FEATURE,
  CAPTURE_METHODS,
  CAPTURE_EVENTS,
  DISPLAY_CAPTURE_KINDS,
  IMAGE_FORMATS,
  captureError,
  invalidConfig,
  normalizeCaptureConfigureInput,
  normalizeCaptureSessionInput,
  normalizeCaptureFramesInput,
  normalizeCaptureFrameGetInput,
  captureSupportedFromHello,
  captureGuardState,
  redactSecrets,
  sanitizeDeep,
  sanitizeCapturePreflight,
  safeCaptureError
};
