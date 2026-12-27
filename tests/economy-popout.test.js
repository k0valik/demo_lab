const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const vm = require('node:vm');
const {
  DEFAULT_POPOUT_WIDTH,
  DEFAULT_POPOUT_HEIGHT,
  MIN_POPOUT_WIDTH,
  MIN_POPOUT_HEIGHT,
  normalizeDisplays,
  clampPopoutBounds,
  defaultPopoutBounds,
  normalizePopoutPreferences,
  loadPopoutPreferences,
  savePopoutPreferences,
  popoutWindowOptions,
  createEconomyPopout
} = require('../src/lib/economyPopout');

const root = path.join(__dirname, '..');

const DISPLAYS = [
  { id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1040 } },
  { id: 2, workArea: { x: 1920, y: 0, width: 2560, height: 1400 } }
];

class MockWindow extends EventEmitter {
  constructor(options) {
    super();
    this.options = options;
    this.bounds = { x: options.x, y: options.y, width: options.width, height: options.height };
    this.destroyed = false;
    this.alwaysOnTop = options.alwaysOnTop;
    this.shown = false;
    this.focused = false;
    this.loaded = null;
    this.webContents = {
      sent: [],
      send: (channel, payload) => this.webContents.sent.push([channel, payload])
    };
  }
  getBounds() {
    return { ...this.bounds };
  }
  setAlwaysOnTop(flag) {
    this.alwaysOnTop = flag;
  }
  loadFile(file) {
    this.loaded = file;
    return Promise.resolve();
  }
  show() {
    this.shown = true;
  }
  focus() {
    this.focused = true;
  }
  close() {
    this.emit('close');
    this.destroyed = true;
    this.emit('closed');
  }
  destroy() {
    this.destroyed = true;
  }
  isDestroyed() {
    return this.destroyed;
  }
}

test('popout bounds helpers center on the primary display, remember display and clamp to visible areas', () => {
  assert.equal(normalizeDisplays(DISPLAYS).length, 2);
  const fallback = defaultPopoutBounds(DISPLAYS);
  assert.equal(fallback.displayId, 1);
  assert.equal(fallback.width, DEFAULT_POPOUT_WIDTH);
  assert.equal(fallback.height, DEFAULT_POPOUT_HEIGHT);
  assert.equal(fallback.x, Math.round((1920 - DEFAULT_POPOUT_WIDTH) / 2));
  assert.equal(fallback.y, Math.round((1040 - DEFAULT_POPOUT_HEIGHT) / 2));

  const onSecond = clampPopoutBounds({ x: 2100, y: 100, width: 500, height: 600, displayId: 2 }, DISPLAYS);
  assert.equal(onSecond.displayId, 2);
  assert.equal(onSecond.x, 2100);
  assert.equal(onSecond.y, 100);
  assert.equal(onSecond.width, 500);

  const offscreen = clampPopoutBounds({ x: 9000, y: 9000, width: 420, height: 560, displayId: 2 }, DISPLAYS);
  assert.equal(offscreen.displayId, 2);
  assert.equal(offscreen.x, 1920 + 2560 - 420);
  assert.equal(offscreen.y, 1400 - 560);

  const nearby = clampPopoutBounds({ x: -400, y: -200, width: 100, height: 80 }, DISPLAYS);
  assert.equal(nearby.displayId, 1);
  assert.equal(nearby.x, 0);
  assert.equal(nearby.y, 0);
  assert.equal(nearby.width, MIN_POPOUT_WIDTH);
  assert.equal(nearby.height, MIN_POPOUT_HEIGHT);

  const huge = clampPopoutBounds({ x: 0, y: 0, width: 9999, height: 9999 }, [DISPLAYS[0]]);
  assert.equal(huge.width, 1920);
  assert.equal(huge.height, 1040);

  const noDisplays = clampPopoutBounds({ x: 10, y: 20, width: 10, height: 10 }, []);
  assert.equal(noDisplays.width, MIN_POPOUT_WIDTH);
  assert.equal(noDisplays.height, MIN_POPOUT_HEIGHT);

  assert.deepEqual(normalizePopoutPreferences(null, DISPLAYS), {
    bounds: fallback,
    alwaysOnTop: true
  });
  const saved = normalizePopoutPreferences(
    { bounds: { x: 2200, y: 120, width: 440, height: 580, displayId: 2 }, alwaysOnTop: false },
    DISPLAYS
  );
  assert.equal(saved.alwaysOnTop, false);
  assert.equal(saved.bounds.displayId, 2);
  assert.equal(saved.bounds.x, 2200);
});

