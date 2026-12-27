const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {
  GegenschlagEngineClient,
  DEFAULT_REQUEST_TIMEOUTS,
  ECONOMY_REQUEST_TIMEOUT_MS
} = require('../src/lib/gegenschlagEngine');
const { createGegenschlagService } = require('../src/lib/gegenschlagService');
const {
  economyFeaturesFromHello,
  economyUnsupportedError,
  safeEconomyError,
  normalizeEstimateInput,
  normalizeForecastInput,
  normalizeObserveInput,
  normalizeStrategyInput,
  normalizeSmoothInput,
  normalizeSessionSmoothInput
} = require('../src/lib/gegenschlagEconomy');
const { registerEconomyFoundationIpc } = require('../src/lib/economyFoundationIpc');
const EconomyShape = require('../src/renderer/economy-shape');
const { loadCatalog, flattenCatalog, createTranslator } = require('../src/lib/i18n');

const root = path.join(__dirname, '..');
const fixture = path.join(__dirname, 'fixtures', 'fake-gegenschlag-engine.js');
const preloadSource = fs.readFileSync(path.join(root, 'src', 'preload.js'), 'utf8');
const mainSource = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');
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

function setupService({ scenario = 'happy', env = {}, serviceOptions = {}, clientOptions = {} } = {}) {
  const events = [];
  const logs = [];
  const dir = tempDir('gg-foundation-service-');
  const svc = createGegenschlagService({
    getSettings: () => ({ gegenschlagEnginePath: process.execPath, economyLive: { gsiPort: 3799 } }),
    getEnv: () => ({ cs2Dir: '/CS2', csgoDir: '/CS2/game/csgo' }),
    getUserData: () => dir,
    getAppVersion: () => '9.9.9',
    getResourcesPath: () => path.join(dir, 'resources'),
    getRepoRoot: () => path.join(dir, 'repo'),
    getPlatform: () => 'linux',
    log: (...parts) => logs.push(parts.join(' ')),
    emit: (channel, payload) => events.push({ channel, payload }),
    createClient: (_command, opts) =>
      new GegenschlagEngineClient(process.execPath, {
        ...opts,
        ...clientOptions,
        args: [fixture, scenario, ...(opts.args || [])],
        env
      }),
    restartBaseDelayMs: 40,
    restartMaxDelayMs: 120,
    restartResetMs: 1000,
    maxRestartAttempts: 3,
    ...serviceOptions
  });
  return { svc, events, logs, dir };
}

const sampleScoreboardBatch = {
  batches: [
    {
      batchId: 'ui-test-batch-1',
      round: 5,
      moment: 'freeze_end',
      observedAtMs: 1766657700000,
      source: 'vision',
      channel: 'gsi_scoreboard',
      confidence: 0.9,
      observations: [
        {
          type: 'scoreboardRow',
          moment: 'freeze_end',
          playerId: 'e1',
          name: 'enemy',
          side: 'T',
          money: 2400,
          equipmentValue: 3200,
          source: 'vision',
          confidence: 0.9
        }
      ]
    }
  ]
};

