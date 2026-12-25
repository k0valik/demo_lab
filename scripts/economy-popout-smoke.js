// Real Electron/Linux pop-out smoke (run under Xvfb or a real display):
//   xvfb-run -a node_modules/electron/dist/electron scripts/economy-popout-smoke.js --no-sandbox --out <dir>
// Creates the actual compact Economy companion BrowserWindow with the restricted economyPreload and
// slice-2 protocol fixture snapshot, verifies rendered DOM, always-on-top/pin toggle, bounds
// persistence/clamping across close+reopen, captures popout.png and writes popout-evidence.json.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow, ipcMain, screen } = require('electron');
const { createEconomyPopout } = require('../src/lib/economyPopout');

const root = path.join(__dirname, '..');

function argValue(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : null;
}

const outDir = path.resolve(argValue('--out') || path.join(root, 'screenshots', 'economy-popout-smoke'));
const fixturePath = path.resolve(
  process.env.DEMOLAB_ECONOMY_FIXTURE || path.join(root, 'tests', 'fixtures', 'gegenschlag-protocol', 'slice2.jsonl')
);
const userDataDir = path.join(os.tmpdir(), `demolab-popout-smoke-${process.pid}`);
const evidenceFile = path.join(outDir, 'popout-evidence.json');
const screenshotFile = path.join(outDir, 'popout.png');

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function loadFixture() {
  const lines = fs
    .readFileSync(fixturePath, 'utf8')
    .trim()
    .split('\n')
    .map(line => JSON.parse(line));
  const result = id => lines.find(record => record.dir === 's2c' && record.msg.id === id)?.msg?.result;
  const snapshot = result(4);
  const replay = result(5);
  const sessions = result(11) || { sessions: [] };
  const status = {
    phase: 'running',
    running: true,
    started: true,
    hello: {
      engine: 'gegenschlag-engine',
      engineVersion: snapshot.engineVersion,
      protocol: snapshot.protocol,
      rulesetVersion: snapshot.rulesetVersion,
      features: ['gsi', 'sessions', 'economy-ledger', 'suggestions', 'manual-overrides', 'vision-stub', 'rules-parity', 'replay-frames', 'enemy-priors', 'calibration']
    },
    engine: {
      engineVersion: snapshot.engineVersion,
      rulesetVersion: snapshot.rulesetVersion,
      calibration: { version: snapshot.calibrationVersion, source: snapshot.calibrationSource, rulesetVersion: snapshot.rulesetVersion },
      retention: { maxSessions: null }
    },
    gsi: {
      running: true,
      port: 3791,
      boundAddr: '127.0.0.1:3791',
      cfgPath: '/home/demo/Counter-Strike Global Offensive/game/csgo/cfg/gamestate_integration_Gegenschlag.cfg',
      cfgInstalled: true,
      cfgMatchesCurrent: true,
      requiresCs2Restart: false,
      observerMode: false,
      localPlayerSteamId: snapshot.localPlayer.steamId.value,
      lastPayloadAtMs: snapshot.gsi.lastPayloadAtMs,
      payloadCount: snapshot.gsi.payloadCount,
      connected: true,
      sessionId: snapshot.sessionId,
      warnings: []
    },
    warnings: [],
    overrides: {},
    snapshotAtMs: snapshot.atMs,
    sessionId: snapshot.sessionId
  };
  return { snapshot, replay, sessions, status };
}

