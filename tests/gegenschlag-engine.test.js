const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  GegenschlagEngineClient,
  engineName,
  resolveEnginePath,
  resolveEnginePathInfo,
  normalizeProtocolError,
  DEFAULT_REQUEST_TIMEOUTS
} = require('../src/lib/gegenschlagEngine');

const fixture = path.join(__dirname, 'fixtures', 'fake-gegenschlag-engine.js');
const tempDir = prefix => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function waitFor(predicate, { timeoutMs = 3000, intervalMs = 15 } = {}) {
  return new Promise((resolve, reject) => {
    const until = Date.now() + timeoutMs;
    const tick = () => {
      if (predicate()) {
        resolve();
        return;
      }
      if (Date.now() > until) {
        reject(new Error('waitFor timed out'));
        return;
      }
      setTimeout(tick, intervalMs);
    };
    tick();
  });
}

function spawnClient(scenario = 'happy', extra = {}, opts = {}) {
  return new GegenschlagEngineClient(process.execPath, {
    args: [fixture, scenario, ...(extra.args || [])],
    env: extra.env || {},
    ...opts
  });
}

test('engine name and path resolution follow env, settings, packaged and dev candidates', () => {
  assert.equal(engineName('win32'), 'gegenschlag-engine.exe');
  assert.equal(engineName('linux'), 'gegenschlag-engine');

  const root = tempDir('gg-resolve-');
  try {
    const repo = path.join(root, 'repo');
    const resources = path.join(root, 'resources');
    const settingsBin = path.join(root, 'settings-engine');
    const envBin = path.join(root, 'env-engine');
    const packagedBin = path.join(resources, 'gegenschlag-engine', 'gegenschlag-engine');
    const devBin = path.join(repo, 'build', 'gegenschlag-engine', 'gegenschlag-engine');
    const siblingBin = path.join(root, 'Gegenschlag', 'target', 'release', 'gegenschlag-engine');
    for (const file of [settingsBin, envBin, packagedBin, devBin, siblingBin]) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, 'fake');
    }
    const base = { resourcesPath: resources, repoRoot: repo, platform: 'linux', env: {} };
    assert.equal(resolveEnginePathInfo({ ...base, env: { DEMOLAB_GEGENSCHLAG_ENGINE: envBin }, settings: { gegenschlagEnginePath: settingsBin } }).path, envBin);
    assert.equal(resolveEnginePath({ ...base, settings: { gegenschlagEnginePath: settingsBin } }), settingsBin);
    assert.equal(resolveEnginePath(base), packagedBin);
    fs.rmSync(packagedBin);
    assert.equal(resolveEnginePath(base), devBin);
    fs.rmSync(devBin);
    assert.equal(resolveEnginePath(base), siblingBin);
    fs.rmSync(siblingBin);

    const missing = resolveEnginePathInfo(base);
    assert.equal(missing.path, null);
    assert.match(missing.error, /Gegenschlag engine \(gegenschlag-engine\) was not found/);
    assert.match(missing.error, /DEMOLAB_GEGENSCHLAG_ENGINE/);
    assert.ok(missing.checked.length >= 4);
    const win = resolveEnginePathInfo({ ...base, platform: 'win32' });
    assert.match(win.error, /gegenschlag-engine\.exe/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('protocol error mapping preserves code, message, details and method', () => {
  const error = normalizeProtocolError({ code: 'GSI_CFG_WRITE_FAILED', message: 'cannot write cfg', details: { path: '/x' } }, 'gsi.configure');
  assert.equal(error.message, 'cannot write cfg');
  assert.equal(error.code, 'GSI_CFG_WRITE_FAILED');
  assert.equal(error.method, 'gsi.configure');
  assert.deepEqual(error.details, { path: '/x' });
  assert.equal(error.remote, true);
  const fallback = normalizeProtocolError(null, 'session.list');
  assert.equal(fallback.message, 'session.list failed');
  assert.equal(fallback.remote, true);
  assert.equal(DEFAULT_REQUEST_TIMEOUTS.hello, 15000);
});

test('client handshake, convenience methods, events, stderr log and shutdown round-trip', async () => {
  const dir = tempDir('gg-client-');
  const dump = path.join(dir, 'requests.ndjson');
  const logs = [];
  const client = spawnClient(
    'events',
    { args: ['--data-dir', path.join(dir, 'data')], env: { FAKE_GEGENSCHLAG_DUMP: dump, FAKE_GEGENSCHLAG_LEAK_TOKEN: '1' } },
    { log: line => logs.push(line), clientVersion: '1.0.1' }
  );
  const events = [];
  const off = client.onEvent(message => events.push(message));
  try {
    const hello = await client.hello();
    assert.equal(hello.engine, 'gegenschlag-engine');
    assert.equal(hello.protocol, 0);
    assert.equal(hello.rulesetVersion, 'cs2-2025.12');
    assert.ok(hello.features.includes('gsi'));
    assert.ok(hello.features.includes('manual-overrides'));
    const requests = fs
      .readFileSync(dump, 'utf8')
      .trim()
      .split('\n')
      .map(line => JSON.parse(line));
    assert.deepEqual(requests[0], { method: 'hello', params: { client: 'demolab', clientVersion: '1.0.1' } });

    const status = await client.engineStatus();
    assert.equal(status.engineVersion, '0.1.0');
    assert.equal(status.dataDir, path.join(dir, 'data'));
    const gsi = await client.gsiStatus();
    assert.equal(gsi.port, 3791);
    assert.equal(gsi.running, true);

    await waitFor(() => events.some(e => e.event === 'economy.snapshot') && events.some(e => e.event === 'warning'));
    const snapEvent = events.find(e => e.event === 'economy.snapshot');
    assert.equal(snapEvent.params.match.map.value, 'de_dust2');
    assert.ok(snapEvent.params.seq >= 2);
    assert.equal(events.find(e => e.event === 'warning').params.code, 'GSI_CFG_RESTART_NEEDED');
    assert.match(events.find(e => e.event === 'warning').params.message, /Restart CS2/);

    const configured = await client.gsiConfigure({ port: 3793, observerMode: true });
    assert.equal(configured.port, 3793);
    assert.equal(configured.observerMode, true);
    assert.equal(configured.changed, true);
    assert.equal(configured.requiresCs2Restart, true);
    const same = await client.gsiConfigure({ port: 3793, observerMode: true });
    assert.equal(same.changed, false);

    const state = await client.economyGetState({});
    assert.equal(state.localPlayer.money.value, 3500);
    assert.equal(state.localPlayer.buyTag.value, 'full');
    assert.equal(state.localPlayer.buyTag.source, 'inferred');
    assert.equal(state.localPlayer.buyTag.confidence, 'low');
    assert.equal(state.match.round.value, 5);
    assert.equal(state.team.label.value, null);
    assert.equal(state.enemyTeam.side.value, null);
    assert.equal(state.enemyEstimates.buyTag.value, null);
    const manual = await client.manualSet({
      overrides: {
        enemyTeam: {
          label: 'Enemy',
          averageMoney: 3100,
          equipmentValue: 2200,
          buyTag: 'force',
          weapons: ['ak47', 'flashbang'],
          armor: 100,
          helmet: true,
          defuseKit: false,
          alive: true,
          side: 'T',
          notes: 'estimated'
        }
      }
    });
    assert.equal(manual.enemyTeam.estimatedAverageMoney.value, 3100);
    assert.equal(manual.enemyTeam.estimatedAverageMoney.source, 'manual');
    assert.equal(manual.enemyTeam.estimatedAverageMoney.confidence, 'high');
    assert.equal(manual.enemyTeam.label.value, 'Enemy');
    assert.equal(manual.enemyTeam.side.value, 'T');
    assert.equal(manual.enemyTeam.weapons.value[0], 'ak47');
    assert.equal(manual.enemyTeam.armor.value, 100);
    assert.equal(manual.enemyTeam.helmet.value, true);
    assert.equal(manual.enemyTeam.defuseKit.value, false);
    assert.equal(manual.enemyTeam.alive.value, true);
    assert.equal(manual.enemyTeam.notes, 'estimated');
    assert.equal(manual.enemyEstimates.averageMoney.value, 3100);
    assert.equal(manual.overrides.active, true);
    assert.equal(manual.overrides.summary.enemyTeam.averageMoney, 3100);
    const got = await client.manualGet({});
    assert.equal(got.overrides.enemyTeam.label, 'Enemy');
    assert.equal(got.sessionId, 'sess-fake-001');
    const cleared = await client.manualClear({});
    assert.equal(cleared.overrides.active, false);
    assert.deepEqual(cleared.overrides.summary, {});
    assert.equal(cleared.enemyTeam.estimatedAverageMoney.value, null);
    assert.equal(cleared.enemyTeam.notes, undefined);
    const sessions = await client.sessionList({});
    assert.equal(sessions.sessions.length, 2);
    assert.equal(sessions.sessions[0].mapName, 'de_dust2');
    assert.equal(sessions.sessions[1].sessionId, 'sess-fake-old');
    const vision = await client.visionStatus({});
    assert.equal(vision.available, false);

    await assert.rejects(() => client.request('does.not.exist', {}), error => {
      assert.equal(error.code, 'UNKNOWN_METHOD');
      assert.match(error.message, /Unknown method/);
      return true;
    });
    assert.equal(await client.shutdown().then(() => true), true);
    const exit = await client.closed;
    assert.equal(exit.code, 0);
    assert.ok(logs.some(line => /token=fake-secret-token/.test(line)), 'stderr is logged through the client log callback');
  } finally {
    off();
    client.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('client survives chunked stdout lines and malformed/oversized lines', async () => {
  const logs = [];
  const chunked = spawnClient('chunked', {}, { log: line => logs.push(line) });
  try {
    assert.equal((await chunked.hello()).protocol, 0);
  } finally {
    chunked.close();
  }
  const malformedLogs = [];
  const malformed = spawnClient('malformed-hello', {}, { log: line => malformedLogs.push(line) });
  try {
    assert.equal((await malformed.hello()).engine, 'gegenschlag-engine');
    assert.ok(malformedLogs.some(line => /malformed stdout line/.test(line)));
  } finally {
    malformed.close();
  }
  const oversizedLogs = [];
  const oversized = spawnClient('oversized-hello', {}, { log: line => oversizedLogs.push(line), maxLineLength: 512 });
  try {
    assert.equal((await oversized.hello()).engine, 'gegenschlag-engine');
    assert.ok(oversizedLogs.some(line => /oversized stdout line/.test(line)));
  } finally {
    oversized.close();
  }
});

test('request timeouts abort pending requests and kill the sidecar; hello timeout is clear', async () => {
  const logs = [];
  const stubborn = spawnClient('hello-timeout', {}, { log: line => logs.push(line), helloTimeoutMs: 80 });
  await assert.rejects(
    () => stubborn.hello(),
    error => {
      assert.equal(error.code, 'REQUEST_TIMEOUT');
      assert.equal(error.method, 'hello');
      assert.match(error.message, /timed out after 80 ms/);
      return true;
    }
  );
  await Promise.race([stubborn.closed, wait(1500)]);
  assert.equal(stubborn.exited, true);
  await assert.rejects(() => stubborn.engineStatus(), /cannot send engine\.status/);

  const silent = spawnClient('silent-after-hello', {}, { helloTimeoutMs: 1000 });
  try {
    await silent.hello();
    const controller = new AbortController();
    const pending = silent.request('engine.status', {}, { timeoutMs: 2000, signal: controller.signal });
    setTimeout(() => controller.abort(), 20);
    await assert.rejects(() => pending, error => {
      assert.equal(error.code, 'ABORTED');
      assert.equal(error.method, 'engine.status');
      return true;
    });
    const timedOut = silent.request('engine.status', {}, { timeoutMs: 60 });
    await assert.rejects(() => timedOut, error => {
      assert.equal(error.code, 'REQUEST_TIMEOUT');
      assert.equal(error.method, 'engine.status');
      return true;
    });
    await wait(30);
    assert.equal(silent.exited, true);
  } finally {
    silent.kill();
  }
});

test('client preserves explicit null results and exposes no-session protocol edges', async () => {
  const client = spawnClient('no-session');
  try {
    assert.equal((await client.hello()).engine, 'gegenschlag-engine');
    assert.equal(await client.economyGetState({}), null);
    const manual = await client.manualGet({});
    assert.equal(manual.sessionId, null);
    assert.deepEqual(manual.overrides, {});
    assert.equal(manual.updatedAtMs, null);
    await assert.rejects(() => client.manualSet({ overrides: { localPlayer: { money: 1 } } }), error => {
      assert.equal(error.code, 'INVALID_REQUEST');
      assert.match(error.message, /no active session/);
      return true;
    });
    await assert.rejects(() => client.manualClear({}), error => error.code === 'INVALID_REQUEST');
    assert.deepEqual((await client.sessionList({})).sessions, []);
    const missing = await client.sessionReplay({ sessionId: '19990101T000000000Z-abcdef' }).catch(error => error);
    assert.equal(missing.code, 'SESSION_NOT_FOUND');
    const invalid = await client.sessionReplay({ sessionId: 'bad id' }).catch(error => error);
    assert.equal(invalid.code, 'SESSION_ID_INVALID');
    const required = await client.sessionReplay({}).catch(error => error);
    assert.equal(required.code, 'INVALID_REQUEST');
    assert.match(required.message, /sessionId is required/);
  } finally {
    client.close();
  }
});

test('crash/exit rejects pending requests and reports exit info; close ends stdin', async () => {
  const crash = spawnClient('crash-on-start');
  await assert.rejects(() => crash.hello(), /exited with code 9 while waiting for hello/);
  const info = await crash.closed;
  assert.equal(info.code, 9);

  const crashing = spawnClient('crash-after-hello');
  const hello = await crashing.hello();
  assert.equal(hello.engine, 'gegenschlag-engine');
  const exitInfo = await crashing.closed;
  assert.equal(exitInfo.code, 9);

  const logs = [];
  const clean = spawnClient('hello-timeout', {}, { log: line => logs.push(line), helloTimeoutMs: 5000 });
  const pending = clean.hello();
  clean.close();
  await assert.rejects(() => pending, /exited.*while waiting for hello/);
  await clean.closed;
  assert.ok(Array.isArray(logs));

  const ended = spawnClient('happy');
  await ended.hello();
  ended.close();
  const endedInfo = await ended.closed;
  assert.equal(endedInfo.code, 0);
});
