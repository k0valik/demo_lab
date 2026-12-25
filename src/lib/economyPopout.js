// Compact always-on-top Economy companion window (singleton) plus testable bounds/window-option helpers.
// Bounds/display/alwaysOnTop are persisted in <userData>/economy-popout.json and clamped to the
// currently visible displays. Closing the pop-out never stops the sidecar or the live state.
const fs = require('fs');
const path = require('path');

const DEFAULT_POPOUT_WIDTH = 420;
const DEFAULT_POPOUT_HEIGHT = 560;
const MIN_POPOUT_WIDTH = 320;
const MIN_POPOUT_HEIGHT = 360;
const DEFAULT_ALWAYS_ON_TOP = true;
const POPOUT_FILE = 'economy-popout.json';
const POPOUT_TITLE = 'Economy Companion';
const DEFAULT_BACKGROUND = '#0a0e16';

function clampNumber(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function roundInt(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n) : fallback;
}

function normalizeDisplays(displays) {
  if (!Array.isArray(displays)) return [];
  const out = [];
  for (let i = 0; i < displays.length; i++) {
    const display = displays[i];
    if (!display || typeof display !== 'object') continue;
    const area = display.workArea || display.bounds || display;
    const x = roundInt(area.x, 0);
    const y = roundInt(area.y, 0);
    const width = roundInt(area.width, 0);
    const height = roundInt(area.height, 0);
    if (width <= 0 || height <= 0) continue;
    out.push({
      id: display.id !== undefined && display.id !== null ? display.id : i,
      bounds: { x, y, width, height },
      workArea: { x, y, width, height }
    });
  }
  return out;
}

function intersectionArea(a, b) {
  const x = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const y = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return x * y;
}

function centerDistance(a, b) {
  const ax = a.x + a.width / 2;
  const ay = a.y + a.height / 2;
  const bx = b.x + b.width / 2;
  const by = b.y + b.height / 2;
  return Math.hypot(ax - bx, ay - by);
}

function chooseDisplay(displays, bounds, displayId) {
  if (!displays.length) return null;
  if (displayId !== undefined && displayId !== null) {
    const match = displays.find(display => String(display.id) === String(displayId));
    if (match) return match;
  }
  const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2, width: 0, height: 0 };
  const containing = displays.find(
    display =>
      center.x >= display.workArea.x &&
      center.x <= display.workArea.x + display.workArea.width &&
      center.y >= display.workArea.y &&
      center.y <= display.workArea.y + display.workArea.height
  );
  if (containing) return containing;
  let best = null;
  let bestArea = 0;
  for (const display of displays) {
    const area = intersectionArea(bounds, display.workArea);
    if (area > bestArea) {
      best = display;
      bestArea = area;
    }
  }
  if (best) return best;
  let nearest = displays[0];
  let nearestDistance = centerDistance(bounds, nearest.workArea);
  for (const display of displays.slice(1)) {
    const distance = centerDistance(bounds, display.workArea);
    if (distance < nearestDistance) {
      nearest = display;
      nearestDistance = distance;
    }
  }
  return nearest;
}

function clampPopoutBounds(
  bounds,
  displays,
  { defaultWidth = DEFAULT_POPOUT_WIDTH, defaultHeight = DEFAULT_POPOUT_HEIGHT, minWidth = MIN_POPOUT_WIDTH, minHeight = MIN_POPOUT_HEIGHT } = {}
) {
  const raw = bounds && typeof bounds === 'object' ? bounds : {};
  const normalizedDisplays = normalizeDisplays(displays);
  const desiredWidth = roundInt(raw.width, defaultWidth);
  const desiredHeight = roundInt(raw.height, defaultHeight);
  const display = chooseDisplay(
    normalizedDisplays,
    {
      x: roundInt(raw.x, 0),
      y: roundInt(raw.y, 0),
      width: Math.max(1, desiredWidth),
      height: Math.max(1, desiredHeight)
    },
    raw.displayId
  );
  if (!display) {
    return {
      x: roundInt(raw.x, 0),
      y: roundInt(raw.y, 0),
      width: Math.max(minWidth, desiredWidth),
      height: Math.max(minHeight, desiredHeight),
      displayId: raw.displayId ?? null
    };
  }
  const area = display.workArea;
  const width = clampNumber(desiredWidth, minWidth, Math.max(minWidth, area.width));
  const height = clampNumber(desiredHeight, minHeight, Math.max(minHeight, area.height));
  const maxX = area.x + Math.max(0, area.width - width);
  const maxY = area.y + Math.max(0, area.height - height);
  const x = clampNumber(roundInt(raw.x, area.x), area.x, Math.max(area.x, maxX));
  const y = clampNumber(roundInt(raw.y, area.y), area.y, Math.max(area.y, maxY));
  return { x, y, width, height, displayId: display.id };
}