test('foundation normalizers whitelist and validate protocol slice-5 inputs', () => {
  assert.deepEqual(
    normalizeEstimateInput({
      sessionId: 'sess-1',
      subjects: ['ownTeam', { kind: 'team', side: 'ct' }, { kind: 'player', side: 'T', playerId: 'p1', name: 'bob' }],
      strategy: 'generic-rules',
      options: { particles: 64, includePlayers: true, intervalLowQuantile: 0.1, intervalHighQuantile: 0.9 }
    }),
    {
      sessionId: 'sess-1',
      subjects: ['ownTeam', { kind: 'team', side: 'CT' }, { kind: 'player', side: 'T', playerId: 'p1', name: 'bob' }],
      strategy: 'generic-rules',
      options: { particles: 64, includePlayers: true, intervalLowQuantile: 0.1, intervalHighQuantile: 0.9 }
    }
  );
  assert.throws(() => normalizeEstimateInput({ subjects: ['bogus'] }), /invalid subject string/);
  assert.throws(() => normalizeEstimateInput({ subjects: [{ kind: 'team', side: 'X' }] }), /side must be CT or T/);
  assert.throws(() => normalizeEstimateInput({ subjects: [{ kind: 'team', side: 'CT', extra: 1 }] }), /Unknown subject field/);
  assert.throws(() => normalizeEstimateInput({ options: { particles: 0 } }), /particles must be between/);
  assert.throws(() => normalizeEstimateInput({ options: { intervalLowQuantile: 0.9, intervalHighQuantile: 0.1 } }), /smaller than/);
  assert.throws(() => normalizeEstimateInput({ options: { secret: 'x' } }), /Unknown options field/);
  assert.throws(() => normalizeEstimateInput({ sessionId: '../bad' }), /unsupported characters/);
  assert.throws(() => normalizeEstimateInput({ token: 'x' }), /Unknown economy.estimate request field/);

  const forecast = normalizeForecastInput({
    subjects: ['ownTeam'],
    options: {
      horizon: 2,
      includeNextBuy: true,
      futureOutcomeModel: 'calibrated',
      expectedIntervalMode: 'quantile_mixture',
      useForecastIntervalCalibration: false,
      defaultWinProbability: 0.5,
      defaultObjectiveProbability: 0.3,
      scenarios: [{ label: 'win', winner: 'ct', probability: 0.6, basis: 'speculative', assumptions: 'guess' }],
      futureStepScenarios: [[{ label: 'win2', winner: 'T', probability: 0.4 }]]
    }
  });
  assert.equal(forecast.options.horizon, 2);
  assert.equal(forecast.options.futureOutcomeModel, 'calibrated');
  assert.equal(forecast.options.expectedIntervalMode, 'quantile_mixture');
  assert.equal(forecast.options.useForecastIntervalCalibration, false);
  assert.equal(forecast.options.scenarios[0].winner, 'CT');
  assert.deepEqual(forecast.options.scenarios[0].assumptions, ['guess']);
  assert.equal(forecast.options.futureStepScenarios[0][0].winner, 'T');
  assert.throws(() => normalizeForecastInput({ options: { horizon: 5 } }), /horizon must be between 1 and 4/);
  assert.throws(() => normalizeForecastInput({ options: { futureOutcomeModel: 'magic' } }), /futureOutcomeModel must be calibrated or speculative/);
  assert.throws(() => normalizeForecastInput({ options: { expectedIntervalMode: 'wide' } }), /expectedIntervalMode must be quantile_mixture or envelope/);
  assert.throws(() => normalizeForecastInput({ options: { useForecastIntervalCalibration: 'yes' } }), /useForecastIntervalCalibration must be true or false/);
  assert.throws(() => normalizeForecastInput({ options: { horizon: 2, includeNextBuy: false } }), /includeNextBuy=true/);
  assert.throws(() => normalizeForecastInput({ options: { scenarios: [{ label: 'x', probability: 1.5 }] } }), /probability must be between 0 and 1/);
  assert.throws(() => normalizeForecastInput({ options: { scenarios: [{ label: 'x', basis: 'guess' }] } }), /basis is invalid/);
  assert.throws(() => normalizeForecastInput({ options: { scenarios: [{ probability: 0.5 }] } }), /label is required/);
  assert.throws(() => normalizeForecastInput({ options: { scenarios: [{ label: 'x', token: 'secret' }] } }), /Unknown forecast options|Unknown/);

  const observe = normalizeObserveInput({
    ...sampleScoreboardBatch,
    visionBatches: [
      {
        round: 5,
        moment: 'freeze_end',
        batch: {
          seq: 7,
          observedAtMs: 1766657700000,
          source: 'local-ocr',
          confidence: 0.82,
          observations: [{ killfeedKill: { killer: 'a', victim: 'b', weapon: 'ak47', confidence: 0.9 } }]
        }
      }
    ]
  });
  assert.equal(observe.batches[0].batchId, 'ui-test-batch-1');
  assert.equal(observe.batches[0].observations[0].side, 'T');
  assert.equal(observe.visionBatches[0].batch.observations[0].killfeedKill.weapon, 'ak47');
  assert.throws(() => normalizeObserveInput({}), /at least one observation batch/);
  assert.throws(() => normalizeObserveInput({ batches: [] }), /at least one observation batch/);
  assert.throws(() => normalizeObserveInput({ batches: [sampleScoreboardBatch.batches[0]], token: 'x' }), /Unknown economy.observe request field/);
  assert.throws(
    () => normalizeObserveInput({ batches: [{ ...sampleScoreboardBatch.batches[0], confidence: 2 }] }),
    /confidence must be between 0 and 1/
  );
  assert.throws(
    () =>
      normalizeObserveInput({
        batches: [{ ...sampleScoreboardBatch.batches[0], observations: [{ type: 'bomb' }] }]
      }),
    /kind is required/
  );
  assert.throws(
    () =>
      normalizeObserveInput({
        batches: [{ ...sampleScoreboardBatch.batches[0], observations: [{ type: 'unknownType' }] }]
      }),
    /type is not supported/
  );
  assert.throws(
    () =>
      normalizeObserveInput({
        batches: [{ ...sampleScoreboardBatch.batches[0], observations: [{ type: 'nameMention', text: 'x'.repeat(600) }] }]
      }),
    /too long/
  );
  assert.throws(
    () =>
      normalizeObserveInput({
        batches: [{ ...sampleScoreboardBatch.batches[0], observations: [{ type: 'kill', attackerName: 'a', password: 'x' }] }]
      }),
    /Unknown|credential/
  );
  assert.throws(
    () =>
      normalizeObserveInput({
        visionBatches: [{ round: 5, batch: { seq: 1, observedAtMs: 1, source: 'x', confidence: 0.5, observations: [{ other: {} }] } }]
      }),
    /exactly one vision observation field/
  );

  assert.deepEqual(normalizeStrategyInput({}), {});
  assert.throws(() => normalizeStrategyInput({ extra: true }), /Unknown economy.strategy/);

  const smoothPlayers = normalizeSmoothInput({
    rounds: [
      {
        round: 5,
        teamIncome: 4000,
        spendRatioMean: 0.5,
        spendRatioSigma: 0.2,
        preReset: 4000,
        postBuyPrior: 2100,
        postBuyPriorSigma: 550,
        players: [
          {
            playerId: 'p1',
            name: 'Alice',
            income: 800,
            preReset: 800,
            observedPostBuy: 420,
            observationSigma: 180,
            spendRatioMean: 0.5,
            spendRatioSigma: 0.2,
            spendSigmaFloor: 50,
            preBuyPrior: 1500,
            preBuyPriorSigma: 260
          }
        ]
      },
      {
        round: 6,
        teamIncome: 4000,
        spendRatioMean: 0.52,
        spendRatioSigma: 0.22,
        preBuyPrior: 1600,
        preBuyPriorSigma: 250,
        players: [{ playerId: 'p1', name: 'Alice', income: 800, spendRatioMean: 0.52, spendRatioSigma: 0.22 }]
      }
    ],
    config: {
      useIntervalCalibration: false,
      playerParticles: 64,
      playerTrajectories: 32,
      playerCashCap: 16000,
      playerSeed: 7
    }
  });
  assert.equal(smoothPlayers.rounds[0].players[0].playerId, 'p1');
  assert.equal(smoothPlayers.rounds[0].players[0].observedPostBuy, 420);
  assert.equal(smoothPlayers.rounds[0].postBuyPrior, 2100);
  assert.equal(smoothPlayers.rounds[1].preBuyPrior, 1600);
  assert.deepEqual(smoothPlayers.config, {
    useIntervalCalibration: false,
    playerParticles: 64,
    playerTrajectories: 32,
    playerCashCap: 16000,
    playerSeed: 7
  });
  assert.throws(
    () => normalizeSmoothInput({ rounds: [{ round: 1, teamIncome: 1, spendRatioMean: 0.5, spendRatioSigma: 0.2, preBuyPrior: 500 }] }),
    /preBuyPriorSigma must be greater than 0/
  );
  assert.throws(
    () =>
      normalizeSmoothInput({
        rounds: [
          { round: 1, teamIncome: 1, spendRatioMean: 0.5, spendRatioSigma: 0.2, players: [{ income: 1, spendRatioMean: 0.5, spendRatioSigma: 0.2, observedPostBuy: 1 }] }
        ]
      }),
    /observationSigma must be greater than 0/
  );
  assert.throws(
    () =>
      normalizeSmoothInput({
        rounds: [
          { round: 1, teamIncome: 1, spendRatioMean: 0.5, spendRatioSigma: 0.2, players: [{ income: 1, spendRatioMean: 0.5, spendRatioSigma: 0.2 }] },
          { round: 2, teamIncome: 1, spendRatioMean: 0.5, spendRatioSigma: 0.2 }
        ]
      }),
    /per-player inputs on every round/
  );
  assert.throws(
    () =>
      normalizeSmoothInput({
        rounds: [
          { round: 1, teamIncome: 1, spendRatioMean: 0.5, spendRatioSigma: 0.2, players: [{ playerId: 'a', income: 1, spendRatioMean: 0.5, spendRatioSigma: 0.2 }] },
          { round: 2, teamIncome: 1, spendRatioMean: 0.5, spendRatioSigma: 0.2, players: [{ playerId: 'b', income: 1, spendRatioMean: 0.5, spendRatioSigma: 0.2 }] }
        ]
      }),
    /identity differs from the first round/
  );
  assert.throws(
    () => normalizeSmoothInput({ rounds: [{ round: 1, teamIncome: 1, spendRatioMean: 0.5, spendRatioSigma: 0.2 }], config: { playerParticles: 8 } }),
    /playerParticles must be between 16 and 4096/
  );
  assert.throws(
    () =>
      normalizeSmoothInput({
        rounds: [{ round: 1, teamIncome: 1, spendRatioMean: 0.5, spendRatioSigma: 0.2 }],
        config: { intervalCalibration: { password: 'x' } }
      }),
    /credential-like/
  );

  assert.deepEqual(
    normalizeSmoothInput({
      rounds: [
        { round: 5, teamIncome: 16000, spendRatioMean: 0.5, spendRatioSigma: 0.2 },
        { round: 6, teamIncome: 15500, spendRatioMean: 0.55, spendRatioSigma: 0.22, preReset: 4000 }
      ],
      config: { gridStep: 250, maxCash: 80000, intervalLowQuantile: 0.1, intervalHighQuantile: 0.9 }
    }),
    {
      rounds: [
        { round: 5, teamIncome: 16000, spendRatioMean: 0.5, spendRatioSigma: 0.2 },
        { round: 6, teamIncome: 15500, spendRatioMean: 0.55, spendRatioSigma: 0.22, preReset: 4000 }
      ],
      config: { gridStep: 250, maxCash: 80000, intervalLowQuantile: 0.1, intervalHighQuantile: 0.9 }
    }
  );
  assert.throws(() => normalizeSmoothInput({ rounds: [] }), /at least one smoothing round/);
  assert.throws(
    () =>
      normalizeSmoothInput({
        rounds: [
          { round: 5, teamIncome: 1, spendRatioMean: 0.5, spendRatioSigma: 0.2 },
          { round: 5, teamIncome: 1, spendRatioMean: 0.5, spendRatioSigma: 0.2 }
        ]
      }),
    /strictly increasing/
  );
  assert.throws(
    () => normalizeSmoothInput({ rounds: [{ round: 1, teamIncome: 1, spendRatioMean: 1.5, spendRatioSigma: 0.2 }] }),
    /spendRatioMean must be between 0 and 1/
  );
  assert.throws(
    () => normalizeSmoothInput({ rounds: [{ round: 1, teamIncome: 1, spendRatioMean: 0.5, spendRatioSigma: 0 }] }),
    /spendRatioSigma must be between/
  );
  assert.throws(
    () => normalizeSmoothInput({ rounds: [{ round: 1, teamIncome: 1, spendRatioMean: 0.5, spendRatioSigma: 0.2, extra: 1 }] }),
    /Unknown rounds\[0\] field/
  );

  // Slice-6 saved-session smoothing request validation (session.smooth): sessionId/side/subject,
  // round selection list/range, options/evidence toggles/sigmas, caller priors/observations/config,
  // bounded sizes and credential-like field rejection.
  assert.deepEqual(
    normalizeSessionSmoothInput({
      sessionId: '20261227T120000000Z-syn006',
      side: 'ct',
      subject: { kind: 'team', side: 'CT' },
      rounds: { from: 1, to: 4 },
      options: {
        useLedgerObservations: true,
        useRawSnapshots: false,
        includeManualObservations: true,
        playerMode: 'AUTO',
        playerAttribution: 'Observed',
        causalPrior: 'prefix',
        teamObservationSigma: 450,
        playerObservationSigma: 250,
        manualObservationSigma: 1000,
        callerObservationSigma: 300
      },
      priors: [
        { round: 2, preBuyPrior: 19000, preBuyPriorSigma: 1500, postBuyPrior: 6000, postBuyPriorSigma: 1500, spendRatioMean: 0.5, spendRatioSigma: 0.2 }
      ],
      observations: [
        {
          round: 2,
          teamPostBuy: 12000,
          teamSigma: 450,
          players: [{ playerId: 'p1', name: 'alice', postBuy: 3000, sigma: 250 }]
        }
      ],
      config: { gridStep: 250, useIntervalCalibration: true, playerParticles: 64, playerSeed: 7 }
    }),
    {
      sessionId: '20261227T120000000Z-syn006',
      side: 'CT',
      subject: { kind: 'team', side: 'CT' },
      rounds: { from: 1, to: 4 },
      options: {
        useLedgerObservations: true,
        useRawSnapshots: false,
        includeManualObservations: true,
        playerMode: 'auto',
        playerAttribution: 'observed',
        causalPrior: 'prefix',
        teamObservationSigma: 450,
        playerObservationSigma: 250,
        manualObservationSigma: 1000,
        callerObservationSigma: 300
      },
      priors: [
        { round: 2, preBuyPrior: 19000, preBuyPriorSigma: 1500, postBuyPrior: 6000, postBuyPriorSigma: 1500, spendRatioMean: 0.5, spendRatioSigma: 0.2 }
      ],
      observations: [
        {
          round: 2,
          teamPostBuy: 12000,
          teamSigma: 450,
          players: [{ playerId: 'p1', name: 'alice', postBuy: 3000, sigma: 250 }]
        }
      ],
      config: { gridStep: 250, useIntervalCalibration: true, playerParticles: 64, playerSeed: 7 }
    }
  );
  assert.deepEqual(normalizeSessionSmoothInput({}), {});
  assert.deepEqual(normalizeSessionSmoothInput({ subject: 'enemyTeam', rounds: [4, 2, 2, 1] }), {
    subject: 'enemyTeam',
    rounds: [1, 2, 4]
  });
  assert.deepEqual(normalizeSessionSmoothInput({ side: 'T', rounds: { to: 3 } }), { side: 'T', rounds: { to: 3 } });
  assert.throws(() => normalizeSessionSmoothInput({ sessionId: '../bad' }), /unsupported characters/);
  assert.throws(() => normalizeSessionSmoothInput({ sessionId: 'x'.repeat(101) }), /too long/);
  assert.throws(() => normalizeSessionSmoothInput({ side: 'eco' }), /side must be CT or T/);
  assert.throws(() => normalizeSessionSmoothInput({ subject: 'bogus' }), /invalid subject string/);
  assert.throws(() => normalizeSessionSmoothInput({ rounds: [] }), /rounds selection array must not be empty/);
  assert.throws(() => normalizeSessionSmoothInput({ rounds: [0] }), /rounds\[0\] must be between 1 and 10000/);
  assert.throws(() => normalizeSessionSmoothInput({ rounds: [10001] }), /must be between/);
  assert.throws(() => normalizeSessionSmoothInput({ rounds: { from: 4, to: 1 } }), /rounds.from must be <= rounds.to/);
  assert.throws(() => normalizeSessionSmoothInput({ rounds: { extra: 1 } }), /Unknown rounds field/);
  assert.throws(() => normalizeSessionSmoothInput({ rounds: { from: 0 } }), /must be between 1 and 10000/);
  assert.throws(() => normalizeSessionSmoothInput({ options: { playerMode: 'magic' } }), /playerMode must be auto, team or player/);
  assert.throws(() => normalizeSessionSmoothInput({ options: { playerAttribution: 'secret' } }), /playerAttribution must be observed or anonymous/);
  assert.throws(() => normalizeSessionSmoothInput({ options: { causalPrior: 'magic' } }), /causalPrior must be none, caller or prefix/);
  assert.throws(() => normalizeSessionSmoothInput({ options: { teamObservationSigma: 0 } }), /must be greater than 0/);
  assert.throws(() => normalizeSessionSmoothInput({ options: { token: 'x' } }), /Unknown options field|credential-like/);
  assert.throws(() => normalizeSessionSmoothInput({ priors: [{ round: 1, preBuyPrior: 100 }] }), /preBuyPriorSigma is required/);
  assert.throws(() => normalizeSessionSmoothInput({ priors: [{ round: 1, preBuyPrior: 100, preBuyPriorSigma: 0 }] }), /must be greater than 0/);
  assert.throws(
    () => normalizeSessionSmoothInput({ priors: [{ round: 2, preBuyPrior: 1, preBuyPriorSigma: 1 }, { round: 2 }] }),
    /duplicate priors entry/
  );
  assert.throws(() => normalizeSessionSmoothInput({ priors: [{ round: 1, spendRatioMean: 2 }] }), /spendRatioMean must be between 0 and 1/);
  assert.throws(
    () => normalizeSessionSmoothInput({ observations: [{ round: 1, players: [{ postBuy: 1 }] }] }),
    /needs playerId or name/
  );
  assert.throws(
    () => normalizeSessionSmoothInput({ observations: [{ round: 1, teamPostBuy: -1 }] }),
    /teamPostBuy must be between 0/
  );
  assert.throws(
    () => normalizeSessionSmoothInput({ observations: [{ round: 1, players: [{ name: 'a', sigma: 0 }] }] }),
    /must be greater than 0/
  );
  assert.throws(
    () =>
      normalizeSessionSmoothInput({
        observations: [{ round: 1 }, { round: 1 }]
      }),
    /duplicate observations entry/
  );
  assert.throws(() => normalizeSessionSmoothInput({ config: { gridStep: 0 } }), /gridStep must be between/);
  assert.throws(() => normalizeSessionSmoothInput({ config: { maxCash: 1, gridStep: 250 } }), /maxCash must be >= gridStep/);
  assert.throws(() => normalizeSessionSmoothInput({ extra: 1 }), /Unknown session.smooth request field/);
  assert.throws(() => normalizeSessionSmoothInput({ password: 'x' }), /Unknown session.smooth request field|credential-like/);

  assert.deepEqual(economyFeaturesFromHello(null), {
    foundation: false,
    forecast: false,
    observations: false,
    adaptive: false,
    smooth: false,
    smoothing: false
  });
  assert.equal(
    economyFeaturesFromHello({ features: ['economy-foundation'] }).smooth,
    true
  );
  assert.equal(
    economyFeaturesFromHello({ features: ['economy-smoothing'] }).smoothing,
    true
  );
  assert.equal(economyUnsupportedError('smoothing').code, 'ECONOMY_SMOOTHING_UNSUPPORTED');
  assert.equal(economyUnsupportedError('foundation').code, 'ECONOMY_FOUNDATION_UNSUPPORTED');
  const safe = safeEconomyError({ code: 'X', message: 'failed token=secret-123 Bearer abc.def' });
  assert.equal(safe.code, 'X');
  assert.doesNotMatch(safe.message, /secret-123|abc\.def/);
  assert.match(safe.message, /token=\[redacted\]/);
});

