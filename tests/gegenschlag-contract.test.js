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
  for (const eventName of ['economy.snapshot', 'gsi.status', 'warning', 'economy.observation']) {
    assert.ok(
      combinedPairs.events.some(event => event.event === eventName),
      `protocol fixtures cover ${eventName} event`
    );
  }
  for (const required of ['economy.strategy', 'economy.estimate', 'economy.forecast', 'economy.observe']) {
    assert.ok(combinedPairs.byMethod.has(required), `protocol fixtures cover ${required}`);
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
    const smoothingSamples = [];
    walk(records, (node, at) => {
      if (!node || typeof node !== 'object' || Array.isArray(node)) return;
      if (node.enemyEconomy && typeof node.enemyEconomy === 'object') enemyEconomySamples.push({ sample: node.enemyEconomy, at });
      if (node.postMatch === true && node.causal === false && Array.isArray(node.rounds) && node.rounds.length) {
        smoothingSamples.push({ sample: node, at });
      }
      for (const key of ['teamPreBuyMoney', 'teamPostBuyMoney', 'teamSpent', 'teamEquipValue', 'teamBuyTag', 'postBuyMoney', 'equipValue', 'preBuyMoney', 'spent']) {
        const field = node[key];
        if (!field || typeof field !== 'object' || Array.isArray(field)) continue;
        if (!Object.prototype.hasOwnProperty.call(field, 'point')) continue;
        if (field.source !== undefined) assert.ok(SOURCES.has(field.source), `${file} ${at}.${key} source=${field.source}`);
        if (field.confidence !== undefined) assert.ok(CONFIDENCES.has(field.confidence), `${file} ${at}.${key} confidence=${field.confidence}`);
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
        snapshots.length >= 1 || enemyEconomySamples.length >= 1 || smoothingSamples.length >= 1,
        `${file} exposes snapshot, enemyEconomy or post-match smoothing examples`
      );
    }
    for (const { sample } of smoothingSamples) {
      assert.ok(typeof sample.method === 'string' && sample.method.length > 0, `${file} smoothing method`);
      assert.ok(Array.isArray(sample.assumptions), `${file} smoothing assumptions`);
      assert.ok(Number.isInteger(sample.rounds[0].round), `${file} smoothing round number`);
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

test('protocol fixtures validate slice 5 generic foundation shapes and basis/evidence fields', () => {
  const slice5 = loadFixture('slice5.jsonl');
  const { byMethod, events } = findFixturePairs(slice5);
  for (const [method, list] of byMethod) {
    for (const { response } of list) {
      assert.equal(response.ok, true, `slice5 ${method} ok`);
      if (method === 'hello') {
        for (const feature of ['economy-foundation', 'economy-forecast', 'economy-observations', 'economy-adaptive']) {
          assert.ok(response.result.features.includes(feature), `slice5 hello advertises ${feature}`);
        }
      }
      if (method === 'economy.strategy') {
        const shaped = EconomyShape.shapeStrategyResult(response.result);
        assert.equal(shaped.defaultEstimator, 'generic-rules');
        assert.equal(shaped.defaultForecaster, 'scenario-rules');
        assert.ok(shaped.estimators.length >= 1 && shaped.estimators[0].versionLabel !== undefined || shaped.estimators[0].versions.strategyId);
        assert.ok(shaped.adaptivePolicy.arms.length >= 1);
        assert.equal(shaped.observationSummary.rounds, 0);
        assert.ok(shaped.selectedArms.length >= 1);
      }
      if (method === 'economy.estimate') {
        const shaped = EconomyShape.shapeEstimateResult(response.result);
        assert.ok(shaped.estimates.length >= 1);
        const estimate = shaped.estimates[0];
        assert.equal(estimate.subjectKind, 'ownTeam');
        assert.ok(estimate.metrics.some(metric => metric.key === 'preBuyMoney' && metric.hasInterval));
        assert.ok(['calibrated_prior', 'deterministic_rules', 'direct_observation'].includes(estimate.basis));
        assert.ok(estimate.basisLabel.length > 0);
        assert.ok(estimate.tags.some(tag => tag.key === 'teamBuyTag' && tag.distribution.length === 4));
        assert.ok(estimate.versions.estimatorVersion.length > 0);
        assert.ok(estimate.evidence.sources.length > 0);
      }
      if (method === 'economy.forecast') {
        const shaped = EconomyShape.shapeForecastResult(response.result);
        assert.ok(shaped.forecasts.length >= 1);
        const forecast = shaped.forecasts[0];
        assert.equal(forecast.horizon, 1);
        assert.ok(forecast.branches.length >= 1);
        assert.ok(forecast.branches.every(branch => branch.scenario.isSpeculative || branch.basis !== 'unknown'));
        assert.ok(forecast.expected && forecast.expected.metrics.some(metric => metric.key === 'nextRoundPreBuyMoney'));
        assert.ok(forecast.adaptiveContext && forecast.adaptiveContext.subjectKind === 'team');
      }
      if (method === 'economy.observe') {
        const shaped = EconomyShape.shapeObserveResult(response.result);
        assert.equal(shaped.summary.batches, 1);
        assert.equal(shaped.reports[0].accepted, 1);
        assert.equal(shaped.updatesScored, 1);
        assert.ok(shaped.adaptivePolicy.updates >= 1);
        assert.ok(shaped.behaviorOverlay && shaped.behaviorOverlay.observations === 1);
      }
    }
  }
  const observationEvent = events.find(event => event.event === 'economy.observation');
  assert.ok(observationEvent && observationEvent.params.sessionId, 'slice5 observation event exists');
  assert.ok(Array.isArray(observationEvent.params.reports));
  assert.equal(observationEvent.params.summary.rounds, 1);
  assert.equal(observationEvent.params.updatesScored, 1);
  // The legacy slice-4 enemyEconomy sample still shapes alongside the additive foundation fields.
  const slice4 = loadFixture('slice4.jsonl');
  let legacySample = null;
  walk(slice4, node => {
    if (!legacySample && node && typeof node === 'object' && node.enemyEconomy && typeof node.enemyEconomy === 'object') {
      legacySample = node.enemyEconomy;
    }
  });
  assert.ok(legacySample, 'slice4 fixtures expose legacy enemyEconomy');
  const legacy = EconomyShape.shapeLegacyEnemyEconomy(legacySample);
  assert.equal(legacy.enemySide, 'T');
  assert.ok(legacy.metrics.some(metric => metric.key === 'teamPreBuyMoney' && metric.point === 18600));
});

const ADDITIVE_SNAPSHOT_FIELDS = [
  'enemyEconomy',
  'economyEstimates',
  'economyForecasts',
  'economyObservations',
  'economyAdaptive',
  'behaviorOverlay'
];

function withoutAdditiveSnapshotFields(value) {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(withoutAdditiveSnapshotFields);
  const out = { ...value };
  if (Object.prototype.hasOwnProperty.call(out, 'localPlayer') && Object.prototype.hasOwnProperty.call(out, 'match')) {
    for (const field of ADDITIVE_SNAPSHOT_FIELDS) delete out[field];
  }
  if (out.snapshot && typeof out.snapshot === 'object') out.snapshot = withoutAdditiveSnapshotFields(out.snapshot);
  return out;
}

function schemaDiffsSubset(expected, actual, at = '$', out = []) {
  if (expected === null || expected === undefined) return out;
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) {
      out.push(`${at}: expected array, got ${typeof actual}`);
      return out;
    }
    if (expected.length && actual.length) schemaDiffsSubset(expected[0], actual[0], `${at}[0]`, out);
    return out;
  }
  if (typeof expected === 'object') {
    if (!actual || typeof actual !== 'object' || Array.isArray(actual)) {
      out.push(`${at}: expected object, got ${Array.isArray(actual) ? 'array' : typeof actual}`);
      return out;
    }
    for (const key of Object.keys(expected)) {
      if (!Object.prototype.hasOwnProperty.call(actual, key)) out.push(`${at}: missing key ${key}`);
      else schemaDiffsSubset(expected[key], actual[key], `${at}.${key}`, out);
    }
    return out;
  }
  if (expected !== null && actual === null) return out;
  if (typeof expected !== typeof actual) out.push(`${at}: expected ${typeof expected}, got ${typeof actual}`);
  return out;
}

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
    compare(
      'economy.getState.result (slice-1/2 fields)',
      first('economy.getState').response.result,
      withoutAdditiveSnapshotFields(baseState)
    );

    const list = await client.sessionList({});
    const historicalList = historical.byMethod.get('session.list')?.[0]?.response?.result;
    if (historicalList) compare('session.list.sessions[0]', historicalList.sessions[0], list.sessions[0]);
    const sessionId = list.sessions[0].sessionId;
    const replay = await client.sessionReplay({ sessionId });
    const replayForCompare = withoutAdditiveSnapshotFields(replay);
    delete replayForCompare.postMatchSmoothing;
    compare(
      'session.replay.result (slice-1/2/3 fields)',
      { ...first('session.replay').response.result, captureFrames: [] },
      replayForCompare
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

    // Slice 5 additive generic foundation contract: fake responses/events match slice5.jsonl.
    const slice5 = findFixturePairs(loadFixture('slice5.jsonl'));
    const slice5First = method => slice5.byMethod.get(method)[0].response.result;
    compare('economy.strategy.result', slice5First('economy.strategy'), await client.economyStrategy({}));
    const slice5EstimateRequest = slice5.byMethod.get('economy.estimate')[0].request.params;
    compare('economy.estimate.result', slice5First('economy.estimate'), await client.economyEstimate(slice5EstimateRequest));
    const slice5ForecastRequest = slice5.byMethod.get('economy.forecast')[0].request.params;
    compare('economy.forecast.result', slice5First('economy.forecast'), await client.economyForecast(slice5ForecastRequest));
    const slice5ObserveRequest = slice5.byMethod.get('economy.observe')[0].request.params;
    const slice5Observe = await client.economyObserve(slice5ObserveRequest);
    const observeWithoutSnapshot = { ...slice5Observe };
    delete observeWithoutSnapshot.snapshot;
    const expectedObserve = { ...slice5First('economy.observe') };
    delete expectedObserve.snapshot;
    compare('economy.observe.result (without full snapshot)', expectedObserve, observeWithoutSnapshot);
    assert.ok(Array.isArray(slice5Observe.snapshot.economyEstimates) && slice5Observe.snapshot.economyEstimates.length >= 1);
    assert.ok(Array.isArray(slice5Observe.snapshot.economyForecasts) && slice5Observe.snapshot.economyForecasts.length >= 1);
    assert.equal(slice5Observe.snapshot.economyObservations.batches, 1);
    assert.equal(slice5Observe.snapshot.economyAdaptive.updates, 1);
    assert.equal(slice5Observe.snapshot.behaviorOverlay.observations, 1);
    const observationEventFixture = slice5.events.find(event => event.event === 'economy.observation')?.params;
    const observationEvents = [];
    for (let i = 0; i < 20 && !observationEvents.length; i++) {
      const found = fakeEvents.filter(event => event.event === 'economy.observation');
      if (found.length) observationEvents.push(...found);
      else await new Promise(resolve => setTimeout(resolve, 15));
    }
    assert.ok(observationEvents.length >= 1, 'economy.observation event emitted');
    const observationEvent = observationEvents[0].params;
    assert.equal(typeof observationEvent.sessionId, 'string');
    assert.ok(Array.isArray(observationEvent.reports));
    assert.equal(typeof observationEvent.summary.rounds, 'number');
    assert.equal(typeof observationEvent.summary.batches, 'number');
    assert.equal(typeof observationEvent.updatesScored, 'number');
    assert.equal(
      schemaDiffsSubset(observationEventFixture, observationEvent).length,
      0,
      `economy.observation event drifted: ${schemaDiffsSubset(observationEventFixture, observationEvent).join('; ')}`
    );
    const shapedSnapshot = EconomyShape.shapeSnapshot(slice5Observe.snapshot, { now: 1766657705000 });
    assert.ok(shapedSnapshot.economyEstimates.length >= 1);
    assert.ok(shapedSnapshot.economyForecasts.length >= 1);
    assert.equal(shapedSnapshot.economyObservations.batches, 1);
    assert.equal(shapedSnapshot.economyAdaptive.updates, 1);
    assert.equal(shapedSnapshot.behaviorOverlay.observations, 1);
    assert.ok(shapedSnapshot.suggestions.length >= 1, 'legacy suggestions still shape after slice5 fields');
    assert.ok(shapedSnapshot.ledger.length >= 1, 'legacy ledger still shapes after slice5 fields');

    // Iteration 3/4 calibrated future-outcome forecast contract (additive optional fields).
    const calibratedForecastResult = await client.economyForecast({
      subjects: ['ownTeam', 'enemyTeam'],
      options: {
        horizon: 1,
        includeNextBuy: true,
        futureOutcomeModel: 'calibrated',
        expectedIntervalMode: 'quantile_mixture',
        useForecastIntervalCalibration: true
      }
    });
    assert.equal(calibratedForecastResult.forecasts.length, 2);
    for (const forecast of calibratedForecastResult.forecasts) {
      assert.equal(forecast.outcomeModelVersion, 'future-outcome-2025.12.2');
      assert.equal(forecast.basis, 'calibrated_prior');
      assert.ok(forecast.branches.length >= 4);
      assert.ok(forecast.branches.every(branch => branch.basis === 'calibrated_prior'));
      assert.ok(
        forecast.branches.some(branch => branch.scenario.label.endsWith('_planted') || branch.scenario.label.includes('elimination_planted')) ||
          forecast.branches.some(branch => branch.scenario.label.endsWith('_no_plant') || branch.scenario.label.includes('elimination_no_plant')),
        'planted/unplanted elimination branches present'
      );
      assert.ok(forecast.expected.metrics.nextRoundPreBuyMoney.nominalCoverage === 0.8);
      assert.ok(forecast.expected.assumptions.some(item => /quantile mixture/i.test(item)));
      assert.ok(forecast.expected.assumptions.some(item => /forecast-interval-conformal-2025\.12\.2/.test(item)));
    }
    const shapedCalibrated = EconomyShape.shapeForecastResult(calibratedForecastResult);
    const calibratedEnemy = shapedCalibrated.forecasts.find(forecast => forecast.subjectKind === 'enemyTeam');
    assert.equal(calibratedEnemy.outcomeModelVersion, 'future-outcome-2025.12.2');
    assert.equal(calibratedEnemy.sixClassOutcome.classes.length, 6);
    assert.equal(calibratedEnemy.sixClassOutcome.complete, true);
    assert.ok(Math.abs(calibratedEnemy.sixClassOutcome.totalProbability - 1) < 0.001);
    assert.equal(calibratedEnemy.calibrationMetadata.intervalCalibrated, true);
    assert.equal(calibratedEnemy.calibrationMetadata.forecastIntervalCalibrationVersion, 'forecast-interval-conformal-2025.12.2');
    assert.ok(calibratedEnemy.hasPlantedEliminationBranch);
    assert.ok(calibratedEnemy.hasUnplantedEliminationBranch);
    assert.ok(calibratedEnemy.branches.some(branch => branch.isPlantedElimination && branch.isObjective === false));
    assert.ok(calibratedEnemy.branches.some(branch => branch.isUnplantedElimination));
    const speculativeForecastResult = await client.economyForecast({
      subjects: ['enemyTeam'],
      options: { horizon: 1, futureOutcomeModel: 'speculative', defaultWinProbability: 0.55, defaultObjectiveProbability: 0.3 }
    });
    assert.equal(speculativeForecastResult.forecasts[0].outcomeModelVersion, undefined);
    assert.ok(EconomyShape.shapeForecastResult(speculativeForecastResult).forecasts[0].isSpeculative);
    const envelopeForecastResult = await client.economyForecast({
      subjects: ['enemyTeam'],
      options: { horizon: 1, futureOutcomeModel: 'calibrated', expectedIntervalMode: 'envelope', useForecastIntervalCalibration: false }
    });
    const shapedEnvelope = EconomyShape.shapeForecastResult(envelopeForecastResult).forecasts[0];
    assert.equal(shapedEnvelope.calibrationMetadata.intervalMode, 'envelope');
    assert.equal(shapedEnvelope.calibrationMetadata.intervalCalibrated, false);

    // Stateless post-match smoothing contract (economy.smooth, non-causal) + iteration 3/4
    // causal priors, evidence classes, interval calibration and player-aware outputs.
    const smoothResult = await client.economySmooth({
      rounds: [
        {
          round: 5,
          teamIncome: 16000,
          spendRatioMean: 0.5,
          spendRatioSigma: 0.2,
          preReset: 4000,
          observedPostBuy: 8000,
          observationSigma: 400,
          postBuyPrior: 8200,
          postBuyPriorSigma: 900
        },
        { round: 6, teamIncome: 15500, spendRatioMean: 0.55, spendRatioSigma: 0.22, preBuyPrior: 16000, preBuyPriorSigma: 2500 }
      ]
    });
    assert.equal(smoothResult.postMatch, true);
    assert.equal(smoothResult.causal, false);
    assert.equal(smoothResult.method, 'team_grid_map_smoother_v1');
    assert.equal(smoothResult.version, 'economy-postmatch-smoothing-2025.12.1');
    assert.equal(smoothResult.playerMode, false);
    assert.equal(smoothResult.exactPlayerCaps, false);
    assert.equal(smoothResult.rounds.length, 2);
    for (const round of smoothResult.rounds) {
      assert.deepEqual(Object.keys(round).sort(), [
        'assumptions',
        'causal',
        'endCash',
        'evidenceClass',
        'exactPlayerCaps',
        'hasObservation',
        'intervalNominalCoverage',
        'method',
        'postBuyMoney',
        'postMatch',
        'preBuyMoney',
        'round',
        'spent',
        'statePrior',
        'teamIncome',
        'version'
      ]);
      assert.equal(round.postMatch, true);
      assert.equal(round.causal, false);
      assert.equal(round.exactPlayerCaps, false);
      assert.ok(['prior_only', 'observed', 'interpolated'].includes(round.evidenceClass));
      assert.equal(round.statePrior, true);
      assert.ok(round.assumptions.some(item => /smoothing-interval-conformal-2025\.12\.2/.test(item)));
      for (const field of ['preBuyMoney', 'postBuyMoney', 'spent', 'endCash']) {
        assert.deepEqual(Object.keys(round[field]).sort(), ['high', 'low', 'point']);
        assert.ok(round[field].low <= round[field].point && round[field].point <= round[field].high);
      }
    }
    const shapedSmooth = EconomyShape.shapeSmoothResult(smoothResult);
    assert.equal(shapedSmooth.nonCausal, true);
    assert.equal(shapedSmooth.playerMode, false);
    assert.equal(shapedSmooth.rounds[0].causal, false);
    assert.equal(shapedSmooth.intervalCalibrationVersion, 'smoothing-interval-conformal-2025.12.2');
    const playerRounds = [
      {
        round: 5,
        teamIncome: 4000,
        spendRatioMean: 0.5,
        spendRatioSigma: 0.2,
        preReset: 4000,
        players: [0, 1, 2, 3, 4].map(i => ({
          playerId: `contract-p${i + 1}`,
          name: `Contract P${i + 1}`,
          income: 800,
          preReset: 800,
          spendRatioMean: 0.5 + i * 0.02,
          spendRatioSigma: 0.2,
          observedPostBuy: 420 - i * 20,
          observationSigma: 180,
          spendSigmaFloor: 50
        }))
      },
      {
        round: 6,
        teamIncome: 4000,
        spendRatioMean: 0.52,
        spendRatioSigma: 0.22,
        preBuyPrior: 1580,
        preBuyPriorSigma: 260,
        players: [0, 1, 2, 3, 4].map(i => ({
          playerId: `contract-p${i + 1}`,
          name: `Contract P${i + 1}`,
          income: 800,
          spendRatioMean: 0.52 + i * 0.02,
          spendRatioSigma: 0.22,
          preBuyPrior: 1500 + i * 20,
          preBuyPriorSigma: 260,
          spendSigmaFloor: 50
        }))
      }
    ];
    const playerSmooth = await client.economySmooth({
      rounds: playerRounds,
      config: { useIntervalCalibration: true, playerParticles: 32, playerTrajectories: 32, playerCashCap: 16000 }
    });
    assert.equal(playerSmooth.playerMode, true);
    assert.equal(playerSmooth.exactPlayerCaps, true);
    assert.equal(playerSmooth.method, 'player_factored_grid_smoother_v1');
    assert.equal(playerSmooth.version, 'economy-postmatch-player-factored-2025.12.1');
    for (const round of playerSmooth.rounds) {
      assert.equal(round.players.length, 5);
      assert.equal(round.exactPlayerCaps, true);
      assert.equal(round.postMatch, true);
      assert.equal(round.causal, false);
      assert.ok(['prior_only', 'observed', 'interpolated'].includes(round.evidenceClass));
      for (const player of round.players) {
        assert.deepEqual(Object.keys(player).sort(), [
          'endCash',
          'hasObservation',
          'income',
          'name',
          'playerId',
          'postBuyMoney',
          'preBuyMoney',
          'spent'
        ]);
        for (const field of ['preBuyMoney', 'postBuyMoney', 'spent', 'endCash']) {
          assert.ok(player[field].low >= 0 && player[field].high <= 16000);
        }
      }
    }
    const shapedPlayerSmooth = EconomyShape.shapeSmoothResult(playerSmooth);
    assert.equal(shapedPlayerSmooth.playerMode, true);
    assert.equal(shapedPlayerSmooth.exactPlayerCaps, true);
    assert.equal(shapedPlayerSmooth.rounds[0].players.length, 5);
    assert.equal(shapedPlayerSmooth.rounds[1].statePrior, true);
    const particleSmooth = await client.economySmooth({
      rounds: playerRounds.map(round => ({
        ...round,
        players: round.players.map(({ observedPostBuy, observationSigma, ...player }) => player)
      })),
      config: { useIntervalCalibration: false, playerParticles: 32, playerTrajectories: 32 }
    });
    assert.equal(particleSmooth.playerMode, true);
    assert.equal(particleSmooth.method, 'player_particle_smoother_v1');
    assert.equal(EconomyShape.shapeSmoothResult(particleSmooth).intervalCalibrationVersion, '');

    // Slice 6 saved-session smoothing (session.smooth) + session.replay.postMatchSmoothing summary.
    const slice6Pairs = findFixturePairs(loadFixture('slice6.jsonl'));
    const slice6SmoothRequest = slice6Pairs.byMethod.get('session.smooth')[0].request.params;
    const slice6SmoothExpected = slice6Pairs.byMethod.get('session.smooth')[0].response.result;
    const fakeSmoothRequest = {
      ...slice6SmoothRequest,
      sessionId,
      rounds: { from: 1, to: 4 }
    };
    const fakeSessionSmooth = await client.sessionSmooth(fakeSmoothRequest);
    compare('session.smooth.result', slice6SmoothExpected, fakeSessionSmooth);
    const shapedFakeSmooth = EconomyShape.shapeSessionSmoothResult(fakeSessionSmooth);
    assert.equal(shapedFakeSmooth.nonCausal, true);
    assert.equal(shapedFakeSmooth.causal, false);
    assert.equal(shapedFakeSmooth.deterministic, true);
    assert.equal(shapedFakeSmooth.method, 'player_factored_grid_smoother_v1');
    assert.equal(shapedFakeSmooth.playerMode, true);
    assert.equal(shapedFakeSmooth.exactPlayerCaps, true);
    assert.equal(shapedFakeSmooth.intervalCalibrationVersion, 'smoothing-interval-conformal-2025.12.2');
    assert.equal(shapedFakeSmooth.selection.mode, 'range');
    assert.equal(shapedFakeSmooth.segments.length, 1);
    assert.equal(shapedFakeSmooth.rounds[0].players[0].unknownSlot, false);
    assert.equal(shapedFakeSmooth.unknowns.length >= 1, true);
    const slice6ReplayExpected = slice6Pairs.byMethod.get('session.replay')[0].response.result;
    const fakeReplayForSlice6 = await client.sessionReplay({ sessionId });
    compare(
      'session.replay.postMatchSmoothing',
      slice6ReplayExpected.postMatchSmoothing,
      fakeReplayForSlice6.postMatchSmoothing
    );
    const shapedFakeReplaySmoothing = EconomyShape.shapeReplayPostMatchSmoothing(fakeReplayForSlice6.postMatchSmoothing);
    assert.equal(shapedFakeReplaySmoothing.available, true);
    assert.equal(shapedFakeReplaySmoothing.postMatch, true);
    assert.equal(shapedFakeReplaySmoothing.causal, false);
    assert.equal(shapedFakeReplaySmoothing.roundCount, 4);
    assert.equal(shapedFakeReplaySmoothing.latestRound.round, 4);
    // Partial roster / unknown-slot and replay-unavailable edge shapes.
    const partialSmooth = await client.sessionSmooth({
      ...fakeSmoothRequest,
      options: { ...slice6SmoothRequest.options, playerMode: 'auto' }
    });
    assert.equal(partialSmooth.unknownSlots, 0);

    assert.deepEqual(diffs, [], `fake engine drifted from protocol fixture:\n${diffs.join('\n')}`);
  } finally {
    await client.shutdown().catch(() => {});
    client.kill?.();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('protocol slice 6 saved-session smoothing fixtures and replay summary shape with explicit non-causal/unknown-slot provenance', () => {
  const slice6 = loadFixture('slice6.jsonl');
  const { byMethod, events } = findFixturePairs(slice6);
  const hello = byMethod.get('hello')[0].response.result;
  assert.ok(hello.features.includes('economy-smoothing'), 'slice6 hello advertises economy-smoothing');
  const smooth = byMethod.get('session.smooth')[0].response.result;
  assert.equal(smooth.postMatch, true);
  assert.equal(smooth.causal, false);
  assert.equal(smooth.deterministic, true);
  assert.equal(smooth.side, 'CT');
  assert.equal(smooth.method, 'player_factored_grid_smoother_v1');
  assert.equal(smooth.playerMode, true);
  assert.equal(smooth.exactPlayerCaps, true);
  assert.equal(smooth.roster.length, 2);
  assert.deepEqual(smooth.roster[0].sources, ['raw_gsi', 'ledger_scoreboard']);
  assert.equal(smooth.knownPlayers, 5);
  assert.equal(smooth.unknownSlots, 0);
  assert.equal(smooth.segments[0].fromRound, 1);
  assert.equal(smooth.segments[0].toRound, 4);
  assert.deepEqual(smooth.selection, { mode: 'range', from: 1, to: 4, rounds: [1, 2, 3, 4] });
  assert.deepEqual(smooth.availableRounds, [1, 2, 3, 4]);
  assert.equal(smooth.causalPriorSource, 'prefix_rules');
  assert.equal(smooth.versions.intervalCalibrationVersion, 'smoothing-interval-conformal-2025.12.2');
  assert.equal(smooth.evidence.rawPayloadCount, 12);
  assert.equal(smooth.evidence.recordedRounds, 4);
  assert.equal(smooth.evidence.callerPriorRounds, 0);
  assert.equal(smooth.inputs[0].round, 1);
  assert.equal(smooth.inputs[0].playerObservations[0].source, 'raw_gsi');
  assert.equal(smooth.rounds[0].players[0].unknownSlot, false);
  assert.equal(smooth.unknowns[0].path, 'session.smooth.inputs');

  const shaped = EconomyShape.shapeSessionSmoothResult(smooth);
  assert.equal(shaped.postMatch, true);
  assert.equal(shaped.causal, false);
  assert.equal(shaped.nonCausal, true);
  assert.equal(shaped.deterministic, true);
  assert.equal(shaped.playerMode, true);
  assert.equal(shaped.exactPlayerCaps, true);
  assert.equal(shaped.knownPlayers, 5);
  assert.equal(shaped.unknownSlots, 0);
  assert.equal(shaped.hasUnknownSlots, false);
  assert.equal(shaped.segments[0].roundCount, 4);
  assert.equal(shaped.selection.mode, 'range');
  assert.equal(shaped.selection.from, 1);
  assert.equal(shaped.selection.to, 4);
  assert.deepEqual(shaped.availableRounds, [1, 2, 3, 4]);
  assert.equal(shaped.versions.smoothingMethod, 'player_factored_grid_smoother_v1');
  assert.equal(shaped.versions.rulesetVersion, 'cs2-2025.12');
  assert.equal(shaped.evidence.sources.length, 4);
  assert.equal(shaped.evidence.manualOverrideActive, true);
  assert.equal(shaped.intervalCalibrationVersion, 'smoothing-interval-conformal-2025.12.2');
  assert.equal(shaped.inputs[0].prior.source, 'prefix_rules');
  assert.equal(shaped.rounds[0].preBuyMoney.point, 4000);
  assert.equal(shaped.rounds[0].players[0].label, 'alice');
  assert.equal(shaped.rounds[0].players[0].unknownSlot, false);
  assert.equal(shaped.rounds[0].evidenceClass, 'observed');
  assert.equal(shaped.rounds[0].statePrior, true);
  assert.ok(shaped.assumptions.length >= 1);
  assert.equal(shaped.unknowns.length, 1);

  const replay = byMethod.get('session.replay')[0].response.result;
  const replayShaped = EconomyShape.shapeReplayPostMatchSmoothing(replay.postMatchSmoothing);
  assert.equal(replayShaped.available, true);
  assert.equal(replayShaped.postMatch, true);
  assert.equal(replayShaped.causal, false);
  assert.equal(replayShaped.nonCausal, true);
  assert.equal(replayShaped.roundCount, 4);
  assert.equal(replayShaped.method, 'player_factored_grid_smoother_v1');
  assert.equal(replayShaped.side, 'CT');
  assert.equal(replayShaped.playerMode, true);
  assert.equal(replayShaped.exactPlayerCaps, true);
  assert.equal(replayShaped.latestRound.round, 4);
  assert.equal(replayShaped.latestRound.preBuyMoney.point, 12000);
  assert.equal(replayShaped.versions.rulesetVersion, 'cs2-2025.12');
  assert.equal(replayShaped.unknownCount, 0);
  const shapedReplay = EconomyShape.shapeReplay({ ...replay, meta: {}, summary: {} });
  assert.equal(shapedReplay.postMatchSmoothing.available, true);
  assert.equal(shapedReplay.postMatchSmoothing.latestRound.endCash.point, 13000);

  // Partial roster / unknown slots and unavailable summary edge shapes stay explicit.
  const partialShaped = EconomyShape.shapeSessionSmoothResult({
    ...smooth,
    playerMode: true,
    exactPlayerCaps: true,
    knownPlayers: 2,
    unknownSlots: 3,
    roster: smooth.roster,
    rounds: [
      {
        ...smooth.rounds[0],
        players: [
          ...smooth.rounds[0].players,
          {
            preBuyMoney: { point: 800, low: 700, high: 900 },
            postBuyMoney: { point: 600, low: 500, high: 700 },
            spent: { point: 200, low: 100, high: 300 },
            endCash: { point: 2600, low: 2400, high: 2800 },
            income: 2000,
            hasObservation: false,
            unknownSlot: true
          }
        ]
      }
    ]
  });
  assert.equal(partialShaped.hasUnknownSlots, true);
  assert.equal(partialShaped.unknownSlots, 3);
  assert.equal(partialShaped.rounds[0].players.at(-1).unknownSlot, true);
  assert.equal(partialShaped.rounds[0].players.at(-1).label, 'Anonymous slot');
  const unavailable = EconomyShape.shapeReplayPostMatchSmoothing({
    available: false,
    postMatch: true,
    causal: false,
    reason: 'session has no completed recorded rounds'
  });
  assert.equal(unavailable.available, false);
  assert.equal(unavailable.nonCausal, true);
  assert.match(unavailable.reason, /no completed recorded rounds/);
  assert.equal(unavailable.latestRound, null);
  assert.ok(events.length >= 0);
});

test('iteration 3/4 static UI/smoke fixtures shape calibrated forecasts and player-aware smoothing', () => {
  const fixture = JSON.parse(
    fs.readFileSync(path.join(root, 'tests', 'fixtures', 'gegenschlag-iteration4', 'fixtures.json'), 'utf8')
  );
  const shapedCalibrated = EconomyShape.shapeForecastResult(fixture.calibratedForecastResult);
  assert.equal(shapedCalibrated.forecasts.length, 2);
  for (const forecast of shapedCalibrated.forecasts) {
    assert.equal(forecast.outcomeModelVersion, 'future-outcome-2025.12.2');
    assert.equal(forecast.calibrationMetadata.forecastIntervalCalibrationVersion, 'forecast-interval-conformal-2025.12.2');
    assert.equal(forecast.sixClassOutcome.classes.length, 6);
    assert.equal(forecast.sixClassOutcome.complete, true);
    assert.ok(Math.abs(forecast.sixClassOutcome.totalProbability - 1) < 0.001);
    assert.ok(forecast.branches.some(branch => branch.isPlantedElimination || branch.isUnplantedElimination));
  }
  const shapedSpeculative = EconomyShape.shapeForecastResult(fixture.speculativeForecastResult);
  assert.equal(shapedSpeculative.forecasts[0].outcomeModelVersion, '');
  assert.ok(shapedSpeculative.forecasts[0].isSpeculative);
  const shapedPlayer = EconomyShape.shapeSmoothResult(fixture.playerSmoothingResult);
  assert.equal(shapedPlayer.playerMode, true);
  assert.equal(shapedPlayer.exactPlayerCaps, true);
  assert.equal(shapedPlayer.method, 'player_factored_grid_smoother_v1');
  assert.equal(shapedPlayer.rounds[0].players.length, 5);
  assert.equal(shapedPlayer.intervalCalibrationVersion, 'smoothing-interval-conformal-2025.12.2');
  assert.equal(shapedPlayer.rounds.every(round => round.postMatch === true && round.causal === false), true);
  assert.equal(shapedPlayer.rounds.every(round => ['observed', 'interpolated', 'prior_only'].includes(round.evidenceClass)), true);
  const shapedParticle = EconomyShape.shapeSmoothResult(fixture.playerParticleSmoothingResult);
  assert.equal(shapedParticle.method, 'player_particle_smoother_v1');
  assert.equal(shapedParticle.rounds[0].players.length, 5);
  const shapedTeam = EconomyShape.shapeSmoothResult(fixture.teamSmoothingResult);
  assert.equal(shapedTeam.playerMode, false);
  assert.equal(shapedTeam.rounds[0].players.length, 0);
  assert.equal(shapedTeam.rounds[1].statePrior, true);
});