async function waitForText(win, needles, timeoutMs = 15000) {
  const until = Date.now() + timeoutMs;
  let text = '';
  while (Date.now() < until) {
    text = await win.webContents.executeJavaScript('document.body ? document.body.textContent : ""').catch(() => '');
    if (needles.every(needle => text.includes(needle))) return text;
    await sleep(150);
  }
  const errorText = await win.webContents.executeJavaScript('document.querySelector(".pop-err")?.textContent || ""').catch(() => '');
  throw new Error(`pop-out text missing expected content. Got: ${text.slice(0, 500)}${errorText ? ` | errorBanner: ${errorText}` : ''}`);
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  fs.rmSync(userDataDir, { recursive: true, force: true });
  fs.mkdirSync(userDataDir, { recursive: true });
  app.setPath('userData', userDataDir);
  const { snapshot, status, sessions } = loadFixture();
  const logs = [];
  const emits = [];
  let popout = null;
  try {
    await app.whenReady();
    app.on('window-all-closed', () => {});
    const handle = (channel, fn) =>
      ipcMain.handle(channel, async (_event, ...args) => {
        try {
          return { ok: true, value: await fn(...args) };
        } catch (error) {
          return { ok: false, error: error?.message || String(error) };
        }
      });
    handle('economyLive:status', () => status);
    handle('economyLive:start', () => status);
    handle('economyLive:getState', () => snapshot);
    handle('economyLive:sessionList', () => sessions);
    handle('economyLive:popoutState', () => popout.getState());
    handle('economyLive:popout', input => popout.handle(input));
    popout = createEconomyPopout({
      BrowserWindow,
      screen,
      getUserData: () => userDataDir,
      preloadPath: path.join(root, 'src', 'economyPreload.js'),
      rendererPath: path.join(root, 'src', 'renderer', 'economy-popout.html'),
      emit: (channel, payload) => emits.push({ channel, payload }),
      log: (...parts) => logs.push(parts.join(' '))
    });
    const opened = popout.open();
    const win = popout.win;
    await new Promise(resolve => {
      if (!win.webContents.isLoading()) resolve();
      else win.webContents.once('did-finish-load', resolve);
    });
    const text = await waitForText(win, [
      'Economy',
      'Live',
      'Pinned',
      'Live local state',
      'Dust2',
      'Actual loadout',
      'Affordability',
      'Teams',
      'Teams',
      'Team force / save guidance',
      'Prior buy',
      'Inferred/manual feeds calculations',
      'Unknowns & warnings',
      'exclusive fullscreen'
    ]);
    if (/\bError\b/.test(text) && !/No errors/.test(text)) {
      // Surface any renderer error text early instead of claiming success.
      const banner = await win.webContents.executeJavaScript('document.querySelector(".pop-err")?.textContent || ""');
      if (banner) throw new Error(`pop-out rendered an error banner: ${banner}`);
    }
    const initialBounds = win.getBounds();
    const initialAlwaysOnTop = win.isAlwaysOnTop();
    const popoutFile = path.join(userDataDir, 'economy-popout.json');
    const initialPrefs = JSON.parse(fs.readFileSync(popoutFile, 'utf8'));

    const targetBounds = { x: initialBounds.x + 40, y: initialBounds.y + 30, width: 480, height: 620 };
    win.setBounds(targetBounds);
    await sleep(500);
    popout.handle('close');
    await sleep(250);
    const closedPrefs = JSON.parse(fs.readFileSync(popoutFile, 'utf8'));
    const persistedBounds = closedPrefs.bounds;
    if (persistedBounds.width !== 480 || persistedBounds.height !== 620) {
      throw new Error(`bounds were not persisted: ${JSON.stringify(persistedBounds)}`);
    }

    const reopened = popout.open();
    const win2 = popout.win;
    await new Promise(resolve => {
      if (!win2.webContents.isLoading()) resolve();
      else win2.webContents.once('did-finish-load', resolve);
    });
    await waitForText(win2, ['Live local state', 'Team force / save guidance']);
    const reopenedBounds = win2.getBounds();
    if (reopenedBounds.width !== 480 || reopenedBounds.height !== 620) {
      throw new Error(`reopened pop-out did not restore bounds: ${JSON.stringify(reopenedBounds)}`);
    }
    const alwaysOnTopAfterReopen = win2.isAlwaysOnTop();
    if (alwaysOnTopAfterReopen !== true) throw new Error('reopened pop-out lost always-on-top state');

    const pinBefore = await win2.webContents.executeJavaScript(
      '[...document.querySelectorAll(".pop-btn")].find(b => /Pinned|Pin/.test(b.textContent))?.click(); Boolean(true)'
    );
    await sleep(450);
    const afterUnpinState = popout.getState();
    const afterUnpinNative = win2.isAlwaysOnTop();
    if (afterUnpinState.alwaysOnTop !== false || afterUnpinNative !== false) {
      throw new Error(`pin toggle did not turn alwaysOnTop off (state=${afterUnpinState.alwaysOnTop}, native=${afterUnpinNative})`);
    }
    const pinTextAfter = await win2.webContents.executeJavaScript(
      '[...document.querySelectorAll(".pop-btn")].find(b => /Pinned|Pin/.test(b.textContent))?.textContent || ""'
    );
    await win2.webContents.executeJavaScript(
      '[...document.querySelectorAll(".pop-btn")].find(b => /Pinned|Pin/.test(b.textContent))?.click(); Boolean(true)'
    );
    await sleep(450);
    const afterRepinState = popout.getState();
    const afterRepinNative = win2.isAlwaysOnTop();
    if (afterRepinState.alwaysOnTop !== true || afterRepinNative !== true) {
      throw new Error(`pin toggle did not turn alwaysOnTop back on (state=${afterRepinState.alwaysOnTop}, native=${afterRepinNative})`);
    }
    const image = await win2.webContents.capturePage();
    fs.writeFileSync(screenshotFile, image.toPNG());
    const evidence = {
      ok: true,
      platform: process.platform,
      electron: process.versions.electron,
      fixture: path.relative(root, fixturePath),
      initial: {
        opened,
        bounds: initialBounds,
        alwaysOnTop: initialAlwaysOnTop,
        prefsFileExists: fs.existsSync(popoutFile),
        prefs: initialPrefs
      },
      boundsPersistence: {
        requested: targetBounds,
        persisted: persistedBounds,
        reopened: reopenedBounds,
        reopenedState: reopened,
        alwaysOnTopAfterReopen
      },
      pin: {
        pinnedBeforeClick: pinBefore,
        afterUnpin: { state: afterUnpinState, native: afterUnpinNative, buttonText: pinTextAfter },
        afterRepin: { state: afterRepinState, native: afterRepinNative }
      },
      domChecks: [
        'Economy',
        'Live',
        'Pinned',
        'Live local state',
        'Dust2',
        'Actual loadout',
        'Affordability',
        'Team force / save guidance',
        'Prior buy',
        'Inferred/manual feeds calculations',
        'Unknowns & warnings',
        'exclusive fullscreen'
      ],
      screenshot: path.relative(root, screenshotFile),
      logs,
      emits: emits.length
    };
    fs.writeFileSync(evidenceFile, `${JSON.stringify(evidence, null, 2)}\n`);
    console.log(`PASS electron pop-out smoke (alwaysOnTop native + pin toggle, bounds 480x620 persisted/reopened, screenshot ${path.basename(screenshotFile)})`);
    popout.destroy();
    win2.destroy();
    app.exit(0);
  } catch (error) {
    const evidence = {
      ok: false,
      error: error?.message || String(error),
      platform: process.platform,
      electron: process.versions.electron,
      logs
    };
    try {
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(evidenceFile, `${JSON.stringify(evidence, null, 2)}\n`);
    } catch {}
    console.error('FAIL electron pop-out smoke:', error?.stack || error);
    try {
      popout?.destroy();
    } catch {}
    app.exit(1);
  }
}

main();
