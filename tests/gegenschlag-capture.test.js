const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  CAPTURE_FEATURE,
  normalizeCaptureConfigureInput,
  normalizeCaptureFramesInput,
  normalizeCaptureFrameGetInput,
  captureSupportedFromHello,
  captureGuardState,
  sanitizeCapturePreflight,
  safeCaptureError
} = require('../src/lib/gegenschlagCapture');
const { registerEconomyCaptureIpc } = require('../src/lib/economyCaptureIpc');
const { GegenschlagEngineClient, DEFAULT_REQUEST_TIMEOUTS } = require('../src/lib/gegenschlagEngine');
const { createGegenschlagService } = require('../src/lib/gegenschlagService');

const fixture = path.join(__dirname, 'fixtures', 'fake-gegenschlag-engine.js');
const root = path.join(__dirname, '..');
const tempDir = prefix => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

function waitFor(predicate, { timeoutMs = 4000, intervalMs = 15 } = {}) {
  return new Promise((resolve, reject) => {
    const until = Date.now() + timeoutMs;
    const tick = () => {
      try {
        if (predicate()) {
          resolve();
          return;
        }
      } catch {}
      if (Date.now() > until) {
        reject(new Error('waitFor timed out'));
        return;
      }
      setTimeout(tick, intervalMs);
    };
    tick();
  });
}

function setupService({ scenario = 'happy', env = {}, settings = {}, serviceOptions = {}, dir = tempDir('gg-cap-svc-') } = {}) {
  const events = [];
  const logs = [];
  let spawnCount = 0;
  const childEnv = { ...env };
  const svc = createGegenschlagService({
    getSettings: () => ({ gegenschlagEnginePath: process.execPath, economyLive: { gsiPort: 3799 }, ...settings }),
    getEnv: () => ({ cs2Dir: '/CS2', csgoDir: '/CS2/game/csgo' }),
    getUserData: () => dir,
    getAppVersion: () => '9.9.9',
    getResourcesPath: () => path.join(dir, 'resources'),
    getRepoRoot: () => path.join(dir, 'repo'),
    getPlatform: () => 'linux',
    log: (...parts) => logs.push(parts.join(' ')),
    emit: (channel, payload) => events.push({ channel, payload }),
    createClient: (_command, opts) => {
      spawnCount += 1;
      return new GegenschlagEngineClient(process.execPath, {
        ...opts,
        args: [fixture, scenario, ...(opts.args || [])],
        env: childEnv
      });
    },
    restartBaseDelayMs: 40,
    restartMaxDelayMs: 120,
    restartResetMs: 1000,
    maxRestartAttempts: 3,
    ...serviceOptions
  });
  return { svc, events, logs, dir, env: childEnv, getSpawnCount: () => spawnCount };
}

