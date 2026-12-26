// Cross-repo contract drift protection for the Gegenschlag live-economy protocol.
// Reads the checked-in mirror of Gegenschlag docs/fixtures (synced with
// scripts/sync-gegenschlag-protocol.js) so CI catches fake-engine/shaper/UI drift without needing
// the sibling engine repo; when the sibling repo is available the mirror itself is checked too.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { GegenschlagEngineClient } = require('../src/lib/gegenschlagEngine');
const EconomyShape = require('../src/renderer/economy-shape');

const root = path.join(__dirname, '..');
const protocolDir = path.join(root, 'tests', 'fixtures', 'gegenschlag-protocol');
const gsiDir = path.join(root, 'tests', 'fixtures', 'gegenschlag-gsi');
const fakeEngine = path.join(root, 'tests', 'fixtures', 'fake-gegenschlag-engine.js');
const syncScript = path.join(root, 'scripts', 'sync-gegenschlag-protocol.js');
const GEGENSCHLAG_PIN = require('../vendor/gegenschlag/PIN.json');
const {
  resolveEngineRepo,
  sourcePlan,
  mirrorPath,
  listFiles,
  MIRROR_PROTOCOL,
  MIRROR_GSI
} = require('../scripts/sync-gegenschlag-protocol');

const SOURCES = new Set(['gsi', 'manual', 'vision', 'inferred', 'rules', 'unknown']);
const CONFIDENCES = new Set(['high', 'medium', 'low', 'unknown']);

function protocolFiles() {
  return fs
    .readdirSync(protocolDir)
    .filter(name => name.endsWith('.jsonl'))
    .sort();
}

function loadFixture(file) {
  return fs
    .readFileSync(path.join(protocolDir, file), 'utf8')
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .map((line, index) => {
      const record = JSON.parse(line);
      assert.ok(record && (record.dir === 'c2s' || record.dir === 's2c'), `${file}:${index + 1} dir`);
      assert.ok(record.msg && typeof record.msg === 'object', `${file}:${index + 1} msg`);
      return record;
    });
}

function findFixturePairs(records) {
  const requests = new Map();
  const responses = new Map();
  const events = [];
  for (const record of records) {
    const msg = record.msg;
    if (record.dir === 'c2s') requests.set(String(msg.id), msg);
    else if (Object.prototype.hasOwnProperty.call(msg, 'id')) responses.set(String(msg.id), msg);
    else if (typeof msg.event === 'string') events.push(msg);
  }
  const byMethod = new Map();
  for (const [id, request] of requests) {
    const response = responses.get(id);
    if (!response) continue;
    if (!byMethod.has(request.method)) byMethod.set(request.method, []);
    byMethod.get(request.method).push({ request, response });
  }
  return { byMethod, events };
}

function walk(value, visit, at = '$') {
  visit(value, at);
  if (Array.isArray(value)) value.forEach((item, index) => walk(item, visit, `${at}[${index}]`));
  else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) walk(item, visit, `${at}.${key}`);
  }
}

function isTrackedLike(value) {
  return (
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.prototype.hasOwnProperty.call(value, 'value') &&
    Object.prototype.hasOwnProperty.call(value, 'source') &&
    Object.prototype.hasOwnProperty.call(value, 'confidence')
  );
}

function findSnapshots(value, out = []) {
  if (!value || typeof value !== 'object') return out;
  if (
    !Array.isArray(value) &&
    Object.prototype.hasOwnProperty.call(value, 'localPlayer') &&
    Object.prototype.hasOwnProperty.call(value, 'match') &&
    Object.prototype.hasOwnProperty.call(value, 'projection')
  ) {
    out.push(value);
    return out;
  }
  if (Array.isArray(value)) for (const item of value) findSnapshots(item, out);
  else for (const item of Object.values(value)) findSnapshots(item, out);
  return out;
}

