const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { createDemoService } = require('../src/lib/demoService');

class FakeStore {
  constructor() {
    this.ids = new Map();
    this.names = new Map();
    this.cores = new Map();
    this.events = new Map();
    this.failures = new Map();
    this.derivedMap = new Map();
    this.extras = new Map();
    this.files = new Map();
    this.setDerivedCalls = 0;
    this.writeCalls = 0;
    this.failureCalls = 0;
  }
  idOf(file) {
    if (!this.ids.has(file)) this.ids.set(file, path.basename(file).replace(/\.dem$/i, ''));
    return this.ids.get(file);
  }
  name(id) {
    return this.names.get(id) || null;
  }
  readCore(id) {
    return this.cores.get(id) || null;
  }
  write(id, data) {
    this.writeCalls++;
    this.cores.set(id, data.core);
    this.events.set(id, data.events);
  }
  readEvents(id) {
    return this.events.get(id) || null;
  }
  failure(id) {
    return this.failures.get(id) || null;
  }
  setFailure(id, f) {
    this.failureCalls++;
    this.failures.set(id, f);
  }
  forget(id) {
    this.cores.delete(id);
    this.events.delete(id);
  }
  derived(key, version) {
    const hit = this.derivedMap.get(key);
    return hit && hit.version === version ? hit.value : undefined;
  }
  setDerived(key, version, value) {
    this.setDerivedCalls++;
    this.derivedMap.set(key, { version, value });
  }
  file(kind, id) {
    return this.files.get(`${kind}|${id}`) || path.join(os.tmpdir(), `demolab-fake-${kind}-${id}.json`);
  }
  snapshotsFile(id) {
    return this.file('snapshots', id);
  }
  movesFile(id) {
    return this.file('moves', id);
  }
  aimFile(id) {
    return this.file('aim', id);
  }
  metaFile(id) {
    return this.file('meta', id);
  }
  roundsFile(id) {
    return this.file('rounds', id);
  }
  trackFile(id) {
    return this.file('track', id);
  }
  integrityFile(id) {
    return this.file('integrity', id);
  }
  readExtra(file, version) {
    const hit = this.extras.get(file);
    if (hit && hit.version === version) return hit.value;
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      return data?.version === version ? data : null;
    } catch {
      return null;
    }
  }
}

function makeService(overrides = {}) {
  const calls = [];
  const store = overrides.store || new FakeStore();
  const ctx = {
    fs,
    path,
    app: { getPath: () => os.tmpdir() },
    net: { fetch: async () => ({}) },
    Worker: null,
    Notification: { isSupported: () => false },
    log: (...parts) => calls.push(['log', ...parts]),
    send: (channel, payload) => calls.push(['send', channel, payload]),
    trMain: text => text,
    ClipTiming: { normalize: v => v || { beforeSec: 2, afterSec: 2 } },
    decode: buf => [null, null, [String(buf).trim()]],
    ensureGeometry: async () => {},
    buildParserHealthState: () => ({ level: 'ok', issues: [] }),
    unpackTrack: () => null,
    buildReplayPayload: ({ core, events, track }) => ({ core, events, track }),
    heatPoints: (core, events, steamid) => [{ steamid }],
    matchSummary: (...args) => {
      calls.push(['matchSummary', ...args]);
      return { kills: 10, deaths: 5, score: [13, 9], result: 'W' };
    },
    roundPositions: () => [],
    aimTotals: () => null,
    reviewDeaths: () => ({ deaths: [], measured: false }),
    buildMatchStats: () => ({ teams: [], map: 'de_dust2' }),
    utilityStats: () => ({}),
    gameMode: () => 'Competitive',
    decodeCrosshair: code => code,
    buildWeapons: () => ({ kills: [], hits: [], shots: [] }),
    reactionsOf: () => null,
    buildBaseline: () => {
      calls.push(['buildBaseline']);
      return { baseline: true };
    },
    deriveReviewEvents: () => [],
    mergeReviewFlags: pool => pool,
    buildDemoCandidatePool: () => [{ id: 'c1' }],
    rankForStack: pool => pool.candidates,
    toHighlightView: c => c,
    matchScore: () => ({ mine: 13, enemy: 9 }),
    playerStats: () => ({ player: { steamid: 'p1', name: 'P1' }, stats: { kills: 10 } }),
    participantsOf: () => [{ steamid: 'p1', name: 'P1' }],
    INTEGRITY_VERSION: 1,
    AIM_VERSION: 1,
    ROUNDS_VERSION: 1,
    MOVES_VERSION: 1,
    SNAPSHOT_VERSION: 1,
    META_VERSION: 1,
    PROFILE_VERSION: 1,
    DEATHS_VERSION: 1,
    BASELINE_VERSION: 1,
    REVIEW_FLAGS_VERSION: 1,
    CANDIDATES_VERSION: 1,
    currentCapabilities: () => ({ windows: false }),
    parserSource: () => 'npm',
    parserBuild: () => 'build',
    mySteamId: () => 'me',
    isCs2Running: () => false,
    trainingDemo: /^demolab_training_/i,
    parseWorkerPath: '/fake/parseWorker.js',
    store,
    getSettings: () => ({ demoFolders: [], clipTiming: {} }),
    getEnv: () => ({}),
    getWin: () => null,
    getDownloader: () => ({ matchTime: () => null }),
    getNotificationIcon: () => null,
    ...overrides
  };
  return { service: createDemoService(ctx), ctx, calls, store };
}

function tempDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function fakeWorkerFactory(onStart) {
  return class FakeWorker extends EventEmitter {
    constructor(file, opts) {
      super();
      this.file = file;
      this.workerData = opts?.workerData || {};
      fakeWorkerFactory.instances.push(this);
      setImmediate(() => onStart(this));
    }
    terminate() {
      this.terminated = true;
    }
  };
}
fakeWorkerFactory.instances = [];

test('demo service scans demo folders, dedupes folders, ignores training demos and sorts by date', t => {
  const dir = tempDir(t, 'demolab-scan-');
  const dir2 = tempDir(t, 'demolab-scan2-');
  fs.writeFileSync(path.join(dir, 'a.dem'), 'a');
  fs.writeFileSync(path.join(dir, 'b.dem'), 'b');
  fs.writeFileSync(path.join(dir, 'demolab_training_1.dem'), 'x');
  fs.writeFileSync(path.join(dir2, 'c.dem'), 'c');
  fs.writeFileSync(path.join(dir, 'a.dem.info'), '1700000000');
  const t0 = new Date(1600000000000);
  fs.utimesSync(path.join(dir, 'b.dem'), t0, t0);
  fs.utimesSync(path.join(dir2, 'c.dem'), t0, t0);
  const { service } = makeService({ getSettings: () => ({ demoFolders: [dir, dir2, dir] }) });
  const list = service.scanDemos();
  assert.deepEqual(
    list.map(d => d.name),
    ['a.dem', 'b.dem', 'c.dem']
  );
  assert.equal(list[0].date, 1700000000000, 'info match time wins over file download date');
  assert.equal(list[1].id, 'b');
  assert.equal(list.some(d => d.name.includes('training')), false);
});

test('parseDemo shares concurrent jobs, caches the core and stores failures', async () => {
  const store = new FakeStore();
  const core = { map: 'de_mirage', players: [], rounds: [], version: 1 };
  const Worker = fakeWorkerFactory(w => {
    if (w.workerData.file.endsWith('bad.dem')) return w.emit('message', { ok: false, map: 'de_mirage', error: 'corrupt' });
    w.emit('message', { ok: true, data: { core, events: [], health: { level: 'ok', issues: [] } } });
  });
  fakeWorkerFactory.instances = [];
  const { service } = makeService({ store, Worker, getSettings: () => ({ lowEnd: false, demoFolders: [] }) });
  const [r1, r2] = await Promise.all([service.parseDemo('/tmp/good.dem'), service.parseDemo('/tmp/good.dem')]);
  assert.equal(r1, core);
  assert.equal(r2, core);
  assert.equal(fakeWorkerFactory.instances.length, 1, 'concurrent parse shares one worker job');
  assert.equal(store.writeCalls, 1);
  const cached = await service.parseDemo('/tmp/good.dem');
  assert.equal(cached, core);
  assert.equal(fakeWorkerFactory.instances.length, 1, 'cached parse does not spawn a worker');

  await assert.rejects(service.parseDemo('/tmp/bad.dem'), /Could not read this demo: corrupt/);
  assert.equal(store.failureCalls, 1);
  await assert.rejects(service.parseDemo('/tmp/bad.dem'), /Could not read this demo: corrupt/);
  assert.equal(fakeWorkerFactory.instances.length, 2, 'failure is cached without retrying');
});