test('capture normalizers whitelist safe fields and reject unsafe/invalid configuration', () => {
  const clean = normalizeCaptureConfigureInput({
    launchMode: 'existing',
    obsExecutable: ' /opt/obs/bin/obs ',
    obsWebSocketPort: '4460',
    webSocketPassword: 'secret-value',
    profileName: 'GegenschlagCapture',
    collectionName: 'Collection 1',
    sceneName: 'Scene-1',
    sourceName: 'Display_1',
    sourceKind: 'xshm_input_v2',
    displayIndex: '2',
    intervalMs: '500',
    captureOnTransitions: false,
    imageFormat: 'PNG',
    imageWidth: '0',
    imageCompressionQuality: '75',
    maxFrames: '50',
    skewToleranceMs: '300',
    requireCleanGame: false,
    requestTimeoutMs: '4000',
    startTimeoutMs: '30000',
    unknownField: 'ignored',
    cs2Dir: '/evil'
  });
  assert.deepEqual(clean, {
    launchMode: 'existing',
    obsExecutable: '/opt/obs/bin/obs',
    obsWebSocketPort: 4460,
    webSocketPassword: 'secret-value',
    profileName: 'GegenschlagCapture',
    collectionName: 'Collection 1',
    sceneName: 'Scene-1',
    sourceName: 'Display_1',
    sourceKind: 'xshm_input_v2',
    displayIndex: 2,
    intervalMs: 500,
    captureOnTransitions: false,
    imageFormat: 'png',
    imageWidth: 0,
    imageCompressionQuality: 75,
    maxFrames: 50,
    skewToleranceMs: 300,
    requireCleanGame: false,
    requestTimeoutMs: 4000,
    startTimeoutMs: 30000
  });
  assert.equal(clean.unknownField, undefined);
  assert.equal(clean.cs2Dir, undefined);

  const invalidCases = [
    [{ launchMode: 'portable' }, /launchMode must be managed or existing/],
    [{ obsWebSocketPort: 0 }, /obsWebSocketPort must be 1..=65535/],
    [{ obsWebSocketPort: 'bad' }, /obsWebSocketPort must be an integer/],
    [{ webSocketPassword: '' }, /webSocketPassword must be 1..=256 characters/],
    [{ sourceKind: 'game_capture' }, /not an allowed display capture kind/],
    [{ sourceKind: 'window_capture' }, /not an allowed display capture kind/],
    [{ displayIndex: 16 }, /displayIndex must be 0..=15/],
    [{ intervalMs: 249 }, /intervalMs must be 250..=60000/],
    [{ intervalMs: 60001 }, /intervalMs must be 250..=60000/],
    [{ imageFormat: 'gif' }, /imageFormat must be one of/],
    [{ imageWidth: 4 }, /imageWidth must be 8..=4096 or 0/],
    [{ imageCompressionQuality: 101 }, /imageCompressionQuality must be -1..=100/],
    [{ maxFrames: 0 }, /maxFrames must be 1..=10000/],
    [{ skewToleranceMs: 60001 }, /skewToleranceMs must be 0..=60000/],
    [{ requireCleanGame: 'yes' }, /requireCleanGame must be true or false/],
    [{ sceneName: 'bad..name' }, /sceneName must be 1..=64 chars/],
    [{ sourceName: 'bad/name' }, /sourceName must be 1..=64 chars/],
    [{ obsExecutable: 5 }, /obsExecutable must be a string/],
    [{ obsExecutable: 'a\0b' }, /control characters/]
  ];
  for (const [input, pattern] of invalidCases) {
    assert.throws(() => normalizeCaptureConfigureInput(input), error => {
      assert.equal(error.code, 'CAPTURE_CONFIG_INVALID');
      assert.match(error.message, pattern);
      return true;
    });
  }
  assert.throws(() => normalizeCaptureConfigureInput([]), error => {
    assert.equal(error.code, 'INVALID_REQUEST');
    assert.match(error.message, /capture configuration must be an object/);
    return true;
  });
  assert.equal(normalizeCaptureConfigureInput({ obsExecutable: '' }).obsExecutable, '');
  assert.equal(normalizeCaptureConfigureInput({ sourceKind: '' }).sourceKind, '');

  assert.deepEqual(normalizeCaptureFramesInput({}), {});
  assert.deepEqual(normalizeCaptureFramesInput({ sessionId: 'sess-1', extra: true }), { sessionId: 'sess-1' });
  assert.throws(() => normalizeCaptureFramesInput({ sessionId: 5 }), error => error.code === 'INVALID_REQUEST');
  assert.deepEqual(normalizeCaptureFrameGetInput({ frameId: '3', includeImage: true, sessionId: 'sess-1' }), {
    sessionId: 'sess-1',
    frameId: 3,
    includeImage: true
  });
  assert.deepEqual(normalizeCaptureFrameGetInput({ frameId: 1 }), { frameId: 1, includeImage: false });
  assert.throws(() => normalizeCaptureFrameGetInput({}), /frameId is required/);
  assert.throws(() => normalizeCaptureFrameGetInput({ frameId: -1 }), /frameId must be a non-negative integer/);
  assert.throws(() => normalizeCaptureFrameGetInput({ frameId: 1, includeImage: 'yes' }), /includeImage must be a boolean/);

  assert.equal(captureSupportedFromHello({ features: ['gsi', CAPTURE_FEATURE] }), true);
  assert.equal(captureSupportedFromHello({ features: ['gsi'] }), false);
  assert.equal(captureSupportedFromHello(null), false);

  assert.deepEqual(captureGuardState({ recordingActive: false, cs2Owner: 'idle' }), {
    recordingActive: false,
    cs2Owner: 'idle',
    startBlocked: false,
    reasonCode: null,
    reason: null
  });
  assert.equal(captureGuardState({ recordingActive: true }).reasonCode, 'CAPTURE_BLOCKED_RECORDING');
  assert.equal(captureGuardState({ cs2Owner: 'recording' }).reasonCode, 'CAPTURE_BLOCKED_RECORDING');
  const ownerBlocked = captureGuardState({ cs2Owner: 'watch' });
  assert.equal(ownerBlocked.startBlocked, true);
  assert.equal(ownerBlocked.reasonCode, 'CAPTURE_BLOCKED_OWNERSHIP');
  assert.match(ownerBlocked.reason, /watch/);

  const preflight = sanitizeCapturePreflight({
    cleanGame: true,
    config: { launchMode: 'managed', webSocketPasswordConfigured: true, webSocketPassword: 'leak', token: 'leak2' }
  });
  assert.deepEqual(preflight, {
    cleanGame: true,
    config: { launchMode: 'managed', passwordConfigured: true }
  });
  assert.equal(JSON.stringify(preflight).includes('leak'), false);
  const safe = safeCaptureError(Object.assign(new Error('password=abc token=xyz failed'), { code: 'CAPTURE_OBS_AUTH_FAILED' }));
  assert.equal(safe.code, 'CAPTURE_OBS_AUTH_FAILED');
  assert.doesNotMatch(safe.message, /abc|xyz/);
  assert.match(safe.message, /\[redacted\]/);

  assert.equal(DEFAULT_REQUEST_TIMEOUTS['capture.start'] >= 60000, true);
  assert.equal(typeof DEFAULT_REQUEST_TIMEOUTS['capture.preflight'], 'number');
});