test('engine client foundation methods, five-minute timeouts and economy.observation event', async t => {
  assert.equal(ECONOMY_REQUEST_TIMEOUT_MS, 300000);
  for (const method of ['economy.estimate', 'economy.forecast', 'economy.observe', 'economy.smooth', 'session.smooth', 'economy.strategy']) {
    assert.equal(DEFAULT_REQUEST_TIMEOUTS[method], 300000, `${method} timeout is five minutes`);
  }
  const dir = tempDir('gg-foundation-client-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const client = new GegenschlagEngineClient(process.execPath, {
    args: [fixture, 'happy', '--data-dir', path.join(dir, 'data')]
  });
  const events = [];
  client.onEvent(message => events.push(message));
  try {
    const hello = await client.hello();
    for (const feature of ['economy-foundation', 'economy-forecast', 'economy-observations', 'economy-adaptive']) {
      assert.ok(hello.features.includes(feature), `hello advertises ${feature}`);
    }
    const strategy = await client.economyStrategy({});
    assert.equal(strategy.defaultEstimator, 'generic-rules');
    assert.equal(EconomyShape.shapeStrategyResult(strategy).defaultEstimator, 'generic-rules');

    const estimate = await client.economyEstimate({ subjects: ['ownTeam', 'enemyTeam'], strategy: 'generic-rules' });
    assert.equal(estimate.estimates.length, 2);
    const shapedEstimate = EconomyShape.shapeEstimateResult(estimate);
    assert.equal(shapedEstimate.estimates[0].subjectKind, 'ownTeam');
    assert.ok(shapedEstimate.estimates[0].metrics.length === 4);

    const forecast = await client.economyForecast({
      subjects: ['ownTeam'],
      options: {
        horizon: 2,
        includeNextBuy: true,
        futureOutcomeModel: 'calibrated',
        expectedIntervalMode: 'quantile_mixture',
        useForecastIntervalCalibration: true
      }
    });
    const shapedForecast = EconomyShape.shapeForecastResult(forecast);
    assert.equal(shapedForecast.forecasts[0].horizon, 2);
    assert.equal(shapedForecast.forecasts[0].horizonSteps.length, 2);
    assert.ok(shapedForecast.forecasts[0].branches.length >= 2);
    assert.equal(shapedForecast.forecasts[0].outcomeModelVersion, 'future-outcome-2025.12.2');
    assert.equal(shapedForecast.forecasts[0].sixClassOutcome.classes.length, 6);
    assert.equal(shapedForecast.forecasts[0].calibrationMetadata.forecastIntervalCalibrationVersion, 'forecast-interval-conformal-2025.12.2');

    const observed = await client.economyObserve(sampleScoreboardBatch);
    assert.equal(observed.updatesScored, 1);
    assert.equal(observed.summary.batches, 1);
    await waitFor(() => events.some(event => event.event === 'economy.observation'));
    const observationEvent = events.find(event => event.event === 'economy.observation');
    assert.equal(observationEvent.params.summary.batches, 1);
    assert.equal(observationEvent.params.reports[0].accepted, 1);

    const duplicate = await client.economyObserve(sampleScoreboardBatch);
    assert.equal(duplicate.reports[0].duplicates, 1);
    assert.equal(duplicate.summary.batches, 1);

    const smooth = await client.economySmooth({
      rounds: [
        {
          round: 5,
          teamIncome: 16000,
          spendRatioMean: 0.5,
          spendRatioSigma: 0.2,
          preReset: 4000,
          observedPostBuy: 8000,
          observationSigma: 400
        }
      ]
    });
    assert.equal(smooth.postMatch, true);
    assert.equal(smooth.causal, false);
    assert.equal(smooth.playerMode, false);
    assert.equal(EconomyShape.shapeSmoothResult(smooth).nonCausal, true);
    const playerSmooth = await client.economySmooth({
      rounds: [
        {
          round: 5,
          teamIncome: 800,
          spendRatioMean: 0.5,
          spendRatioSigma: 0.2,
          preReset: 800,
          players: [{ playerId: 'p1', name: 'Alice', income: 800, preReset: 800, spendRatioMean: 0.5, spendRatioSigma: 0.2, observedPostBuy: 420, observationSigma: 180 }]
        }
      ],
      config: { useIntervalCalibration: false, playerParticles: 32, playerTrajectories: 32 }
    });
    assert.equal(playerSmooth.playerMode, true);
    assert.equal(playerSmooth.exactPlayerCaps, true);
    assert.equal(playerSmooth.method, 'player_factored_grid_smoother_v1');
    assert.equal(playerSmooth.rounds[0].players[0].playerId, 'p1');
    assert.equal(EconomyShape.shapeSmoothResult(playerSmooth).intervalCalibrationVersion, '');
    await assert.rejects(
      () => client.economySmooth({ rounds: [{ round: 5, teamIncome: 16000, spendRatioMean: 0.5, spendRatioSigma: 0.2 }, { round: 5, teamIncome: 1, spendRatioMean: 0.5, spendRatioSigma: 0.2 }] }),
      error => error.code === 'INVALID_REQUEST' && /strictly increasing/.test(error.message)
    );

    // Slice-6 saved-session smoothing + replay summary.
    const sessionSmooth = await client.sessionSmooth({
      sessionId: 'sess-fake-001',
      side: 'CT',
      rounds: { from: 1, to: 4 },
      options: { playerMode: 'auto', causalPrior: 'prefix', useRawSnapshots: true, useLedgerObservations: true },
      priors: [{ round: 2, preBuyPrior: 19000, preBuyPriorSigma: 1500 }],
      observations: [{ round: 2, teamPostBuy: 12000, teamSigma: 450, players: [{ name: 'alice', postBuy: 3000, sigma: 250 }] }],
      config: { useIntervalCalibration: true, playerParticles: 128 }
    });
    assert.equal(sessionSmooth.postMatch, true);
    assert.equal(sessionSmooth.causal, false);
    assert.equal(sessionSmooth.deterministic, true);
    assert.equal(sessionSmooth.method, 'player_factored_grid_smoother_v1');
    assert.equal(sessionSmooth.playerMode, true);
    assert.equal(sessionSmooth.exactPlayerCaps, true);
    assert.equal(sessionSmooth.rounds.length, 4);
    assert.equal(sessionSmooth.evidence.callerPriorRounds, 1);
    assert.equal(sessionSmooth.causalPriorSource, 'prefix_rules+caller');
    assert.equal(sessionSmooth.segments[0].fromRound, 1);
    assert.equal(sessionSmooth.segments[0].toRound, 4);
    const shapedSessionSmooth = EconomyShape.shapeSessionSmoothResult(sessionSmooth);
    assert.equal(shapedSessionSmooth.nonCausal, true);
    assert.equal(shapedSessionSmooth.playerMode, true);
    assert.equal(shapedSessionSmooth.exactPlayerCaps, true);
    assert.equal(shapedSessionSmooth.selection.mode, 'range');
    assert.equal(shapedSessionSmooth.intervalCalibrationVersion, 'smoothing-interval-conformal-2025.12.2');
    assert.ok(shapedSessionSmooth.unknowns.length >= 1);
    const teamSessionSmooth = await client.sessionSmooth({
      sessionId: 'sess-fake-old',
      side: 'CT',
      rounds: [1, 3],
      options: { playerMode: 'team', causalPrior: 'none', useRawSnapshots: false, useLedgerObservations: false, includeManualObservations: false },
      config: { useIntervalCalibration: false }
    });
    assert.equal(teamSessionSmooth.method, 'team_grid_map_smoother_v1');
    assert.equal(teamSessionSmooth.playerMode, false);
    assert.deepEqual(teamSessionSmooth.rounds.map(round => round.round), [1, 3]);
    assert.deepEqual(teamSessionSmooth.availableRounds, [1, 2, 3]);
    assert.equal(EconomyShape.shapeSessionSmoothResult(teamSessionSmooth).intervalCalibrationVersion, '');
    assert.equal(teamSessionSmooth.rounds[1].evidenceClass, 'prior_only');
    // Non-CT target side resolves to an empty roster / anonymous slots rather than inventing identities.
    const tSideSmooth = await client.sessionSmooth({ sessionId: 'sess-fake-001', side: 'T' });
    assert.equal(tSideSmooth.knownPlayers, 0);
    assert.equal(tSideSmooth.unknownSlots, 5);
    const cappedSmooth = await client.sessionSmooth({
      sessionId: 'sess-fake-001',
      side: 'CT',
      rounds: { from: 2, to: 3 },
      options: { playerMode: 'player', playerAttribution: 'anonymous' },
      config: { maxCash: 5000, playerCashCap: 2500, useIntervalCalibration: false }
    });
    assert.deepEqual(cappedSmooth.rounds.map(round => round.round), [2, 3]);
    assert.equal(cappedSmooth.selection.mode, 'range');
    assert.equal(cappedSmooth.selection.from, 2);
    assert.equal(cappedSmooth.selection.to, 3);
    assert.equal(cappedSmooth.exactPlayerCaps, true);
    assert.ok(cappedSmooth.assumptions.some(item => /playerAttribution=anonymous/.test(item)));
    for (const round of cappedSmooth.rounds) {
      for (const field of ['preBuyMoney', 'postBuyMoney', 'spent', 'endCash']) {
        assert.ok(round[field].high <= 5000, `team band ${field} clamped to maxCash`);
        for (const player of round.players) assert.ok(player[field].high <= 2500, `player band ${field} clamped to playerCashCap`);
      }
    }
    assert.equal(EconomyShape.shapeSessionSmoothResult(cappedSmooth).intervalCalibrationVersion, '');
    const replayWithSmooth = await client.sessionReplay({ sessionId: 'sess-fake-001' });
    assert.equal(replayWithSmooth.postMatchSmoothing.available, true);
    assert.equal(replayWithSmooth.postMatchSmoothing.postMatch, true);
    assert.equal(replayWithSmooth.postMatchSmoothing.causal, false);
    assert.equal(replayWithSmooth.postMatchSmoothing.roundCount, 4);
    assert.ok(replayWithSmooth.postMatchSmoothing.latestRound.preBuyMoney.point >= 0);
    const shapedReplaySmooth = EconomyShape.shapeReplay(replayWithSmooth).postMatchSmoothing;
    assert.equal(shapedReplaySmooth.available, true);
    assert.equal(shapedReplaySmooth.nonCausal, true);
    assert.equal(shapedReplaySmooth.latestRound.round, 4);
    await assert.rejects(
      () => client.sessionSmooth({ rounds: [99] }),
      error => error.code === 'INVALID_REQUEST' && /not a completed recorded round/.test(error.message)
    );
    await assert.rejects(() => client.sessionSmooth({ sessionId: 'bad id' }), error => error.code === 'SESSION_ID_INVALID');
    await assert.rejects(() => client.sessionSmooth({ sessionId: 'missing-session' }), error => error.code === 'SESSION_NOT_FOUND');
  } finally {
    await client.shutdown().catch(() => {});
    client.kill?.();
  }

  const legacyDir = tempDir('gg-foundation-legacy-');
  t.after(() => fs.rmSync(legacyDir, { recursive: true, force: true }));
  const legacy = new GegenschlagEngineClient(process.execPath, {
    args: [fixture, 'happy', '--data-dir', path.join(legacyDir, 'data')],
    env: { FAKE_GEGENSCHLAG_FEATURES: 'gsi,sessions,obs-capture' }
  });
  try {
    const hello = await legacy.hello();
    assert.equal(hello.features.includes('economy-foundation'), false);
    await assert.rejects(() => legacy.economyEstimate({}), error => error.code === 'UNKNOWN_METHOD');
    await assert.rejects(() => legacy.economyStrategy({}), error => error.code === 'UNKNOWN_METHOD');
    await assert.rejects(() => legacy.economySmooth({ rounds: [] }), error => error.code === 'UNKNOWN_METHOD');
    await assert.rejects(() => legacy.sessionSmooth({}), error => error.code === 'UNKNOWN_METHOD');
    const legacyReplay = await legacy.sessionReplay({ sessionId: 'sess-fake-001' });
    assert.equal(legacyReplay.postMatchSmoothing, undefined, 'older sidecar replay omits postMatchSmoothing');
  } finally {
    legacy.kill?.();
  }
});

