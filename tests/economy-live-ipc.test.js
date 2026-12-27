const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { registerEconomyLiveIpc, normalizePopoutInput } = require('../src/lib/economyLiveIpc');

const root = path.join(__dirname, '..');
const preloadSource = fs.readFileSync(path.join(root, 'src', 'preload.js'), 'utf8');
const mainSource = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');

function loadPreloadApi(ipcInvoke) {
  const calls = [];
  const listeners = new Map();
  let exposed;
  const context = vm.createContext({
    require: id => {
      assert.equal(id, 'electron');
      return {
        contextBridge: {
          exposeInMainWorld: (name, api) => {
            if (name === 'api') exposed = api;
          }
        },
        ipcRenderer: {
          invoke: async (channel, ...args) => {
            calls.push([channel, ...args]);
            return ipcInvoke(channel, args);
          },
          on: (channel, fn) => {
            if (!listeners.has(channel)) listeners.set(channel, new Set());
            listeners.get(channel).add(fn);
          },
          removeListener: (channel, fn) => listeners.get(channel)?.delete(fn)
        },
        webFrame: { getZoomFactor: () => 1, setZoomFactor: () => {} }
      };
    },
    console
  });
  vm.runInContext(preloadSource, context);
  assert.ok(exposed, 'preload exposes api');
  return { api: exposed, calls, listeners };
}