test('IPC registrar validates capture input and exposes dedicated channels; main wires it thinly', async () => {
  const channels = new Map();
  const calls = [];
  const service = {
    captureStatus: async () => {
      calls.push(['status']);
      return { state: 'idle' };
    },
    capturePreflight: async () => {
      calls.push(['preflight']);
      return { cleanGame: true };
    },
    captureConfigure: async input => {
      calls.push(['configure', input]);
      return { state: 'idle', changed: true };
    },
    captureStart: async () => {
      calls.push(['start']);
      return { state: 'running' };
    },
    captureStop: async () => {
      calls.push(['stop']);
      return { state: 'stopped' };
    },
    captureScreenshot: async () => {
      calls.push(['screenshot']);
      return { frameId: 1 };
    },
    captureFrames: async input => {
      calls.push(['frames', input]);
      return { sessionId: 's1', count: 0, frames: [] };
    },
    captureFrameGet: async input => {
      calls.push(['frameGet', input]);
      return { frameId: 1 };
    }
  };
  const handle = (name, fn) => {
    assert.equal(channels.has(name), false);
    channels.set(name, fn);
  };
  registerEconomyCaptureIpc({ handle, service });
  assert.deepEqual([...channels.keys()].sort(), [
    'economyLive:captureConfigure',
    'economyLive:captureFrameGet',
    'economyLive:captureFrames',
    'economyLive:capturePreflight',
    'economyLive:captureScreenshot',
    'economyLive:captureStart',
    'economyLive:captureStatus',
    'economyLive:captureStop'
  ]);
  assert.deepEqual(await channels.get('economyLive:captureStatus')(), { state: 'idle' });
  assert.deepEqual(await channels.get('economyLive:capturePreflight')(), { cleanGame: true });
  assert.deepEqual(
    await channels.get('economyLive:captureConfigure')({ intervalMs: '500', webSocketPassword: 'pw', extra: 1 }),
    { state: 'idle', changed: true }
  );
  assert.deepEqual(calls.find(c => c[0] === 'configure')[1], { intervalMs: 500, webSocketPassword: 'pw' });
  await assert.rejects(async () => channels.get('economyLive:captureConfigure')({ intervalMs: 10 }), error => error.code === 'CAPTURE_CONFIG_INVALID');
  assert.deepEqual(await channels.get('economyLive:captureStart')(), { state: 'running' });
  assert.deepEqual(await channels.get('economyLive:captureStop')(), { state: 'stopped' });
  assert.deepEqual(await channels.get('economyLive:captureScreenshot')(), { frameId: 1 });
  assert.deepEqual(await channels.get('economyLive:captureFrames')({ sessionId: 's1', extra: true }), {
    sessionId: 's1',
    count: 0,
    frames: []
  });
  assert.deepEqual(calls.find(c => c[0] === 'frames')[1], { sessionId: 's1' });
  assert.deepEqual(
    await channels.get('economyLive:captureFrameGet')({ frameId: '1', includeImage: true, sessionId: 's1' }),
    { frameId: 1 }
  );
  assert.deepEqual(calls.find(c => c[0] === 'frameGet')[1], { sessionId: 's1', frameId: 1, includeImage: true });
  await assert.rejects(async () => channels.get('economyLive:captureFrameGet')({ frameId: 'nope' }), /frameId must be a non-negative integer/);

  const mainSource = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');
  assert.match(mainSource, /require\('\.\/lib\/economyCaptureIpc'\)/);
  assert.match(mainSource, /registerEconomyCaptureIpc\(\{ handle, service: economyLive \}\)/);
  assert.match(mainSource, /getRecordingActive: \(\) => !!recorder \|\| cs2Ownership\.is\('recording'\)/);
  assert.match(mainSource, /getCs2Owner: \(\) => cs2Ownership\.current\(\)/);
  const preloadSource = fs.readFileSync(path.join(root, 'src', 'preload.js'), 'utf8');
  assert.match(preloadSource, /onEconomyLiveCaptureStatus: on\('economyLive:captureStatus'\)/);
  assert.match(preloadSource, /onEconomyLiveCaptureFrame: on\('economyLive:captureFrame'\)/);
  assert.match(preloadSource, /const error = new Error\(r\.error\);[\s\S]*?error\.code = r\.code/);
});