test('popout preferences load/save tolerates corrupt files and persists bounds/alwaysOnTop atomically', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gg-popout-prefs-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'economy-popout.json');
  assert.deepEqual(loadPopoutPreferences(file, { displays: DISPLAYS }).alwaysOnTop, true);
  assert.equal(loadPopoutPreferences(file, { displays: DISPLAYS }).bounds.width, DEFAULT_POPOUT_WIDTH);
  fs.writeFileSync(file, '{not json');
  const corrupt = loadPopoutPreferences(file, { displays: DISPLAYS });
  assert.equal(corrupt.alwaysOnTop, true);
  assert.equal(corrupt.bounds.displayId, 1);
  const logs = [];
  assert.equal(
    savePopoutPreferences(
      file,
      { bounds: { x: 2000, y: 50, width: 420, height: 560, displayId: 2 }, alwaysOnTop: false },
      { log: line => logs.push(line) }
    ),
    true
  );
  const loaded = loadPopoutPreferences(file, { displays: DISPLAYS });
  assert.equal(loaded.alwaysOnTop, false);
  assert.equal(loaded.bounds.x, 2000);
  assert.equal(loaded.bounds.displayId, 2);
  assert.equal(fs.existsSync(`${file}.tmp`), false);
  assert.equal(logs.length, 0);
});

test('popout window options use safe webPreferences, compact size and alwaysOnTop default', () => {
  const options = popoutWindowOptions({
    bounds: { x: 10, y: 20, width: 420, height: 560, displayId: 1 },
    alwaysOnTop: true,
    preloadPath: '/app/economyPreload.js'
  });
  assert.equal(options.width, 420);
  assert.equal(options.height, 560);
  assert.equal(options.minWidth, MIN_POPOUT_WIDTH);
  assert.equal(options.minHeight, MIN_POPOUT_HEIGHT);
  assert.equal(options.resizable, true);
  assert.equal(options.frame, true);
  assert.equal(options.alwaysOnTop, true);
  assert.equal(options.backgroundColor, '#0a0e16');
  assert.equal(options.webPreferences.preload, '/app/economyPreload.js');
  assert.equal(options.webPreferences.contextIsolation, true);
  assert.equal(options.webPreferences.nodeIntegration, false);
  assert.equal(options.webPreferences.sandbox, true);
  assert.equal(options.webPreferences.backgroundThrottling, false);
  assert.equal(popoutWindowOptions({ alwaysOnTop: false }).alwaysOnTop, false);
});

test('singleton popout window opens/focuses/closes, pin/size/bounds persist and close leaves live state alone', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gg-popout-win-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const created = [];
  const emitted = [];
  const popout = createEconomyPopout({
    getUserData: () => dir,
    getDisplays: () => DISPLAYS,
    windowFactory: options => {
      const win = new MockWindow(options);
      created.push(win);
      return win;
    },
    emit: (channel, payload) => emitted.push({ channel, payload })
  });
  assert.match(popout.preloadPath, /economyPreload\.js$/);
  assert.match(popout.rendererPath, /economy-popout\.html$/);
  const initial = popout.getState();
  assert.equal(initial.open, false);
  assert.equal(initial.alwaysOnTop, true);
  assert.equal(initial.bounds.width, DEFAULT_POPOUT_WIDTH);

  const opened = popout.handle('toggle');
  assert.equal(opened.open, true);
  assert.equal(created.length, 1);
  const win = created[0];
  assert.equal(win.options.alwaysOnTop, true);
  assert.equal(win.options.webPreferences.preload, popout.preloadPath);
  assert.equal(win.loaded, popout.rendererPath);
  assert.ok(emitted.some(e => e.channel === 'economyLive:popoutState' && e.payload.open === true));

  assert.equal(popout.send('economyLive:update', { type: 'snapshot' }), true);
  assert.deepEqual(win.webContents.sent.at(-1), ['economyLive:update', { type: 'snapshot' }]);

  // toggle while open focuses the existing singleton instead of creating another window.
  win.focused = false;
  popout.handle('toggle');
  assert.equal(win.focused, true);
  assert.equal(created.length, 1);

  // Pin toggle persists and emits state.
  const unpinned = popout.handle({ action: 'setAlwaysOnTop', alwaysOnTop: false });
  assert.equal(unpinned.alwaysOnTop, false);
  assert.equal(win.alwaysOnTop, false);
  assert.ok(emitted.some(e => e.channel === 'economyLive:popoutState' && e.payload.alwaysOnTop === false));
  assert.throws(() => popout.handle({ action: 'setAlwaysOnTop', alwaysOnTop: 'no' }), /alwaysOnTop must be true or false/);
  assert.throws(() => popout.handle('bogus'), error => error.code === 'INVALID_REQUEST');

  // Move/resize while open then close: bounds are clamped to the display and remembered.
  win.bounds = { x: 4000, y: 300, width: 480, height: 620 };
  win.emit('move');
  const closed = popout.handle('close');
  assert.equal(closed.open, false);
  assert.equal(popout.send('economyLive:update', {}), false);
  assert.ok(emitted.some(e => e.channel === 'economyLive:popoutState' && e.payload.open === false));
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'economy-popout.json'), 'utf8'));
  assert.equal(saved.alwaysOnTop, false);
  assert.equal(saved.bounds.displayId, 2);
  assert.equal(saved.bounds.x, 1920 + 2560 - 480);
  assert.equal(saved.bounds.width, 480);
  assert.equal(saved.bounds.height, 620);

  // Reopen restores saved bounds/alwaysOnTop.
  const reopened = popout.handle('open');
  assert.equal(reopened.open, true);
  assert.equal(reopened.alwaysOnTop, false);
  assert.equal(reopened.bounds.x, 1920 + 2560 - 480);
  assert.equal(created.length, 2);
  assert.equal(created[1].options.alwaysOnTop, false);
  assert.equal(created[1].options.x, reopened.bounds.x);

  popout.destroy();
  assert.equal(created[1].destroyed, true);
  assert.equal(popout.getState().open, false);
  assert.equal(popout.handle('state').open, false);
});