function defaultPopoutBounds(displays, { width = DEFAULT_POPOUT_WIDTH, height = DEFAULT_POPOUT_HEIGHT } = {}) {
  const normalized = normalizeDisplays(displays);
  const area = normalized[0]?.workArea || { x: 0, y: 0, width, height };
  const x = area.x + Math.max(0, Math.round((area.width - width) / 2));
  const y = area.y + Math.max(0, Math.round((area.height - height) / 2));
  return clampPopoutBounds({ x, y, width, height, displayId: normalized[0]?.id ?? null }, displays, { defaultWidth: width, defaultHeight: height });
}

function normalizePopoutPreferences(raw, displays) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const fallback = defaultPopoutBounds(displays);
  const bounds = source.bounds ? clampPopoutBounds(source.bounds, displays) : fallback;
  return {
    bounds,
    alwaysOnTop: typeof source.alwaysOnTop === 'boolean' ? source.alwaysOnTop : DEFAULT_ALWAYS_ON_TOP
  };
}

function loadPopoutPreferences(file, { displays = [], fsImpl = fs, log = () => {} } = {}) {
  let saved = null;
  if (file) {
    try {
      saved = JSON.parse(fsImpl.readFileSync(file, 'utf8'));
    } catch (error) {
      if (error && error.code !== 'ENOENT') log(`could not read economy popout settings: ${error.message}`);
    }
  }
  return normalizePopoutPreferences(saved, displays);
}

function savePopoutPreferences(file, prefs, { fsImpl = fs, log = () => {} } = {}) {
  if (!file) return false;
  try {
    fsImpl.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fsImpl.writeFileSync(tmp, JSON.stringify({ bounds: prefs.bounds, alwaysOnTop: !!prefs.alwaysOnTop }, null, 2));
    fsImpl.renameSync(tmp, file);
    return true;
  } catch (error) {
    log(`could not save economy popout settings: ${error.message}`);
    return false;
  }
}

function popoutWindowOptions({
  bounds,
  alwaysOnTop = DEFAULT_ALWAYS_ON_TOP,
  preloadPath,
  backgroundColor = DEFAULT_BACKGROUND,
  show = true
} = {}) {
  const b = bounds || { x: 0, y: 0, width: DEFAULT_POPOUT_WIDTH, height: DEFAULT_POPOUT_HEIGHT };
  return {
    width: b.width,
    height: b.height,
    x: b.x,
    y: b.y,
    minWidth: MIN_POPOUT_WIDTH,
    minHeight: MIN_POPOUT_HEIGHT,
    resizable: true,
    frame: true,
    show,
    title: POPOUT_TITLE,
    backgroundColor,
    alwaysOnTop: !!alwaysOnTop,
    fullscreenable: false,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false
    }
  };
}

class EconomyPopout {
  constructor(options = {}) {
    this.BrowserWindow = options.BrowserWindow || null;
    this.windowFactory = typeof options.windowFactory === 'function' ? options.windowFactory : null;
    this.screen = options.screen || null;
    this.getDisplays =
      typeof options.getDisplays === 'function'
        ? options.getDisplays
        : () => {
            if (this.screen?.getAllDisplays) return this.screen.getAllDisplays();
            if (this.screen?.getPrimaryDisplay) return [this.screen.getPrimaryDisplay()];
            return [];
          };
    this.getUserData = typeof options.getUserData === 'function' ? options.getUserData : () => options.userData || '';
    this.preloadPath =
      options.preloadPath || path.join(__dirname, '..', 'economyPreload.js');
    this.rendererPath =
      options.rendererPath || path.join(__dirname, '..', 'renderer', 'economy-popout.html');
    this.emit = typeof options.emit === 'function' ? options.emit : () => {};
    this.log = typeof options.log === 'function' ? options.log : () => {};
    this.fsImpl = options.fsImpl || fs;
    this.backgroundColor = options.backgroundColor || DEFAULT_BACKGROUND;
    this.win = null;
    this.prefs = null;
    this.boundsTimer = null;
    const userData = this.getUserData();
    this.prefsFile = options.prefsFile || (userData ? path.join(userData, POPOUT_FILE) : '');
  }