test('capture client methods round-trip against the scripted fake engine without leaking the write-only password', async t => {
  const dir = tempDir('gg-cap-client-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const client = new GegenschlagEngineClient(process.execPath, {
    args: [fixture, 'happy', '--data-dir', path.join(dir, 'data')],
    env: {},
    log: () => {},
    clientVersion: '1.0.1'
  });
  const events = [];
  client.onEvent(message => events.push(message));
  try {
    const hello = await client.hello();
    assert.ok(hello.features.includes('obs-capture'));
    const idle = await client.captureStatus({});
    assert.equal(idle.state, 'idle');
    assert.equal(idle.provider, 'obs-websocket-v5');
    const preflight = await client.capturePreflight({});
    assert.equal(preflight.cleanGame, true);
    assert.equal(preflight.config.webSocketPasswordConfigured, true);
    const configured = await client.captureConfigure({ intervalMs: 500, webSocketPassword: 'never-leak-this' });
    assert.equal(configured.changed, true);
    assert.equal(configured.intervalMs, 500);
    assert.equal(JSON.stringify(configured).includes('never-leak-this'), false);
    const started = await client.captureStart({});
    assert.equal(started.state, 'running');
    assert.equal(started.running, true);
    assert.equal(started.obsVersion, '33.0.3');
    const frame = await client.captureScreenshot({});
    assert.equal(frame.frameId, 1);
    assert.equal(frame.trigger, 'manual');
    assert.equal(frame.correlation.matchQuality, 'within_tolerance');
    await waitFor(() => events.some(event => event.event === 'capture.frame'));
    assert.equal(events.find(event => event.event === 'capture.frame').params.frameId, 1);
    assert.equal(
      events.filter(event => event.event === 'capture.status').some(event => event.params.state === 'running'),
      true
    );
    const frames = await client.captureFrames({});
    assert.equal(frames.count, 1);
    assert.equal(frames.frames[0].frameId, 1);
    const got = await client.captureFrameGet({ frameId: 1, includeImage: true });
    assert.match(got.imageData, /^data:image\/jpeg;base64,/);
    const gotMeta = await client.captureFrameGet({ frameId: 1 });
    assert.equal(gotMeta.imageData, undefined);
    const replay = await client.sessionReplay({ sessionId: 'sess-fake-001' });
    assert.equal(replay.captureFrames.length, 1);
    const stopped = await client.captureStop({});
    assert.equal(stopped.state, 'stopped');
    assert.equal(stopped.running, false);
    await assert.rejects(() => client.captureScreenshot({}), error => error.code === 'CAPTURE_NOT_RUNNING');
  } finally {
    await client.shutdown().catch(() => {});
    client.kill?.();
  }
});