test('fake engine session.smooth exposes partial roster unknown slots and explicit model choices', async t => {
  const dir = tempDir('gg-foundation-partial-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const client = new GegenschlagEngineClient(process.execPath, {
    args: [fixture, 'happy', '--data-dir', path.join(dir, 'data')],
    env: { FAKE_GEGENSCHLAG_SMOOTH_PARTIAL_ROSTER: '2' }
  });
  try {
    const result = await client.sessionSmooth({ side: 'CT', options: { playerMode: 'auto' } });
    assert.equal(result.knownPlayers, 2);
    assert.equal(result.unknownSlots, 3);
    assert.equal(result.distinctKnownPlayers, 2);
    assert.equal(result.playerMode, true);
    assert.equal(result.exactPlayerCaps, true);
    assert.equal(result.rounds[0].players.length, 5);
    assert.equal(result.rounds[0].players.slice(0, 2).every(player => player.unknownSlot === false), true);
    assert.equal(result.rounds[0].players.slice(2).every(player => player.unknownSlot === true), true);
    assert.equal(result.rounds[0].players.slice(2).every(player => player.playerId === undefined && player.name === undefined), true);
    assert.ok(result.assumptions.some(item => /2 observed identity slots and 3 anonymous unknown slots/.test(item)));
    assert.ok(result.unknowns.some(item => /3 of 5 roster slots are unknown/.test(item.reason)));
    const shaped = EconomyShape.shapeSessionSmoothResult(result);
    assert.equal(shaped.hasUnknownSlots, true);
    assert.equal(shaped.rounds[0].players.at(-1).label, 'Anonymous slot');
  } finally {
    client.kill?.();
  }
});

