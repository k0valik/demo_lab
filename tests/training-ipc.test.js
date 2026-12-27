const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { registerTrainingIpc } = require('../src/lib/trainingIpc');

function setup(t, overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-training-ipc-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const trainingRoot = path.join(dir, 'training');
  fs.mkdirSync(path.join(trainingRoot, 'sessions'), { recursive: true });
  fs.mkdirSync(path.join(trainingRoot, 'demos'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'geometry'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'geometry', 'de_mirage.mesh'), 'mesh');
  fs.writeFileSync(path.join(dir, 'geometry', 'de_dust2.mesh'), 'mesh');
  fs.writeFileSync(path.join(dir, 'geometry', 'notes.txt'), 'ignore');
  fs.writeFileSync(path.join(trainingRoot, 'sessions', 'abc.json'), JSON.stringify({ id: 'abc', score: 10 }));
  fs.writeFileSync(path.join(trainingRoot, 'history.json'), JSON.stringify([{ id: 'abc' }, { id: 'def' }]));
  const handlers = new Map();
  const calls = [];
  const logs = [];
  const external = [];
  const capabilities = { recording: true };
  let history = [{ id: 'abc' }, { id: 'def' }];
  let currentTraining = null;
  const scenarios = new Map();
  const scenarioStore = {
    list: () => [...scenarios.values()],
    get: id => scenarios.get(id) || null,
    save: sc => {
      scenarios.set(sc.id, sc);
      return sc;
    },
    remove: id => {
      scenarios.delete(id);
    }
  };
  const trainingService = {
    trainingDir: (...parts) => path.join(trainingRoot, ...parts),
    scenarios: () => scenarioStore,
    standPoints: map => [[1, 2, 3]],
    trainingHistory: () => history,
    saveHistory: list => {
      history = list;
      calls.push(['saveHistory', list]);
    },
    workshopDir: id => id === '3808451248',
    anglesOf: map => ({
      demos: 2,
      list: [
        { bot: [0, 0, 0], me: [100, 0, 0], count: 3, mine: 2, dist: 100 },
        { bot: [10, 0, 0], me: [200, 0, 0], count: 2, mine: 0, dist: 190 }
      ]
    }),
    trainingMaps: () => [{ map: 'de_mirage', demos: 1, kills: 2, mine: 1 }],
    meshOf: map => ({ map, box: [0, 0, 0, 1, 1, 1], blocked: () => false }),
    startTraining: plan => {
      calls.push(['startTraining', plan]);
      return true;
    },
    startRecorder: map => {
      calls.push(['startRecorder', map]);
      return true;
    },
    getTraining: () => currentTraining
  };
  const ctx = {
    handle: (channel, fn) => handlers.set(channel, fn),
    fs,
    path,
    net: {
      fetch: async url => {
        calls.push(['fetch', url]);
        return { ok: true, text: async () => JSON.stringify([]) };
      }
    },
    shell: {
      openExternal: url => {
        external.push(url);
      }
    },
    log: (...parts) => logs.push(parts.join(' ')),
    requireCapability: (name, message) => {
      if (!capabilities[name]) throw new Error(message);
    },
    trainingService,
    gallery: {
      upload: async () => {
        throw new Error('offline');
      }
    },
    utility: { dir: path.join(dir, 'utility') },
    getUserData: () => dir,
    ...overrides
  };
  registerTrainingIpc(ctx);
  return {
    handlers,
    calls,
    logs,
    external,
    capabilities,
    scenarios,
    scenarioStore,
    getHistory: () => history,
    setTraining: value => {
      currentTraining = value;
    },
    dir,
    trainingRoot
  };
}

test('registers the training and scenario channel set', t => {
  const { handlers } = setup(t);
  assert.deepEqual([...handlers.keys()].sort(), [
    'scenario:code',
    'scenario:delete',
    'scenario:floor',
    'scenario:import',
    'scenario:list',
    'scenario:readCode',
    'scenario:record',
    'scenario:recordRemove',
    'scenario:recordStop',
    'scenario:save',
    'training:delete',
    'training:info',
    'training:preview',
    'training:session',
    'training:start',
    'training:stop',
    'training:workshop'
  ]);
});

test('training:info, preview, session and delete preserve payload shapes', async t => {
  const env = setup(t);
  const info = await env.handlers.get('training:info')();
  assert.equal(info.maps[0].map, 'de_mirage');
  assert.deepEqual(info.history, [{ id: 'abc' }, { id: 'def' }]);
  assert.equal(info.workshop.procedural, true);
  assert.equal(info.workshop.warmup, false);
  assert.equal(info.status, null);

  env.setTraining({ status: { phase: 'starting' } });
  assert.deepEqual((await env.handlers.get('training:info')()).status, { phase: 'starting' });

  const preview = await env.handlers.get('training:preview')({ drill: 'preaim', map: 'de_mirage', source: 'both' });
  assert.deepEqual(preview, { demos: 2, reps: 2, mine: 1, bots: 2 });

  assert.deepEqual(await env.handlers.get('training:session')('abc'), { id: 'abc', score: 10 });
  await assert.rejects(async () => env.handlers.get('training:session')('bad-id'), /Unknown training session/);
  await assert.rejects(async () => env.handlers.get('training:session')('missing'), /details are gone/);

  assert.equal(await env.handlers.get('training:delete')('abc'), true);
  assert.deepEqual(env.getHistory(), [{ id: 'def' }]);
  const until = Date.now() + 1000;
  while (fs.existsSync(path.join(env.trainingRoot, 'sessions', 'abc.json')) && Date.now() < until)
    await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(fs.existsSync(path.join(env.trainingRoot, 'sessions', 'abc.json')), false);
});