function schemaDiffs(expected, actual, at = '$', out = []) {
  if (expected === null || expected === undefined) return out;
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) {
      out.push(`${at}: expected array, got ${typeof actual}`);
      return out;
    }
    if (expected.length && actual.length) {
      // Compare array item schemas by the first representative item; fake arrays may have a
      // different amount of illustrative rows (e.g. sessions) but must use the same object keys.
      schemaDiffs(expected[0], actual[0], `${at}[0]`, out);
    } else if (expected.length && !actual.length) {
      out.push(`${at}: expected non-empty array`);
    }
    return out;
  }
  if (typeof expected === 'object') {
    if (!actual || typeof actual !== 'object' || Array.isArray(actual)) {
      out.push(`${at}: expected object, got ${Array.isArray(actual) ? 'array' : typeof actual}`);
      return out;
    }
    const expectedKeys = Object.keys(expected).sort();
    const actualKeys = Object.keys(actual).sort();
    const missing = expectedKeys.filter(key => !actualKeys.includes(key));
    const extra = actualKeys.filter(key => !expectedKeys.includes(key));
    if (missing.length) out.push(`${at}: missing keys ${missing.join(', ')}`);
    if (extra.length) out.push(`${at}: unexpected keys ${extra.join(', ')}`);
    for (const key of expectedKeys) {
      if (Object.prototype.hasOwnProperty.call(actual, key)) schemaDiffs(expected[key], actual[key], `${at}.${key}`, out);
    }
    return out;
  }
  if (expected !== null && actual === null) return out; // illustrative null values are allowed
  const expectedType = typeof expected;
  const actualType = typeof actual;
  if (expectedType !== actualType) out.push(`${at}: expected ${expectedType}, got ${actualType}`);
  return out;
}

function shapeFixtureSnapshots(records) {
  const snapshots = [];
  for (const record of records) {
    const msg = record.msg;
    if (record.dir === 's2c' && msg.event === 'economy.snapshot') snapshots.push(msg.params);
    if (record.dir === 's2c' && Object.prototype.hasOwnProperty.call(msg, 'result')) {
      const found = findSnapshots(msg.result);
      for (const snap of found) snapshots.push(snap);
    }
  }
  return snapshots;
}