test('summaryOf computes once and stores versioned derived values; analysisFromPool shapes candidates', async () => {
  const store = new FakeStore();
  const core = { map: 'de_dust2', players: [{ steamid: 'me', name: 'Me' }], rounds: [], version: 1, kills: [] };
  store.cores.set('demo', core);
  store.events.set('demo', []);
  const { service, calls } = makeService({ store });
  assert.deepEqual(service.summaryOf('demo', 'me'), { kills: 10, deaths: 5, score: [13, 9], result: 'W' });
  assert.deepEqual(service.summaryOf('demo', 'me'), { kills: 10, deaths: 5, score: [13, 9], result: 'W' });
  assert.equal(calls.filter(c => c[0] === 'matchSummary').length, 1, 'summary cache hit');
  assert.equal(store.setDerivedCalls >= 1, true);
  assert.equal(service.summaryOf('missing', 'me'), undefined);

  const result = service.analysisFromPool('/tmp/demo.dem', core, { demoId: 'demo', candidates: [{ id: 'c1' }] }, 'me');
  assert.equal(result.playerFound, true);
  assert.equal(result.map, 'de_dust2');
  assert.deepEqual(result.highlights, [{ id: 'c1' }]);
  const noPlayer = service.analysisFromPool('/tmp/demo.dem', core, { demoId: 'demo', candidates: [{ id: 'c1' }] }, 'other');
  assert.equal(noPlayer.playerFound, false);
  assert.equal(noPlayer.highlights, undefined);

  const view = await service.candidateViewOf('/tmp/demo.dem', core, 'missing');
  assert.equal(view, null, 'missing candidate id resolves to null');
});

test('candidate pool cache key follows snapshot metadata and skips baseline when aim facts are missing', async t => {
  const store = new FakeStore();
  const snap = path.join(tempDir(t, 'demolab-snap-'), 'demo.snapshots.json');
  fs.writeFileSync(snap, '{"version":1,"rows":[]}');
  store.files.set('snapshots|demo', snap);
  const core = { map: 'de_dust2', players: [], rounds: [], version: 1, kills: [] };
  store.cores.set('demo', core);
  store.events.set('demo', []);
  const { service, calls } = makeService({ store });
  const pool = service.candidatePoolSync('demo', core);
  assert.deepEqual(pool, [{ id: 'c1' }]);
  assert.equal(calls.some(c => c[0] === 'buildBaseline'), false, 'no aim facts means no baseline build');
  assert.equal(service.candidatePoolSync('demo', core), pool, 'pool cache hit');
  assert.equal(service.candidatePoolCached('demo', core), pool);
  const key1 = service.candidatePoolKey('demo', core).key;
  fs.writeFileSync(snap, '{"version":1,"rows":[],"extra":"changed-size"}');
  const key2 = service.candidatePoolKey('demo', core).key;
  assert.notEqual(key1, key2);
  assert.equal(service.candidatePoolCached('demo', core), null, 'stamp change invalidates cached pool');
  fs.writeFileSync(snap, '{"version":2,"rows":[]}');
  assert.equal(service.candidatePoolKey('demo', core), null, 'schema version mismatch invalidates snapshot metadata');
});
test('lobbyOf uses the one-pass death tag counts for all players', () => {
  const store = new FakeStore();
  const core = {
    map: 'de_dust2',
    players: [
      { steamid: 'p1', name: 'P1' },
      { steamid: 'p2', name: 'P2' }
    ],
    rounds: [],
    version: 1,
    kills: []
  };
  store.cores.set('demo', core);
  store.events.set('demo', { damage: [], blinds: [], throws: [] });
  const roundsFile = store.roundsFile('demo');
  store.extras.set(roundsFile, { version: 1, value: { version: 1, killState: [] } });
  let tagCalls = 0;
  const { service } = makeService({
    store,
    buildMatchStats: () => ({
      teams: [
        {
          id: 'A',
          score: 13,
          players: [
            {
              steamid: 'p1',
              rounds: 10,
              rating: 1.1,
              kills: 12,
              deaths: 5,
              assists: 2,
              damage: 800,
              kastRounds: 7,
              hsKills: 6,
              firstKills: 2,
              firstDeaths: 1,
              tradeKills: 1,
              utilityDamage: 50,
              enemiesFlashed: 3,
              multi: { 2: 1 },
              clutches: { won: 0, played: 1 }
            },
            {
              steamid: 'p2',
              rounds: 10,
              rating: 0.9,
              kills: 8,
              deaths: 8,
              assists: 1,
              damage: 600,
              kastRounds: 6,
              hsKills: 3,
              firstKills: 1,
              firstDeaths: 2,
              tradeKills: 0,
              utilityDamage: 20,
              enemiesFlashed: 1,
              multi: { 2: 0 },
              clutches: { won: 0, played: 0 }
            }
          ]
        },
        { id: 'B', score: 9, players: [] }
      ]
    }),
    utilityStats: () => ({ p1: [1], p2: [2] }),
    deathTagCounts: () => {
      tagCalls++;
      return new Map([
        ['p1', { count: 2, tags: { alone: 1, dry: 1 } }],
        ['p2', { count: 1, tags: { opening: 1 } }]
      ]);
    }
  });
  const value = service.lobbyOf('demo');
  assert.equal(tagCalls, 1, 'tag counts are computed once per demo, not per player');
  assert.equal(value.deaths, true);
  const p1 = value.rows.find(r => r[0] === 'p1');
  const p2 = value.rows.find(r => r[0] === 'p2');
  assert.deepEqual(p1[18], { alone: 1, dry: 1 });
  assert.deepEqual(p2[18], { opening: 1 });
  assert.deepEqual(value.rows[0].slice(0, 3), ['p1', 10, 1.1]);
});