test('preload exposes the live economy IPC methods and event subscriptions', async () => {
  const { api, calls, listeners } = loadPreloadApi((channel, args) => {
    if (channel === 'economyLive:configureGsi') {
      assert.deepEqual(args[0], { port: 3792, observerMode: true });
      return { ok: true, value: { port: 3792, changed: true } };
    }
    if (channel === 'economyLive:popout') return { ok: false, error: 'popout failed' };
    return { ok: true, value: { channel, args } };
  });
  for (const name of [
    'economyLiveStatus',
    'economyLiveStart',
    'economyLiveConfigureGsi',
    'economyLiveUninstallGsi',
    'economyLiveGetState',
    'economyLiveManualGet',
    'economyLiveManualSet',
    'economyLiveManualClear',
    'economyLiveSessionList',
    'economyLiveSessionReplay',
    'economyLivePopout',
    'economyLivePopoutState',
    'economyLiveCaptureStatus',
    'economyLiveCapturePreflight',
    'economyLiveCaptureConfigure',
    'economyLiveCaptureStart',
    'economyLiveCaptureStop',
    'economyLiveCaptureScreenshot',
    'economyLiveCaptureFrames',
    'economyLiveCaptureFrameGet',
    'onEconomyLiveUpdate',
    'onEconomyLivePopoutState',
    'onEconomyLiveCaptureStatus',
    'onEconomyLiveCaptureFrame'
  ]) {
    assert.equal(typeof api[name], 'function', `${name} is exposed`);
  }
  assert.match(preloadSource, /economyLiveStatus: \(\) => call\('economyLive:status'\)/);
  assert.match(preloadSource, /economyLiveStart: \(\) => call\('economyLive:start'\)/);
  assert.match(preloadSource, /economyLiveUninstallGsi: \(\) => call\('economyLive:uninstallGsi'\)/);
  assert.match(preloadSource, /economyLiveSessionReplay: options => call\('economyLive:sessionReplay', options \|\| \{\}\)/);
  assert.match(preloadSource, /onEconomyLiveUpdate: on\('economyLive:update'\)/);
  assert.match(preloadSource, /onEconomyLivePopoutState: on\('economyLive:popoutState'\)/);
  assert.match(preloadSource, /economyLiveCaptureStatus: \(\) => call\('economyLive:captureStatus'\)/);
  assert.match(preloadSource, /economyLiveCaptureConfigure: input => call\('economyLive:captureConfigure', input \|\| \{\}\)/);
  assert.match(preloadSource, /onEconomyLiveCaptureStatus: on\('economyLive:captureStatus'\)/);
  assert.match(preloadSource, /onEconomyLiveCaptureFrame: on\('economyLive:captureFrame'\)/);

  await api.economyLiveStatus();
  await api.economyLiveStart();
  assert.deepEqual(await api.economyLiveConfigureGsi({ port: 3792, observerMode: true }), { port: 3792, changed: true });
  await api.economyLiveUninstallGsi();
  await api.economyLiveGetState({ sessionId: 's1' });
  await api.economyLiveManualGet({});
  await api.economyLiveManualSet({ overrides: { enemy: { money: 3000 } } });
  await api.economyLiveManualClear({});
  await api.economyLiveSessionList();
  await api.economyLiveSessionReplay({ sessionId: 'sess-1' });
  await assert.rejects(() => api.economyLivePopout('toggle'), /popout failed/);
  await api.economyLivePopoutState();
  await api.economyLiveCaptureStatus();
  await api.economyLiveCapturePreflight();
  await api.economyLiveCaptureConfigure({ intervalMs: 500 });
  await api.economyLiveCaptureStart();
  await api.economyLiveCaptureStop();
  await api.economyLiveCaptureScreenshot();
  await api.economyLiveCaptureFrames({ sessionId: 's1' });
  await api.economyLiveCaptureFrameGet({ frameId: 2, includeImage: true });
  assert.deepEqual(
    calls.map(call => call[0]),
    [
      'economyLive:status',
      'economyLive:start',
      'economyLive:configureGsi',
      'economyLive:uninstallGsi',
      'economyLive:getState',
      'economyLive:manualGet',
      'economyLive:manualSet',
      'economyLive:manualClear',
      'economyLive:sessionList',
      'economyLive:sessionReplay',
      'economyLive:popout',
      'economyLive:popoutState',
      'economyLive:captureStatus',
      'economyLive:capturePreflight',
      'economyLive:captureConfigure',
      'economyLive:captureStart',
      'economyLive:captureStop',
      'economyLive:captureScreenshot',
      'economyLive:captureFrames',
      'economyLive:captureFrameGet'
    ]
  );
  assert.deepEqual(calls[4][1], { sessionId: 's1' });
  assert.deepEqual(calls[6][1], { overrides: { enemy: { money: 3000 } } });
  assert.deepEqual(calls[9][1], { sessionId: 'sess-1' });
  assert.deepEqual(calls[14][1], { intervalMs: 500 });
  assert.deepEqual(calls[18][1], { sessionId: 's1' });
  assert.deepEqual(calls[19][1], { frameId: 2, includeImage: true });

  const seen = [];
  const off = api.onEconomyLiveUpdate(payload => seen.push(payload));
  assert.match(preloadSource, /const on = channel => cb =>/);
  assert.equal(typeof off, 'function');
  const handler = [...listeners.get('economyLive:update')][0];
  handler({}, { type: 'snapshot', snapshot: { sessionId: 's1' } });
  assert.deepEqual(seen, [{ type: 'snapshot', snapshot: { sessionId: 's1' } }]);
  off();
  assert.equal(listeners.get('economyLive:update').size, 0);
  api.onEconomyLivePopoutState(() => {});
  assert.equal(listeners.get('economyLive:popoutState').size, 1);
  api.onEconomyLiveCaptureStatus(() => {});
  api.onEconomyLiveCaptureFrame(() => {});
  assert.equal(listeners.get('economyLive:captureStatus').size, 1);
  assert.equal(listeners.get('economyLive:captureFrame').size, 1);
});

