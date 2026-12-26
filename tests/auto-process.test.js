const test = require('node:test');
const assert = require('node:assert/strict');
const { createAutoProcess } = require('../src/lib/autoProcess');

function makeAuto(overrides = {}) {
  const events = [];
  const logs = [];
  const timers = [];
  const intervals = [];
  const priorities = [];
  const notifications = [];
  const settings = {
    autoProcess: { enabled: true, measure: true, notify: true, lastScan: 0 },
    get: () => settings,
    update: patch => {
      if (patch.autoProcess) Object.assign(settings.autoProcess, patch.autoProcess);
      return settings;
    }
  };
  const store = {
    readCore: () => null,
    failure: () => null,
    idOf: file => file.replace(/^.*\//, '').replace(/\.dem$/i, '')
  };
  const fs = {
    existsSync: () => true,
    statSync: () => ({ size: 2 * 1048576 }),
    watch: (dir, cb) => {
      const watcher = { dir, cb, closed: false, close: () => (watcher.closed = true) };
      events.push(['watch', dir]);
      return watcher;
    }
  };
  let currentPriority = 0;
  const os = {
    constants: { priority: { PRIORITY_BELOW_NORMAL: 10 } },
    getPriority: () => currentPriority,
    setPriority: (_pid, value) => {
      priorities.push(value);
      currentPriority = value;
    }
  };
  class FakeNotification {
    static isSupported() {
      return true;
    }
    constructor(options) {
      this.options = options;
      this.shown = false;
      this.clickHandlers = [];
      notifications.push(this);
    }
    on(name, fn) {
      if (name === 'click') this.clickHandlers.push(fn);
    }
    show() {
      this.shown = true;
    }
  }
  const win = {
    focused: false,
    destroyed: false,
    minimized: false,
    flashed: 0,
    restored: 0,
    shown: 0,
    focusedCalls: 0,
    isDestroyed() {
      return this.destroyed;
    },
    isFocused() {
      return this.focused;
    },
    flashFrame(value) {
      this.flashed += value ? 1 : 0;
    },
    isMinimized() {
      return this.minimized;
    },
    restore() {
      this.restored++;
    },
    show() {
      this.shown++;
    },
    focus() {
      this.focusedCalls++;
    }
  };
  let cs2Running = false;
  const ctx = {
    fs,
    path: require('path'),
    os,
    Notification: FakeNotification,
    getSettings: () => settings,
    updateSettings: patch => settings.update(patch),
    store,
    scanDemos: () => [],
    demoFolders: () => ['/demos'],
    parseDemo: async () => ({ map: 'de_dust2', players: [{ steamid: 'me' }] }),
    demoRounds: async () => {},
    demoMoves: async () => {},
    demoSnapshots: async () => {},
    demoIntegrity: async () => {},
    summaryOf: () => ({ kills: 10, deaths: 5, rating: 1.25, score: [13, 9], result: 'W', damage: 1200, rounds: 22 }),
    analysis: async () => ({ highlights: [{ id: 'a' }, { id: 'b' }] }),
    deathsOf: () => ({ n: 5, tags: { alone: 2 } }),
    deathCounts: () => ({ n: 5, tags: { alone: 2 } }),
    mySteamId: () => 'me',
    isCs2Running: () => cs2Running,
    send: (channel, payload) => events.push(['send', channel, structuredClone(payload)]),
    log: (...parts) => logs.push(parts.join(' ')),
    trMain: (text, vars) => text.replace(/\{(\w+)\}/g, (match, key) => (vars && key in vars ? String(vars[key]) : match)),
    currentCapabilities: () => ({ windows: true }),
    getWin: () => win,
    trainingDemo: /^demolab_training_/i,
    setTimeout: (fn, ms) => {
      const timer = { fn, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    setInterval: (fn, ms) => {
      const interval = { fn, ms };
      intervals.push(interval);
      return interval;
    },
    ...overrides
  };
  const service = createAutoProcess(ctx);
  return {
    service,
    ctx,
    events,
    logs,
    timers,
    intervals,
    priorities,
    notifications,
    settings,
    store,
    fs,
    os,
    win,
    setCs2Running: value => {
      cs2Running = value;
    }
  };
}

test('startAutoProcessing marks known demos, updates lastScan, watches folders and queues backlog', async () => {
  const demos = [
    { id: 'old', path: '/demos/old.dem', mtime: 100 },
    { id: 'new1', path: '/demos/new1.dem', mtime: 300 },
    { id: 'new2', path: '/demos/new2.dem', mtime: 300 },
    { id: 'new3', path: '/demos/new3.dem', mtime: 300 },
    { id: 'new4', path: '/demos/new4.dem', mtime: 300 },
    { id: 'new5', path: '/demos/new5.dem', mtime: 300 },
    { id: 'new6', path: '/demos/new6.dem', mtime: 300 },
    { id: 'read', path: '/demos/read.dem', mtime: 300 },
    { id: 'failed', path: '/demos/failed.dem', mtime: 300 }
  ];
  const env = makeAuto({
    scanDemos: () => demos,
    store: {
      readCore: id => (id === 'read' ? { map: 'de_dust2' } : null),
      failure: id => (id === 'failed' ? { error: 'bad' } : null),
      idOf: file => file.replace(/^.*\//, '').replace(/\.dem$/i, '')
    }
  });
  env.settings.autoProcess.lastScan = 0;
  env.service.startAutoProcessing();
  assert.equal(env.settings.autoProcess.lastScan > 0, true);
  assert.equal(env.intervals.length, 1);
  assert.equal(env.intervals[0].ms, 10 * 60000);
  assert.deepEqual(env.events.filter(e => e[0] === 'watch'), [['watch', '/demos']]);
  await env.service.whenIdle();
  assert.equal(env.events.filter(e => e[0] === 'send' && e[1] === 'auto:done').length, 0, 'first run does not enqueue');

  const env2 = makeAuto({
    scanDemos: () => demos,
    store: {
      readCore: id => (id === 'read' ? { map: 'de_dust2' } : null),
      failure: id => (id === 'failed' ? { error: 'bad' } : null),
      idOf: file => file.replace(/^.*\//, '').replace(/\.dem$/i, '')
    }
  });
  env2.settings.autoProcess.lastScan = 200;
  env2.service.startAutoProcessing();
  await env2.service.whenIdle();
  const done = env2.events.filter(e => e[0] === 'send' && e[1] === 'auto:done');
  assert.equal(done.length, 5, 'backlog is capped at five new demos');
  assert.deepEqual(
    done.map(e => e[2].id),
    ['new1', 'new2', 'new3', 'new4', 'new5']
  );
  assert.equal(env2.events.some(e => e[0] === 'send' && e[1] === 'auto:update' && e[2].waiting > 0), true);
});

test('autoCandidate waits for a stable large file before enqueueing once', async () => {
  let size = 2 * 1048576;
  const env = makeAuto({
    fs: {
      existsSync: () => true,
      statSync: () => ({ size }),
      watch: () => ({ close() {} })
    }
  });
  env.service.autoCandidate('/demos/new.dem');
  assert.equal(env.timers.length, 1);
  assert.equal(env.timers[0].ms, 1500);
  env.timers[0].fn();
  assert.equal(env.timers.length, 2);
  assert.equal(env.timers[1].ms, 2000);
  env.timers[1].fn();
  assert.equal(env.timers.length, 3);
  env.timers[2].fn();
  await env.service.whenIdle();
  assert.equal(env.events.filter(e => e[0] === 'send' && e[1] === 'auto:done').length, 1);
  env.service.autoCandidate('/demos/new.dem');
  assert.equal(env.timers.length, 3, 'known files are ignored');
});

test('autoCandidate drops the timer when the file disappears and ignores small files', () => {
  let exists = true;
  const env = makeAuto({
    fs: {
      existsSync: () => true,
      statSync: () => {
        if (!exists) throw new Error('gone');
        return { size: 100 };
      },
      watch: () => ({ close() {} })
    }
  });
  env.service.autoCandidate('/demos/small.dem');
  env.timers[0].fn();
  assert.equal(env.timers.length, 2);
  exists = false;
  env.timers[1].fn();
  assert.equal(env.timers.length, 2, 'missing file clears the timer without scheduling another');
});

test('autoProcess reads, measures, analyzes, announces and restores priority', async () => {
  const env = makeAuto();
  env.setCs2Running(true);
  await env.service.autoProcess('/demos/a.dem');
  assert.deepEqual(env.priorities, [10, 0]);
  const updates = env.events.filter(e => e[0] === 'send' && e[1] === 'auto:update').map(e => e[2]);
  assert.equal(updates[0].running.step, 'reading');
  assert.equal(updates.some(u => u.running?.step === 'measuring'), true);
  const done = env.events.find(e => e[0] === 'send' && e[1] === 'auto:done')[2];
  assert.deepEqual(done, {
    id: 'a',
    path: '/demos/a.dem',
    map: 'de_dust2',
    summary: { kills: 10, deaths: 5, rating: 1.25, score: [13, 9], result: 'W', damage: 1200, rounds: 22 },
    highlights: 2,
    measured: true,
    deaths: { n: 5, tags: { alone: 2 } }
  });
  assert.match(env.logs.join('\n'), /auto: processed a\.dem de_dust2 10-5 1\.25/);
});

test('autoProcess skips missing files and measurement when the player is not in the demo', async () => {
  const env = makeAuto({
    fs: { existsSync: () => false, statSync: () => ({ size: 0 }), watch: () => ({ close() {} }) }
  });
  await env.service.autoProcess('/demos/missing.dem');
  assert.deepEqual(env.events, []);

  let measured = 0;
  const env2 = makeAuto({
    parseDemo: async () => ({ map: 'de_dust2', players: [{ steamid: 'other' }] }),
    demoIntegrity: async () => {
      measured++;
    }
  });
  await env2.service.autoProcess('/demos/a.dem');
  assert.equal(measured, 0);
  assert.equal(env2.events.find(e => e[0] === 'send' && e[1] === 'auto:done')[2].measured, false);
});

test('notifyMatch respects focus, capability and notification support and opens on click', () => {
  const env = makeAuto();
  const result = {
    id: 'a',
    path: '/demos/a.dem',
    map: 'de_dust2',
    summary: { kills: 10, deaths: 5, rating: 1.25, score: [13, 9], result: 'W', damage: 1200, rounds: 22 },
    highlights: 2,
    measured: true,
    deaths: { n: 5, tags: { alone: 2 } }
  };
  env.service.setIcon('icon.png');
  env.service.notifyMatch(result);
  assert.equal(env.notifications.length, 1);
  const notification = env.notifications[0];
  assert.equal(notification.shown, true);
  assert.equal(notification.options.icon, 'icon.png');
  assert.match(notification.options.title, /Dust II 13:9 · Win/);
  assert.match(notification.options.body, /10–5 · rating 1\.25 · ADR 55/);
  assert.match(notification.options.body, /2 highlights to clip · 2 of 5 deaths: died alone/);
  assert.equal(env.win.flashed, 1);
  env.win.minimized = true;
  notification.clickHandlers[0]();
  assert.equal(env.win.restored, 1);
  assert.equal(env.win.shown, 1);
  assert.equal(env.win.focusedCalls, 1);
  assert.deepEqual(env.events.find(e => e[0] === 'send' && e[1] === 'auto:open')[2], { path: '/demos/a.dem', id: 'a' });

  env.win.focused = true;
  env.service.notifyMatch(result);
  assert.equal(env.notifications.length, 1, 'focused window suppresses the notification');

  env.win.focused = false;
  const noWindows = makeAuto({ currentCapabilities: () => ({ windows: false }) });
  noWindows.service.notifyMatch(result);
  assert.equal(noWindows.notifications.length, 0);

  const unsupported = makeAuto({
    Notification: class {
      static isSupported() {
        return false;
      }
    }
  });
  unsupported.service.notifyMatch(result);
  assert.equal(unsupported.win.flashed, 1);
});
