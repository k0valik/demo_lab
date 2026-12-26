// Client for the Gegenschlag live-economy sidecar (`gegenschlag-engine`).
// The sidecar speaks newline-delimited JSON over stdio: requests carry an `id`, responses echo it
// with `ok`/`result` or `ok:false`/`error`, and async events carry `event` + `params`.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { StringDecoder } = require('string_decoder');

const ENGINE_NAME = 'gegenschlag-engine';
const PROTOCOL_VERSION = 0;
const DEFAULT_MAX_LINE_LENGTH = 2 * 1024 * 1024;
const DEFAULT_REQUEST_TIMEOUT_MS = 15000;
const DEFAULT_HELLO_TIMEOUT_MS = 15000;
// Generic economy foundation methods may run multi-horizon forecasts/particle estimates or smoothing
// over many rounds; give them a five-minute budget instead of the default short request timeout.
const ECONOMY_REQUEST_TIMEOUT_MS = 5 * 60 * 1000;
const DEFAULT_REQUEST_TIMEOUTS = Object.freeze({
  hello: DEFAULT_HELLO_TIMEOUT_MS,
  'engine.status': 10000,
  'gsi.status': 10000,
  'gsi.configure': 15000,
  'gsi.uninstall': 10000,
  'economy.getState': 10000,
  'manual.get': 10000,
  'manual.set': 10000,
  'manual.clear': 10000,
  'session.list': 10000,
  'session.replay': 15000,
  'rules.get': 10000,
  'economy.estimate': ECONOMY_REQUEST_TIMEOUT_MS,
  'economy.forecast': ECONOMY_REQUEST_TIMEOUT_MS,
  'economy.observe': ECONOMY_REQUEST_TIMEOUT_MS,
  'economy.smooth': ECONOMY_REQUEST_TIMEOUT_MS,
  'economy.strategy': ECONOMY_REQUEST_TIMEOUT_MS,
  'vision.status': 5000,
  'capture.status': 10000,
  'capture.preflight': 20000,
  'capture.configure': 10000,
  'capture.start': 65000,
  'capture.stop': 20000,
  'capture.screenshot': 15000,
  'capture.frames': 10000,
  'capture.frame.get': 10000,
  shutdown: 5000
});

function engineName(platform = process.platform) {
  return platform === 'win32' ? `${ENGINE_NAME}.exe` : ENGINE_NAME;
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
  add(env?.DEMOLAB_GEGENSCHLAG_ENGINE, 'DEMOLAB_GEGENSCHLAG_ENGINE');
  if (env !== process.env) add(process.env.DEMOLAB_GEGENSCHLAG_ENGINE, 'DEMOLAB_GEGENSCHLAG_ENGINE');
  add(settings?.gegenschlagEnginePath, 'settings.gegenschlagEnginePath');
  add(resourcesPath && path.join(resourcesPath, 'gegenschlag-engine', name), 'packaged resources');
  add(path.join(repoRoot, 'build', 'gegenschlag-engine', name), 'dev build');
  add(path.join(repoRoot, 'tools', 'gegenschlag-engine', name), 'dev tools');
  add(path.join(repoRoot, '..', 'Gegenschlag', 'target', 'release', name), 'sibling repo release');
  add(path.join(repoRoot, '..', 'Gegenschlag', 'target', 'debug', name), 'sibling repo debug');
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
    error: `Gegenschlag engine (${name}) was not found. Checked: ${checkedText || '(no candidates)'}. Build/stage the sidecar or set DEMOLAB_GEGENSCHLAG_ENGINE / settings.gegenschlagEnginePath.`
  };
}

function resolveEnginePath(options = {}) {
  return resolveEnginePathInfo(options).path;
}

// Normalise a protocol error object into an Error while preserving code/details/method so the
// service and UI can show stable error codes without guessing from message text.
function normalizeProtocolError(raw, method = '') {
  const info = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const code = typeof info.code === 'string' && info.code.trim() ? info.code.trim() : null;
  const message =
    typeof info.message === 'string' && info.message.trim()
      ? info.message.trim()
      : typeof raw === 'string' && raw.trim()
        ? raw.trim()
        : code || `${method || 'request'} failed`;
  const error = new Error(message);
  if (code) error.code = code;
  if (method) error.method = method;
  if (info.details !== undefined) {
    try {
      error.details = JSON.parse(JSON.stringify(info.details));
    } catch {
      error.details = info.details;
    }
  }
  error.remote = true;
  return error;
}

