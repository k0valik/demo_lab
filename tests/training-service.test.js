const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { createCs2Ownership } = require('../src/lib/cs2Ownership');
const { createTrainingService } = require('../src/lib/trainingService');

const waitFor = async (check, timeoutMs = 1000) => {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (check()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  throw new Error('condition not met in time');
};

function makeService(t, overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-training-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const csgoDir = path.join(dir, 'csgo');
  fs.mkdirSync(csgoDir, { recursive: true });
  const updates = [];
  const logs = [];
  const gsiCalls = [];
  const ownership = createCs2Ownership();
  const viewer = { session: null, demo: null, map: null };
  const sessions = {
    viewer,
    session: async () => ({ id: 'session' }),
    stop: async () => {
      viewer.session = null;
      return true;
    },
    isActive: () => !!viewer.session
  };
  const settings = {
    training: { gsiToken: 'tok', gsiPort: 3792, weapon: 'ak47', botWeapon: 'ak47', difficulty: 1, pistol: 'glock', nades: [], armor: true, source: 'both' },
    get: () => settings,
    update: patch => {
      Object.assign(settings, patch);
      if (patch.training) Object.assign(settings.training, patch.training);
      return settings;
    }
  };
  const store = {
    derived: () => undefined,
    readCore: () => null,
    setDerived: () => {}
  };
  class FakeGsi {
    constructor(opts) {
      this.opts = opts;
      gsiCalls.push(['construct', opts]);
    }
    async start() {
      gsiCalls.push(['start', ownership.mode]);
    }
    install() {
      gsiCalls.push(['install', ownership.mode]);
      return false;
    }
  }
  class FakeScenarios {
    constructor(dirPath) {
      this.dir = dirPath;
      this.items = new Map();
    }
    list() {
      return [...this.items.values()];
    }
    get(id) {
      return this.items.get(id) || null;
    }
    save(draft) {
      const saved = { ...draft, id: draft.id || 'saved' };
      this.items.set(saved.id, saved);
      return saved;
    }
    remove(id) {
      this.items.delete(id);
    }
  }
  let recorder = null;
  let watching = null;
  let syncCalls = 0;
  let runTrainingImpl = async () => null;
  let runRecorderImpl = async () => ({ me: null, bots: [] });
  const ctx = {
    getUserData: () => dir,
    getSettings: () => settings,
    updateSettings: patch => settings.update(patch),
    getEnv: () => ({ csgoDir }),
    getStore: () => store,
    log: (...parts) => logs.push(parts.join(' ')),
    send: (channel, payload) => updates.push([channel, payload]),
    mySteamId: () => 'me',
    sessions,
    cs2Ownership: ownership,
    hlae: { missingFiles: () => [] },
    hlaeDir: () => 'hlae',
    syncFinishKey: () => {
      syncCalls++;
    },
    getRecorder: () => recorder,
    getWatching: () => watching,
    scanDemos: () => [],
    parseWorkerPath: '/fake/parseWorker.js',
    loadMap: async () => {},
    sleep: async () => {},
    Gsi: FakeGsi,
    Scenarios: FakeScenarios,
    runTraining: (plan, io) => runTrainingImpl(plan, io),
    runRecorder: (plan, io) => runRecorderImpl(plan, io),
    scoreOf: () => 42,
    anglePairs: () => [],
    angles: () => [],
    buildReps: () => [],
    jigglePoints: () => null,
    aimPoint: () => [0, 0, 0],
    loadGeometry: () => null,
    geometryDirFor: () => path.join(dir, 'geometry'),
    ...overrides
  };
  const service = createTrainingService(ctx);
  return {
    service,
    ctx,
    dir,
    csgoDir,
    updates,
    logs,
    gsiCalls,
    ownership,
    sessions,
    settings,
    store,
    setRecorder: value => {
      recorder = value;
    },
    setWatching: value => {
      watching = value;
    },
    setRunTraining: fn => {
      runTrainingImpl = fn;
    },
    setRunRecorder: fn => {
      runRecorderImpl = fn;
    },
    getSyncCalls: () => syncCalls
  };
}

test('startTraining guards, claims ownership before GSI work and releases on errors', async t => {
  const env = makeService(t);
  const { service, ownership } = env;

  env.setRecorder({});
  await assert.rejects(service.startTraining({ drill: 'scenario' }), /A recording is running/);
  assert.equal(ownership.mode, 'idle');
  env.setRecorder(null);

  env.setWatching(Promise.resolve());
  await assert.rejects(service.startTraining({ drill: 'scenario' }), /CS2 is still busy/);
  assert.equal(ownership.mode, 'idle');
  env.setWatching(null);

  ownership.claim('watch');
  await assert.rejects(service.startTraining({ drill: 'scenario' }), /CS2 is still busy/);
  assert.equal(ownership.mode, 'watch');
  ownership.release('watch');

  const missingCsgo = makeService(t, { getEnv: () => ({ csgoDir: '' }) });
  await assert.rejects(missingCsgo.service.startTraining({ drill: 'scenario' }), /CS2 installation not found/);
  assert.equal(missingCsgo.ownership.mode, 'idle');

  const missingHlae = makeService(t, { hlae: { missingFiles: () => ['AfxHookSource2.dll'] } });
  await assert.rejects(missingHlae.service.startTraining({ drill: 'scenario' }), /HLAE_MISSING: Training in CS2 needs HLAE/);
  assert.equal(missingHlae.ownership.mode, 'idle');

  await assert.rejects(service.startTraining({ drill: 'bogus' }), /Unknown drill/);
  assert.equal(ownership.mode, 'idle');

  await assert.rejects(service.startTraining({ drill: 'scenario', scenarioId: 'missing' }), /This scenario is gone/);
  assert.equal(ownership.mode, 'idle');

  await assert.rejects(service.startTraining({ drill: 'procedural' }), /WORKSHOP_MISSING/);
  assert.equal(ownership.mode, 'idle');

  await assert.rejects(service.startTraining({ drill: 'preaim', map: 'de_mirage' }), /Not enough kills/);
  assert.equal(ownership.mode, 'idle');
});

test('startTraining claims before GSI start/install and reports cancelled sessions', async t => {
  const env = makeService(t);
  const scenarios = env.service.scenarios();
  scenarios.save({
    id: 's1',
    name: 'S1',
    map: 'de_mirage',
    me: { pos: [0, 0, 0], yaw: 0 },
    bots: [{ pos: [1, 1, 1], look: [2, 2, 2] }],
    smokes: [],
    options: { reps: 10, seconds: 45 }
  });
  env.setRunTraining(async () => null);
  assert.equal(await env.service.startTraining({ drill: 'scenario', scenarioId: 's1' }), true);
  await waitFor(() => env.service.getTraining() === null && env.ownership.mode === 'idle');
  assert.deepEqual(
    env.gsiCalls.map(call => call[0]),
    ['construct', 'start', 'install']
  );
  assert.equal(env.gsiCalls[1][1], 'training');
  assert.equal(env.gsiCalls[2][1], 'training');
  const phases = env.updates.map(([, status]) => status.phase);
  assert.equal(phases[0], 'starting');
  assert.equal(phases.includes('cancelled'), true);
  assert.equal(phases.at(-1), 'cancelled');
  assert.equal(env.getSyncCalls() >= 2, true);
  assert.equal(env.ownership.mode, 'idle');
});

test('startTraining finishes a scenario session, reads the demo and saves history', async t => {
  const workerData = [];
  class FakeWorker extends EventEmitter {
    constructor(file, opts) {
      super();
      workerData.push({ file, opts });
      setImmediate(() =>
        this.emit('message', {
          ok: true,
          data: {
            segments: [{ drill: 'scenario', engagements: [], deathList: [], kills: 1 }],
            total: { drill: 'scenario', engagements: [{ id: 1 }], deathList: [{ id: 2 }], kills: 2 },
            seconds: 12,
            repsFound: 1,
            measured: true
          }
        })
      );
    }
    terminate() {}
  }
  const env2 = makeService(t, { Worker: FakeWorker });
  env2.service.scenarios().save({
    id: 's1',
    name: 'S1',
    map: 'de_mirage',
    me: { pos: [0, 0, 0], yaw: 0 },
    bots: [{ pos: [1, 1, 1], look: [2, 2, 2] }],
    smokes: [],
    options: { reps: 10, seconds: 45 }
  });
  fs.writeFileSync(path.join(env2.csgoDir, 'training.dem'), 'demo-bytes');
  env2.setRunTraining(async () => ({
    demo: 'training.dem',
    parts: [{ drill: 'scenario', from: 0, to: 10 }],
    runs: [{ score: 5 }],
    highscore: null,
    started: 123,
    reps: []
  }));
  await env2.service.startTraining({ drill: 'scenario', scenarioId: 's1' });
  await waitFor(() => env2.service.getTraining() === null && env2.service.trainingHistory().length === 1);
  const history = env2.service.trainingHistory();
  assert.equal(history.length, 1);
  const entry = history[0];
  assert.equal(entry.drill, 'scenario');
  assert.equal(entry.map, 'de_mirage');
  assert.equal(entry.date, 123);
  assert.equal(entry.score, 42);
  assert.equal(entry.measured, true);
  assert.equal(entry.seconds, 12);
  assert.deepEqual(entry.scenario, { id: 's1', name: 'S1' });
  assert.equal('engagements' in entry.metrics, false);
  assert.equal('deathList' in entry.metrics, false);
  assert.equal(entry.parts[0].score, 42);
  const sessionFile = path.join(env2.dir, 'training', 'sessions', `${entry.id}.json`);
  const session = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
  assert.deepEqual(session.engagements, [{ id: 1 }]);
  assert.deepEqual(session.deaths, [{ id: 2 }]);
  assert.equal(workerData.length, 1);
  assert.equal(workerData[0].opts.workerData.mode, 'drill');
  assert.equal(workerData[0].opts.workerData.me, 'me');
  assert.equal(workerData[0].opts.workerData.parts[0].drill, 'scenario');
  assert.equal(fs.existsSync(path.join(env2.dir, 'training', 'demos', `${entry.id}.dem`)), true);
  await waitFor(() => !fs.existsSync(path.join(env2.csgoDir, 'training.dem')));
  const done = env2.updates.find(([, status]) => status.phase === 'done');
  assert.ok(done);
  assert.equal(done[1].result.id, entry.id);
  assert.equal(env2.ownership.mode, 'idle');
});

test('training helpers cache angles, meshes, scenarios and history', async t => {
  const demos = [
    { id: 'd1', path: '/d1.dem' },
    { id: 'd2', path: '/d2.dem' }
  ];
  const derived = new Map();
  const cores = {
    d1: { map: 'de_mirage', kills: [] },
    d2: { map: 'de_dust2', kills: [] }
  };
  let loadCalls = 0;
  const env = makeService(t, {
    scanDemos: () => demos,
    getStore: () => ({
      derived: (key, version) => derived.get(`${key}|${version}`),
      readCore: id => cores[id] || null,
      setDerived: (key, version, value) => derived.set(`${key}|${version}`, value)
    }),
    anglePairs: core => [[1, 2, 3, 4, 5, 6, 1, 0]],
    angles: pairs => pairs.map(pair => ({ bot: pair.slice(0, 3), me: pair.slice(3, 6), count: 1, mine: pair[6] })),
    loadGeometry: () => {
      loadCalls++;
      return { box: [0, 0, 0, 1, 1, 1] };
    }
  });
  const { service } = env;
  assert.deepEqual(service.trainingMaps(), [
    { map: 'de_mirage', demos: 1, kills: 1, mine: 1 },
    { map: 'de_dust2', demos: 1, kills: 1, mine: 1 }
  ]);
  const angles = service.anglesOf('de_mirage');
  assert.equal(angles.demos, 1);
  assert.equal(angles.list.length, 1);
  assert.deepEqual(service.standPoints('de_mirage'), [
    [1, 2, 3],
    [4, 5, 6]
  ]);
  assert.equal(service.anglesOf('de_mirage').list, angles.list, 'grouped angles are cached');
  assert.deepEqual(service.anglesOf('unknown'), { demos: 0, list: [] });

  const mesh = service.meshOf('de_mirage');
  assert.equal(service.meshOf('de_mirage'), mesh);
  assert.equal(loadCalls, 1);

  const scenarios = service.scenarios();
  assert.equal(service.scenarios(), scenarios, 'scenario store is cached');
  assert.equal(fs.existsSync(path.join(env.dir, 'training', 'sessions')), true);
  assert.equal(fs.existsSync(path.join(env.dir, 'training', 'demos')), true);
  service.saveHistory([{ id: 'a' }]);
  assert.deepEqual(service.trainingHistory(), [{ id: 'a' }]);

  const gsi1 = service.gsiServer();
  assert.equal(service.gsiServer(), gsi1, 'GSI server is cached');
  assert.equal(env.gsiCalls[0][1].token, 'tok');
});