test('IPC bridge whitelists each request, persists configured GSI port/observer mode and forwards popout actions', async () => {
  const channels = new Map();
  const handle = (name, fn) => {
    assert.equal(channels.has(name), false, `${name} registered once`);
    channels.set(name, fn);
  };
  const calls = [];
  const service = {
    getStatus: () => {
      calls.push(['getStatus']);
      return { phase: 'running' };
    },
    start: async () => {
      calls.push(['start']);
      return { phase: 'running' };
    },
    configureGsi: async input => {
      calls.push(['configureGsi', input]);
      return { port: input.port || 3791, changed: true, requiresCs2Restart: true };
    },
    uninstallGsi: async () => {
      calls.push(['uninstallGsi']);
      return { cfgInstalled: false, cfgMatchesCurrent: false, requiresCs2Restart: true, removed: true };
    },
    getState: async input => {
      calls.push(['getState', input]);
      return { sessionId: 's1' };
    },
    manualGet: async input => {
      calls.push(['manualGet', input]);
      return { overrides: {}, snapshot: null };
    },
    manualSet: async input => {
      calls.push(['manualSet', input]);
      return { overrides: input.overrides, snapshot: {} };
    },
    manualClear: async input => {
      calls.push(['manualClear', input]);
      return { overrides: {}, snapshot: {} };
    },
    sessionList: async () => {
      calls.push(['sessionList']);
      return { sessions: [] };
    },
    sessionReplay: async input => {
      calls.push(['sessionReplay', input]);
      return { sessionId: input.sessionId, snapshot: {} };
    }
  };
  const popout = {
    handle: input => {
      calls.push(['popout.handle', input]);
      return { open: true, alwaysOnTop: true };
    },
    getState: () => ({ open: false, alwaysOnTop: true, bounds: null, displayId: null })
  };
  const settingsPatches = [];
  registerEconomyLiveIpc({
    handle,
    service,
    popout,
    updateSettings: patch => settingsPatches.push(patch),
    getI18n: () => ({ catalog: { example: { en: 'x', hu: 'y' } }, language: 'en' }),
    log: () => {}
  });
  assert.deepEqual([...channels.keys()].sort(), [
    'economyLive:configureGsi',
    'economyLive:getState',
    'economyLive:i18n',
    'economyLive:manualClear',
    'economyLive:manualGet',
    'economyLive:manualSet',
    'economyLive:popout',
    'economyLive:popoutState',
    'economyLive:sessionList',
    'economyLive:sessionReplay',
    'economyLive:start',
    'economyLive:status',
    'economyLive:uninstallGsi'
  ]);
  assert.deepEqual(await channels.get('economyLive:status')(), { phase: 'running' });
  assert.deepEqual(await channels.get('economyLive:start')(), { phase: 'running' });
  assert.deepEqual(await channels.get('economyLive:i18n')(), { catalog: { example: { en: 'x', hu: 'y' } }, language: 'en' });

  assert.deepEqual(
    await channels.get('economyLive:configureGsi')({
      port: '3794',
      observerMode: true,
      cs2Dir: '/evil',
      cfgDir: '/evil',
      token: 'leak'
    }),
    { port: 3794, changed: true, requiresCs2Restart: true }
  );
  assert.deepEqual(calls.find(c => c[0] === 'configureGsi')[1], { port: 3794, observerMode: true });
  assert.deepEqual(settingsPatches, [{ gsiPort: 3794, observerMode: true }]);
  await assert.rejects(() => channels.get('economyLive:configureGsi')({ port: 'bad' }), /port must be an integer/);
  await assert.rejects(async () => channels.get('economyLive:configureGsi')({ port: 0 }), /port must be an integer/);
  assert.equal(settingsPatches.length, 1, 'invalid config does not persist settings');
  assert.deepEqual(await channels.get('economyLive:uninstallGsi')(), {
    cfgInstalled: false,
    cfgMatchesCurrent: false,
    requiresCs2Restart: true,
    removed: true
  });

  await channels.get('economyLive:getState')({ sessionId: 'sess-1', file: '/etc/passwd' });
  assert.deepEqual(calls.find(c => c[0] === 'getState')[1], { sessionId: 'sess-1' });
  await assert.rejects(async () => channels.get('economyLive:getState')({ sessionId: 5 }), /sessionId must be a string/);
  await channels.get('economyLive:manualGet')({ sessionId: 'sess-1' });
  await channels.get('economyLive:manualSet')({ overrides: { enemyTeam: { averageMoney: '3200', cs2Dir: '/evil' } } });
  const manualSetCall = calls.find(c => c[0] === 'manualSet');
  assert.deepEqual(manualSetCall[1], { overrides: { enemyTeam: { averageMoney: 3200 } } });
  await assert.rejects(async () => channels.get('economyLive:manualSet')({ overrides: { enemyTeam: { averageMoney: -5 } } }), /averageMoney must be/);
  await channels.get('economyLive:manualSet')({ overrides: { enemyTeam: { averageMoney: 2500 }, assumptions: 'single note' } });
  assert.deepEqual(calls.filter(c => c[0] === 'manualSet').at(-1)[1], {
    overrides: { enemyTeam: { averageMoney: 2500 }, assumptions: 'single note' }
  });
  await channels.get('economyLive:manualSet')({ overrides: { team: { averageMoney: 2000 }, assumptions: ['one', 'two'] } });
  assert.deepEqual(calls.filter(c => c[0] === 'manualSet').at(-1)[1], {
    overrides: { team: { averageMoney: 2000 }, assumptions: ['one', 'two'] }
  });
  await channels.get('economyLive:manualClear')({ sessionId: 'sess-1' });
  assert.deepEqual(calls.find(c => c[0] === 'manualClear')[1], { sessionId: 'sess-1' });
  assert.deepEqual(await channels.get('economyLive:sessionList')(), { sessions: [] });
  assert.deepEqual(await channels.get('economyLive:sessionReplay')({ sessionId: 'sess-1' }), { sessionId: 'sess-1', snapshot: {} });
  assert.deepEqual(calls.find(c => c[0] === 'sessionReplay')[1], { sessionId: 'sess-1' });
  await assert.rejects(async () => channels.get('economyLive:sessionReplay')({ sessionId: 5 }), /sessionId must be a string/);

  assert.deepEqual(await channels.get('economyLive:popout')({ action: 'setAlwaysOnTop', alwaysOnTop: false, evil: 1 }), {
    open: true,
    alwaysOnTop: true
  });
  assert.deepEqual(calls.find(c => c[0] === 'popout.handle')[1], { action: 'setAlwaysOnTop', alwaysOnTop: false });
  assert.deepEqual(await channels.get('economyLive:popout')('toggle'), { open: true, alwaysOnTop: true });
  assert.equal(calls.filter(c => c[0] === 'popout.handle')[1][1], 'toggle');
  await assert.rejects(async () => channels.get('economyLive:popout')({ action: 1 }), /Invalid economy pop-out request|Unknown economy pop-out action/);
  assert.deepEqual(await channels.get('economyLive:popoutState')(), { open: false, alwaysOnTop: true, bounds: null, displayId: null });
  assert.equal(normalizePopoutInput('open'), 'open');
  assert.deepEqual(normalizePopoutInput({ action: 'open', alwaysOnTop: true, extra: 1 }), { action: 'open' });
});

