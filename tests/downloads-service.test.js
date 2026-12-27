const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createDownloadsService } = require('../src/lib/downloadsService');

function makeDownloads(overrides = {}) {
  const events = [];
  const logs = [];
  const timeouts = [];
  const intervals = [];
  const checkCalls = [];
  const updaterCalls = [];
  let communityState = 'unknown';
  let recorder = null;
  let cs2Running = false;
  const settings = {
    downloads: { auto: true, intervalMin: 10 },
    updates: { auto: true },
    get: () => settings
  };
  const downloader = {
    checking: false,
    list: () => ({ matches: [{ id: 'm1' }], checking: false }),
    check: async opts => {
      checkCalls.push(opts);
      const notes = [];
      for (const [name, run] of Object.entries(opts.sources)) {
        if (!run) continue;
        try {
          await run();
        } catch (e) {
          notes.push(`${name}: ${e.message}`);
        }
      }
      return { matches: [{ id: 'm1' }], newCount: 2, notes };
    }
  };
  const updater = {
    check: async () => {
      updaterCalls.push(['check']);
      return { status: 'available', installed: true };
    },
    download: async () => {
      updaterCalls.push(['download']);
    }
  };
  const cache = new Map();
  const fs = {
    readdirSync: dir => (dir === '/demos' ? ['a.dem', 'b.dem', 'demolab_training_1.dem'] : [])
  };
  const ctx = {
    fs,
    path,
    getSettings: () => settings,
    log: (...parts) => logs.push(parts.join(' ')),
    send: (channel, payload) => events.push([channel, payload]),
    getEnv: () => ({ cs2Dir: '/cs2', csgoDir: '/csgo' }),
    isCs2Running: () => cs2Running,
    currentCapabilities: () => ({ steamGc: true, updater: true }),
    getDownloader: () => downloader,
    community: { fetchAll: async () => [{ id: 'c1' }] },
    fetchGcMatches: async () => [{ id: 'g1' }],
    getUpdater: () => updater,
    demoFolders: () => ['/demos'],
    readCache: file => cache.get(file) || null,
    trainingDemo: /^demolab_training_/i,
    getCommunityState: () => communityState,
    setCommunityState: value => {
      communityState = value;
    },
    getRecorder: () => recorder,
    setTimeout: (fn, ms) => {
      const timer = { fn, ms };
      timeouts.push(timer);
      return timer;
    },
    setInterval: (fn, ms) => {
      const interval = { fn, ms };
      intervals.push(interval);
      return interval;
    },
    ...overrides
  };
  const service = createDownloadsService(ctx);
  return {
    service,
    ctx,
    events,
    logs,
    timeouts,
    intervals,
    checkCalls,
    updaterCalls,
    settings,
    downloader,
    updater,
    cache,
    fs,
    setRecorder: value => {
      recorder = value;
    },
    setCs2Running: value => {
      cs2Running = value;
    },
    getCommunityState: () => communityState,
    setCommunityState: value => {
      communityState = value;
    }
  };
}

test('normMap normalizes map labels and findExisting matches map, rounds and players with a short cache', () => {
  const env = makeDownloads();
  assert.equal(env.service.normMap('de_dust2'), 'dust2');
  assert.equal(env.service.normMap('Dust II'), 'dust2');
  assert.equal(env.service.normMap('cs_office'), 'office');
  assert.equal(env.service.normMap('ar_shoots'), 'shoots');
  assert.equal(env.service.normMap(''), '');

  const demoFile = path.join('/demos', 'a.dem');
  env.cache.set(demoFile, {
    map: 'de_dust2',
    rounds: Array.from({ length: 22 }),
    players: [{ name: 'Alice' }, { name: 'Bob' }]
  });
  const match = { id: 'm1', mapLabel: 'Dust II', rounds: 22, players: ['alice', 'bob'] };
  assert.equal(env.service.findExisting(match), demoFile);
  env.cache.set(demoFile, { map: 'de_mirage', rounds: Array.from({ length: 22 }), players: [{ name: 'Alice' }, { name: 'Bob' }] });
  assert.equal(env.service.findExisting(match), demoFile, 'result is cached for 15 seconds');
  assert.equal(env.service.findExisting({ ...match, id: 'm2' }), null, 'map mismatch is rejected');
  assert.equal(env.service.findExisting({ ...match, id: 'm3', rounds: 16 }), null, 'round mismatch is rejected');
  env.cache.set(demoFile, { map: 'de_dust2', rounds: Array.from({ length: 22 }), players: [{ name: 'Alice' }] });
  assert.equal(env.service.findExisting({ ...match, id: 'm4', players: ['alice', 'bob'] }), null, 'too few players overlap');
  assert.equal(env.service.findExisting({ id: 'm5', players: [], rounds: 22 }), null);
  assert.equal(env.service.findExisting({ id: 'm6', players: ['alice'], rounds: 0 }), null);
});