test('capture service gates on obs-capture, caches status/frames, emits events and never leaks secrets', async t => {
  const setup = setupService();
  t.after(async () => {
    await setup.svc.stop();
    fs.rmSync(setup.dir, { recursive: true, force: true });
  });
  const { svc, events, logs } = setup;
  const started = await svc.start();
  assert.equal(started.captureSupported, true);
  assert.equal(started.capture.state, 'idle');

  const preflight = await svc.capturePreflight();
  assert.equal(preflight.cleanGame, true);
  assert.equal(preflight.config.passwordConfigured, true);
  assert.equal(JSON.stringify(preflight).toLowerCase().includes('password'), true);
  assert.equal(JSON.stringify(preflight).includes('webSocketPassword'), false);

  await assert.rejects(() => svc.captureConfigure({ sourceKind: 'game_capture' }), error => error.code === 'CAPTURE_CONFIG_INVALID');
  const configured = await svc.captureConfigure({
    launchMode: 'existing',
    obsWebSocketPort: 4460,
    intervalMs: 500,
    imageFormat: 'png',
    imageWidth: 0,
    maxFrames: 2,
    webSocketPassword: 'super-secret-obs-password'
  });
  assert.equal(configured.changed, true);
  assert.equal(configured.state, 'idle');
  assert.equal(configured.imageFormat, 'png');
  assert.equal(configured.imageWidth, null);
  assert.equal(configured.maxFrames, 2);
  assert.equal(JSON.stringify(configured).includes('super-secret-obs-password'), false);
  assert.equal(svc.getStatus().capture.intervalMs, 500);
  assert.equal(svc.getStatus().capture.maxFrames, 2);
  assert.equal(events.some(event => event.channel === 'economyLive:captureStatus' && event.payload.intervalMs === 500), true);
  assert.equal(events.some(event => event.channel === 'economyLive:update' && event.payload.type === 'capture.status'), true);

  const running = await svc.captureStart();
  assert.equal(running.running, true);
  assert.equal(running.state, 'running');
  const frame = await svc.captureScreenshot();
  assert.equal(frame.frameId, 1);
  assert.equal(frame.sessionId, 'sess-fake-001');
  await waitFor(() => events.some(event => event.channel === 'economyLive:captureFrame' && event.payload.frameId === 1));
  const frameEvent = events.find(event => event.channel === 'economyLive:captureFrame');
  assert.equal(frameEvent.payload.correlation.matchQuality, 'within_tolerance');
  assert.equal(events.some(event => event.channel === 'economyLive:update' && event.payload.type === 'capture.frame'), true);
  const second = await svc.captureScreenshot();
  const third = await svc.captureScreenshot();
  assert.equal([frame.frameId, second.frameId, third.frameId].join(','), '1,2,3');
  const frames = await svc.captureFrames();
  assert.equal(frames.count, 2, 'maxFrames retention evicts the oldest frame');
  assert.deepEqual(
    frames.frames.map(item => item.frameId),
    [2, 3]
  );
  const frameGet = await svc.captureFrameGet({ frameId: 3, includeImage: true });
  assert.match(frameGet.imageData, /^data:image\/jpeg;base64,/);
  await assert.rejects(() => svc.captureFrameGet({ frameId: 1 }), error => error.code === 'FRAME_NOT_FOUND');
  const replay = await svc.sessionReplay({ sessionId: 'sess-fake-001' });
  assert.equal(replay.captureFrames.length, 2);
  const stopped = await svc.captureStop();
  assert.equal(stopped.state, 'stopped');
  assert.equal(stopped.running, false);

  const allEvents = JSON.stringify(events);
  const allLogs = logs.join('\n');
  const allStatus = JSON.stringify(svc.getStatus());
  for (const secret of ['super-secret-obs-password', 'webSocketPassword']) {
    assert.equal(allEvents.includes(secret), false, `${secret} not in events`);
    assert.equal(allLogs.includes(secret), false, `${secret} not in logs`);
    assert.equal(allStatus.includes(secret), false, `${secret} not in status`);
  }
});