class GegenschlagEngineClient {
  constructor(command, opts = {}) {
    if (!command) throw new Error('Gegenschlag engine command is required.');
    this.command = command;
    this.args = Array.isArray(opts.args) ? opts.args : [];
    this.log = typeof opts.log === 'function' ? opts.log : () => {};
    this.spawnImpl = opts.spawnImpl || spawn;
    this.nextId = 0;
    this.pending = new Map();
    this.listeners = new Set();
    this.exitListeners = new Set();
    if (typeof opts.onEvent === 'function') this.listeners.add(opts.onEvent);
    if (typeof opts.onExit === 'function') this.exitListeners.add(opts.onExit);
    this.clientVersion = opts.clientVersion ? String(opts.clientVersion) : '';
    this.stdoutBuffer = '';
    this.stdoutDecoder = new StringDecoder('utf8');
    this.discardingLine = false;
    this.maxLineLength =
      Number.isFinite(opts.maxLineLength) && opts.maxLineLength > 0 ? Number(opts.maxLineLength) : DEFAULT_MAX_LINE_LENGTH;
    this.stderrBuffer = '';
    this.exited = false;
    this.exitInfo = null;
    this.ending = false;
    this.abortedError = null;
    this.helloTimeoutMs =
      Number.isFinite(opts.helloTimeoutMs) && opts.helloTimeoutMs > 0 ? Number(opts.helloTimeoutMs) : DEFAULT_HELLO_TIMEOUT_MS;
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
      throw new Error('Gegenschlag engine process did not expose stdio pipes.');
    }
    this.child.stdout.on('data', chunk => this._onStdout(chunk));
    this.child.stdout.on('end', () => this._flushStdout());
    this.child.stderr.on('data', chunk => this._onStderr(chunk));
    this.child.stderr.on('end', () => this._flushStderr());
    this.child.stdin.on('error', error => this._log(`gegenschlag engine stdin error: ${error.message}`));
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

  onExit(listener) {
    if (typeof listener !== 'function') return () => {};
    this.exitListeners.add(listener);
    return () => this.exitListeners.delete(listener);
  }

  _onStdout(chunk) {
    this.stdoutBuffer += this.stdoutDecoder.write(chunk);
    let index;
    while ((index = this.stdoutBuffer.indexOf('\n')) >= 0) {
      let line = this.stdoutBuffer.slice(0, index);
      this.stdoutBuffer = this.stdoutBuffer.slice(index + 1);
      if (line.endsWith('\r')) line = line.slice(0, -1);
      if (this.discardingLine) {
        this.discardingLine = false;
        continue;
      }
      if (line.length > this.maxLineLength) {
        this._log(`gegenschlag engine: ignoring oversized stdout line (${line.length} chars)`);
        continue;
      }
      if (line.trim()) this._handleLine(line);
    }
    if (this.stdoutBuffer.length > this.maxLineLength) {
      this._log(`gegenschlag engine: dropping oversized stdout line (> ${this.maxLineLength} chars)`);
      this.stdoutBuffer = '';
      this.discardingLine = true;
    }
  }

  _flushStdout() {
    this.stdoutBuffer += this.stdoutDecoder.end();
    const line = this.stdoutBuffer.replace(/\r$/, '');
    this.stdoutBuffer = '';
    if (line && !this.discardingLine && line.trim() && line.length <= this.maxLineLength) this._handleLine(line);
    this.discardingLine = false;
  }

  _onStderr(chunk) {
    this.stderrBuffer += chunk.toString('utf8');
    if (this.stderrBuffer.length > this.maxLineLength * 2) {
      this.stderrBuffer = this.stderrBuffer.slice(-this.maxLineLength);
    }
    this._flushStderrLines();
  }

  _flushStderrLines() {
    let index;
    while ((index = this.stderrBuffer.indexOf('\n')) >= 0) {
      let line = this.stderrBuffer.slice(0, index);
      this.stderrBuffer = this.stderrBuffer.slice(index + 1);
      if (line.endsWith('\r')) line = line.slice(0, -1);
      if (line.trim()) this._log(line.slice(0, 1000));
    }
  }