test('checkMatches runs sources, tracks community state and emits updates only for automatic checks', async () => {
  const env = makeDownloads();
  const manual = await env.service.checkMatches(true);
  assert.equal(manual.community, 'ok');
  assert.equal(env.checkCalls.length, 1);
  assert.equal(env.checkCalls[0].autoDownload, true);
  assert.equal(typeof env.checkCalls[0].sources.community, 'function');
  assert.equal(typeof env.checkCalls[0].sources.gc, 'function');
  assert.deepEqual(env.events, [], 'manual checks do not emit downloads:update');

  const auto = await env.service.checkMatches(false);
  assert.equal(auto.community, 'ok');
  assert.deepEqual(env.events, [['downloads:update', { found: 2 }]]);
  assert.match(env.logs.join('\n'), /check: 1 matches, 2 new, community=ok/);
});

test('checkMatches records signed-out community state, skips GC while CS2 is open and validates csgoDir', async () => {
  const env = makeDownloads({
    community: {
      fetchAll: async () => {
        const error = new Error('signed out');
        error.signedOut = true;
        throw error;
      }
    }
  });
  env.setCs2Running(true);
  const result = await env.service.checkMatches(true);
  assert.equal(result.community, 'signedOut');
  assert.equal(env.checkCalls[0].sources.gc, null, 'GC source is skipped while CS2 is open');
  assert.equal(result.notes.includes('Valve match list skipped while CS2 is open.'), true);
  assert.match(env.logs.join('\n'), /notes: community: signed out \| Valve match list skipped while CS2 is open\./);

  const noCsgo = makeDownloads({ getEnv: () => ({}) });
  await assert.rejects(noCsgo.service.checkMatches(true), /CS2 installation not found/);

  const noGc = makeDownloads({ currentCapabilities: () => ({ steamGc: false, updater: true }) });
  await noGc.service.checkMatches(true);
  assert.equal(noGc.checkCalls[0].sources.gc, null);

  const recorder = makeDownloads();
  recorder.setRecorder({});
  await recorder.service.checkMatches(true);
  assert.equal(recorder.checkCalls[0].sources.gc, null);
});

test('scheduleAutoCheck wires update and download timers with the existing intervals', async () => {
  const env = makeDownloads();
  env.service.scheduleAutoCheck();
  assert.equal(env.timeouts.length, 1);
  assert.equal(env.timeouts[0].ms, 15000);
  assert.equal(env.intervals.length, 2);
  assert.equal(env.intervals[0].ms, 6 * 3600 * 1000);
  assert.equal(env.intervals[1].ms, 20000);

  env.settings.updates.auto = false;
  await env.timeouts[0].fn();
  assert.deepEqual(env.updaterCalls, []);
  env.settings.updates.auto = true;
  await env.timeouts[0].fn();
  assert.deepEqual(env.updaterCalls, [['check'], ['download']]);

  env.settings.downloads.auto = false;
  env.intervals[1].fn();
  assert.equal(env.checkCalls.length, 0);
  env.settings.downloads.auto = true;
  env.downloader.checking = true;
  env.intervals[1].fn();
  assert.equal(env.checkCalls.length, 0);
  env.downloader.checking = false;
  env.setRecorder({});
  env.intervals[1].fn();
  assert.equal(env.checkCalls.length, 0);
  env.setRecorder(null);
  env.intervals[1].fn();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(env.checkCalls.length, 1);
  env.intervals[1].fn();
  assert.equal(env.checkCalls.length, 1, 'intervalMin throttles the next automatic check');
});

test('scheduleAutoCheck skips update timers when the updater capability is unavailable', () => {
  const env = makeDownloads({ currentCapabilities: () => ({ steamGc: true, updater: false }) });
  env.service.scheduleAutoCheck();
  assert.equal(env.timeouts.length, 0);
  assert.equal(env.intervals.length, 1);
  assert.equal(env.intervals[0].ms, 20000);
});