test('training:start and scenario:record enforce the recording capability gate', async t => {
  const env = setup(t);
  env.capabilities.recording = false;
  await assert.rejects(async () => env.handlers.get('training:start')({ drill: 'preaim' }), /Training in CS2 is only supported on Windows/);
  await assert.rejects(async () => env.handlers.get('scenario:record')('de_mirage'), /Recording a scenario in CS2 is only supported on Windows/);
  assert.deepEqual(env.calls, []);

  env.capabilities.recording = true;
  assert.equal(await env.handlers.get('training:start')({ drill: 'preaim' }), true);
  assert.equal(await env.handlers.get('scenario:record')('de_mirage'), true);
  assert.deepEqual(env.calls, [
    ['startTraining', { drill: 'preaim' }],
    ['startRecorder', 'de_mirage']
  ]);
});

test('training:stop and scenario recording controls update the active session', async t => {
  const env = setup(t);
  assert.equal(await env.handlers.get('training:stop')(), false);
  assert.equal(await env.handlers.get('scenario:recordStop')(true), false);
  assert.equal(await env.handlers.get('scenario:recordRemove')(0), false);

  const training = { cancelled: false, discard: false, rec: { bots: [{ id: 1 }, { id: 2 }] }, update: st => env.calls.push(['update', st]) };
  env.setTraining(training);
  assert.equal(await env.handlers.get('training:stop')(), true);
  assert.equal(training.cancelled, true);

  training.cancelled = false;
  assert.equal(await env.handlers.get('scenario:recordStop')(false), true);
  assert.equal(training.discard, true);
  assert.equal(training.cancelled, true);

  assert.equal(await env.handlers.get('scenario:recordRemove')(0), true);
  assert.deepEqual(training.rec.bots, [{ id: 2 }]);
  assert.deepEqual(env.calls.at(-1), ['update', {}]);
});

test('scenario list, save, delete, floor and workshop handlers preserve behavior', async t => {
  const env = setup(t);
  const list = await env.handlers.get('scenario:list')();
  assert.deepEqual(list.meshes, ['de_dust2', 'de_mirage']);
  assert.deepEqual(list.items, []);

  const scenario = {
    id: 's1',
    map: 'de_mirage',
    name: 'Test',
    me: { pos: [0, 0, 0], yaw: 0 },
    bots: [{ pos: [1, 1, 1], look: [2, 2, 2] }],
    options: { reps: 10, seconds: 45 }
  };
  assert.deepEqual(await env.handlers.get('scenario:save')(scenario), scenario);
  assert.equal((await env.handlers.get('scenario:list')()).items.length, 1);
  assert.equal(await env.handlers.get('scenario:delete')('s1'), undefined);
  assert.equal((await env.handlers.get('scenario:list')()).items.length, 0);

  await assert.rejects(async () => env.handlers.get('scenario:floor')({ map: 'bad map', x: 0, y: 0 }), /Unknown map/);
  const floor = await env.handlers.get('scenario:floor')({ map: 'de_mirage', x: 0, y: 0, near: 10 });
  assert.deepEqual(floor, { z: 10, floors: [] });

  assert.equal(await env.handlers.get('training:workshop')('procedural'), undefined);
  assert.deepEqual(env.external, ['steam://url/CommunityFilePage/3808451248']);
  await env.handlers.get('training:workshop')('unknown');
  assert.deepEqual(env.external.at(-1), 'steam://url/CommunityFilePage/3808451248');
});

test('scenario code, readCode and import round-trip and dedupe', async t => {
  const env = setup(t);
  const scenario = {
    id: 's1',
    map: 'de_mirage',
    name: 'Test',
    me: { pos: [0, 0, 0], yaw: 0 },
    bots: [{ pos: [1, 1, 1], look: [2, 2, 2] }],
    options: { reps: 10, seconds: 45 }
  };
  env.scenarioStore.save(scenario);
  await assert.rejects(async () => env.handlers.get('scenario:code')(['missing']), /No scenario to share/);
  const code = await env.handlers.get('scenario:code')(['s1']);
  assert.match(code, /^DLS1-/);
  assert.match(env.logs.join('\n'), /scenario: short code failed offline/);

  const read = await env.handlers.get('scenario:readCode')(code);
  assert.equal(read.length, 1);
  assert.equal(read[0].map, 'de_mirage');
  assert.equal(read[0].dupe, true);

  const imported = await env.handlers.get('scenario:import')([scenario, scenario]);
  assert.equal(imported, 0, 'same scenario is already present');
  const importedNew = await env.handlers.get('scenario:import')([{ ...scenario, name: 'Other' }]);
  assert.equal(importedNew, 1);
  assert.equal(env.scenarioStore.list().length, 2);
});
