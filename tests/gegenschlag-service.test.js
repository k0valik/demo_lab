const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  createGegenschlagService,
  normalizeConfigureInput,
  normalizeManualOverrides,
  normalizeManualSetInput,
  buildEngineArgs,
  redactText,
  sanitizeValue,
  normalizeManualResult
} = require('../src/lib/gegenschlagService');
const { GegenschlagEngineClient } = require('../src/lib/gegenschlagEngine');

const fixture = path.join(__dirname, 'fixtures', 'fake-gegenschlag-engine.js');
const tempDir = prefix => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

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

function setupService({
  scenario = 'happy',
  env = {},
  settings = {},
  serviceOptions = {},
  clientOptions = {},
  dir = tempDir('gg-service-')
} = {}) {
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
        ...clientOptions,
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

test('configure/manual/engine-arg helpers validate and whitelist renderer input', () => {
  assert.deepEqual(normalizeConfigureInput({ port: '3792', observerMode: true, cs2Dir: '/evil', extra: 1 }), {
    port: 3792,
    observerMode: true
  });
  assert.deepEqual(normalizeConfigureInput({ sections: ['provider', 'player_state', 'provider'] }), {
    sections: ['provider', 'player_state']
  });
  assert.throws(() => normalizeConfigureInput({ port: 0 }), /port must be an integer/);
  assert.throws(() => normalizeConfigureInput({ port: 70000 }), /port must be an integer/);
  assert.throws(() => normalizeConfigureInput({ observerMode: 'yes' }), /observerMode must be a boolean/);
  assert.throws(() => normalizeConfigureInput({ sections: ['bogus'] }), /Unknown GSI section/);
  assert.throws(() => normalizeConfigureInput([]), /must be an object/);

  const normalized = normalizeManualOverrides({
    localPlayer: { money: '3000', name: ' me ', unknown: 1 },
    enemyTeam: {
      averageMoney: 3200,
      equipmentValue: 1500,
      buyTag: 'FORCE',
      weapons: 'ak47, flashbang',
      side: 'ct',
      label: 'Enemy',
      armor: '100',
      helmet: true,
      defuseKit: false,
      alive: true,
      notes: 'guess'
    },
    team: {},
    teammates: { '76561198000000002': { name: 'bob', money: 4000 } },
    extra: 'ignored'
  });
  assert.deepEqual(normalized, {
    localPlayer: { name: 'me', money: 3000 },
    enemyTeam: {
      label: 'Enemy',
      side: 'CT',
      averageMoney: 3200,
      equipmentValue: 1500,
      buyTag: 'force',
      weapons: ['ak47', 'flashbang'],
      armor: 100,
      helmet: true,
      defuseKit: false,
      alive: true,
      notes: 'guess'
    },
    teammates: { '76561198000000002': { name: 'bob', money: 4000 } }
  });
  assert.throws(() => normalizeManualOverrides({ enemyTeam: { averageMoney: -1 } }), /averageMoney must be a whole number/);
  assert.throws(() => normalizeManualOverrides({ enemyTeam: { armor: 150 } }), /armor must be between 0 and 100/);
  assert.throws(() => normalizeManualOverrides({ enemyTeam: { side: 'X' } }), /side must be T or CT/);
  assert.equal(normalizeManualOverrides({ assumptions: 'single assumption' }).assumptions, 'single assumption');
  assert.deepEqual(normalizeManualOverrides({ assumptions: ['one', 'two'] }).assumptions, ['one', 'two']);
  assert.equal(normalizeManualOverrides({ enemyTeam: { buyTag: 'CustomTag' } }).enemyTeam.buyTag, 'customtag');
  assert.throws(() => normalizeManualOverrides({ enemyTeam: { buyTag: 'bad tag!' } }), /buyTag contains unsupported characters/);
  assert.throws(() => normalizeManualOverrides({ localPlayer: { helmet: 'yes' } }), /helmet must be true or false/);
  assert.deepEqual(normalizeManualSetInput({ overrides: { enemyTeam: { averageMoney: 2000 } } }), {
    overrides: { enemyTeam: { averageMoney: 2000 } }
  });
  assert.deepEqual(normalizeManualSetInput({ sessionId: 's1', enemyTeam: { averageMoney: 2000 } }), {
    sessionId: 's1',
    overrides: { enemyTeam: { averageMoney: 2000 } }
  });
  assert.throws(() => normalizeManualSetInput({}), /overrides are required/);

  assert.deepEqual(buildEngineArgs({ dataDir: '/data', cs2Dir: '/CS2', csgoDir: '/CS2/game/csgo', port: 3791 }), [
    '--stdio',
    '--data-dir',
    '/data',
    '--port',
    '3791',
    '--cs2-dir',
    '/CS2',
    '--csgo-dir',
    '/CS2/game/csgo'
  ]);
  assert.deepEqual(buildEngineArgs({ dataDir: '/data', port: '' }), ['--stdio', '--data-dir', '/data']);
});

test('sanitize/redact helpers never pass token-like values to renderer/logs', () => {
  const dirty = {
    token: 'secret-token',
    auth: { token: 'nested-secret', user: 'ok' },
    nested: { gsiToken: 'abc', list: [{ password: 'x', value: 'Bearer abc123' }] },
    text: '{"token":"leak-me"} token=also-leak'
  };
  const clean = sanitizeValue(dirty);
  assert.equal(clean.token, undefined);
  assert.equal(clean.auth.token, undefined);
  assert.equal(clean.auth.user, 'ok');
  assert.equal(clean.nested.gsiToken, undefined);
  assert.equal(clean.nested.list[0].password, undefined);
  assert.equal(clean.nested.list[0].value, 'Bearer [redacted]');
  assert.doesNotMatch(clean.text, /leak-me|also-leak/);
  assert.match(redactText('"token": "abc"'), /\[redacted\]/);
  assert.match(redactText('auth_token=xyz'), /\[redacted\]/);
  assert.deepEqual(normalizeManualResult({ overrides: { localPlayer: { money: 1 } } }, { localPlayer: {}, overrides: {} }), {
    overrides: { localPlayer: { money: 1 } },
    snapshot: { localPlayer: {}, overrides: {} }
  });
  assert.deepEqual(
    normalizeManualResult({ snapshot: { localPlayer: { money: 4 }, overrides: { enemyTeam: { averageMoney: 2 } } } }, null),
    {
      overrides: { enemyTeam: { averageMoney: 2 } },
      snapshot: { localPlayer: { money: 4 }, overrides: { enemyTeam: { averageMoney: 2 } } }
    }
  );
  assert.equal(normalizeManualResult({ localPlayer: { money: 1 } }, null).snapshot.localPlayer.money, 1);
  assert.deepEqual(
    normalizeManualResult({ localPlayer: { money: 1 }, overrides: { active: false, summary: {}, conflicts: [] } }, null).overrides,
    {}
  );
});

test('service lazy-starts on first start, caches status/state, resolves data dir and stops cleanly', async t => {
  const setup = setupService();
  t.after(() => fs.rmSync(setup.dir, { recursive: true, force: true }));
  const { svc, events, logs, env } = setup;
  const idle = svc.getStatus();
  assert.equal(idle.phase, 'idle');
  assert.equal(idle.running, false);
  assert.equal(setup.getSpawnCount(), 0);
  assert.equal(events.length, 0);

  const started = await svc.start();
  assert.equal(started.phase, 'running');
  assert.equal(started.running, true);
  assert.equal(started.hello.engine, 'gegenschlag-engine');
  assert.equal(started.engine.rulesetVersion, 'cs2-2025.12');
  assert.equal(started.engine.engineVersion, '0.1.0');
  assert.equal(started.gsi.port, 3799);
  assert.equal(started.gsi.observerMode, false);
  assert.equal(started.dataDir, path.join(setup.dir, 'gegenschlag'));
  assert.equal(started.cs2Dir, '/CS2');
  assert.equal(started.csgoDir, '/CS2/game/csgo');
  assert.equal(started.snapshotAtMs > 0, true);
  assert.equal(setup.getSpawnCount(), 1);
  assert.ok(fs.existsSync(started.dataDir));

  const state = await svc.getState({});
  assert.equal(state.localPlayer.money.value, 3500);
  assert.equal(state.enemyTeam.estimatedAverageMoney.value, null);
  const again = await svc.start();
  assert.equal(again.phase, 'running');
  assert.equal(setup.getSpawnCount(), 1, 'second start reuses the running sidecar');

  assert.ok(events.some(e => e.channel === 'economyLive:update' && e.payload.type === 'state' && e.payload.status.phase === 'starting'));
  assert.ok(events.some(e => e.channel === 'economyLive:update' && e.payload.type === 'initial' && e.payload.snapshot?.localPlayer?.money?.value === 3500));
  assert.ok(logs.every(line => !/fake-secret-token/.test(line)));

  const stopped = await svc.stop();
  assert.equal(stopped.phase, 'stopped');
  assert.equal(stopped.running, false);
  assert.equal((await svc.stop()).phase, 'stopped');
  env.cleanup = true;
});

test('missing engine binary is reported clearly without spawning and never retried automatically', async t => {
  const dir = tempDir('gg-missing-');
  const savedEnv = process.env.DEMOLAB_GEGENSCHLAG_ENGINE;
  delete process.env.DEMOLAB_GEGENSCHLAG_ENGINE;
  const events = [];
  let spawnCount = 0;
  const svc = createGegenschlagService({
    getSettings: () => ({ gegenschlagEnginePath: '' }),
    getEnv: () => ({}),
    getUserData: () => dir,
    getResourcesPath: () => path.join(dir, 'missing-resources'),
    getRepoRoot: () => path.join(dir, 'missing-repo'),
    getPlatform: () => 'linux',
    emit: (_channel, payload) => events.push(payload),
    createClient: () => {
      spawnCount += 1;
      throw new Error('should not spawn');
    }
  });
  t.after(() => {
    if (savedEnv !== undefined) process.env.DEMOLAB_GEGENSCHLAG_ENGINE = savedEnv;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const status = await svc.start();
  assert.equal(status.phase, 'error');
  assert.equal(status.engineMissing, true);
  assert.equal(status.errorCode, 'GEGENSCHLAG_ENGINE_MISSING');
  assert.match(status.error, /Gegenschlag engine \(gegenschlag-engine\) was not found/);
  assert.match(status.error, /DEMOLAB_GEGENSCHLAG_ENGINE/);
  assert.ok(Array.isArray(status.engineChecked) && status.engineChecked.length > 0);
  assert.equal(spawnCount, 0);
  assert.ok(events.some(e => e.type === 'state' && e.status.phase === 'error'));
  await assert.rejects(() => svc.getState({}), error => error.code === 'GEGENSCHLAG_ENGINE_MISSING');
  await wait(60);
  assert.equal(events.filter(e => e.type === 'state').length, 1, 'missing binary does not auto-retry');
});

test('events, warnings and token sanitization reach renderer payloads without leaking secrets', async t => {
  const setup = setupService({
    scenario: 'events',
    env: { FAKE_GEGENSCHLAG_LEAK_TOKEN: '1' }
  });
  t.after(async () => {
    await setup.svc.stop();
    fs.rmSync(setup.dir, { recursive: true, force: true });
  });
  const { svc, events, logs } = setup;
  await svc.start();
  await waitFor(() => events.some(e => e.payload.type === 'warning') && events.some(e => e.payload.type === 'snapshot'));
  const snapshotEvent = events.find(e => e.payload.type === 'snapshot');
  assert.equal(snapshotEvent.payload.snapshot.match.map.value, 'de_dust2');
  assert.ok(snapshotEvent.payload.snapshot.seq >= 2);
  const warningEvent = events.find(e => e.payload.type === 'warning');
  assert.equal(warningEvent.payload.warning.code, 'GSI_CFG_RESTART_NEEDED');
  assert.match(warningEvent.payload.warning.message, /Restart CS2/);
  const status = svc.getStatus();
  assert.ok(status.warnings.some(item => item.message === warningEvent.payload.warning.message));
  const allRendererText = JSON.stringify(events);
  assert.doesNotMatch(allRendererText, /fake-secret-token-12345/);
  assert.doesNotMatch(JSON.stringify(status), /fake-secret-token-12345/);
  assert.equal(status.engine.auth?.token, undefined);
  assert.equal(status.engine.gsi?.token, undefined);
  assert.equal(status.gsi.token, undefined);
  const logText = logs.join('\n');
  assert.doesNotMatch(logText, /fake-secret-token-12345/);
  assert.match(logText, /\[redacted\]/);
});

test('configureGsi lets main resolve CS2/cfg paths and rejects invalid input; engine errors keep their code', async t => {
  const setup = setupService({ env: { FAKE_GEGENSCHLAG_DUMP: '' } });
  t.after(async () => {
    await setup.svc.stop();
    fs.rmSync(setup.dir, { recursive: true, force: true });
  });
  const dump = path.join(setup.dir, 'requests.ndjson');
  setup.env.FAKE_GEGENSCHLAG_DUMP = dump;
  const { svc, events } = setup;
  await svc.start();
  const result = await svc.configureGsi({ port: '3792', observerMode: true, cs2Dir: '/evil', cfgDir: '/evil', extra: 'ignored' });
  assert.equal(result.port, 3792);
  assert.equal(result.cfgInstalled, true);
  assert.equal(result.changed, true);
  assert.equal(result.requiresCs2Restart, true);
  assert.equal(result.observerMode, true);
  assert.equal(svc.getStatus().gsi.port, 3792);
  assert.equal(svc.getStatus().gsi.observerMode, true);
  const requests = fs
    .readFileSync(dump, 'utf8')
    .trim()
    .split('\n')
    .map(line => JSON.parse(line));
  const configureRequest = requests.find(item => item.method === 'gsi.configure');
  assert.deepEqual(configureRequest.params, {
    port: 3792,
    observerMode: true,
    cs2Dir: '/CS2',
    cfgDir: path.join('/CS2/game/csgo', 'cfg')
  });
  assert.ok(events.some(e => e.payload.type === 'gsi' && e.payload.status.gsi.port === 3792));
  await assert.rejects(() => svc.configureGsi({ port: 'bad' }), error => error.code === 'INVALID_REQUEST');
  const uninstalled = await svc.uninstallGsi();
  assert.equal(uninstalled.removed, true);
  assert.equal(uninstalled.cfgInstalled, false);
  assert.equal(uninstalled.cfgMatchesCurrent, false);
  assert.equal(uninstalled.requiresCs2Restart, true);
  assert.equal(svc.getStatus().gsi.cfgInstalled, false);
  const allRequests = fs
    .readFileSync(dump, 'utf8')
    .trim()
    .split('\n')
    .map(line => JSON.parse(line));
  assert.ok(allRequests.some(item => item.method === 'gsi.uninstall'));

  const failing = setupService({
    env: {
      FAKE_GEGENSCHLAG_FAIL_METHOD: 'gsi.configure',
      FAKE_GEGENSCHLAG_FAIL_CODE: 'GSI_CFG_WRITE_FAILED',
      FAKE_GEGENSCHLAG_FAIL_MESSAGE: 'cannot write cfg'
    }
  });
  t.after(async () => {
    await failing.svc.stop();
    fs.rmSync(failing.dir, { recursive: true, force: true });
  });
  await failing.svc.start();
  await assert.rejects(() => failing.svc.configureGsi({ port: 3792 }), error => {
    assert.equal(error.code, 'GSI_CFG_WRITE_FAILED');
    assert.equal(error.message, 'cannot write cfg');
    assert.equal(error.method, 'gsi.configure');
    return true;
  });
  assert.ok(failing.events.some(e => e.payload.type === 'warning' && e.payload.warning.code === 'GSI_CFG_WRITE_FAILED'));
  assert.equal(failing.svc.getStatus().phase, 'running');
});

test('manual get/set/clear round-trips overrides, surfaces local conflicts and keeps GSI authoritative', async t => {
  const setup = setupService();
  t.after(async () => {
    await setup.svc.stop();
    fs.rmSync(setup.dir, { recursive: true, force: true });
  });
  const { svc, events } = setup;
  await svc.start();
  const initial = await svc.manualGet({});
  assert.deepEqual(initial.overrides, {});
  assert.equal(initial.snapshot.localPlayer.money.value, 3500);

  const set = await svc.manualSet({
    overrides: {
      localPlayer: { money: 3000, name: 'Me (manual)', notes: 'local guess' },
      enemyTeam: {
        label: 'Enemy team',
        side: 'CT',
        averageMoney: 3200,
        equipmentValue: 2100,
        buyTag: 'force',
        weapons: ['ak47', 'flashbang'],
        armor: 100,
        helmet: true,
        defuseKit: false,
        alive: true,
        notes: 'estimated from buy pattern'
      }
    }
  });
  assert.equal(set.overrides.enemyTeam.averageMoney, 3200);
  assert.equal(set.snapshot.localPlayer.money.value, 3500, 'GSI local money stays authoritative');
  assert.equal(set.snapshot.localPlayer.name.value, 'alice', 'GSI local name stays authoritative');
  assert.equal(set.snapshot.localPlayer.notes, 'local guess');
  assert.equal(set.snapshot.enemyTeam.estimatedAverageMoney.value, 3200);
  assert.equal(set.snapshot.enemyTeam.estimatedAverageMoney.source, 'manual');
  assert.equal(set.snapshot.enemyTeam.buyTag.value, 'force');
  assert.equal(set.snapshot.enemyTeam.side.value, 'CT');
  assert.equal(set.snapshot.enemyTeam.label.value, 'Enemy team');
  assert.equal(set.snapshot.enemyTeam.notes, 'estimated from buy pattern');
  assert.equal(
    set.snapshot.enemyTeam.assumptions.includes('enemy estimate comes from manual input and is fed into suggestions/projection as an inferred input; direct GSI facts are never overwritten'),
    true
  );
  assert.equal(set.snapshot.enemyTeam.assumptions.includes('estimated from buy pattern'), false);
  assert.equal(set.snapshot.localPlayer.buyTag.value, 'full');
  assert.equal(set.snapshot.localPlayer.notes, 'local guess');
  assert.equal(set.snapshot.overrides.active, true);
  assert.ok(
    set.snapshot.overrides.conflicts.some(
      item => item.path === 'localPlayer.money' && item.gsi === 3500 && item.manual === 3000 && /GSI direct fact/.test(item.message)
    )
  );
  assert.ok(
    set.snapshot.overrides.conflicts.some(
      item => item.path === 'localPlayer.name' && item.gsi === 'alice' && item.manual === 'Me (manual)'
    )
  );
  assert.equal(set.snapshot.enemyEstimates.averageMoney.value, 3200);
  assert.equal(svc.getStatus().overrides.enemyTeam.averageMoney, 3200);
  assert.ok(events.some(e => e.payload.type === 'manual'));

  const got = await svc.manualGet({});
  assert.equal(got.overrides.enemyTeam.label, 'Enemy team');
  await assert.rejects(() => svc.manualSet({ overrides: { enemyTeam: { averageMoney: -5 } } }), error => error.code === 'INVALID_REQUEST');
  const direct = await svc.manualSet({ team: { label: 'Stack', averageMoney: 1800 } });
  assert.equal(direct.snapshot.team.averageMoney.value, 1800);
  assert.equal(direct.snapshot.team.averageMoney.source, 'manual');
  assert.equal(direct.snapshot.enemyTeam.estimatedAverageMoney.value, null);
  assert.equal(direct.snapshot.enemyTeam.estimatedAverageMoney.source, 'unknown');

  const cleared = await svc.manualClear({});
  assert.deepEqual(cleared.overrides, {});
  assert.equal(cleared.snapshot.enemyTeam.estimatedAverageMoney.value, null);
  assert.equal(cleared.snapshot.team.averageMoney.value, null);
  assert.equal(cleared.snapshot.overrides.conflicts.length, 0);
  assert.deepEqual(svc.getStatus().overrides, {});
  assert.equal((await svc.manualGet({})).overrides.enemyTeam, undefined);
});

test('no-session/no-payload edges return null state and reject manual mutations', async t => {
  const setup = setupService({ scenario: 'no-session' });
  t.after(async () => {
    await setup.svc.stop();
    fs.rmSync(setup.dir, { recursive: true, force: true });
  });
  const { svc } = setup;
  const started = await svc.start();
  assert.equal(started.phase, 'running');
  assert.equal(started.gsi.sessionId, null);
  assert.equal(await svc.getState({}), null);
  const manual = await svc.manualGet({});
  assert.deepEqual(manual.overrides, {});
  assert.equal(manual.snapshot, null);
  assert.equal(manual.sessionId, null);
  assert.equal(manual.updatedAtMs, null);
  await assert.rejects(() => svc.manualSet({ overrides: { localPlayer: { money: 4000 } } }), error => {
    assert.equal(error.code, 'INVALID_REQUEST');
    assert.match(error.message, /no active session/);
    return true;
  });
  await assert.rejects(() => svc.manualClear({}), error => error.code === 'INVALID_REQUEST');
  assert.deepEqual((await svc.sessionList()).sessions, []);
});

test('historical sessions are read-only for manual mutations; replay and explicit session lookups validate ids', async t => {
  const setup = setupService();
  t.after(async () => {
    await setup.svc.stop();
    fs.rmSync(setup.dir, { recursive: true, force: true });
  });
  const { svc } = setup;
  await svc.start();
  const live = await svc.getState({});
  assert.equal(live.match.map.value, 'de_dust2');
  assert.equal(live.sessionId, 'sess-fake-001');

  const historicalManual = await svc.manualGet({ sessionId: 'sess-fake-old' });
  assert.deepEqual(historicalManual.overrides, {});
  assert.equal(historicalManual.snapshot.sessionId, 'sess-fake-old');
  assert.equal(historicalManual.snapshot.match.map.value, 'de_inferno');
  assert.equal((await svc.getState({})).sessionId, 'sess-fake-001', 'historical lookup does not replace live cache');
  assert.equal((await svc.getState({})).match.map.value, 'de_dust2');

  await assert.rejects(() => svc.manualSet({ sessionId: 'sess-fake-old', overrides: {} }), error => {
    assert.equal(error.code, 'SESSION_NOT_FOUND');
    assert.match(error.message, /historical sessions are read-only/);
    return true;
  });
  await assert.rejects(() => svc.manualClear({ sessionId: 'sess-fake-old' }), error => error.code === 'SESSION_NOT_FOUND');
  await assert.rejects(() => svc.manualSet({ sessionId: 'bad id', overrides: {} }), error => error.code === 'SESSION_ID_INVALID');
  await assert.rejects(() => svc.getState({ sessionId: 'bad id' }), error => error.code === 'SESSION_ID_INVALID');
  await assert.rejects(() => svc.getState({ sessionId: '19990101T000000000Z-abcdef' }), error => error.code === 'SESSION_NOT_FOUND');

  const liveReplay = await svc.sessionReplay({ sessionId: 'sess-fake-001' });
  assert.equal(liveReplay.sessionId, 'sess-fake-001');
  assert.equal(liveReplay.meta.mapName, 'de_dust2');
  assert.equal(liveReplay.snapshot.match.map.value, 'de_dust2');
  const oldReplay = await svc.sessionReplay({ sessionId: 'sess-fake-old' });
  assert.equal(oldReplay.sessionId, 'sess-fake-old');
  assert.equal(oldReplay.meta.mapName, 'de_inferno');
  assert.equal(oldReplay.snapshot.sessionId, 'sess-fake-old');
  await assert.rejects(() => svc.sessionReplay({}), error => error.code === 'INVALID_REQUEST');
  await assert.rejects(() => svc.sessionReplay({ sessionId: 'bad id' }), error => error.code === 'SESSION_ID_INVALID');
  await assert.rejects(() => svc.sessionReplay({ sessionId: '19990101T000000000T-abcdef' }), error => error.code === 'SESSION_NOT_FOUND');
});

test('session list and restart return cached data and respect stop/start lifecycle', async t => {
  const setup = setupService();
  t.after(async () => {
    await setup.svc.stop();
    fs.rmSync(setup.dir, { recursive: true, force: true });
  });
  const { svc } = setup;
  await svc.start();
  const sessions = await svc.sessionList();
  assert.equal(sessions.sessions.length, 2);
  assert.equal(sessions.sessions[0].sessionId, 'sess-fake-001');
  assert.equal(sessions.sessions[0].endedAtMs, null);
  assert.equal(sessions.sessions[0].mapName, 'de_dust2');
  assert.equal(sessions.sessions[1].endedAtMs > 0, true);
  const restarted = await svc.restart();
  assert.equal(restarted.phase, 'running');
  assert.equal(setup.getSpawnCount(), 2);
  await svc.stop();
  const startedAgain = await svc.start();
  assert.equal(startedAgain.phase, 'running');
  assert.equal(setup.getSpawnCount(), 3);
});

test('crash after handshake triggers a backoff restart and recovers; exhausted attempts become an error', async t => {
  const crashMarker = path.join(tempDir('gg-crash-'), 'crashed-once');
  const setup = setupService({
    env: { FAKE_GEGENSCHLAG_CRASH_ONCE_FILE: crashMarker, FAKE_GEGENSCHLAG_CRASH_DELAY_MS: '20' }
  });
  t.after(async () => {
    await setup.svc.stop();
    fs.rmSync(setup.dir, { recursive: true, force: true });
    fs.rmSync(path.dirname(crashMarker), { recursive: true, force: true });
  });
  const { svc, events } = setup;
  await svc.start();
  await waitFor(() => events.some(e => e.payload.status.phase === 'restarting' && e.payload.status.restart?.attempt === 1));
  await waitFor(() => setup.getSpawnCount() >= 2 && svc.getStatus().phase === 'running');
  await waitFor(() => svc.getStatus().snapshotAtMs > 0);
  assert.equal(svc.getStatus().error, null);
  assert.equal(svc.getStatus().restart, null);
  assert.ok(events.some(e => e.payload.status.phase === 'restarting' && e.payload.status.restart.delayMs === 40));
  assert.equal(svc.getStatus().gsi.port, 3799);

  const failing = setupService({
    scenario: 'crash-after-hello',
    serviceOptions: { maxRestartAttempts: 1, restartBaseDelayMs: 20, restartMaxDelayMs: 20 }
  });
  t.after(async () => {
    await failing.svc.stop();
    fs.rmSync(failing.dir, { recursive: true, force: true });
  });
  failing.svc.start();
  await waitFor(() => failing.svc.getStatus().phase === 'error', { timeoutMs: 4000 });
  const status = failing.svc.getStatus();
  assert.equal(status.errorCode, 'GEGENSCHLAG_ENGINE_CRASHED');
  assert.match(status.error, /stopped after 1 restart attempt/);
  assert.equal(failing.getSpawnCount(), 2);
});

test('concurrent start shares one spawn and stop interrupts a pending handshake quickly', async t => {
  const slow = setupService({
    scenario: 'slow-hello',
    env: { FAKE_GEGENSCHLAG_HELLO_DELAY_MS: '60' }
  });
  t.after(async () => {
    await slow.svc.stop();
    fs.rmSync(slow.dir, { recursive: true, force: true });
  });
  const [a, b] = await Promise.all([slow.svc.start(), slow.svc.start()]);
  assert.equal(a.phase, 'running');
  assert.equal(b.phase, 'running');
  assert.equal(slow.getSpawnCount(), 1);

  const hanging = setupService({
    scenario: 'hello-timeout',
    clientOptions: { helloTimeoutMs: 5000 }
  });
  t.after(() => fs.rmSync(hanging.dir, { recursive: true, force: true }));
  hanging.svc.start();
  await wait(40);
  const startedAt = Date.now();
  const stopped = await hanging.svc.stop({ timeoutMs: 300 });
  assert.equal(stopped.phase, 'stopped');
  assert.ok(Date.now() - startedAt < 2000, 'stop does not wait for the full hello timeout');
});
