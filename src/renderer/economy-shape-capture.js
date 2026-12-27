/* global module, globalThis */
'use strict';
// OBS display-capture shaping helpers shared by the Economy page and compact pop-out.
// Pure data normalization/formatting only; no IPC, filesystem or DOM access.
const EconomyShapeCapture = (() => {
  const DISPLAY_CAPTURE_KINDS = [
    'monitor_capture',
    'xshm_input_v2',
    'xshm_input',
    'display_capture',
    'screen_capture',
    'pipewire-screen-capture-source'
  ];
  const IMAGE_FORMATS = ['jpg', 'png', 'jpeg', 'bmp'];
  const DEFAULT_FORM = Object.freeze({
    launchMode: 'managed',
    obsExecutable: '',
    obsWebSocketPort: '4460',
    sourceKind: '',
    displayIndex: '0',
    intervalMs: '1000',
    imageFormat: 'jpg',
    imageWidth: '1280',
    imageCompressionQuality: '80',
    maxFrames: '300',
    skewToleranceMs: '250',
    captureOnTransitions: true,
    requireCleanGame: true
  });

  const ERROR_MESSAGES = {
    CAPTURE_UNSUPPORTED: 'OBS capture is not supported by this sidecar build (obs-capture feature missing).',
    CAPTURE_CONFIG_INVALID: 'Capture configuration is invalid.',
    CAPTURE_ALREADY_RUNNING: 'Stop OBS capture before changing its configuration.',
    CAPTURE_HLAE_DETECTED: 'HLAE was detected; close HLAE and start CS2 cleanly before using OBS display capture.',
    CAPTURE_OBS_NOT_FOUND: 'OBS executable not found. Install OBS or set the OBS executable path in capture settings.',
    CAPTURE_OBS_CONFIG_FAILED: 'Could not prepare the isolated OBS config directory. Use a writable portable OBS folder.',
    CAPTURE_OBS_LAUNCH_FAILED:
      'OBS could not be launched. Check the OBS executable path and close other OBS instances.',
    CAPTURE_OBS_CONNECT_FAILED: 'Could not connect to the OBS WebSocket server.',
    CAPTURE_OBS_AUTH_FAILED: 'OBS WebSocket authentication failed. Reconfigure the sidecar capture password or launch mode.',
    CAPTURE_OBS_PROTOCOL_ERROR: 'OBS WebSocket protocol error or timeout.',
    CAPTURE_OBS_REQUEST_FAILED: 'OBS rejected a WebSocket request.',
    CAPTURE_UNSAFE_SOURCE: 'OBS uses a non-display capture source (Game/Window Capture). Only display capture is allowed.',
    CAPTURE_DISPLAY_NOT_FOUND: 'The configured display index was not found in OBS.',
    CAPTURE_FORMAT_UNSUPPORTED: 'The configured image format is not supported by OBS.',
    CAPTURE_SOURCE_KIND_UNSUPPORTED: 'The configured display-capture source kind is not available in this OBS build.',
    CAPTURE_PLATFORM_UNSUPPORTED: 'Managed OBS launch is not supported on this platform; use existing OBS WebSocket mode.',
    CAPTURE_NOT_RUNNING: 'OBS capture is not running.',
    NO_ACTIVE_SESSION: 'No active GSI session yet; start CS2 with GSI configured first.',
    CAPTURE_SCREENSHOT_FAILED: 'OBS screenshot request failed.',
    CAPTURE_IMAGE_INVALID: 'OBS returned an invalid screenshot image.',
    CAPTURE_STORE_FAILED: 'Could not store the captured frame.',
    FRAME_NOT_FOUND: 'The selected frame was not found in the session manifest.',
    FRAME_FILE_MISSING: 'The selected frame file is missing.',
    CAPTURE_IO_FAILED: 'Capture storage I/O failed.',
    CAPTURE_BLOCKED_RECORDING: 'Recording is active; stop the recording before starting OBS capture.',
    CAPTURE_BLOCKED_OWNERSHIP: 'CS2 is busy with another HLAE/recording task; wait until it is idle before starting OBS capture.',
    OBS_VERSION_UNEXPECTED: 'OBS version differs from the pinned target (33.0.3).',
    OBS_WEBSOCKET_VERSION_UNEXPECTED: 'obs-websocket version differs from the pinned target (5.7.6).',
    CAPTURE_MANIFEST_RECOVERED: 'A corrupt capture manifest was quarantined and reset.',
    CAPTURE_MANIFEST_INVALID: 'The capture manifest was invalid; frames are unavailable for this session.',
    REQUEST_TIMEOUT: 'The sidecar request timed out.'
  };

  const STATE_LABELS = {
    idle: 'Idle',
    starting: 'Starting…',
    running: 'Running',
    stopping: 'Stopping…',
    stopped: 'Stopped',
    error: 'Error',
    blocked: 'Blocked',
    unknown: 'Unknown'
  };

  function clean(value, max = 200) {
    if (typeof value !== 'string') return '';
    return value.trim().slice(0, max);
  }

  function pickNumber(...values) {
    for (const value of values) {
      if (value === null || value === undefined || value === '') continue;
      const n = typeof value === 'number' ? value : Number(value);
      if (Number.isFinite(n)) return n;
    }
    return null;
  }

  function pickBool(...values) {
    for (const value of values) {
      if (typeof value === 'boolean') return value;
    }
    return null;
  }

  function normalizeWarning(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const code = clean(raw.code, 80) || null;
    const message = clean(raw.message, 500);
    if (!code && !message) return null;
    return { code, message, text: code && ERROR_MESSAGES[code] ? ERROR_MESSAGES[code] : message || code };
  }

  function normalizeWarningList(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    const seen = new Set();
    for (const item of raw) {
      const warning = normalizeWarning(item);
      if (!warning) continue;
      const key = `${warning.code || ''}|${warning.message || ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(warning);
    }
    return out;
  }

  function normalizeGuard(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    return {
      cleanGame: pickBool(src.cleanGame),
      hlaeDetected: pickBool(src.hlaeDetected),
      requireCleanGame: pickBool(src.requireCleanGame),
      checkedAtMs: pickNumber(src.checkedAtMs),
      method: clean(src.method, 60) || 'unknown',
      bestEffort: src.bestEffort !== false,
      detected: Array.isArray(src.detected)
        ? src.detected.slice(0, 20).map(item => ({
            kind: clean(item?.kind, 30),
            pid: pickNumber(item?.pid),
            processName: clean(item?.processName, 120),
            detail: clean(item?.detail, 200)
          }))
        : [],
      warnings: normalizeWarningList(src.warnings),
      limitations: Array.isArray(src.limitations)
        ? src.limitations.map(item => clean(item, 300)).filter(Boolean).slice(0, 12)
        : []
    };
  }

  function normalizeCorrelation(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const deltaMs = pickNumber(src.deltaMs);
    const absDeltaMs = pickNumber(src.absDeltaMs, deltaMs === null ? null : Math.abs(deltaMs));
    const skewToleranceMs = pickNumber(src.skewToleranceMs);
    const matchQualityRaw = clean(src.matchQuality, 40) || 'no_payload';
    const matchQuality = ['within_tolerance', 'outside_tolerance', 'no_payload'].includes(matchQualityRaw)
      ? matchQualityRaw
      : 'no_payload';
    return {
      sessionId: clean(src.sessionId, 128) || null,
      payloadSeq: pickNumber(src.payloadSeq),
      payloadReceivedAtMs: pickNumber(src.payloadReceivedAtMs),
      deltaMs,
      absDeltaMs,
      skewToleranceMs,
      withinTolerance: src.withinTolerance === true && matchQuality === 'within_tolerance',
      matchQuality,
      round: pickNumber(src.round),
      roundPhase: clean(src.roundPhase, 30) || null,
      map: clean(src.map, 60) || null,
      mapPhase: clean(src.mapPhase, 30) || null,
      assumptions: Array.isArray(src.assumptions)
        ? src.assumptions.map(item => clean(item, 300)).filter(Boolean).slice(0, 12)
        : []
    };
  }

  function isSafeImageDataUri(value) {
    if (typeof value !== 'string') return false;
    if (value.length > 8 * 1024 * 1024) return false;
    return /^data:image\/(?:png|jpe?g|bmp|webp);base64,[A-Za-z0-9+/=\s]+$/.test(value);
  }

  function shapeCaptureFrame(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const src = raw;
    const frameId = pickNumber(src.frameId);
    if (frameId === null) return null;
    const imageRaw = typeof src.imageData === 'string' && isSafeImageDataUri(src.imageData) ? src.imageData : null;
    return {
      frameId,
      sessionId: clean(src.sessionId, 128) || '',
      capturedAtMs: pickNumber(src.capturedAtMs),
      requestedAtMs: pickNumber(src.requestedAtMs),
      responseAtMs: pickNumber(src.responseAtMs),
      requestLatencyMs: pickNumber(src.requestLatencyMs),
      trigger: clean(src.trigger, 30) || 'unknown',
      sourceName: clean(src.sourceName, 100),
      sourceKind: clean(src.sourceKind, 60),
      displayIndex: pickNumber(src.displayIndex),
      roi:
        src.roi && typeof src.roi === 'object'
          ? {
              x: pickNumber(src.roi.x) ?? 0,
              y: pickNumber(src.roi.y) ?? 0,
              width: pickNumber(src.roi.width) ?? 0,
              height: pickNumber(src.roi.height) ?? 0
            }
          : null,
      width: pickNumber(src.width),
      height: pickNumber(src.height),
      format: clean(src.format, 16),
      quality: pickNumber(src.quality),
      filePath: clean(src.filePath, 300),
      bytes: pickNumber(src.bytes),
      correlation: normalizeCorrelation(src.correlation),
      imageData: imageRaw,
      hasImage: !!imageRaw
    };
  }

  function shapeCaptureFrames(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const frames = Array.isArray(src.frames)
      ? src.frames
          .slice(0, 5000)
          .map(shapeCaptureFrame)
          .filter(Boolean)
      : [];
    return {
      sessionId: clean(src.sessionId, 128) || '',
      count: pickNumber(src.count) ?? frames.length,
      frames
    };
  }

  function shapeCaptureStatus(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const src = raw;
    const state = clean(src.state, 30) || 'unknown';
    const warnings = normalizeWarningList(src.warnings);
    const warningCodes = new Set(warnings.map(item => item.code).filter(Boolean));
    return {
      provider: clean(src.provider, 60) || 'obs-websocket-v5',
      state,
      running: src.running === true,
      connected: src.connected === true,
      launchMode: clean(src.launchMode, 20) || 'managed',
      captureMethod: clean(src.captureMethod, 60) || 'obs-display-capture',
      safety: {
        displayCaptureOnly: src.safety?.displayCaptureOnly !== false,
        gameInjection: src.safety?.gameInjection === true,
        hlaeIntegration: src.safety?.hlaeIntegration === true,
        hlaeGuardBestEffort: src.safety?.hlaeGuardBestEffort !== false
      },
      obsExecutable: clean(src.obsExecutable, 500) || null,
      obsRunning: src.obsRunning === true,
      obsVersion: clean(src.obsVersion, 40) || null,
      obsWebSocketVersion: clean(src.obsWebSocketVersion, 40) || null,
      obsWebSocketEndpoint: clean(src.obsWebSocketEndpoint, 120),
      profileName: clean(src.profileName, 64),
      collectionName: clean(src.collectionName, 64),
      sceneName: clean(src.sceneName, 64),
      sourceName: clean(src.sourceName, 64),
      sourceKind: clean(src.sourceKind, 60),
      displayIndex: pickNumber(src.displayIndex) ?? 0,
      displaySelected: clean(src.displaySelected, 120) || null,
      intervalMs: pickNumber(src.intervalMs),
      imageFormat: clean(src.imageFormat, 16) || 'jpg',
      imageWidth: pickNumber(src.imageWidth),
      imageCompressionQuality: pickNumber(src.imageCompressionQuality),
      maxFrames: pickNumber(src.maxFrames),
      skewToleranceMs: pickNumber(src.skewToleranceMs),
      captureOnTransitions: src.captureOnTransitions !== false,
      requireCleanGame: src.requireCleanGame !== false,
      guard: normalizeGuard(src.guard),
      sessionId: clean(src.sessionId, 128) || null,
      framesCaptured: pickNumber(src.framesCaptured) ?? 0,
      framesEvicted: pickNumber(src.framesEvicted) ?? 0,
      framesSkipped: pickNumber(src.framesSkipped) ?? 0,
      lastFrame: shapeCaptureFrame(src.lastFrame),
      lastError: clean(src.lastError, 500) || null,
      warnings,
      obsVersionUnexpected: warningCodes.has('OBS_VERSION_UNEXPECTED'),
      obsWebSocketVersionUnexpected: warningCodes.has('OBS_WEBSOCKET_VERSION_UNEXPECTED'),
      changed: src.changed === true
    };
  }

  function shapeCapturePreflight(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const src = raw;
    const configSrc = src.config && typeof src.config === 'object' && !Array.isArray(src.config) ? src.config : {};
    return {
      cleanGame: pickBool(src.cleanGame),
      hlaeDetected: pickBool(src.hlaeDetected),
      requireCleanGame: pickBool(src.requireCleanGame),
      checkedAtMs: pickNumber(src.checkedAtMs),
      method: clean(src.method, 60) || 'unknown',
      bestEffort: src.bestEffort !== false,
      detected: Array.isArray(src.detected)
        ? src.detected.slice(0, 20).map(item => ({
            kind: clean(item?.kind, 30),
            pid: pickNumber(item?.pid),
            processName: clean(item?.processName, 120),
            detail: clean(item?.detail, 200)
          }))
        : [],
      warnings: normalizeWarningList(src.warnings),
      limitations: Array.isArray(src.limitations)
        ? src.limitations.map(item => clean(item, 300)).filter(Boolean).slice(0, 12)
        : [],
      launchMode: clean(src.launchMode, 20) || clean(configSrc.launchMode, 20) || 'managed',
      obsExecutable: clean(src.obsExecutable, 500) || null,
      obsConfigRoot: clean(src.obsConfigRoot, 500) || null,
      launchPlanError: clean(src.launchPlanError, 500) || null,
      webSocketEndpoint: clean(src.webSocketEndpoint, 120) || null,
      config: {
        launchMode: clean(configSrc.launchMode, 20) || 'managed',
        obsWebSocketPort: pickNumber(configSrc.obsWebSocketPort),
        passwordConfigured:
          typeof configSrc.passwordConfigured === 'boolean'
            ? configSrc.passwordConfigured
            : typeof configSrc.webSocketPasswordConfigured === 'boolean'
              ? configSrc.webSocketPasswordConfigured
              : null,
        intervalMs: pickNumber(configSrc.intervalMs),
        imageFormat: clean(configSrc.imageFormat, 16) || null,
        maxFrames: pickNumber(configSrc.maxFrames),
        skewToleranceMs: pickNumber(configSrc.skewToleranceMs),
        requireCleanGame: pickBool(configSrc.requireCleanGame)
      }
    };
  }

  function emptyCaptureForm() {
    return { ...DEFAULT_FORM };
  }

  function captureFormFromStatus(status, preflight = null) {
    const form = emptyCaptureForm();
    const st = status && typeof status === 'object' ? status : {};
    const pfConfig = preflight?.config || null;
    if (st.launchMode) form.launchMode = st.launchMode === 'existing' ? 'existing' : 'managed';
    else if (pfConfig?.launchMode) form.launchMode = pfConfig.launchMode === 'existing' ? 'existing' : 'managed';
    if (typeof st.obsExecutable === 'string') form.obsExecutable = st.obsExecutable;
    else if (typeof preflight?.obsExecutable === 'string') form.obsExecutable = preflight.obsExecutable;
    else if (typeof pfConfig?.obsExecutable === 'string') form.obsExecutable = pfConfig.obsExecutable;
    if (pfConfig?.obsWebSocketPort !== null && pfConfig?.obsWebSocketPort !== undefined) {
      form.obsWebSocketPort = String(pfConfig.obsWebSocketPort);
    }
    if (typeof st.sourceKind === 'string' && DISPLAY_CAPTURE_KINDS.includes(st.sourceKind)) {
      form.sourceKind = st.sourceKind;
    }
    if (st.displayIndex !== null && st.displayIndex !== undefined) form.displayIndex = String(st.displayIndex);
    if (st.intervalMs !== null && st.intervalMs !== undefined) form.intervalMs = String(st.intervalMs);
    if (st.imageFormat) form.imageFormat = IMAGE_FORMATS.includes(String(st.imageFormat).toLowerCase()) ? String(st.imageFormat).toLowerCase() : 'jpg';
    if (st.imageWidth !== null && st.imageWidth !== undefined) form.imageWidth = String(st.imageWidth);
    else if (pfConfig?.imageWidth !== null && pfConfig?.imageWidth !== undefined) form.imageWidth = String(pfConfig.imageWidth);
    if (st.imageCompressionQuality !== null && st.imageCompressionQuality !== undefined) {
      form.imageCompressionQuality = String(st.imageCompressionQuality);
    }
    if (st.maxFrames !== null && st.maxFrames !== undefined) form.maxFrames = String(st.maxFrames);
    if (st.skewToleranceMs !== null && st.skewToleranceMs !== undefined) form.skewToleranceMs = String(st.skewToleranceMs);
    if (typeof st.captureOnTransitions === 'boolean') form.captureOnTransitions = st.captureOnTransitions;
    if (typeof st.requireCleanGame === 'boolean') form.requireCleanGame = st.requireCleanGame;
    return form;
  }

  function formInt(value, label, min, max, errors) {
    const text = typeof value === 'number' ? String(value) : String(value ?? '').trim();
    if (!/^-?\d+$/.test(text)) {
      errors.push(`${label} must be an integer.`);
      return null;
    }
    const n = Number(text);
    if (n < min || n > max) {
      errors.push(`${label} must be between ${min} and ${max}.`);
      return null;
    }
    return n;
  }

  function captureFormToInput(form) {
    const src = form && typeof form === 'object' ? form : {};
    const errors = [];
    const input = {};
    input.launchMode = src.launchMode === 'existing' ? 'existing' : 'managed';
    input.obsExecutable = typeof src.obsExecutable === 'string' ? src.obsExecutable.trim() : '';
    const port = formInt(src.obsWebSocketPort, 'OBS WebSocket port', 1, 65535, errors);
    if (port !== null) input.obsWebSocketPort = port;
    if (typeof src.sourceKind === 'string' && src.sourceKind.trim()) {
      const kind = src.sourceKind.trim();
      if (!DISPLAY_CAPTURE_KINDS.includes(kind)) errors.push('Source kind must be an allowed display-capture kind.');
      else input.sourceKind = kind;
    } else input.sourceKind = '';
    const displayIndex = formInt(src.displayIndex, 'Display index', 0, 15, errors);
    if (displayIndex !== null) input.displayIndex = displayIndex;
    const intervalMs = formInt(src.intervalMs, 'Interval (ms)', 250, 60000, errors);
    if (intervalMs !== null) input.intervalMs = intervalMs;
    const format = String(src.imageFormat || 'jpg').toLowerCase();
    if (!IMAGE_FORMATS.includes(format)) errors.push('Image format must be jpg, png, jpeg or bmp.');
    else input.imageFormat = format;
    const imageWidth = formInt(src.imageWidth, 'Image width', 0, 4096, errors);
    if (imageWidth !== null) {
      if (imageWidth !== 0 && imageWidth < 8) errors.push('Image width must be 8–4096 px or 0 for full resolution.');
      else input.imageWidth = imageWidth;
    }
    const quality = formInt(src.imageCompressionQuality, 'Image quality', -1, 100, errors);
    if (quality !== null) input.imageCompressionQuality = quality;
    const maxFrames = formInt(src.maxFrames, 'Max frames', 1, 10000, errors);
    if (maxFrames !== null) input.maxFrames = maxFrames;
    const skew = formInt(src.skewToleranceMs, 'Skew tolerance (ms)', 0, 60000, errors);
    if (skew !== null) input.skewToleranceMs = skew;
    input.captureOnTransitions = src.captureOnTransitions !== false;
    input.requireCleanGame = src.requireCleanGame !== false;
    if (errors.length) return { ok: false, errors, message: errors[0] };
    return { ok: true, input, errors: [] };
  }

  function captureErrorMessage(error) {
    if (error && typeof error === 'object') {
      const code = typeof error.code === 'string' ? error.code : '';
      if (code && ERROR_MESSAGES[code]) return ERROR_MESSAGES[code];
      const message = typeof error.message === 'string' ? error.message : String(error);
      return message || 'Capture request failed.';
    }
    if (typeof error === 'string' && ERROR_MESSAGES[error]) return ERROR_MESSAGES[error];
    return typeof error === 'string' && error ? error : 'Capture request failed.';
  }

  function captureStateLabel(state) {
    return STATE_LABELS[state] || STATE_LABELS.unknown;
  }

  function captureLaunchModeLabel(mode) {
    return mode === 'existing' ? 'Existing OBS WebSocket server' : 'Managed (sidecar launches isolated OBS)';
  }

  function captureTriggerLabel(trigger) {
    if (trigger === 'timed') return 'Timed';
    if (trigger === 'manual') return 'Manual';
    if (trigger === 'transition') return 'Transition';
    return clean(trigger, 30) || 'Unknown';
  }

  return {
    DISPLAY_CAPTURE_KINDS,
    IMAGE_FORMATS,
    ERROR_MESSAGES,
    STATE_LABELS,
    normalizeWarning,
    normalizeWarningList,
    normalizeGuard,
    normalizeCorrelation,
    shapeCaptureStatus,
    shapeCapturePreflight,
    shapeCaptureFrame,
    shapeCaptureFrames,
    emptyCaptureForm,
    captureFormFromStatus,
    captureFormToInput,
    captureErrorMessage,
    captureStateLabel,
    captureLaunchModeLabel,
    captureTriggerLabel,
    isSafeImageDataUri
  };
})();

if (typeof globalThis !== 'undefined') globalThis.EconomyShapeCapture = EconomyShapeCapture;
if (typeof module !== 'undefined' && module.exports) module.exports = EconomyShapeCapture;