test('main.js wires the service/popout lazily, adds thin IPC and stops/cleans up on app quit', () => {
  assert.match(mainSource, /require\('\.\/lib\/gegenschlagService'\)/);
  assert.match(mainSource, /require\('\.\/lib\/economyPopout'\)/);
  assert.match(mainSource, /require\('\.\/lib\/economyLiveIpc'\)/);
  assert.match(mainSource, /economyPopout = createEconomyPopout\(\{/);
  assert.match(mainSource, /BrowserWindow,\s*screen,/);
  assert.match(mainSource, /preload/);
  assert.match(mainSource, /economyLive = createGegenschlagService\(\{/);
  assert.match(mainSource, /getSettings: \(\) => s\(\)/);
  assert.match(mainSource, /getEnv: \(\) => env/);
  assert.match(mainSource, /getUserData: \(\) => app\.getPath\('userData'\)/);
  assert.match(mainSource, /registerEconomyLiveIpc\(\{/);
  assert.match(mainSource, /updateSettings: patch => \{\s*settings\.update\(\{ economyLive:/);
  const appWindowSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'lib', 'appWindow.js'), 'utf8');
  const closedHandler = appWindowSource.slice(appWindowSource.indexOf("win.on('closed'"), appWindowSource.indexOf('win.webContents.once'));
  assert.match(closedHandler, /onClosed\?\.\(\)/);
  assert.match(mainSource, /onClosed: \(\) => economyPopout\?\.destroy\(\)/);
  const allClosed = mainSource.slice(mainSource.indexOf("app.on('window-all-closed'"), mainSource.indexOf("app.on('will-quit'"));
  assert.match(allClosed, /await sessions\.stop\(\{ timeoutMs: 1500 \}\)/);
  assert.match(allClosed, /await economyLive\?\.stop\(\{ timeoutMs: 1500 \}\)/);
  assert.match(allClosed, /economyPopout\?\.destroy\(\)/);
  const willQuit = mainSource.slice(mainSource.indexOf("app.on('will-quit'"));
  assert.match(willQuit, /economyLive\?\.stop\(\{ timeoutMs: 1000 \}\)/);
  // Existing training GSI listener/ownership seams are untouched by the live economy wiring.
  const trainingServiceSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'lib', 'trainingService.js'), 'utf8');
  assert.match(trainingServiceSource, /new GsiClass\(/);
  assert.match(mainSource, /createCs2Ownership\(\)/);
  assert.doesNotMatch(mainSource, /gegenschlag.*training|training.*gegenschlag/i);
});