test('service exposes foundation methods, caches observation events, dedupes in-flight, gates features and redacts errors', async t => {
  const dump = path.join(tempDir('gg-foundation-dump-'), 'requests.ndjson');
  const env = { FAKE_GEGENSCHLAG_DUMP: dump, FAKE_GEGENSCHLAG_ESTIMATE_DELAY_MS: '120' };
  const setup = setupService({ env });
  t.after(() => {
    fs.rmSync(setup.dir, { recursive: true, force: true });
    fs.rmSync(path.dirname(dump), { recursive: true, force: true });
  });
  const { svc, events } = setup;
  const started = await svc.start();
  assert.equal(started.phase, 'running');
  assert.deepEqual(started.economyFeatures, {
    foundation: true,
    forecast: true,
    observations: true,
    adaptive: true,
    smooth: true,
    smoothing: true
  });

  const strategy = await svc.economyStrategy({});
  assert.equal(strategy.defaultEstimator, 'generic-rules');
  const firstEstimate = await svc.economyEstimate({ subjects: ['ownTeam'] });
  assert.equal(firstEstimate.estimates.length, 1);
  const countRequests = method =>
    fs
      .readFileSync(dump, 'utf8')
      .trim()
      .split('\n')
      .map(line => JSON.parse(line))
      .filter(entry => entry.method === method).length;
  const beforeConcurrent = countRequests('economy.estimate');
  const [a, b] = await Promise.all([
    svc.economyEstimate({ subjects: ['ownTeam'] }),
    svc.economyEstimate({ subjects: ['ownTeam'] })
  ]);
  assert.deepEqual(a, b);
  assert.equal(countRequests('economy.estimate'), beforeConcurrent + 1, 'identical concurrent estimates share one sidecar request');

  const forecast = await svc.economyForecast({
    subjects: ['ownTeam'],
    options: { horizon: 2, includeNextBuy: true, futureOutcomeModel: 'calibrated', useForecastIntervalCalibration: false }
  });
  assert.equal(forecast.forecasts[0].horizon, 2);
  assert.equal(forecast.forecasts[0].horizonSteps.length, 2);
  assert.equal(forecast.forecasts[0].outcomeModelVersion, 'future-outcome-2025.12.2');

  const observed = await svc.economyObserve(sampleScoreboardBatch);
  assert.equal(observed.summary.batches, 1);
  await waitFor(() =>
    events.some(event => event.channel === 'economyLive:observation') &&
    events.some(event => event.channel === 'economyLive:update' && event.payload.type === 'observation')
  );
  assert.equal(svc.getStatus().lastObservation.summary.batches, 1);
  assert.ok(events.some(event => event.channel === 'economyLive:observation' && event.payload.reports[0].accepted === 1));

  const smoothed = await svc.economySmooth({
    rounds: [{ round: 5, teamIncome: 16000, spendRatioMean: 0.5, spendRatioSigma: 0.2, preReset: 4000, observedPostBuy: 8000, observationSigma: 400 }]
  });
  assert.equal(smoothed.postMatch, true);
  assert.equal(smoothed.causal, false);
  assert.equal(smoothed.playerMode, false);
  const playerSmoothed = await svc.economySmooth({
    rounds: [
      {
        round: 5,
        teamIncome: 800,
        spendRatioMean: 0.5,
        spendRatioSigma: 0.2,
        preReset: 800,
        players: [{ playerId: 'p1', income: 800, preReset: 800, spendRatioMean: 0.5, spendRatioSigma: 0.2 }]
      }
    ],
    config: { playerParticles: 32, playerTrajectories: 32 }
  });
  assert.equal(playerSmoothed.playerMode, true);
  assert.equal(playerSmoothed.method, 'player_particle_smoother_v1');
  assert.equal(playerSmoothed.rounds[0].players[0].playerId, 'p1');
  const sessionSmoothed = await svc.sessionSmooth({
    sessionId: 'sess-fake-001',
    side: 'CT',
    rounds: { from: 1, to: 4 },
    options: { playerMode: 'auto' },
    config: { useIntervalCalibration: true }
  });
  assert.equal(sessionSmoothed.postMatch, true);
  assert.equal(sessionSmoothed.causal, false);
  assert.equal(sessionSmoothed.deterministic, true);
  assert.equal(sessionSmoothed.playerMode, true);
  assert.equal(EconomyShape.shapeSessionSmoothResult(sessionSmoothed).exactPlayerCaps, true);
  const [ssA, ssB] = await Promise.all([
    svc.sessionSmooth({ sessionId: 'sess-fake-001', side: 'CT' }),
    svc.sessionSmooth({ sessionId: 'sess-fake-001', side: 'CT' })
  ]);
  assert.deepEqual(ssA, ssB);
  assert.equal(countRequests('session.smooth'), 2, 'identical concurrent session.smooth requests share one request');
  assert.equal((await svc.visionStatus()).provider, 'stub');
  assert.equal(svc.getStatus().vision.provider, 'stub');

  await svc.stop();
  assert.equal(svc.getStatus().economyFeatures.foundation, false);

  // Feature gating with an older sidecar build (no slice-5 features).
  const oldSetup = setupService({ env: { FAKE_GEGENSCHLAG_FEATURES: 'gsi,sessions,obs-capture' } });
  t.after(() => fs.rmSync(oldSetup.dir, { recursive: true, force: true }));
  await oldSetup.svc.start();
  assert.equal(oldSetup.svc.getStatus().economyFeatures.foundation, false);
  await assert.rejects(() => oldSetup.svc.economyEstimate({}), error => error.code === 'ECONOMY_FOUNDATION_UNSUPPORTED');
  await assert.rejects(() => oldSetup.svc.economyForecast({}), error => error.code === 'ECONOMY_FORECAST_UNSUPPORTED');
  await assert.rejects(() => oldSetup.svc.economyObserve(sampleScoreboardBatch), error => error.code === 'ECONOMY_OBSERVATIONS_UNSUPPORTED');
  await assert.rejects(() => oldSetup.svc.economyStrategy({}), error => error.code === 'ECONOMY_ADAPTIVE_UNSUPPORTED');
  await assert.rejects(
    () =>
      oldSetup.svc.economySmooth({
        rounds: [{ round: 1, teamIncome: 1, spendRatioMean: 0.5, spendRatioSigma: 0.2 }]
      }),
    error => error.code === 'ECONOMY_SMOOTH_UNSUPPORTED'
  );
  await assert.rejects(() => oldSetup.svc.sessionSmooth({ side: 'CT' }), error => error.code === 'ECONOMY_SMOOTHING_UNSUPPORTED');
  await oldSetup.svc.stop();

  // Failing sidecar errors keep their code but redact token-like text in errors/warnings/logs.
  const badSetup = setupService({
    env: {
      FAKE_GEGENSCHLAG_FAIL_METHOD: 'economy.estimate',
      FAKE_GEGENSCHLAG_FAIL_CODE: 'INTERNAL_ERROR',
      FAKE_GEGENSCHLAG_FAIL_MESSAGE: 'boom token=leak-secret-123'
    }
  });
  t.after(() => fs.rmSync(badSetup.dir, { recursive: true, force: true }));
  await badSetup.svc.start();
  await assert.rejects(
    () => badSetup.svc.economyEstimate({ subjects: ['ownTeam'] }),
    error => {
      assert.equal(error.code, 'INTERNAL_ERROR');
      assert.doesNotMatch(error.message, /leak-secret-123/);
      assert.match(error.message, /token=\[redacted\]/);
      return true;
    }
  );
  assert.equal(JSON.stringify(badSetup.events).includes('leak-secret-123'), false);
  assert.equal(badSetup.logs.join(' ').includes('leak-secret-123'), false);
  await badSetup.svc.stop();

  const badSmoothSetup = setupService({
    env: {
      FAKE_GEGENSCHLAG_FAIL_METHOD: 'session.smooth',
      FAKE_GEGENSCHLAG_FAIL_CODE: 'INVALID_REQUEST',
      FAKE_GEGENSCHLAG_FAIL_MESSAGE: 'cannot smooth token=leak-smooth-987'
    }
  });
  t.after(() => fs.rmSync(badSmoothSetup.dir, { recursive: true, force: true }));
  await badSmoothSetup.svc.start();
  await assert.rejects(
    () => badSmoothSetup.svc.sessionSmooth({ side: 'CT' }),
    error => {
      assert.equal(error.code, 'INVALID_REQUEST');
      assert.doesNotMatch(error.message, /leak-smooth-987/);
      assert.match(error.message, /token=\[redacted\]/);
      return true;
    }
  );
  assert.equal(JSON.stringify(badSmoothSetup.events).includes('leak-smooth-987'), false);
  assert.equal(badSmoothSetup.logs.join(' ').includes('leak-smooth-987'), false);
  await badSmoothSetup.svc.stop();
});