  _flushStderr() {
    if (this.stderrBuffer.trim()) this._log(this.stderrBuffer.replace(/\r$/, '').slice(0, 1000));
    this.stderrBuffer = '';
  }

  _handleLine(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      this._log(`gegenschlag engine: ignoring malformed stdout line: ${line.slice(0, 200)}`);
      return;
    }
    if (!message || typeof message !== 'object' || Array.isArray(message)) {
      this._log(`gegenschlag engine: ignoring invalid stdout message: ${line.slice(0, 200)}`);
      return;
    }
    if (message.id !== undefined && message.id !== null) {
      const pending = this.pending.get(message.id);
      if (!pending) {
        this._log(`gegenschlag engine: ignoring response for unknown request id ${message.id}`);
        return;
      }
      this.pending.delete(message.id);
      if (pending.timer) clearTimeout(pending.timer);
      if (pending.cleanup) pending.cleanup();
      if (message.ok === true) {
        // Preserve an explicit JSON null result (e.g. economy.getState before any payload).
        pending.resolve(message.result !== undefined ? message.result : {});
      } else {
        pending.reject(normalizeProtocolError(message.error, pending.method));
      }
      return;
    }
    if (typeof message.event === 'string') {
      for (const listener of this.listeners) {
        try {
          listener(message);
        } catch (error) {
          this._log(`gegenschlag engine event listener error: ${error.message}`);
        }
      }
      return;
    }
    this._log(`gegenschlag engine: ignoring unknown stdout message: ${line.slice(0, 200)}`);
  }

  _finishExit(code, signal, error) {
    if (this.exited) return;
    this.exited = true;
    this._flushStderr();
    this.exitInfo = { code, signal, error: error || null };
    const reason = error
      ? error.message
      : `Gegenschlag engine exited${code !== null && code !== undefined ? ` with code ${code}` : signal ? ` (${signal})` : ''}`;
    for (const pending of this.pending.values()) {
      if (pending.timer) clearTimeout(pending.timer);
      if (pending.cleanup) pending.cleanup();
      const err = new Error(`${reason.replace(/\.$/, '')} while waiting for ${pending.method}.`);
      if (error?.code) err.code = error.code;
      pending.reject(err);
    }
    this.pending.clear();
    for (const listener of this.exitListeners) {
      try {
        listener(this.exitInfo);
      } catch (listenerError) {
        this._log(`gegenschlag engine exit listener error: ${listenerError.message}`);
      }
    }
    this._resolveClosed(this.exitInfo);
  }

  _timeoutFor(method, options = {}) {
    if (Number.isFinite(options.timeoutMs) && options.timeoutMs > 0) return Number(options.timeoutMs);
    if (this.requestTimeoutMs) return this.requestTimeoutMs;
    const configured = this.requestTimeouts[method];
    if (Number.isFinite(configured) && configured > 0) return configured;
    return DEFAULT_REQUEST_TIMEOUT_MS;
  }

  _onRequestTimeout(id, method, timeoutMs) {
    const timedOut = this.pending.get(id);
    if (!timedOut) return;
    const base = `Gegenschlag engine request "${method}" timed out after ${timeoutMs} ms.`;
    const error = new Error(base);
    error.code = 'REQUEST_TIMEOUT';
    error.method = method;
    error.timeoutMs = timeoutMs;
    this.abortedError = error;
    const entries = [...this.pending.entries()];
    this.pending.clear();
    for (const [pendingId, pending] of entries) {
      if (pending.timer) clearTimeout(pending.timer);
      if (pending.cleanup) pending.cleanup();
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
        reject(new Error(`Gegenschlag engine has exited; cannot send ${method}.`));
        return;
      }
      if (this.abortedError) {
        const error = new Error(`Gegenschlag engine stopped after request timeout; cannot send ${method}.`);
        error.code = this.abortedError.code;
        error.method = method;
        reject(error);
        return;
      }
      const signal = options.signal;
      if (signal?.aborted) {
        const error = new Error(`Gegenschlag engine request "${method}" was aborted.`);
        error.code = 'ABORTED';
        error.method = method;
        reject(error);
        return;
      }
      const id = ++this.nextId;
      const pending = { resolve, reject, method, timer: null, cleanup: null };
      const timeoutMs = this._timeoutFor(method, options);
      if (timeoutMs > 0) {
        pending.timer = setTimeout(() => this._onRequestTimeout(id, method, timeoutMs), timeoutMs);
      }
      if (signal && typeof signal.addEventListener === 'function') {
        const onAbort = () => {
          const current = this.pending.get(id);
          if (!current) return;
          this.pending.delete(id);
          if (current.timer) clearTimeout(current.timer);
          const error = new Error(`Gegenschlag engine request "${method}" was aborted.`);
          error.code = 'ABORTED';
          error.method = method;
          current.reject(error);
        };
        signal.addEventListener('abort', onAbort, { once: true });
        pending.cleanup = () => {
          if (typeof signal.removeEventListener === 'function') signal.removeEventListener('abort', onAbort);
        };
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
          if (entry.cleanup) entry.cleanup();
          entry.reject(error);
        });
      } catch (error) {
        this.pending.delete(id);
        if (pending.timer) clearTimeout(pending.timer);
        if (pending.cleanup) pending.cleanup();
        reject(error);
      }
    });
  }

  hello(params = {}) {
    const body = { client: 'demolab', ...(this.clientVersion ? { clientVersion: this.clientVersion } : {}), ...params };
    return this.request('hello', body, { timeoutMs: this.helloTimeoutMs });
  }

  engineStatus(params = {}) {
    return this.request('engine.status', params);
  }

  gsiStatus(params = {}) {
    return this.request('gsi.status', params);
  }

  gsiConfigure(params = {}) {
    return this.request('gsi.configure', params);
  }

  gsiUninstall(params = {}) {
    return this.request('gsi.uninstall', params);
  }

  economyGetState(params = {}) {
    return this.request('economy.getState', params);
  }

  manualGet(params = {}) {
    return this.request('manual.get', params);
  }

  manualSet(params = {}) {
    return this.request('manual.set', params);
  }

  manualClear(params = {}) {
    return this.request('manual.clear', params);
  }

  sessionList(params = {}) {
    return this.request('session.list', params);
  }

  sessionReplay(params = {}) {
    return this.request('session.replay', params);
  }

  rulesGet(params = {}) {
    return this.request('rules.get', params);
  }

  economyStrategy(params = {}) {
    return this.request('economy.strategy', params);
  }

  economyEstimate(params = {}) {
    return this.request('economy.estimate', params);
  }

  economyForecast(params = {}) {
    return this.request('economy.forecast', params);
  }

  economyObserve(params = {}) {
    return this.request('economy.observe', params);
  }

  economySmooth(params = {}) {
    return this.request('economy.smooth', params);
  }

  visionStatus(params = {}) {
    return this.request('vision.status', params);
  }

  captureStatus(params = {}) {
    return this.request('capture.status', params);
  }

  capturePreflight(params = {}) {
    return this.request('capture.preflight', params);
  }

  captureConfigure(params = {}) {
    return this.request('capture.configure', params);
  }

  captureStart(params = {}) {
    return this.request('capture.start', params);
  }

  captureStop(params = {}) {
    return this.request('capture.stop', params);
  }

  captureScreenshot(params = {}) {
    return this.request('capture.screenshot', params);
  }

  captureFrames(params = {}) {
    return this.request('capture.frames', params);
  }

  captureFrameGet(params = {}) {
    return this.request('capture.frame.get', params);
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

  kill() {
    if (this.exited) return;
    this.ending = true;
    try {
      this.child.stdin.end();
    } catch {}
    try {
      this.child.kill();
    } catch {}
  }
}

module.exports = {
  ENGINE_NAME,
  PROTOCOL_VERSION,
  DEFAULT_MAX_LINE_LENGTH,
  DEFAULT_REQUEST_TIMEOUT_MS,
  DEFAULT_HELLO_TIMEOUT_MS,
  ECONOMY_REQUEST_TIMEOUT_MS,
  DEFAULT_REQUEST_TIMEOUTS,
  GegenschlagEngineClient,
  engineName,
  resolveEnginePath,
  resolveEnginePathInfo,
  normalizeProtocolError
};