test('capture service feature-gates old engines and respects recording/CS2 ownership guards', async t => {
  const unsupported = setupService({ scenario: 'capture-unsupported' });
  t.after(async () => {
    await unsupported.svc.stop();
    fs.rmSync(unsupported.dir, { recursive: true, force: true });
  });
  const started = await unsupported.svc.start();
  assert.equal(started.captureSupported, false);
  await assert.rejects(() => unsupported.svc.captureStatus(), error => error.code === 'CAPTURE_UNSUPPORTED');
  await assert.rejects(() => unsupported.svc.captureStart(), error => error.code === 'CAPTURE_UNSUPPORTED');

  let recordingActive = true;
  let cs2Owner = 'idle';
  const guarded = setupService({
    serviceOptions: {
      getRecordingActive: () => recordingActive,
      getCs2Owner: () => cs2Owner
    }
  });
  t.after(async () => {
    await guarded.svc.stop();
    fs.rmSync(guarded.dir, { recursive: true, force: true });
  });
  const guardStatus = await guarded.svc.start();
  assert.equal(guardStatus.captureGuard.startBlocked, true);
  assert.equal(guardStatus.captureGuard.reasonCode, 'CAPTURE_BLOCKED_RECORDING');
  await assert.rejects(() => guarded.svc.captureStart(), error => {
    assert.equal(error.code, 'CAPTURE_BLOCKED_RECORDING');
    assert.match(error.message, /Recording is active/);
    return true;
  });
  recordingActive = false;
  cs2Owner = 'watch';
  const ownerStatus = guarded.svc.getStatus();
  assert.equal(ownerStatus.captureGuard.reasonCode, 'CAPTURE_BLOCKED_OWNERSHIP');
  await assert.rejects(() => guarded.svc.captureStart(), error => {
    assert.equal(error.code, 'CAPTURE_BLOCKED_OWNERSHIP');
    assert.match(error.message, /watch/);
    return true;
  });
  cs2Owner = 'idle';
  const startedCapture = await guarded.svc.captureStart();
  assert.equal(startedCapture.running, true);
  assert.equal(guarded.events.some(event => event.payload?.type === 'warning' && event.payload.warning?.code === 'CAPTURE_BLOCKED_RECORDING'), true);
});

test('capture service surfaces HLAE guard blocks, no-session errors and coded start failures', async t => {
  const hlae = setupService({ scenario: 'capture-hlae' });
  t.after(async () => {
    await hlae.svc.stop();
    fs.rmSync(hlae.dir, { recursive: true, force: true });
  });
  await hlae.svc.start();
  const preflight = await hlae.svc.capturePreflight();
  assert.equal(preflight.hlaeDetected, true);
  assert.equal(preflight.cleanGame, false);
  await assert.rejects(() => hlae.svc.captureStart(), error => {
    assert.equal(error.code, 'CAPTURE_HLAE_DETECTED');
    return true;
  });
  await waitFor(() => hlae.events.some(event => event.channel === 'economyLive:captureStatus' && event.payload.state === 'blocked'));
  assert.equal(hlae.svc.getStatus().capture.state, 'blocked');
  assert.equal(hlae.svc.getStatus().capture.warnings.some(item => item.code === 'CAPTURE_HLAE_DETECTED'), true);

  const noSession = setupService({ scenario: 'no-session' });
  t.after(async () => {
    await noSession.svc.stop();
    fs.rmSync(noSession.dir, { recursive: true, force: true });
  });
  await noSession.svc.start();
  const running = await noSession.svc.captureStart();
  assert.equal(running.running, true);
  assert.equal(running.sessionId, null);
  await assert.rejects(() => noSession.svc.captureScreenshot(), error => error.code === 'NO_ACTIVE_SESSION');
  await assert.rejects(() => noSession.svc.captureFrames(), error => error.code === 'NO_ACTIVE_SESSION');

  const failing = setupService({ env: { FAKE_GEGENSCHLAG_CAPTURE_START_ERROR: 'CAPTURE_DISPLAY_NOT_FOUND' } });
  t.after(async () => {
    await failing.svc.stop();
    fs.rmSync(failing.dir, { recursive: true, force: true });
  });
  await failing.svc.start();
  await assert.rejects(() => failing.svc.captureStart(), error => {
    assert.equal(error.code, 'CAPTURE_DISPLAY_NOT_FOUND');
    assert.equal(error.method, 'capture.start');
    return true;
  });
  await waitFor(() => failing.svc.getStatus().capture?.state === 'error');
  assert.equal(failing.svc.getStatus().capture.state, 'error');
  assert.equal(failing.svc.getStatus().capture.warnings.some(item => item.code === 'CAPTURE_DISPLAY_NOT_FOUND'), true);
  assert.equal(failing.events.some(event => event.payload?.type === 'warning' && event.payload.warning?.code === 'CAPTURE_DISPLAY_NOT_FOUND'), true);
});

