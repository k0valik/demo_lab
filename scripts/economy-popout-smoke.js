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
  const slice3Path = path.join(path.dirname(fixturePath), 'slice3.jsonl');
  let captureStatus = null;
  let capturePreflight = null;
  let captureFrame = null;
  let captureImage = null;
  if (fs.existsSync(slice3Path)) {
    const lines3 = fs
      .readFileSync(slice3Path, 'utf8')
      .trim()
      .split('\n')
      .map(line => JSON.parse(line));
    const s3 = id => lines3.find(record => record.dir === 's2c' && record.msg.id === id)?.msg?.result;
    captureStatus = s3(2);
    capturePreflight = s3(3);
    captureFrame = s3(6);
    const sample = path.join(root, 'tests', 'fixtures', 'gegenschlag-capture', 'frame-sample.jpg');
    captureImage = fs.existsSync(sample)
      ? `data:image/jpeg;base64,${fs.readFileSync(sample).toString('base64')}`
      : s3(8)?.imageData || null;
    if (captureStatus && captureFrame) {
      captureFrame = { ...captureFrame, sessionId: captureStatus.sessionId || captureFrame.sessionId };
      captureStatus = { ...captureStatus, lastFrame: captureFrame, framesCaptured: 1, framesEvicted: 0, framesSkipped: 0 };
    }
  }
  const slice5Path = path.join(path.dirname(fixturePath), 'slice5.jsonl');
  if (fs.existsSync(slice5Path)) {
    const lines5 = fs
      .readFileSync(slice5Path, 'utf8')
      .trim()
      .split('\n')
      .map(line => JSON.parse(line));
    const s5 = id => lines5.find(record => record.dir === 's2c' && record.msg.id === id)?.msg?.result;
    const estimate = s5(3);
    const forecast = s5(4);
    const observe = s5(5);
    if (estimate?.estimates) snapshot.economyEstimates = estimate.estimates;
    if (forecast?.forecasts) snapshot.economyForecasts = forecast.forecasts;
    if (observe?.summary) snapshot.economyObservations = observe.summary;
    if (observe?.adaptivePolicy) snapshot.economyAdaptive = observe.adaptivePolicy;
    if (observe?.behaviorOverlay) snapshot.behaviorOverlay = observe.behaviorOverlay;
  }
  const iteration4Path = path.join(root, 'tests', 'fixtures', 'gegenschlag-iteration4', 'fixtures.json');
  if (fs.existsSync(iteration4Path)) {
    const iteration4 = JSON.parse(fs.readFileSync(iteration4Path, 'utf8'));
    if (iteration4.calibratedForecastResult?.forecasts) snapshot.economyForecasts = iteration4.calibratedForecastResult.forecasts;
  }
  const status = {
    phase: 'running',
    running: true,
    started: true,
    hello: {
      engine: 'gegenschlag-engine',
      engineVersion: snapshot.engineVersion,
      protocol: snapshot.protocol,
      rulesetVersion: snapshot.rulesetVersion,
      features: [
        'gsi',
        'sessions',
        'economy-ledger',
        'suggestions',
        'manual-overrides',
        'vision-stub',
        'rules-parity',
        'replay-frames',
        'enemy-priors',
        'calibration',
        'enemy-economy',
        'obs-capture',
        'economy-foundation',
        'economy-forecast',
        'economy-observations',
        'economy-adaptive',
        'economy-smoothing'
      ]
    },
    economyFeatures: { foundation: true, forecast: true, observations: true, adaptive: true, smooth: true, smoothing: true },
    vision: { available: false, provider: 'stub', capabilities: [] },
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
    platform: process.platform,
    capture: captureStatus,
    captureSupported: !!captureStatus,
    captureGuard: { recordingActive: false, cs2Owner: 'idle', startBlocked: false, reasonCode: null, reason: null },
    snapshotAtMs: snapshot.atMs,
    sessionId: snapshot.sessionId
  };
  return { snapshot, replay, sessions, status, captureStatus, capturePreflight, captureFrame, captureImage };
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
  const missing = needles.filter(needle => !text.includes(needle));
  throw new Error(
    `pop-out text missing expected content: ${missing.join(', ')}. Got: ${text.slice(0, 500)}${errorText ? ` | errorBanner: ${errorText}` : ''}`
  );
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  fs.rmSync(userDataDir, { recursive: true, force: true });
  fs.mkdirSync(userDataDir, { recursive: true });
  app.setPath('userData', userDataDir);
  const { snapshot, status, sessions, captureStatus, capturePreflight, captureFrame, captureImage } = loadFixture();
  const logs = [];
  const emits = [];
  const captureCalls = [];
  const captureFrames = captureFrame ? [{ ...captureFrame }] : [];
  let captureState = captureStatus ? { ...captureStatus } : null;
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
    handle('economyLive:i18n', () => ({
      catalog: JSON.parse(fs.readFileSync(path.join(root, 'src', 'locales', 'en-hu.json'), 'utf8')),
      systemLocale: 'en-US',
      language: 'en',
      forcedLanguage: ['en', 'hu'].includes(process.env.DEMOLAB_POPOUT_LANG) ? process.env.DEMOLAB_POPOUT_LANG : ''
    }));
    handle('economyLive:captureStatus', () => {
      captureCalls.push('status');
      return captureState;
    });
    handle('economyLive:capturePreflight', () => {
      captureCalls.push('preflight');
      return capturePreflight;
    });
    handle('economyLive:captureFrames', () => ({ sessionId: captureStatus?.sessionId || '', count: captureFrames.length, frames: captureFrames.map(f => ({ ...f })) }));
    handle('economyLive:captureFrameGet', input => {
      captureCalls.push('frameGet');
      const frame = captureFrames.find(item => item.frameId === input?.frameId) || captureFrames[0] || captureFrame;
      return { ...frame, imageData: captureImage };
    });
    handle('economyLive:captureStart', () => {
      captureCalls.push('start');
      captureState = { ...captureState, state: 'running', running: true, connected: true, obsRunning: true };
      return captureState;
    });
    handle('economyLive:captureStop', () => {
      captureCalls.push('stop');
      captureState = { ...captureState, state: 'stopped', running: false, connected: false, obsRunning: false };
      return captureState;
    });
    handle('economyLive:captureScreenshot', () => {
      captureCalls.push('screenshot');
      const next = { ...captureFrame, frameId: (captureFrames.at(-1)?.frameId || 0) + 1, trigger: 'manual' };
      captureFrames.push(next);
      captureState = { ...captureState, framesCaptured: captureFrames.length, lastFrame: next };
      return next;
    });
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
      'OBS capture',
      'Format / width',
      '#1',
    'Trigger',
    'Timed',
      'GSI corr.',
      'Within tolerance',
      'Local OBS display capture only',
      'Teams',
      'Teams',
      'Team force / save guidance',
      'Prior buy',
      'Inferred/manual feeds calculations',
      'Generic estimates & forecast',
      'Causal forecasts & scenarios',
      'Outcome model',
      'future-outcome-2025.12.2',
      'Outcome class probabilities',
      'Calibrated outcome model probabilities',
      'Adaptive policy',
      'Saved-session post-match smoothing runs from the main Economy page (deterministic, read-only, non-causal).',
      'Unknowns & warnings',
      'exclusive fullscreen'
    ]);
    if (/\bError\b/.test(text) && !/No errors/.test(text)) {
      // Surface any renderer error text early instead of claiming success.
      const banner = await win.webContents.executeJavaScript('document.querySelector(".pop-err")?.textContent || ""');
      if (banner) throw new Error(`pop-out rendered an error banner: ${banner}`);
    }
    const hasCapturePreview = await win.webContents.executeJavaScript(
      'Boolean(document.querySelector("img.pop-capture-img")) && (document.querySelector("img.pop-capture-img")?.naturalWidth || 0) > 0'
    );
    if (!hasCapturePreview) throw new Error('pop-out capture preview image did not load');
    const clickCaptureButton = async label =>
      win.webContents.executeJavaScript(
        `[...document.querySelectorAll(".pop-capture-actions .pop-btn")].find(b => b.textContent.trim() === ${JSON.stringify(label)})?.click(); Boolean(true)`
      );
    await clickCaptureButton('Preflight');
    await sleep(350);
    if (!captureCalls.includes('preflight')) throw new Error('pop-out capture preflight action did not reach main');
    const confirmAction = async () => {
      const confirmVisible = await win.webContents.executeJavaScript('Boolean(document.querySelector(".pop-confirm"))');
      if (!confirmVisible) throw new Error('pop-out capture action did not ask for confirmation');
      await win.webContents.executeJavaScript(
        '[...document.querySelectorAll(".pop-confirm .pop-btn")].find(b => b.textContent.trim() === "Confirm")?.click(); Boolean(true)'
      );
    };
    await clickCaptureButton('Stop');
    await sleep(200);
    await confirmAction();
    await sleep(350);
    if (!captureCalls.includes('stop')) throw new Error('pop-out confirmed stop did not reach main');
    await clickCaptureButton('Start');
    await sleep(200);
    await confirmAction();
    await sleep(350);
    if (!captureCalls.includes('start')) throw new Error('pop-out confirmed start did not reach main');
    await clickCaptureButton('Shot');
    await sleep(200);
    await confirmAction();
    await sleep(500);
    if (!captureCalls.includes('screenshot')) throw new Error('pop-out confirmed screenshot did not reach main');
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
    await waitForText(win2, ['Live local state', 'OBS capture', 'GSI corr.', 'Team force / save guidance', 'Generic estimates & forecast', 'Outcome model']);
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
    const foundationScreenshotFile = path.join(outDir, 'popout-foundation.png');
    let foundationRendered = false;
    try {
      foundationRendered = await win2.webContents.executeJavaScript(
        'const card = document.querySelector(".pop-foundation-card"); if (card) card.scrollIntoView({ block: "start" }); Boolean(card)'
      );
      if (foundationRendered) {
        await sleep(300);
        const foundationImage = await win2.webContents.capturePage();
        fs.writeFileSync(foundationScreenshotFile, foundationImage.toPNG());
      }
    } catch {}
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
        'OBS capture',
        'Format / width',
        '#1',
    'Trigger',
    'Timed',
        'GSI corr.',
        'Within tolerance',
        'Local OBS display capture only',
        'Team force / save guidance',
        'Prior buy',
        'Inferred/manual feeds calculations',
        'Generic estimates & forecast',
        'Causal forecasts & scenarios',
        'Outcome model',
        'future-outcome-2025.12.2',
        'Outcome class probabilities',
        'Calibrated outcome model probabilities',
        'Adaptive policy',
        'Unknowns & warnings',
        'exclusive fullscreen'
      ],
      capture: {
        previewLoaded: hasCapturePreview,
        calls: captureCalls,
        preflightConfirmed: captureCalls.includes('preflight'),
        stopConfirmed: captureCalls.includes('stop'),
        startConfirmed: captureCalls.includes('start'),
        screenshotConfirmed: captureCalls.includes('screenshot')
      },
      screenshot: path.relative(root, screenshotFile),
      foundationScreenshot: foundationRendered ? path.relative(root, foundationScreenshotFile) : null,
      foundationRendered,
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
