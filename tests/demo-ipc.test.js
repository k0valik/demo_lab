const test = require('node:test');
const assert = require('node:assert/strict');
const { registerDemoIpc } = require('../src/lib/demoIpc');

function setup(overrides = {}) {
  const handlers = new Map();
  const calls = [];
  const ctx = {
    handle: (name, fn) => handlers.set(name, fn),
    fs: {},
    path: {},
    s: () => ({}),
    log: () => {},
    send: () => {},
    mySteamId: () => 'me',
    requireCapability: () => {},
    env: {},
    store: { idOf: () => 'demo-id', integrityFile: id => `${id}.integrity.json`, aimFile: id => `${id}.aim.json` },
    matchStacks: null,
    hltv: {},
    replay3d: {},
    themeArt: {},
    ClipTiming: { normalize: v => v },
    gameMode: () => 'comp',
    AIM_VERSION: 3,
    INTEGRITY_VERSION: 2,
    effectiveStack: () => ({ players: [] }),
    rankForStack: () => [],
    toHighlightView: x => x,
    matchScore: () => null,
    playerStats: () => ({}),
    participantsOf: () => [],
    buildMatchStats: () => ({}),
    buildWeapons: () => ({}),
    buildRounds: () => ({}),
    summarizeAim: () => ({}),
    scoreIntegrity: (...args) => {
      calls.push(['scoreIntegrity', ...args]);
      return { scored: true };
    },
    baselineSummary: () => ({}),
    comparePlayerToBaseline: () => ({}),
    playerAimSamples: () => ({}),
    radarMapsPath: 'maps.json',
    benchmarksPath: 'benchmarks.json',
    scanDemos: () => [],
    parseDemo: async () => ({}),
    replayPayload: async () => ({}),
    demoData: async () => ({ core: {}, events: {} }),
    demoIntegrity: async () => ({}),
    demoRounds: async () => ({}),
    heatOf: () => [],
    summaryOf: () => null,
    positionsOf: () => null,
    readCache: () => null,
    aimSummaryOf: () => null,
    deathsOf: () => null,
    lobbyOf: () => null,
    metaOf: () => null,
    deathCounts: () => null,
    weaponTotalsOf: () => null,
    roundsFailed: new Set(),
    needsMoves: () => false,
    needsMeta: () => false,
    fillRounds: () => {},
    aimBatchStatus: () => ({ running: false }),
    getAimBatch: () => null,
    runAimBatch: async () => {},
    aimFactsOf: () => null,
    coreNameOf: () => null,
    baselineSync: () => ({}),
    candidatePoolCached: () => null,
    candidatePoolOf: async () => [],
    analysisFromPool: () => ({}),
    analysis: async () => ({}),
    parserHealthState: () => ({}),
    emitParserHealth: () => {},
    ...overrides
  };
  registerDemoIpc(ctx);
  return { handlers, calls };
}

test('demo:integrityCached uses the injected readCache and never starts a check', async () => {
  const { handlers, calls } = setup();
  const cached = handlers.get('demo:integrityCached');
  assert.equal(await cached('a.dem'), null, 'unparsed demo returns null');
  let facts = null;
  const withFacts = setup({
    readCache: () => ({ players: [] }),
    store: {
      idOf: () => 'demo-id',
      integrityFile: id => `${id}.integrity.json`,
      aimFile: id => `${id}.aim.json`,
      readExtra: file => {
        if (file.endsWith('.integrity.json')) return facts;
        return null;
      }
    }
  });
  assert.equal(await withFacts.handlers.get('demo:integrityCached')('a.dem'), null, 'no integrity facts returns null');
  facts = { players: {} };
  const result = await withFacts.handlers.get('demo:integrityCached')('a.dem');
  assert.deepEqual(result, { scored: true });
  assert.equal(withFacts.calls[0][0], 'scoreIntegrity');
  assert.equal(calls.length, 0);
});