test('service serializes overlapping observe requests and exposes in-flight handling safely', async t => {
  const setup = setupService({ env: { FAKE_GEGENSCHLAG_OBSERVE_DELAY_MS: '80' } });
  t.after(async () => {
    await setup.svc.stop().catch(() => {});
    fs.rmSync(setup.dir, { recursive: true, force: true });
  });
  await setup.svc.start();
  const secondBatch = {
    batches: [
      {
        ...sampleScoreboardBatch.batches[0],
        batchId: 'ui-test-batch-2',
        observations: [{ ...sampleScoreboardBatch.batches[0].observations[0], playerId: 'e2', money: 2600 }]
      }
    ]
  };
  const t0 = Date.now();
  const results = await Promise.all([setup.svc.economyObserve(sampleScoreboardBatch), setup.svc.economyObserve(secondBatch)]);
  const elapsed = Date.now() - t0;
  assert.ok(elapsed >= 120, `observe requests serialize (elapsed ${elapsed}ms)`);
  assert.equal(results[0].summary.batches, 1);
  assert.equal(results[1].summary.batches, 2);
  assert.equal(results[1].summary.rounds, 1);
  assert.equal(setup.svc.observePending, 0);
  await setup.svc.stop();
});

test('foundation IPC registrar validates inputs and preload/main expose the channels thinly', async () => {
  const channels = new Map();
  const handle = (name, fn) => {
    assert.equal(channels.has(name), false, `${name} registered once`);
    channels.set(name, fn);
  };
  const calls = [];
  const service = {
    visionStatus: async () => {
      calls.push(['visionStatus']);
      return { available: false, provider: 'stub', capabilities: [] };
    },
    economyStrategy: async input => {
      calls.push(['strategy', input]);
      return { defaultEstimator: 'generic-rules' };
    },
    economyEstimate: async input => {
      calls.push(['estimate', input]);
      return { estimates: [] };
    },
    economyForecast: async input => {
      calls.push(['forecast', input]);
      return { forecasts: [] };
    },
    economyObserve: async input => {
      calls.push(['observe', input]);
      return { reports: [] };
    },
    economySmooth: async input => {
      calls.push(['smooth', input]);
      return { postMatch: true, causal: false, rounds: [] };
    },
    sessionSmooth: async input => {
      calls.push(['sessionSmooth', input]);
      return { sessionId: input.sessionId || 'sess', postMatch: true, causal: false, deterministic: true, rounds: [] };
    }
  };
  registerEconomyFoundationIpc({ handle, service });
  assert.deepEqual([...channels.keys()].sort(), [
    'economyLive:estimate',
    'economyLive:forecast',
    'economyLive:observe',
    'economyLive:sessionSmooth',
    'economyLive:smooth',
    'economyLive:strategy',
    'economyLive:visionStatus'
  ]);
  assert.deepEqual(await channels.get('economyLive:visionStatus')(), { available: false, provider: 'stub', capabilities: [] });
  await channels.get('economyLive:strategy')({});
  await channels.get('economyLive:estimate')({ subjects: ['ownTeam'], options: { particles: 64 } });
  await channels.get('economyLive:forecast')({ subjects: ['ownTeam'], options: { horizon: 2, includeNextBuy: true } });
  await channels.get('economyLive:observe')(sampleScoreboardBatch);
  await channels.get('economyLive:smooth')({
    rounds: [{ round: 5, teamIncome: 16000, spendRatioMean: 0.5, spendRatioSigma: 0.2 }]
  });
  await channels.get('economyLive:sessionSmooth')({
    sessionId: 'sess-1',
    side: 'CT',
    rounds: { from: 1, to: 2 },
    options: { playerMode: 'auto', causalPrior: 'prefix' },
    config: { useIntervalCalibration: true }
  });
  assert.deepEqual(calls.map(call => call[0]), ['visionStatus', 'strategy', 'estimate', 'forecast', 'observe', 'smooth', 'sessionSmooth']);
  assert.deepEqual(calls[2][1], { subjects: ['ownTeam'], options: { particles: 64 } });
  assert.equal(calls[4][1].batches[0].batchId, 'ui-test-batch-1');
  assert.equal(calls[5][1].rounds[0].round, 5);
  assert.deepEqual(calls[6][1], {
    sessionId: 'sess-1',
    side: 'CT',
    rounds: { from: 1, to: 2 },
    options: { playerMode: 'auto', causalPrior: 'prefix' },
    config: { useIntervalCalibration: true }
  });
  const before = calls.length;
  await assert.rejects(async () => channels.get('economyLive:estimate')({ subjects: ['bogus'] }), /invalid subject string/);
  await assert.rejects(async () => channels.get('economyLive:forecast')({ options: { horizon: 9 } }), /horizon must be between/);
  await assert.rejects(async () => channels.get('economyLive:observe')({}), /at least one observation batch/);
  await assert.rejects(async () => channels.get('economyLive:strategy')({ extra: 1 }), /Unknown economy.strategy/);
  await assert.rejects(async () => channels.get('economyLive:sessionSmooth')({ rounds: { from: 3, to: 1 } }), /rounds.from must be <= rounds.to/);
  await assert.rejects(async () => channels.get('economyLive:sessionSmooth')({ options: { playerMode: 'bad' } }), /playerMode must be auto/);
  await assert.rejects(async () => channels.get('economyLive:sessionSmooth')({ secret: 'x' }), /Unknown session.smooth request field/);
  assert.equal(calls.length, before, 'invalid IPC inputs never reach the service');

  assert.match(mainSource, /const \{ registerEconomyFoundationIpc \} = require\('\.\/lib\/economyFoundationIpc'\);/);
  assert.match(mainSource, /registerEconomyFoundationIpc\(\{ handle, service: economyLive \}\);/);
  for (const pattern of [
    /economyLiveVisionStatus: \(\) => call\('economyLive:visionStatus'\)/,
    /economyLiveStrategy: input => call\('economyLive:strategy', input \|\| \{\}\)/,
    /economyLiveEstimate: input => call\('economyLive:estimate', input \|\| \{\}\)/,
    /economyLiveForecast: input => call\('economyLive:forecast', input \|\| \{\}\)/,
    /economyLiveObserve: input => call\('economyLive:observe', input \|\| \{\}\)/,
    /economyLiveSmooth: input => call\('economyLive:smooth', input \|\| \{\}\)/,
    /onEconomyLiveObservation: on\('economyLive:observation'\)/
  ]) {
    assert.match(preloadSource, pattern);
  }
  let exposed;
  const invoked = [];
  const listenerChannels = [];
  const context = vm.createContext({
    require: id => {
      assert.equal(id, 'electron');
      return {
        contextBridge: {
          exposeInMainWorld: (name, api) => {
            assert.equal(name, 'api');
            exposed = api;
          }
        },
        ipcRenderer: {
          invoke: async (channel, ...args) => {
            invoked.push([channel, ...args]);
            return { ok: true, value: { channel, args } };
          },
          on: channel => listenerChannels.push(channel),
          removeListener: () => {}
        },
        webFrame: { getZoomFactor: () => 1, setZoomFactor: () => {} }
      };
    },
    console
  });
  vm.runInContext(preloadSource, context);
  for (const name of [
    'economyLiveVisionStatus',
    'economyLiveStrategy',
    'economyLiveEstimate',
    'economyLiveForecast',
    'economyLiveObserve',
    'economyLiveSmooth',
    'economyLiveSessionSmooth',
    'onEconomyLiveObservation'
  ]) {
    assert.equal(typeof exposed[name], 'function', `${name} exposed`);
  }
  await exposed.economyLiveVisionStatus();
  await exposed.economyLiveStrategy({});
  await exposed.economyLiveEstimate({ subjects: ['ownTeam'] });
  await exposed.economyLiveForecast({ options: { horizon: 1 } });
  await exposed.economyLiveObserve(sampleScoreboardBatch);
  await exposed.economyLiveSmooth({ rounds: [] });
  await exposed.economyLiveSessionSmooth({ side: 'CT' });
  exposed.onEconomyLiveObservation(() => {});
  assert.deepEqual(invoked.map(call => call[0]), [
    'economyLive:visionStatus',
    'economyLive:strategy',
    'economyLive:estimate',
    'economyLive:forecast',
    'economyLive:observe',
    'economyLive:smooth',
    'economyLive:sessionSmooth'
  ]);
  assert.ok(listenerChannels.includes('economyLive:observation'));
});