  _displays() {
    try {
      return normalizeDisplays(this.getDisplays() || []);
    } catch (error) {
      this.log(`could not read displays: ${error.message}`);
      return [];
    }
  }

  _ensurePrefs() {
    if (!this.prefs) {
      this.prefs = loadPopoutPreferences(this.prefsFile, {
        displays: this._displays(),
        fsImpl: this.fsImpl,
        log: this.log
      });
    }
    return this.prefs;
  }

  _savePrefs() {
    if (!this.prefs) return;
    savePopoutPreferences(this.prefsFile, this.prefs, { fsImpl: this.fsImpl, log: this.log });
  }

  _emitState() {
    try {
      this.emit('economyLive:popoutState', this.getState());
    } catch (error) {
      this.log(`economy popout state emit failed: ${error.message}`);
    }
  }

  _isDestroyed(win) {
    if (!win) return true;
    try {
      return typeof win.isDestroyed === 'function' ? win.isDestroyed() : false;
    } catch {
      return true;
    }
  }

  _captureBounds(win = this.win) {
    if (!win || this._isDestroyed(win) || typeof win.getBounds !== 'function') return;
    try {
      const current = win.getBounds();
      if (!current || typeof current !== 'object') return;
      const prefs = this._ensurePrefs();
      prefs.bounds = clampPopoutBounds(
        {
          x: current.x,
          y: current.y,
          width: current.width,
          height: current.height,
          displayId: current.displayId
        },
        this._displays()
      );
    } catch {}
  }

  _scheduleBoundsSave(win) {
    if (this.boundsTimer) clearTimeout(this.boundsTimer);
    this.boundsTimer = setTimeout(() => {
      this.boundsTimer = null;
      this._captureBounds(win);
      this._savePrefs();
    }, 250);
    this.boundsTimer.unref?.();
  }

  _handleClosed(win) {
    if (this.win !== win) return;
    if (this.boundsTimer) {
      clearTimeout(this.boundsTimer);
      this.boundsTimer = null;
    }
    this._captureBounds(win);
    this._savePrefs();
    this.win = null;
    this._emitState();
  }

  getState() {
    const prefs = this._ensurePrefs();
    const open = !!this.win && !this._isDestroyed(this.win);
    let bounds = prefs.bounds;
    if (open && typeof this.win.getBounds === 'function') {
      try {
        const current = this.win.getBounds();
        bounds = clampPopoutBounds(current, this._displays());
      } catch {}
    }
    return {
      open,
      alwaysOnTop: !!prefs.alwaysOnTop,
      bounds: { ...bounds },
      displayId: bounds?.displayId ?? null
    };
  }

  open() {
    if (this.win && !this._isDestroyed(this.win)) {
      try {
        this.win.show?.();
        this.win.focus?.();
      } catch {}
      return this.getState();
    }
    const prefs = this._ensurePrefs();
    prefs.bounds = clampPopoutBounds(prefs.bounds, this._displays());
    const options = popoutWindowOptions({
      bounds: prefs.bounds,
      alwaysOnTop: prefs.alwaysOnTop,
      preloadPath: this.preloadPath,
      backgroundColor: this.backgroundColor
    });
    let win;
    try {
      win = this.windowFactory ? this.windowFactory(options) : this.BrowserWindow ? new this.BrowserWindow(options) : null;
    } catch (error) {
      this.log(`could not create economy popout: ${error.message}`);
      throw error;
    }
    if (!win) throw new Error('Economy pop-out window could not be created.');
    this.win = win;
    if (typeof win.setAlwaysOnTop === 'function') {
      try {
        win.setAlwaysOnTop(!!prefs.alwaysOnTop);
      } catch {}
    }
    if (typeof win.on === 'function') {
      win.on('move', () => this._scheduleBoundsSave(win));
      win.on('resize', () => this._scheduleBoundsSave(win));
      win.on('close', () => this._captureBounds(win));
      win.on('closed', () => this._handleClosed(win));
    }
    if (typeof win.loadFile === 'function') {
      try {
        const loaded = win.loadFile(this.rendererPath);
        if (loaded && typeof loaded.catch === 'function') loaded.catch(error => this.log(`popout load failed: ${error.message}`));
      } catch (error) {
        this.log(`popout load failed: ${error.message}`);
      }
    }
    this._emitState();
    return this.getState();
  }