test('Gegenschlag protocol mirror is present, valid and in sync with the sibling engine repo when available', t => {
  assert.ok(fs.existsSync(path.join(protocolDir, 'protocol.md')), 'protocol.md mirror exists');
  for (const name of ['live_player.json', 'empty_object.json', 'partial_provider_only.json']) {
    assert.ok(fs.existsSync(path.join(gsiDir, name)), `GSI fixture mirror ${name} exists`);
  }
  const files = protocolFiles();
  assert.ok(files.length >= 1, 'at least one protocol fixture JSONL exists');
  for (const file of files) loadFixture(file);
  const perFile = files.map(file => findFixturePairs(loadFixture(file)));
  const allMethods = new Map();
  const allEvents = [];
  for (const pairs of perFile) {
    for (const [method, list] of pairs.byMethod) {
      if (!allMethods.has(method)) allMethods.set(method, []);
      allMethods.get(method).push(...list);
    }
    allEvents.push(...pairs.events);
  }
  const combinedPairs = { byMethod: allMethods, events: allEvents };
  for (const required of [
    'hello',
    'engine.status',
    'gsi.configure',
    'manual.get',
    'manual.set',
    'session.list',
    'session.replay',
    'vision.status',
    'shutdown'
  ]) {
    assert.ok(combinedPairs.byMethod.has(required), `protocol fixtures cover ${required}`);
  }
  for (const eventName of ['economy.snapshot', 'gsi.status', 'warning']) {
    assert.ok(
      combinedPairs.events.some(event => event.event === eventName),
      `protocol fixtures cover ${eventName} event`
    );
  }

  const sync = JSON.parse(fs.readFileSync(path.join(protocolDir, 'SYNC.json'), 'utf8'));
  assert.equal(sync.engineCommit, GEGENSCHLAG_PIN.commit, 'mirror SYNC engineCommit matches pinned Gegenschlag commit');
  assert.ok(sync.files.includes('SYNC.json') && sync.files.includes('contract/') === false, 'SYNC files list shape');
  const engineRepo = resolveEngineRepo(null);
  if (!engineRepo) {
    // CI normally checks out only DemoLab; the checked-in mirror is the contract source there.
    return;
  }
  const head = execFileSync('git', ['-C', engineRepo, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  if (head !== GEGENSCHLAG_PIN.commit) {
    t.skip(`sibling Gegenschlag checkout ${head.slice(0, 8)} is not pinned ${GEGENSCHLAG_PIN.commit.slice(0, 8)}; cross-repo CI enforces the pinned checkout`);
    return;
  }
  const plan = sourcePlan(engineRepo);
  const drift = [];
  for (const [relative, source] of plan) {
    const target = mirrorPath(relative);
    const expected = fs.readFileSync(source);
    if (!fs.existsSync(target)) drift.push(`missing mirror ${relative}`);
    else if (!fs.readFileSync(target).equals(expected)) drift.push(`changed in engine ${relative}`);
  }
  const wantedProtocol = new Set([...plan.keys()].filter(key => !key.startsWith('gsi/')));
  const wantedGsi = new Set([...plan.keys()].filter(key => key.startsWith('gsi/')).map(key => key.slice(4)));
  for (const file of listFiles(MIRROR_PROTOCOL)) {
    if (file !== 'SYNC.json' && !wantedProtocol.has(file)) drift.push(`stale mirror ${file}`);
  }
  for (const file of listFiles(MIRROR_GSI)) {
    if (!wantedGsi.has(file)) drift.push(`stale mirror gsi/${file}`);
  }
  assert.deepEqual(
    drift,
    [],
    `Gegenschlag fixture mirror drifted from ${engineRepo}; run node scripts/sync-gegenschlag-protocol.js`
  );
  // The sync script check mode must agree with the in-process comparison.
  execFileSync(process.execPath, [syncScript, '--check', '--engine', engineRepo, '--require'], { stdio: 'pipe' });
});

test('protocol fixtures validate envelopes, TrackedValue provenance and EconomyShape shaping', () => {
  for (const file of protocolFiles()) {
    const records = loadFixture(file);
    for (const record of records) {
      const msg = record.msg;
      if (record.dir === 'c2s') {
        assert.ok(Object.prototype.hasOwnProperty.call(msg, 'id'), `${file} c2s id`);
        assert.equal(typeof msg.method, 'string');
      } else if (Object.prototype.hasOwnProperty.call(msg, 'id')) {
        assert.equal(typeof msg.ok, 'boolean');
        if (!msg.ok) {
          assert.ok(msg.error && typeof msg.error.code === 'string' && typeof msg.error.message === 'string');
        }
      } else {
        assert.equal(typeof msg.event, 'string');
        assert.ok(Number.isInteger(msg.seq) && msg.seq >= 0 || msg.event === 'gsi.status' || msg.event === 'warning');
      }
      walk(msg, (node, at) => {
        if (!isTrackedLike(node)) return;
        assert.ok(SOURCES.has(node.source), `${file} ${at} source=${node.source}`);
        assert.ok(CONFIDENCES.has(node.confidence), `${file} ${at} confidence=${node.confidence}`);
        if (node.assumptions !== undefined) {
          assert.ok(Array.isArray(node.assumptions), `${file} ${at} assumptions array`);
          assert.ok(node.assumptions.every(item => typeof item === 'string'));
        }
      });
    }
    const snapshots = shapeFixtureSnapshots(records);
    const enemyEconomySamples = [];
    walk(records, (node, at) => {
      if (!node || typeof node !== 'object' || Array.isArray(node)) return;
      if (node.enemyEconomy && typeof node.enemyEconomy === 'object') enemyEconomySamples.push({ sample: node.enemyEconomy, at });
      for (const key of ['teamPreBuyMoney', 'teamPostBuyMoney', 'teamSpent', 'teamEquipValue', 'teamBuyTag', 'postBuyMoney', 'equipValue', 'preBuyMoney', 'spent']) {
        const field = node[key];
        if (!field || typeof field !== 'object' || Array.isArray(field)) continue;
        if (!Object.prototype.hasOwnProperty.call(field, 'point')) continue;
        assert.ok(SOURCES.has(field.source), `${file} ${at}.${key} source=${field.source}`);
        assert.ok(CONFIDENCES.has(field.confidence), `${file} ${at}.${key} confidence=${field.confidence}`);
        if (field.assumptions !== undefined) assert.ok(Array.isArray(field.assumptions));
      }
    });
    const economySurface = records.some(record => {
      const msg = record.msg;
      if (record.dir === 'c2s') {
        return ['economy.getState', 'manual.get', 'session.list', 'session.replay'].includes(msg.method);
      }
      return msg.event === 'economy.snapshot';
    });
    if (economySurface) {
      assert.ok(
        snapshots.length >= 1 || enemyEconomySamples.length >= 1,
        `${file} exposes snapshot or enemyEconomy examples`
      );
    }
    for (const { sample } of enemyEconomySamples) {
      assert.ok(Number.isInteger(sample.round) && sample.round >= 0, `${file} enemyEconomy round`);
      assert.ok(typeof sample.enemySide === 'string' && sample.enemySide.length > 0, `${file} enemyEconomy enemySide`);
      const money = sample.teamPreBuyMoney || sample.teamPostBuyMoney;
      assert.ok(money && Number.isFinite(money.point), `${file} enemyEconomy money estimate`);
      if (sample.unknowns !== undefined) assert.ok(Array.isArray(sample.unknowns), `${file} enemyEconomy unknowns`);
      if (sample.assumptions !== undefined) assert.ok(Array.isArray(sample.assumptions), `${file} enemyEconomy assumptions`);
      assert.ok(typeof sample.method === 'string' && sample.method.length > 0, `${file} enemyEconomy method`);
    }
    for (const raw of snapshots) {
      const shaped = EconomyShape.shapeSnapshot(raw, { now: 1766657705000 });
      assert.ok(shaped, 'snapshot shapes');
      assert.equal(typeof shaped.local.money === 'number' || shaped.local.money === null, true);
      assert.ok(Array.isArray(shaped.suggestions));
      assert.ok(Array.isArray(shaped.unknowns));
      assert.ok(Array.isArray(shaped.ledger));
      const rawMoney = raw.localPlayer?.money;
      if (rawMoney && rawMoney.value !== undefined) assert.equal(shaped.local.money, rawMoney.value);
      if (raw.rulesetVersion) assert.equal(shaped.rulesetVersion, raw.rulesetVersion);
      if (raw.projection?.nextRound?.ifWin) {
        assert.ok(shaped.projection?.nextRound?.ifWin, 'win branch survives shaping');
        assert.ok(shaped.projection?.nextRound?.ifLoss, 'loss branch survives shaping');
      }
    }
  }
});

test('fake Gegenschlag engine responses match the checked-in protocol fixture schema', async () => {
  const currentRecords = loadFixture('slice2.jsonl');
  const { byMethod, events } = findFixturePairs(currentRecords);
  const slice3Pairs = findFixturePairs(loadFixture('slice3.jsonl'));
  const slice3 = method => slice3Pairs.byMethod.get(method)[0].response.result;
  const captureStatusSample = slice3('capture.status');
  // Pair historical fixtures per file: message ids restart at 1 in each slice and must not
  // collide across files (e.g. slice3 capture ids overwriting slice1 economy ids).
  const historical = { byMethod: new Map(), events: [] };
  for (const file of protocolFiles().filter(name => name !== 'slice2.jsonl')) {
    const pairs = findFixturePairs(loadFixture(file));
    for (const [method, list] of pairs.byMethod) {
      if (!historical.byMethod.has(method)) historical.byMethod.set(method, []);
      historical.byMethod.get(method).push(...list);
    }
    historical.events.push(...pairs.events);
  }
  const first = method => byMethod.get(method)[0];
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gg-contract-'));
  const client = new GegenschlagEngineClient(process.execPath, {
    args: [fakeEngine, 'happy', '--data-dir', path.join(tempDir, 'data'), '--csgo-dir', path.join(tempDir, 'csgo')],
    env: {},
    log: () => {},
    clientVersion: '1.0.1'
  });
  const fakeEvents = [];
  client.onEvent(message => fakeEvents.push(message));
  try {
    const diffs = [];
    const compare = (label, expected, actual) => {
      const lines = schemaDiffs(expected, actual, '$', []);
      if (lines.length) diffs.push(`${label}:\n  ${lines.join('\n  ')}`);
    };

    const hello = await client.hello();
    assert.deepEqual(hello.features, GEGENSCHLAG_PIN.features, 'fake engine advertises the pinned Gegenschlag features');
    compare('hello.result', first('hello').response.result, hello);
    const engineStatusExpected = { ...first('engine.status').response.result, capture: captureStatusSample };
    compare('engine.status.result', engineStatusExpected, await client.engineStatus({}));
    compare('engine.status.result', engineStatusExpected, await client.engineStatus({}));
    compare('rules.get.result', first('rules.get').response.result, await client.request('rules.get', {}));

    const baseState = await client.economyGetState({});
    compare('economy.getState.result', first('economy.getState').response.result, baseState);

    const list = await client.sessionList({});
    const historicalList = historical.byMethod.get('session.list')?.[0]?.response?.result;
    if (historicalList) compare('session.list.sessions[0]', historicalList.sessions[0], list.sessions[0]);
    const sessionId = list.sessions[0].sessionId;
    const replay = await client.sessionReplay({ sessionId });
    compare(
      'session.replay.result',
      { ...first('session.replay').response.result, captureFrames: [] },
      replay
    );

    compare('vision.status.result', first('vision.status').response.result, await client.visionStatus({}));

    // Slice 3 additive OBS display-capture contract: fake responses/events match slice3.jsonl.
    compare('capture.status.result', captureStatusSample, await client.captureStatus({}));
    compare('capture.preflight.result', slice3('capture.preflight'), await client.capturePreflight({}));
    const captureConfigured = await client.captureConfigure({
      launchMode: 'existing',
      obsExecutable: '',
      obsWebSocketPort: 4460,
      intervalMs: 1000,
      skewToleranceMs: 250,
      webSocketPassword: 'fixture-only-password'
    });
    compare('capture.configure.result', slice3('capture.configure'), captureConfigured);
    assert.equal(JSON.stringify(captureConfigured).includes('fixture-only-password'), false, 'write-only password is never echoed');
    const captureStarted = await client.captureStart({});
    compare('capture.start.result', slice3('capture.start'), captureStarted);
    const screenshotFrame = await client.captureScreenshot({});
    compare('capture.screenshot.result', slice3('capture.screenshot'), screenshotFrame);
    assert.equal(JSON.stringify(screenshotFrame).includes('imageData'), false, 'frame events/records exclude image bytes');
    const listedFrames = await client.captureFrames({});
    compare('capture.frames.result', slice3('capture.frames'), listedFrames);
    const frameImage = await client.captureFrameGet({ frameId: screenshotFrame.frameId, includeImage: true });
    compare('capture.frame.get.result', slice3('capture.frame.get'), frameImage);
    assert.match(frameImage.imageData, /^data:image\/jpeg;base64,/);
    const captureReplay = await client.sessionReplay({ sessionId });
    assert.equal(captureReplay.captureFrames.length, 1, 'session replay exposes per-session capture frames');
    const captureStopped = await client.captureStop({});
    compare('capture.stop.result', slice3('capture.stop'), captureStopped);
    await new Promise(resolve => setTimeout(resolve, 30));
    const statusEventFixture = slice3Pairs.events.find(event => event.event === 'capture.status').params;
    const frameEventFixture = slice3Pairs.events.find(event => event.event === 'capture.frame').params;
    const statusEvent = fakeEvents.find(event => event.event === 'capture.status');
    const frameEvent = fakeEvents.find(event => event.event === 'capture.frame');
    assert.ok(statusEvent, 'capture.status event emitted');
    assert.ok(frameEvent, 'capture.frame event emitted');
    compare('capture.status event schema', statusEventFixture, statusEvent.params);
    compare('capture.frame event schema', frameEventFixture, frameEvent.params);

    // Historical slice-1 methods still work and keep their core slice-1 fields (additive slice-2
    // fields are expected on snapshots).
    const manualGet = await client.manualGet({});
    assert.equal(typeof manualGet.overrides, 'object');
    const configured = await client.gsiConfigure({
      cfgDir: path.join(tempDir, 'csgo', 'cfg'),
      port: 3791,
      observerMode: true
    });
    assert.equal(configured.observerMode, true);
    compare('gsi.configure.result schema', historical.byMethod.get('gsi.configure')[0].response.result, configured);
    const setSnapshot = await client.manualSet({ overrides: { localPlayer: { money: 4200 }, enemyTeam: { averageMoney: 4500 } } });
    assert.equal(setSnapshot.localPlayer.money.source, 'gsi');
    assert.equal(setSnapshot.enemyEstimates.averageMoney.source, 'manual');

    const gsiEventFixture = historical.events.find(event => event.event === 'gsi.status').params;
    compare('gsi.status event schema', gsiEventFixture, await client.gsiStatus({}));
    const warningFixture = historical.events.find(event => event.event === 'warning').params;
    const warningSample = fakeEvents.find(event => event.event === 'warning')?.params;
    if (warningSample) compare('warning event schema', warningFixture, warningSample);

    assert.deepEqual(diffs, [], `fake engine drifted from protocol fixture:\n${diffs.join('\n')}`);
  } finally {
    await client.shutdown().catch(() => {});
    client.kill?.();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