test('economy foundation UI copy is keyed in EN/HU without reverse-lookup regressions', () => {
  const catalog = loadCatalog();
  const entries = flattenCatalog(catalog);
  const sources = [
    fs.readFileSync(path.join(root, 'src', 'renderer', 'economy-live-foundation.js'), 'utf8'),
    fs.readFileSync(path.join(root, 'src', 'renderer', 'economy-popout.js'), 'utf8')
  ];
  const keys = new Set();
  for (const source of sources) {
    for (const match of source.matchAll(/economyFoundation\.([A-Za-z0-9_]+)/g)) {
      if (match[1] !== 'metric_') keys.add(`economyFoundation.${match[1]}`);
    }
  }
  const sessionSmoothSources = [
    fs.readFileSync(path.join(root, 'src', 'renderer', 'economy-live-session-smooth.js'), 'utf8'),
    fs.readFileSync(path.join(root, 'src', 'renderer', 'economy-live-detail.js'), 'utf8')
  ];
  for (const source of sessionSmoothSources) {
    for (const match of source.matchAll(/economySessionSmooth\.([A-Za-z0-9_]+)/g)) {
      if (match[1] !== 'selection_mode_') keys.add(`economySessionSmooth.${match[1]}`);
    }
  }
  for (const key of [
    'selection_mode_all',
    'selection_mode_list',
    'selection_mode_range',
    'error_no_session',
    'error_session_id',
    'error_side',
    'error_round_range',
    'error_round_number',
    'error_round_order',
    'error_round_list_empty',
    'error_too_many_rounds',
    'error_sigma',
    'error_custom_json_invalid',
    'error_custom_json_object',
    'error_custom_json_keys'
  ]) {
    keys.add(`economySessionSmooth.${key}`);
  }
  for (const key of keys) {
    const entry = entries[key];
    assert.ok(entry, `catalog key ${key} exists`);
    assert.ok(entry.en.trim().length > 0, `${key} has EN`);
    assert.ok(entry.hu.trim().length > 0, `${key} has HU`);
  }
  for (const key of [
    'economyFoundation.title',
    'economyFoundation.basis_speculative',
    'economyFoundation.smooth_non_causal_warning',
    'economyFoundation.observe_sample_scoreboard',
    'economyFoundation.observe_sample_vision',
    'economyFoundation.vision_note',
    'economyFoundation.popout_speculative_note',
    'economyFoundation.popout_adaptive_note',
    'economyFoundation.popout_overlay_inactive',
    'economySessionSmooth.popout_note',
    'economySessionSmooth.title',
    'economySessionSmooth.error_feature_missing'
  ]) {
    assert.ok(entries[key], `${key} exists`);
  }
  const en = createTranslator({ catalog, language: 'en' });
  const hu = createTranslator({ catalog, language: 'hu' });
  assert.equal(en.tr('Generic estimates & forecast'), 'Generic estimates & forecast');
  assert.notEqual(hu.tr('Generic estimates & forecast'), 'Generic estimates & forecast');
  assert.match(hu.tr('Generic estimates & forecast'), /Általános/);
  assert.match(hu.tr('Default scenario probabilities are speculative, not a learned win-probability model.'), /spekulatívak/);
  assert.match(hu.tr('Calibrated priors are transparent, not a guarantee.'), /kalibrált priorok/);
  // New strings must not introduce duplicate English sources with divergent Hungarian translations.
  for (const entry of Object.values(catalog.economyFoundation)) {
    const matches = Object.entries(entries).filter(([, item]) => item.en === entry.en);
    for (const [, other] of matches) {
      assert.equal(other.hu, entry.hu, `duplicate English "${entry.en}" keeps one HU translation`);
    }
  }
});