  focus() {
    if (this.win && !this._isDestroyed(this.win)) {
      try {
        this.win.show?.();
        this.win.focus?.();
      } catch {}
    }
    return this.getState();
  }

  close() {
    const win = this.win;
    if (!win) return this.getState();
    this._captureBounds(win);
    try {
      if (typeof win.close === 'function') win.close();
      else if (typeof win.destroy === 'function') win.destroy();
    } catch (error) {
      this.log(`could not close economy popout: ${error.message}`);
    }
    this._handleClosed(win);
    return this.getState();
  }

  destroy() {
    const win = this.win;
    if (!win) return;
    if (this.boundsTimer) {
      clearTimeout(this.boundsTimer);
      this.boundsTimer = null;
    }
    try {
      if (typeof win.destroy === 'function') win.destroy();
      else if (typeof win.close === 'function') win.close();
    } catch {}
    this.win = null;
  }

  toggle() {
    if (this.win && !this._isDestroyed(this.win)) {
      try {
        this.win.show?.();
        this.win.focus?.();
      } catch {}
      return this.getState();
    }
    return this.open();
  }

  setAlwaysOnTop(flag) {
    if (typeof flag !== 'boolean') {
      const error = new Error('alwaysOnTop must be true or false');
      error.code = 'INVALID_REQUEST';
      throw error;
    }
    const prefs = this._ensurePrefs();
    prefs.alwaysOnTop = flag;
    if (this.win && !this._isDestroyed(this.win) && typeof this.win.setAlwaysOnTop === 'function') {
      try {
        this.win.setAlwaysOnTop(flag);
      } catch {}
    }
    this._savePrefs();
    this._emitState();
    return this.getState();
  }

  send(channel, payload) {
    if (!this.win || this._isDestroyed(this.win)) return false;
    try {
      if (typeof this.win.webContents?.send === 'function') {
        this.win.webContents.send(channel, payload);
        return true;
      }
    } catch {}
    return false;
  }

  handle(input) {
    let action;
    let alwaysOnTop;
    if (typeof input === 'string') action = input;
    else if (input && typeof input === 'object' && !Array.isArray(input)) {
      action = input.action;
      alwaysOnTop = input.alwaysOnTop;
    }
    if (action === 'open') return this.open();
    if (action === 'close') return this.close();
    if (action === 'toggle') return this.toggle();
    if (action === 'focus') return this.focus();
    if (action === 'state') return this.getState();
    if (action === 'setAlwaysOnTop') return this.setAlwaysOnTop(alwaysOnTop);
    const error = new Error(`Unknown economy pop-out action: ${action ?? '(none)'}`);
    error.code = 'INVALID_REQUEST';
    throw error;
  }
}

function createEconomyPopout(options = {}) {
  return new EconomyPopout(options);
}

module.exports = {
  DEFAULT_POPOUT_WIDTH,
  DEFAULT_POPOUT_HEIGHT,
  MIN_POPOUT_WIDTH,
  MIN_POPOUT_HEIGHT,
  DEFAULT_ALWAYS_ON_TOP,
  POPOUT_FILE,
  POPOUT_TITLE,
  DEFAULT_BACKGROUND,
  normalizeDisplays,
  clampPopoutBounds,
  defaultPopoutBounds,
  normalizePopoutPreferences,
  loadPopoutPreferences,
  savePopoutPreferences,
  popoutWindowOptions,
  EconomyPopout,
  createEconomyPopout
};