test('geometryDir uses only the local cached mesh and never downloads during analysis', async t => {
  const userData = tempDir(t, 'demolab-demo-service-geo-');
  const fetchCalls = [];
  const { service } = makeService({
    app: { getPath: () => userData },
    net: {
      fetch: async (...args) => {
        fetchCalls.push(args);
        throw new Error('analysis must not trigger network');
      }
    }
  });
  assert.equal(await service.geometryDir('de_dust2'), null);
  fs.mkdirSync(path.join(userData, 'geometry'), { recursive: true });
  fs.writeFileSync(path.join(userData, 'geometry', 'de_dust2.mesh'), 'AWMH');
  assert.equal(await service.geometryDir('de_dust2'), path.join(userData, 'geometry'));
  assert.equal(await service.geometryDir('de_mirage'), null);
  assert.equal(fetchCalls.length, 0);
  const source = fs.readFileSync(require.resolve('../src/lib/demoService'), 'utf8');
  assert.doesNotMatch(source, /ensureGeometry|net\.fetch/);
});

test('warmColdAggregates warms summary, lobby and weapon caches one demo per tick', t => {
  const dir = tempDir(t, 'demolab-warm-');
  fs.writeFileSync(path.join(dir, 'a.dem'), 'a');
  fs.writeFileSync(path.join(dir, 'b.dem'), 'b');
  const queue = [];
  const marks = [];
  const weaponCalls = [];
  const { service, store, calls } = makeService({
    getSettings: () => ({ demoFolders: [dir], clipTiming: {} }),
    setImmediate: fn => queue.push(fn),
    buildWeapons: () => {
      weaponCalls.push(true);
      return { kills: [], hits: [], shots: [] };
    },
    buildMatchStats: () => ({ teams: [], map: 'de_dust2' }),
    gameMode: () => 'Competitive'
  });
  for (const id of ['a', 'b']) {
    store.cores.set(id, { map: 'de_dust2', players: [{ steamid: 'me', name: 'Me' }], rounds: [], version: 1, kills: [] });
    store.events.set(id, {});
  }
  service.warmColdAggregates({ perf: { mark: name => marks.push(name) } });
  while (queue.length) queue.shift()();
  assert.equal(calls.filter(c => c[0] === 'matchSummary').length, 2);
  assert.equal(weaponCalls.length, 2);
  assert.deepEqual(marks, ['main:warmup-done']);
  assert.equal(store.derivedMap.size >= 6, true, 'summary, lobby and weapon derived values are cached');
});