test('new OBS capture UI copy is localized in English and Hungarian', () => {
  const { loadCatalog, createTranslator } = require('../src/lib/i18n');
  const tr = createTranslator({ catalog: loadCatalog(), language: 'hu' });
  assert.equal(tr.tr('OBS display capture'), 'OBS képernyőrögzítés');
  assert.equal(tr.tr('OBS capture'), 'OBS rögzítés');
  assert.equal(tr.tr('Preflight'), 'Előellenőrzés');
  assert.equal(tr.tr('Refresh capture'), 'Rögzítés frissítése');
  assert.equal(tr.tr('Capture settings'), 'Rögzítési beállítások');
  assert.equal(tr.tr('Capture status'), 'Rögzítés állapota');
  assert.equal(tr.tr('Captured frames'), 'Rögzített képkockák');
  assert.equal(tr.tr('Start capture'), 'Rögzítés indítása');
  assert.equal(tr.tr('Stop capture'), 'Rögzítés leállítása');
  assert.equal(tr.tr('Take screenshot'), 'Képernyőkép készítése');
  assert.equal(tr.tr('Apply capture settings'), 'Rögzítési beállítások alkalmazása');
  assert.equal(tr.tr('Capture on transitions'), 'Rögzítés átmenetekkor');
  assert.equal(tr.tr('Require clean game'), 'Tiszta játék megkövetelése');
  assert.equal(tr.tr('Within skew tolerance'), 'Eltérés-tűrésen belül');
  assert.equal(tr.tr('Outside skew tolerance (uncorrelated)'), 'Eltérés-tűrésen kívül (nem korrelált)');
  assert.equal(tr.tr('No GSI payload (uncorrelated)'), 'Nincs GSI payload (nem korrelált)');
  assert.equal(tr.tr('Managed (sidecar launches isolated OBS)'), 'Kezelt (a sidecar izolált OBS-t indít)');
  assert.equal(tr.tr('Existing OBS WebSocket server'), 'Meglévő OBS WebSocket szerver');
  assert.equal(tr.tr('Timed'), 'Időzített');
  assert.equal(tr.tr('Manual'), 'Kézi');
  assert.equal(tr.tr('Transition'), 'Átmenet');
  assert.equal(tr.tr('Local OBS display capture only (no injection/HLAE/Game Capture). VAC not formally guaranteed; Windows/CS2 validation pending. Settings live in the Economy tab.'), 'Csak helyi OBS képernyőrögzítés (nincs injektálás/HLAE/Game Capture). A VAC nincs formálisan garantálva; a Windows/CS2 validáció még hátravan. A beállítások a Gazdaság fülön vannak.');
  assert.equal(tr.tr('OBS capture is not supported by this sidecar build (obs-capture feature missing).'), 'Ez a sidecar build nem támogatja az OBS rögzítést (hiányzik az obs-capture funkció).');
  assert.equal(tr.tr('Recording is active; stop the recording before starting OBS capture.'), 'Felvétel fut; az OBS rögzítés indítása előtt állítsd le a felvételt.');
  assert.equal(tr.tr('OBS version differs from the pinned target (33.0.3).'), 'Az OBS verzió eltér a rögzített céltól (33.0.3).');
  assert.match(tr.tr('Start OBS display capture? The sidecar will launch or connect to OBS and capture display frames locally.'), /Elindítod az OBS képernyőrögzítést/);
  assert.equal(tr.tr('GPU'), 'GPU');
  // Renderer catalog lookup resolves the same new keys.
  const vm = require('node:vm');
  const i18next = require('i18next');
  const context = vm.createContext({ i18next, document: { documentElement: {}, querySelectorAll: () => [] } });
  vm.runInContext(`${fs.readFileSync(path.join(root, 'src', 'renderer', 'i18n.js'), 'utf8')}\nthis.__i18n = { I18n, trText };`, context);
  context.__i18n.I18n.init(loadCatalog(), { language: 'hu', locale: 'hu-HU' });
  assert.equal(context.__i18n.trText('OBS display capture'), 'OBS képernyőrögzítés');
  assert.equal(context.__i18n.trText('Preflight'), 'Előellenőrzés');
  assert.equal(context.__i18n.trText('Within skew tolerance'), 'Eltérés-tűrésen belül');
});