test('popout HTML/CSP/preload wiring is restricted to the live economy surface', async () => {
  const html = fs.readFileSync(path.join(root, 'src', 'renderer', 'economy-popout.html'), 'utf8');
  assert.match(html, /default-src 'self'/);
  assert.match(html, /script-src 'self'/);
  assert.match(html, /<script src="i18n\.js"><\/script>/);
  assert.match(html, /<script src="economy-shape-capture\.js"><\/script>/);
  assert.match(html, /<script src="economy-shape\.js"><\/script>/);
  assert.match(html, /<script src="economy-popout\.js"><\/script>/);
  assert.match(html, /economy-popout\.css/);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, 'no inline scripts');
  const popoutSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'economy-popout.js'), 'utf8');
  assert.match(popoutSource, /exclusive fullscreen/);
  assert.match(popoutSource, /setAlwaysOnTop/);
  assert.match(popoutSource, /economyApi\?\.popout\?\.\('close'\)/);

  const preloadSource = fs.readFileSync(path.join(root, 'src', 'economyPreload.js'), 'utf8');
  assert.match(preloadSource, /exposeInMainWorld\('economyApi'/);
  assert.match(preloadSource, /require\('electron'\)/);
  assert.doesNotMatch(preloadSource, /require\(['"](?:fs|path|child_process|os|net|http)['"]\)/);
  assert.doesNotMatch(preloadSource, /\b(?:writeFileSync|readFileSync|spawn)\s*\(/);
  assert.doesNotMatch(preloadSource, /localStorage|token/i);
  let exposed;
  const calls = [];
  const listeners = [];
  const context = vm.createContext({
    require: id => {
      assert.equal(id, 'electron');
      return {
        contextBridge: {
          exposeInMainWorld: (name, api) => {
            assert.equal(name, 'economyApi');
            exposed = api;
          }
        },
        ipcRenderer: {
          invoke: async (channel, ...args) => {
            calls.push([channel, ...args]);
            if (channel === 'economyLive:start') return { ok: false, error: 'engine missing' };
            return { ok: true, value: { ok: channel } };
          },
          on: (channel, fn) => listeners.push([channel, fn]),
          removeListener: () => {}
        }
      };
    },
    console
  });
  vm.runInContext(preloadSource, context);
  assert.ok(exposed);
  assert.deepEqual(Object.keys(exposed).sort(), [
    'captureConfigure',
    'captureFrameGet',
    'captureFrames',
    'capturePreflight',
    'captureScreenshot',
    'captureStart',
    'captureStatus',
    'captureStop',
    'getI18n',
    'getState',
    'onCaptureFrame',
    'onCaptureStatus',
    'onPopoutState',
    'onUpdate',
    'popout',
    'popoutState',
    'sessionList',
    'start',
    'status'
  ]);
  assert.deepEqual(await exposed.status(), { ok: 'economyLive:status' });
  assert.deepEqual(await exposed.getState({ sessionId: 's1' }), { ok: 'economyLive:getState' });
  await assert.rejects(() => exposed.start(), /engine missing/);
  assert.deepEqual(
    calls.map(call => call[0]),
    ['economyLive:status', 'economyLive:getState', 'economyLive:start']
  );
  assert.deepEqual(calls[1], ['economyLive:getState', { sessionId: 's1' }]);
  exposed.onUpdate(() => {});
  exposed.onPopoutState(() => {});
  assert.deepEqual(
    listeners.map(([channel]) => channel),
    ['economyLive:update', 'economyLive:popoutState']
  );
});
