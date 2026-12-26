/* global hL, h, icon, spinner, loc, EconomyShape, document */
'use strict';
// Generic Gegenschlag economy foundation UI + controller for the Live Economy page:
// generic own/enemy/player estimates, horizon forecasts/scenario branches, adaptive strategy/
// overlay/observation status, local observation ingestion seam and a clearly labelled post-match
// (non-causal) smoothing preview. Pure DOM; all sidecar access goes through the preload API.
const EconomyFoundation = (() => {
  const Shape = typeof EconomyShape !== 'undefined' ? EconomyShape : null;
  const el = typeof hL === 'function' ? hL : typeof h === 'function' ? h : null;
  const L = (key, vars) => (typeof loc === 'function' ? loc(key, vars) : key);
  const keyStr = (key, vars) => {
    if (typeof trKey === 'function') return trKey(key, vars);
    return key;
  };

  const BASIS_KEYS = {
    deterministic_rules: 'economyFoundation.basis_deterministic_rules',
    direct_observation: 'economyFoundation.basis_direct_observation',
    calibrated_prior: 'economyFoundation.basis_calibrated_prior',
    speculative: 'economyFoundation.basis_speculative',
    unknown: 'economyFoundation.basis_unknown'
  };
  const SOURCE_KEYS = {
    gsi: 'economyFoundation.source_gsi',
    manual: 'economyFoundation.source_manual',
    inferred: 'economyFoundation.source_inferred',
    rules: 'economyFoundation.source_rules',
    vision: 'economyFoundation.source_vision',
    unknown: 'economyFoundation.source_unknown'
  };
  const CONFIDENCE_KEYS = {
    high: 'economyFoundation.confidence_high',
    medium: 'economyFoundation.confidence_medium',
    low: 'economyFoundation.confidence_low',
    unknown: 'economyFoundation.confidence_unknown'
  };
  const METRIC_KEYS = {
    preBuyMoney: 'economyFoundation.metric_pre_buy_money',
    postBuyMoney: 'economyFoundation.metric_post_buy_money',
    spent: 'economyFoundation.metric_spent',
    equipValue: 'economyFoundation.metric_equip_value',
    nextRoundPreBuyMoney: 'economyFoundation.metric_next_pre_buy_money',
    nextPreBuyMoney: 'economyFoundation.metric_next_pre_buy_money',
    nextRoundPostBuyMoney: 'economyFoundation.metric_next_post_buy_money',
    nextRoundSpent: 'economyFoundation.metric_next_spent',
    nextRoundEquipValue: 'economyFoundation.metric_next_equipment',
    roundEndCash: 'economyFoundation.metric_round_end_cash',
    teamPreBuyMoney: 'economyFoundation.metric_pre_buy_money',
    teamPostBuyMoney: 'economyFoundation.metric_post_buy_money',
    teamSpent: 'economyFoundation.metric_spent',
    teamEquipValue: 'economyFoundation.metric_equip_value',
    teamNextPreBuyMoney: 'economyFoundation.metric_next_pre_buy_money'
  };
  const TAG_KEYS = {
    teamBuyTag: 'economyFoundation.tag_team_buy',
    playerBuyTag: 'economyFoundation.tag_player_buy'
  };
  const SUBJECT_KEYS = {
    ownTeam: 'economyFoundation.subject_own_team',
    enemyTeam: 'economyFoundation.subject_enemy_team',
    localPlayer: 'economyFoundation.subject_local_player',
    team: 'economyFoundation.subject_team',
    player: 'economyFoundation.subject_player',
    unknown: 'economyFoundation.subject_unknown'
  };
  const SIX_CLASS_KEYS = {
    win_objective: 'economyFoundation.six_win_objective',
    win_elimination_planted: 'economyFoundation.six_win_elim_planted',
    win_elimination_no_plant: 'economyFoundation.six_win_elim_no_plant',
    loss_objective: 'economyFoundation.six_loss_objective',
    loss_elimination_planted: 'economyFoundation.six_loss_elim_planted',
    loss_elimination_no_plant: 'economyFoundation.six_loss_elim_no_plant'
  };
  const EVIDENCE_CLASS_KEYS = {
    prior_only: 'economyFoundation.evidence_prior_only',
    observed: 'economyFoundation.evidence_observed',
    interpolated: 'economyFoundation.evidence_interpolated'
  };
  const INTERVAL_MODE_KEYS = {
    quantile_mixture: 'economyFoundation.interval_mode_quantile_mixture',
    envelope: 'economyFoundation.interval_mode_envelope'
  };
  const SMOOTH_MODE_KEYS = {
    team: 'economyFoundation.smooth_mode_team',
    player_particle: 'economyFoundation.smooth_mode_player_particle',
    player_factored: 'economyFoundation.smooth_mode_player_factored'
  };
  const SMOOTH_SAMPLE_PLAYERS = [
    { playerId: 'sample-p1', name: 'Sample P1', income: 800, spendRatioMean: 0.5, spendRatioSigma: 0.2 },
    { playerId: 'sample-p2', name: 'Sample P2', income: 840, spendRatioMean: 0.55, spendRatioSigma: 0.22 },
    { playerId: 'sample-p3', name: 'Sample P3', income: 760, spendRatioMean: 0.6, spendRatioSigma: 0.25 },
    { playerId: 'sample-p4', name: 'Sample P4', income: 820, spendRatioMean: 0.45, spendRatioSigma: 0.2 },
    { playerId: 'sample-p5', name: 'Sample P5', income: 780, spendRatioMean: 0.52, spendRatioSigma: 0.23 }
  ];
  const SMOOTH_SAMPLE_ROUNDS = [
    { round: 1, teamIncome: 4000, spendRatioMean: 0.5, spendRatioSigma: 0.2, preReset: 4000, observedPostBuy: 2000, observationSigma: 400 },
    { round: 2, teamIncome: 4200, spendRatioMean: 0.55, spendRatioSigma: 0.22 },
    { round: 3, teamIncome: 3800, spendRatioMean: 0.6, spendRatioSigma: 0.25, observedPostBuy: 2500, observationSigma: 450 }
  ];
  let observeSeq = 0;

  function defaultState() {
    return {
      subject: 'both',
      strategyId: '',
      horizon: 1,
      includeNextBuy: true,
      outcomeModel: 'calibrated',
      expectedIntervalMode: 'quantile_mixture',
      useForecastIntervalCalibration: true,
      winProbability: 0.5,
      objectiveProbability: 0.3,
      strategy: null,
      strategyLoading: false,
      strategyError: '',
      strategyLoadedAt: 0,
      vision: null,
      visionLoading: false,
      visionError: '',
      estimateLoading: false,
      estimateError: '',
      estimateResult: null,
      forecastLoading: false,
      forecastError: '',
      forecastResult: null,
      observeRound: '',
      observeJson: '',
      observeLoading: false,
      observeError: '',
      observeNotice: '',
      observeResult: null,
      observeLast: null,
      smoothMode: 'team',
      smoothCausalPriors: false,
      smoothUseCalibration: true,
      smoothParticles: '256',
      smoothTrajectories: '256',
      smoothCashCap: '16000',
      smoothSeed: '',
      smoothJson: '',
      smoothLoading: false,
      smoothError: '',
      smoothResult: null,
      smoothSource: 'sample',
      lastSmoothPlayerRequested: false
    };
  }

  function ensure(st) {
    if (!st.foundation || typeof st.foundation !== 'object') st.foundation = defaultState();
    const f = st.foundation;
    const base = defaultState();
    for (const key of Object.keys(base)) {
      if (f[key] === undefined) f[key] = base[key];
    }
    return f;
  }

  function featuresOf(st) {
    const ef = st?.status?.economyFeatures;
    if (ef && typeof ef === 'object' && !Array.isArray(ef)) return ef;
    const list = Array.isArray(st?.status?.hello?.features) ? st.status.hello.features : [];
    const has = feature => list.includes(feature);
    const foundation = has('economy-foundation');
    return {
      foundation,
      forecast: has('economy-forecast'),
      observations: has('economy-observations'),
      adaptive: has('economy-adaptive'),
      smooth: foundation
    };
  }

  function syncFromStatus(st, status) {
    const f = ensure(st);
    if (!status || typeof status !== 'object') return;
    if (status.vision && typeof status.vision === 'object') {
      f.vision = Shape?.shapeVisionStatus ? Shape.shapeVisionStatus(status.vision) : status.vision;
    }
  }

  function applyObservation(st, observation) {
    const f = ensure(st);
    if (!observation || typeof observation !== 'object') return;
    const shaped = Shape?.shapeObservationSummary ? Shape.shapeObservationSummary(observation.summary) : observation.summary || null;
    f.observeLast = {
      sessionId: observation.sessionId || '',
      reports: Array.isArray(observation.reports)
        ? observation.reports.map(report => (Shape?.shapeObserveReport ? Shape.shapeObserveReport(report) : report))
        : [],
      summary: shaped,
      updatesScored: Number(observation.updatesScored) || 0
    };
  }

  function errorText(error) {
    if (!error) return 'Economy foundation request failed.';
    const code = error.code ? `${error.code}: ` : '';
    return `${code}${error.message || String(error)}`;
  }

  function smoothPlayerSample(index, roundIndex, mode) {
    const base = SMOOTH_SAMPLE_PLAYERS[index];
    const player = {
      playerId: base.playerId,
      name: base.name,
      income: base.income,
      incomeSigma: 120,
      spendRatioMean: base.spendRatioMean,
      spendRatioSigma: base.spendRatioSigma,
      spendSigmaFloor: 50
    };
    if (roundIndex === 0) player.preReset = 800;
    if (mode === 'player_factored') {
      if (roundIndex === 0) {
        player.observedPostBuy = 420 - index * 30;
        player.observationSigma = 180;
      } else if (roundIndex === 2) {
        player.observedPostBuy = 980 - index * 40;
        player.observationSigma = 220;
      }
    }
    return player;
  }

  function buildSmoothSamplePayload(f) {
    const mode = SMOOTH_MODE_KEYS[f.smoothMode] ? f.smoothMode : 'team';
    const priors = f.smoothCausalPriors === true;
    const useCalibration = f.smoothUseCalibration !== false;
    const payload = { rounds: [] };
    if (mode === 'team') {
      payload.rounds = SMOOTH_SAMPLE_ROUNDS.map((input, index) => {
        const round = { ...input };
        if (priors && index > 0) {
          round.preBuyPrior = 4200;
          round.preBuyPriorSigma = 900;
          round.postBuyPrior = 2100;
          round.postBuyPriorSigma = 550;
        }
        return round;
      });
      payload.config = { useIntervalCalibration: useCalibration };
      return payload;
    }
    const config = { useIntervalCalibration: useCalibration };
    const particles = Number(f.smoothParticles);
    if (!Number.isInteger(particles) || particles < 16 || particles > 4096) {
      return { error: 'economyFoundation.error_smooth_particles' };
    }
    const trajectories = Number(f.smoothTrajectories);
    if (!Number.isInteger(trajectories) || trajectories < 16 || trajectories > 4096) {
      return { error: 'economyFoundation.error_smooth_trajectories' };
    }
    const cashCap = Number(f.smoothCashCap);
    if (!Number.isFinite(cashCap) || cashCap <= 0 || cashCap > 5000000) {
      return { error: 'economyFoundation.error_smooth_cash_cap' };
    }
    config.playerParticles = particles;
    config.playerTrajectories = trajectories;
    config.playerCashCap = cashCap;
    const seedText = String(f.smoothSeed ?? '').trim();
    if (seedText !== '') {
      const seed = Number(seedText);
      if (!Number.isInteger(seed) || seed < 0 || seed > Number.MAX_SAFE_INTEGER) {
        return { error: 'economyFoundation.error_smooth_seed' };
      }
      config.playerSeed = seed;
    }
    payload.config = config;
    const roundTemplate = [
      { round: 1, teamIncome: 4000, spendRatioMean: 0.5, spendRatioSigma: 0.2, preReset: 4000, observedPostBuy: mode === 'player_particle' ? 2000 : undefined, observationSigma: mode === 'player_particle' ? 400 : undefined },
      { round: 2, teamIncome: 4200, spendRatioMean: 0.55, spendRatioSigma: 0.22 },
      { round: 3, teamIncome: 3800, spendRatioMean: 0.6, spendRatioSigma: 0.25, observedPostBuy: mode === 'player_particle' ? 2500 : undefined, observationSigma: mode === 'player_particle' ? 450 : undefined }
    ];
    payload.rounds = roundTemplate.map((round, roundIndex) => {
      const players = SMOOTH_SAMPLE_PLAYERS.map((_, index) => smoothPlayerSample(index, roundIndex, mode));
      const out = {
        round: round.round,
        teamIncome: players.reduce((sum, player) => sum + player.income, 0),
        spendRatioMean: round.spendRatioMean,
        spendRatioSigma: round.spendRatioSigma,
        players
      };
      if (round.preReset !== undefined) out.preReset = round.preReset;
      if (round.observedPostBuy !== undefined) {
        out.observedPostBuy = round.observedPostBuy;
        out.observationSigma = round.observationSigma;
      }
      if (priors && roundIndex > 0) {
        out.preBuyPrior = 4300;
        out.preBuyPriorSigma = 900;
        out.postBuyPrior = 2100;
        out.postBuyPriorSigma = 550;
        for (const [playerIndex, player] of out.players.entries()) {
          player.preBuyPrior = player.income + 780 + playerIndex * 20;
          player.preBuyPriorSigma = 260;
          player.postBuyPrior = 420 + playerIndex * 15;
          player.postBuyPriorSigma = 160;
        }
      }
      return out;
    });
    return payload;
  }

  function createController(ctx) {
    const { getState, api, paint, onSnapshot } = ctx;
    const toast = typeof ctx.toast === 'function' ? ctx.toast : () => {};
    const callPaint = () => {
      try {
        if (typeof paint === 'function') paint();
      } catch {}
    };
    const running = st => st.status?.phase === 'running' || st.status?.running === true;

    async function refresh({ quiet = true } = {}) {
      const st = getState();
      const f = ensure(st);
      if (!running(st)) return;
      const features = featuresOf(st);
      const apiObj = api || {};
      let changed = false;
      if (features.adaptive && typeof apiObj.economyLiveStrategy === 'function') {
        f.strategyLoading = true;
        if (!quiet) callPaint();
        try {
          const raw = await apiObj.economyLiveStrategy({});
          f.strategy = Shape?.shapeStrategyResult ? Shape.shapeStrategyResult(raw) : raw;
          f.strategyError = '';
          f.strategyLoadedAt = Date.now();
          changed = true;
        } catch (error) {
          f.strategyError = errorText(error);
        } finally {
          f.strategyLoading = false;
        }
      }
      if (typeof apiObj.economyLiveVisionStatus === 'function') {
        f.visionLoading = true;
        try {
          const raw = await apiObj.economyLiveVisionStatus();
          f.vision = Shape?.shapeVisionStatus ? Shape.shapeVisionStatus(raw) : raw;
          f.visionError = '';
          changed = true;
        } catch (error) {
          f.visionError = errorText(error);
        } finally {
          f.visionLoading = false;
        }
      }
      if (changed || !quiet) callPaint();
    }

    function selectedSubjects(f) {
      const subject = f.subject || 'both';
      if (subject === 'ownTeam') return ['ownTeam'];
      if (subject === 'enemyTeam') return ['enemyTeam'];
      if (subject === 'localPlayer') return ['localPlayer'];
      return ['ownTeam', 'enemyTeam'];
    }

    async function estimate() {
      const st = getState();
      const f = ensure(st);
      const features = featuresOf(st);
      if (!features.foundation) {
        f.estimateError = keyStr('economyFoundation.error_feature_foundation');
        callPaint();
        return null;
      }
      if (typeof api?.economyLiveEstimate !== 'function') {
        f.estimateError = keyStr('economyFoundation.error_unavailable');
        callPaint();
        return null;
      }
      const input = { subjects: selectedSubjects(f) };
      if (f.strategyId) input.strategy = f.strategyId;
      f.estimateLoading = true;
      f.estimateError = '';
      callPaint();
      try {
        const raw = await api.economyLiveEstimate(input);
        f.estimateResult = Shape?.shapeEstimateResult ? Shape.shapeEstimateResult(raw) : raw;
        return f.estimateResult;
      } catch (error) {
        f.estimateError = errorText(error);
        return null;
      } finally {
        f.estimateLoading = false;
        callPaint();
      }
    }

    async function forecast() {
      const st = getState();
      const f = ensure(st);
      const features = featuresOf(st);
      if (!features.forecast) {
        f.forecastError = keyStr('economyFoundation.error_feature_forecast');
        callPaint();
        return null;
      }
      if (typeof api?.economyLiveForecast !== 'function') {
        f.forecastError = keyStr('economyFoundation.error_unavailable');
        callPaint();
        return null;
      }
      const horizon = Number(f.horizon);
      if (!Number.isInteger(horizon) || horizon < 1 || horizon > 4) {
        f.forecastError = keyStr('economyFoundation.error_horizon');
        callPaint();
        return null;
      }
      const outcomeModel = f.outcomeModel === 'speculative' ? 'speculative' : 'calibrated';
      const expectedIntervalMode = f.expectedIntervalMode === 'envelope' ? 'envelope' : 'quantile_mixture';
      const options = {
        horizon,
        includeNextBuy: true,
        futureOutcomeModel: outcomeModel,
        expectedIntervalMode,
        useForecastIntervalCalibration: f.useForecastIntervalCalibration !== false
      };
      if (outcomeModel === 'speculative') {
        const winProbability = Number(f.winProbability);
        const objectiveProbability = Number(f.objectiveProbability);
        if (
          !Number.isFinite(winProbability) ||
          winProbability < 0 ||
          winProbability > 1 ||
          !Number.isFinite(objectiveProbability) ||
          objectiveProbability < 0 ||
          objectiveProbability > 1
        ) {
          f.forecastError = keyStr('economyFoundation.error_probability');
          callPaint();
          return null;
        }
        options.defaultWinProbability = winProbability;
        options.defaultObjectiveProbability = objectiveProbability;
      }
      const input = {
        subjects: selectedSubjects(f),
        options
      };
      if (f.strategyId) input.strategy = f.strategyId;
      f.forecastLoading = true;
      f.forecastError = '';
      callPaint();
      try {
        const raw = await api.economyLiveForecast(input);
        f.forecastResult = Shape?.shapeForecastResult ? Shape.shapeForecastResult(raw) : raw;
        return f.forecastResult;
      } catch (error) {
        f.forecastError = errorText(error);
        return null;
      } finally {
        f.forecastLoading = false;
        callPaint();
      }
    }

    async function observePayload(payload, label = '') {
      const st = getState();
      const f = ensure(st);
      const features = featuresOf(st);
      if (!features.observations) {
        f.observeError = keyStr('economyFoundation.error_feature_observations');
        callPaint();
        return null;
      }
      if (typeof api?.economyLiveObserve !== 'function') {
        f.observeError = keyStr('economyFoundation.error_unavailable');
        callPaint();
        return null;
      }
      f.observeLoading = true;
      f.observeError = '';
      f.observeNotice = '';
      callPaint();
      try {
        const raw = await api.economyLiveObserve(payload);
        const shaped = Shape?.shapeObserveResult ? Shape.shapeObserveResult(raw) : raw;
        f.observeResult = shaped;
        f.observeLast = {
          sessionId: shaped?.sessionId || '',
          reports: shaped?.reports || [],
          summary: shaped?.summary || null,
          updatesScored: shaped?.updatesScored ?? 0
        };
        const accepted = (shaped?.reports || []).reduce((sum, report) => sum + (report.accepted || 0), 0);
        const rejected = (shaped?.reports || []).reduce((sum, report) => sum + (report.rejected || 0), 0);
        const duplicates = (shaped?.reports || []).reduce((sum, report) => sum + (report.duplicates || 0), 0);
        f.observeNotice = `${label ? `${label}: ` : ''}${keyStr('economyFoundation.observe_notice_parts', {
          accepted,
          rejected,
          duplicates,
          updates: shaped?.updatesScored ?? 0
        })}`;
        if (
          shaped?.snapshotRaw &&
          shaped.snapshotRaw.localPlayer &&
          shaped.snapshotRaw.match &&
          typeof onSnapshot === 'function'
        ) {
          onSnapshot(shaped.snapshotRaw);
        }
        await refresh({ quiet: true });
        toast(f.observeNotice, 'ok');
        return shaped;
      } catch (error) {
        f.observeError = errorText(error);
        toast(f.observeError, 'error');
        return null;
      } finally {
        f.observeLoading = false;
        callPaint();
      }
    }

    function observeRoundValue(f, st) {
      const raw = f.observeRound === '' || f.observeRound === null || f.observeRound === undefined ? st.shaped?.match?.round ?? 5 : Number(f.observeRound);
      if (!Number.isInteger(raw) || raw < 1 || raw > 10000) {
        f.observeError = keyStr('economyFoundation.error_observe_round');
        callPaint();
        return null;
      }
      return raw;
    }

    function observeSample(kind) {
      const st = getState();
      const f = ensure(st);
      f.observeError = '';
      f.observeNotice = '';
      const round = observeRoundValue(f, st);
      if (round === null) return Promise.resolve(null);
      const localSide = Shape?.normalizeSide ? Shape.normalizeSide(st.shaped?.match?.side) || 'CT' : 'CT';
      const enemySide = localSide === 'CT' ? 'T' : 'CT';
      const localSteamId = st.shaped?.local?.steamid || '76561198000000001';
      observeSeq += 1;
      if (kind === 'vision') {
        const payload = {
          visionBatches: [
            {
              round,
              moment: 'freeze_end',
              batch: {
                seq: Date.now(),
                observedAtMs: Date.now(),
                source: 'local-ocr',
                confidence: 0.82,
                observations: [
                  {
                    killfeedKill: {
                      killer: 'sample_alice',
                      victim: 'sample_bob',
                      weapon: 'ak47',
                      headshot: true,
                      confidence: 0.9
                    }
                  },
                  {
                    scoreboardRow: {
                      steamidOrName: localSteamId,
                      side: localSide,
                      money: 3500,
                      kills: 5,
                      deaths: 2,
                      equipmentValue: 5000,
                      confidence: 0.8
                    }
                  }
                ]
              }
            }
          ]
        };
        return observePayload(payload, keyStr('economyFoundation.observe_sample_vision'));
      }
      const payload = {
        batches: [
          {
            batchId: `ui-scoreboard-${Date.now()}-${observeSeq}`,
            round,
            moment: 'freeze_end',
            observedAtMs: Date.now(),
            source: 'vision',
            channel: 'gsi_scoreboard',
            confidence: 0.9,
            observations: [
              {
                type: 'scoreboardRow',
                moment: 'freeze_end',
                playerId: `sample-enemy-${observeSeq}`,
                name: 'sample_enemy',
                side: enemySide,
                money: 2400,
                equipmentValue: 3200,
                source: 'vision',
                confidence: 0.9
              }
            ]
          }
        ]
      };
      return observePayload(payload, keyStr('economyFoundation.observe_sample_scoreboard'));
    }

    function observePayloadFromJson() {
      const st = getState();
      const f = ensure(st);
      const text = String(f.observeJson || '').trim();
      if (!text) {
        f.observeError = keyStr('economyFoundation.error_observe_json_empty');
        callPaint();
        return Promise.resolve(null);
      }
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        f.observeError = keyStr('economyFoundation.error_observe_json_invalid');
        callPaint();
        return Promise.resolve(null);
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        f.observeError = keyStr('economyFoundation.error_observe_json_object');
        callPaint();
        return Promise.resolve(null);
      }
      return observePayload(parsed, keyStr('economyFoundation.observe_custom_label'));
    }

    async function runSmooth(payload, { source = 'sample', playerRequested = false } = {}) {
      const st = getState();
      const f = ensure(st);
      const features = featuresOf(st);
      if (!features.smooth) {
        f.smoothError = keyStr('economyFoundation.error_feature_smooth');
        callPaint();
        return null;
      }
      if (typeof api?.economyLiveSmooth !== 'function') {
        f.smoothError = keyStr('economyFoundation.error_unavailable');
        callPaint();
        return null;
      }
      f.smoothLoading = true;
      f.smoothError = '';
      f.smoothSource = source;
      f.lastSmoothPlayerRequested = playerRequested;
      callPaint();
      try {
        const raw = await api.economyLiveSmooth(payload);
        f.smoothResult = Shape?.shapeSmoothResult ? Shape.shapeSmoothResult(raw) : raw;
        return f.smoothResult;
      } catch (error) {
        f.smoothError = errorText(error);
        return null;
      } finally {
        f.smoothLoading = false;
        callPaint();
      }
    }

    async function smoothSample() {
      const st = getState();
      const f = ensure(st);
      const features = featuresOf(st);
      if (!features.smooth) {
        f.smoothError = keyStr('economyFoundation.error_feature_smooth');
        callPaint();
        return null;
      }
      const payload = buildSmoothSamplePayload(f);
      if (payload.error) {
        f.smoothError = keyStr(payload.error);
        callPaint();
        return null;
      }
      const playerRequested = (f.smoothMode || 'team') !== 'team';
      return runSmooth(payload, { source: 'sample', playerRequested });
    }

    async function smoothFromJson() {
      const st = getState();
      const f = ensure(st);
      const features = featuresOf(st);
      if (!features.smooth) {
        f.smoothError = keyStr('economyFoundation.error_feature_smooth');
        callPaint();
        return null;
      }
      const text = String(f.smoothJson || '').trim();
      if (!text) {
        f.smoothError = keyStr('economyFoundation.error_smooth_json_empty');
        callPaint();
        return null;
      }
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        f.smoothError = keyStr('economyFoundation.error_smooth_json_invalid');
        callPaint();
        return null;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        f.smoothError = keyStr('economyFoundation.error_smooth_json_object');
        callPaint();
        return null;
      }
      const playerRequested =
        Array.isArray(parsed.rounds) && parsed.rounds.some(round => Array.isArray(round?.players) && round.players.length > 0);
      return runSmooth(parsed, { source: 'custom', playerRequested });
    }

    return {
      refresh,
      estimate,
      forecast,
      observeSample,
      observePayload,
      observePayloadFromJson,
      smoothSample,
      smoothFromJson
    };
  }

  function createUI({ controller, store, paint }) {
    if (!el) return { foundationCard: () => null, adaptiveCard: () => null };

    function fmtMoney(value) {
      if (value === null || value === undefined || !Number.isFinite(Number(value))) return keyStr('economyFoundation.unknown');
      return Shape?.formatMoney ? Shape.formatMoney(Number(value)) : `$${Math.round(Number(value))}`;
    }

    function fmtPercent(value, digits = 0) {
      if (value === null || value === undefined || !Number.isFinite(Number(value))) return keyStr('economyFoundation.unknown');
      const factor = 10 ** digits;
      const rounded = Math.round(Number(value) * 100 * factor) / factor;
      return `${rounded}%`;
    }

    function basisKey(basis) {
      return BASIS_KEYS[Shape?.normalizeBasis ? Shape.normalizeBasis(basis) : basis] || BASIS_KEYS.unknown;
    }

    function basisNode(info) {
      if (!info) return null;
      const basis = Shape?.normalizeBasis ? Shape.normalizeBasis(info.basis) : info.basis || 'unknown';
      return el(
        'span',
        {
          class: `econ-basis basis-${basis}`,
          title: info.basisDescription || ''
        },
        L(basisKey(basis))
      );
    }

    function sourceNode(source) {
      const key = SOURCE_KEYS[source] || SOURCE_KEYS.unknown;
      return el('span', { class: `econ-badge src-${source || 'unknown'}` }, L(key));
    }

    function confidenceNode(confidence) {
      const key = CONFIDENCE_KEYS[confidence] || CONFIDENCE_KEYS.unknown;
      return el('span', { class: `econ-badge conf-${confidence || 'unknown'}` }, L(key));
    }

    function infoBadges(info) {
      if (!info) return null;
      const title = [info.sourceLabel, info.confidenceLabel, info.basisLabel, ...(info.assumptions || [])].filter(Boolean).join(' · ');
      return el(
        'span',
        { class: 'econ-badges', title },
        sourceNode(info.source || 'unknown'),
        confidenceNode(info.confidence || 'unknown'),
        info.basis ? basisNode(info) : null
      );
    }

    function subjectLabelNode(kind, label, side) {
      const key = SUBJECT_KEYS[kind] || SUBJECT_KEYS.unknown;
      if (kind === 'team' || kind === 'player') return el('span', {}, `${L(key)}${side ? ` · ${side}` : ''}${kind === 'player' && label ? ` · ${label}` : ''}`);
      return L(key);
    }

    function metricRow(key, metric) {
      const labelKey = METRIC_KEYS[key];
      const label = labelKey ? L(labelKey) : metric.label || key;
      const pointText = fmtMoney(metric.point);
      const intervalText =
        metric.hasInterval && metric.low !== null && metric.high !== null
          ? keyStr('economyFoundation.interval_range', {
              low: fmtMoney(metric.low),
              high: fmtMoney(metric.high)
            })
          : metric.isExact
            ? keyStr('economyFoundation.interval_exact')
            : keyStr('economyFoundation.interval_unavailable');
      return el(
        'div',
        { class: `econ-foundation-metric${metric.point === null ? ' is-unknown' : ''}` },
        el('div', { class: 'econ-foundation-metric-head' }, el('span', { class: 'econ-kv-label' }, label), el('b', { class: 'econ-kv-value' }, pointText), infoBadges(metric.info)),
        el('div', { class: 'econ-foundation-metric-interval' }, intervalText),
        metric.assumptions?.length
          ? el(
              'div',
              { class: 'hint' },
              ...metric.assumptions.map(assumption =>
                el('div', { class: 'econ-assumption' }, keyStr('economyFoundation.assumption_line', { text: assumption }))
              )
            )
          : null
      );
    }

    function tagRow(tag) {
      const labelKey = TAG_KEYS[tag.key];
      const label = labelKey ? L(labelKey) : tag.label || tag.key;
      const point = tag.point || '';
      return el(
        'div',
        { class: 'econ-foundation-tag' },
        el(
          'div',
          { class: 'econ-foundation-metric-head' },
          el('span', { class: 'econ-kv-label' }, label),
          el('b', { class: 'econ-kv-value' }, point || keyStr('economyFoundation.unknown')),
          infoBadges(tag.info)
        ),
        tag.distribution?.length
          ? el(
              'div',
              { class: 'econ-foundation-distribution' },
              ...tag.distribution.map(item =>
                el(
                  'span',
                  { class: 'econ-foundation-dist-chip' },
                  `${item.label} ${fmtPercent(item.value, 1)}`
                )
              )
            )
          : null
      );
    }

    function metricsBlock(metrics, tags, players) {
      return el(
        'div',
        { class: 'econ-foundation-metrics' },
        ...(metrics || []).map(metric => metricRow(metric.key, metric)),
        ...(tags || []).map(tag => tagRow(tag)),
        players?.length
          ? el(
              'div',
              { class: 'econ-foundation-players' },
              el('h4', {}, L('economyFoundation.players_breakdown')),
              ...players.map(player =>
                el(
                  'div',
                  { class: 'econ-foundation-player' },
                  el(
                    'div',
                    { class: 'econ-suggestion-head' },
                    el('b', {}, player.label),
                    player.side ? el('span', { class: 'econ-round-tag' }, player.side) : null,
                    infoBadges(player.info)
                  ),
                  ...player.metrics.map(metric => metricRow(metric.key, metric))
                )
              )
            )
          : null
      );
    }

    function assumptionsBlock(assumptions, unknowns) {
      if (!assumptions?.length && !unknowns?.length) return null;
      return el(
        'div',
        { class: 'econ-foundation-notes' },
        ...(assumptions || []).map(assumption =>
          el('div', { class: 'econ-assumption' }, keyStr('economyFoundation.assumption_line', { text: assumption }))
        ),
        ...(unknowns || []).map(unknown =>
          el('div', { class: 'econ-unknown-note' }, keyStr('economyFoundation.unknown_line', { text: unknown }))
        )
      );
    }

    function evidenceBlock(evidence, versions, method, intervalCoverage) {
      const metaParts = [];
      if (method) metaParts.push(method);
      if (versions?.estimatorVersion) metaParts.push(versions.estimatorVersion);
      if (versions?.strategyId) metaParts.push(keyStr('economyFoundation.strategy_tag', { id: versions.strategyId }));
      if (versions?.calibrationVersion) metaParts.push(versions.calibrationVersion);
      if (versions?.rulesetVersion) metaParts.push(versions.rulesetVersion);
      if (intervalCoverage !== null && intervalCoverage !== undefined) {
        metaParts.push(keyStr('economyFoundation.nominal_coverage', { coverage: fmtPercent(intervalCoverage, 0) }));
      }
      return el(
        'div',
        { class: 'econ-foundation-evidence' },
        evidence?.sources?.length
          ? el(
              'div',
              { class: 'econ-context-row' },
              ...evidence.sources.map(source => el('span', { class: 'econ-context-chip' }, source))
            )
          : null,
        evidence
          ? el(
              'div',
              { class: 'hint' },
              keyStr('economyFoundation.evidence_line', {
                accepted: evidence.observationsAccepted ?? 0,
                rejected: evidence.observationsRejected ?? 0,
                conflicts: evidence.conflictsRecorded ?? 0,
                rounds: evidence.roundsCommitted ?? 0,
                kills: evidence.killsObserved ?? 0,
                rows: evidence.scoreboardRowsObserved ?? 0
              })
            )
          : null,
        metaParts.length ? el('div', { class: 'hint' }, metaParts.join(' · ')) : null
      );
    }

    function estimateCard(estimate, { latest = false } = {}) {
      const basis = Shape?.normalizeBasis ? Shape.normalizeBasis(estimate.basis) : estimate.basis;
      return el(
        'div',
        { class: `econ-foundation-estimate${latest ? ' is-latest' : ''}` },
        el(
          'div',
          { class: 'econ-suggestion-head' },
          el('b', {}, subjectLabelNode(estimate.subjectKind, estimate.label || estimate.name, estimate.side)),
          estimate.round !== null && estimate.round !== undefined
            ? el('span', { class: 'econ-round-tag' }, `R${estimate.round}${estimate.phase ? ` · ${estimate.phase}` : ''}`)
            : null,
          infoBadges(estimate.info),
          estimate.isSpeculative ? el('span', { class: 'econ-basis basis-speculative' }, L('economyFoundation.speculative_chip')) : null
        ),
        metricsBlock(estimate.metrics, estimate.tags, estimate.players),
        assumptionsBlock(estimate.assumptions, estimate.unknowns),
        evidenceBlock(estimate.evidence, estimate.versions, estimate.method, estimate.intervalNominalCoverage)
      );
    }

    function outcomeClassNode(branch) {
      const key = branch?.outcomeClass ? SIX_CLASS_KEYS[branch.outcomeClass] : null;
      return key ? el('span', { class: 'econ-round-tag' }, L(key)) : null;
    }

    function sixClassBlock(outcome, { compact = false } = {}) {
      if (!outcome) return null;
      const classes = outcome.classes || [];
      if (!classes.length) return null;
      const rows = classes.map(item => {
        const key = SIX_CLASS_KEYS[item.key];
        const label = key ? L(key) : item.label || item.key;
        const value = item.probability === null || item.probability === undefined ? keyStr('economyFoundation.unknown') : fmtPercent(item.probability, 1);
        const observed = outcome.observedClass === item.key;
        if (compact) {
          return el(
            'span',
            { class: `econ-foundation-sixclass-chip${observed ? ' is-observed' : ''}${item.key.includes('planted') ? ' is-planted' : ''}` },
            `${label} ${value}`
          );
        }
        return el(
          'div',
          { class: `econ-foundation-sixclass-row${observed ? ' is-observed' : ''}${item.key.includes('planted') ? ' is-planted' : ''}` },
          el('span', { class: 'econ-kv-label' }, label),
          el('b', { class: 'econ-kv-value' }, value)
        );
      });
      const heading = el(
        'div',
        { class: 'econ-suggestion-head' },
        el('b', {}, L('economyFoundation.six_class_title')),
        outcome.complete
          ? null
          : el('span', { class: 'hint' }, L('economyFoundation.six_class_partial')),
        outcome.isSpeculative ? el('span', { class: 'econ-basis basis-speculative' }, L('economyFoundation.speculative_chip')) : null,
        outcome.isCalibrated ? el('span', { class: 'econ-basis basis-calibrated_prior' }, L('economyFoundation.basis_calibrated_prior')) : null
      );
      if (compact) {
        return el('div', { class: 'econ-foundation-sixclass is-compact' }, heading, el('div', { class: 'econ-foundation-sixclass-chips' }, ...rows));
      }
      return el(
        'div',
        { class: 'econ-foundation-sixclass' },
        heading,
        el('div', { class: 'econ-foundation-sixclass-grid' }, ...rows),
        outcome.observed ? el('div', { class: 'hint' }, L('economyFoundation.six_class_observed_note')) : null
      );
    }

    function calibrationNodes(forecast) {
      const meta = forecast?.calibrationMetadata || {};
      const nodes = [];
      if (forecast?.outcomeModelVersion) {
        nodes.push(
          el(
            'span',
            { class: 'econ-basis basis-calibrated_prior' },
            keyStr('economyFoundation.outcome_model_chip', { version: forecast.outcomeModelVersion })
          )
        );
      }
      const modeKey = meta.intervalMode ? INTERVAL_MODE_KEYS[meta.intervalMode] : null;
      if (modeKey) nodes.push(el('span', { class: 'econ-round-tag' }, L(modeKey)));
      if (meta.forecastIntervalCalibrationVersion) {
        nodes.push(
          el(
            'span',
            { class: 'econ-basis basis-calibrated_prior' },
            keyStr('economyFoundation.interval_calibrated_chip', { version: meta.forecastIntervalCalibrationVersion })
          )
        );
      } else if (forecast?.isPrior && modeKey) {
        nodes.push(el('span', { class: 'econ-round-tag' }, L('economyFoundation.interval_uncalibrated_chip')));
      }
      return nodes.filter(Boolean);
    }

    function forecastModeNode(forecast) {
      if (forecast.isDirect) return el('span', { class: 'econ-basis basis-direct_observation' }, L('economyFoundation.mode_observed_chip'));
      if (forecast.isDeterministic) return el('span', { class: 'econ-basis basis-deterministic_rules' }, L('economyFoundation.mode_deterministic_chip'));
      if (forecast.isSpeculative) return el('span', { class: 'econ-basis basis-speculative' }, L('economyFoundation.speculative_chip'));
      if (forecast.isPrior) return el('span', { class: 'econ-basis basis-calibrated_prior' }, L('economyFoundation.mode_calibrated_chip'));
      return null;
    }

    function stepExpectedSummary(step) {
      const expected = step?.expected;
      if (!expected?.metrics?.length) return null;
      const metric =
        expected.metrics.find(item => item.key === 'nextRoundPreBuyMoney' || item.key === 'nextPreBuyMoney') || expected.metrics[0];
      if (!metric) return null;
      const labelKey = METRIC_KEYS[metric.key];
      const label = labelKey ? keyStr(labelKey) : metric.label || metric.key;
      const interval =
        metric.low !== null && metric.high !== null ? `${fmtMoney(metric.low)} – ${fmtMoney(metric.high)}` : keyStr('economyFoundation.interval_unavailable');
      return keyStr('economyFoundation.step_expected_summary', {
        label,
        point: fmtMoney(metric.point),
        interval
      });
    }

    function branchCard(branch) {
      const scenario = branch.scenario || {};
      const objectiveFlags = [];
      if (scenario.planted === true && !branch.isObjective) objectiveFlags.push(L('economyFoundation.flag_planted'));
      if (scenario.planted === false && !branch.isObjective && (branch.isUnplantedElimination || branch.isElimination)) {
        objectiveFlags.push(L('economyFoundation.flag_no_plant'));
      }
      if (scenario.defused === true) objectiveFlags.push(L('economyFoundation.flag_defused'));
      if (scenario.exploded === true) objectiveFlags.push(L('economyFoundation.flag_exploded'));
      return el(
        'div',
        { class: `econ-foundation-branch${branch.isSpeculative ? ' is-speculative' : ''}${branch.isPlantedElimination ? ' is-planted' : ''}` },
        el(
          'div',
          { class: 'econ-suggestion-head' },
          el('b', {}, scenario.label || keyStr('economyFoundation.scenario_fallback')),
          scenario.winner ? el('span', { class: 'econ-round-tag' }, scenario.winner) : null,
          scenario.probability !== null && scenario.probability !== undefined
            ? el('span', { class: 'econ-round-tag' }, fmtPercent(scenario.probability, 1))
            : el('span', { class: 'hint' }, L('economyFoundation.probability_unknown')),
          outcomeClassNode(branch),
          objectiveFlags.map(flag => el('span', { class: 'econ-round-tag' }, flag)),
          basisNode(scenario.info),
          branch.isObserved ? el('span', { class: 'econ-feed-badge' }, L('economyFoundation.observed_outcome_chip')) : null,
          infoBadges(branch.info)
        ),
        metricsBlock(branch.metrics, branch.tags, branch.players),
        assumptionsBlock(branch.assumptions, branch.unknowns)
      );
    }

    function forecastCard(forecast, { latest = false } = {}) {
      const horizonSteps = forecast.horizonSteps || [];
      return el(
        'div',
        { class: `econ-foundation-forecast${latest ? ' is-latest' : ''}` },
        el(
          'div',
          { class: 'econ-suggestion-head' },
          el('b', {}, subjectLabelNode(forecast.subjectKind, forecast.label || forecast.name, forecast.side)),
          el(
            'span',
            { class: 'econ-round-tag' },
            keyStr('economyFoundation.forecast_range', {
              from: forecast.fromRound ?? '?',
              target: forecast.targetRound ?? '?',
              horizon: forecast.horizon ?? 1
            })
          ),
          forecastModeNode(forecast),
          ...calibrationNodes(forecast),
          infoBadges(forecast.info),
          forecast.isSpeculative ? el('span', { class: 'econ-basis basis-speculative' }, L('economyFoundation.speculative_chip')) : null
        ),
        sixClassBlock(forecast.sixClassOutcome),
        forecast.expected
          ? el(
              'div',
              { class: 'econ-foundation-expected' },
              el('h4', {}, L('economyFoundation.expected_mixture')),
              metricsBlock(forecast.expected.metrics, forecast.expected.tags, forecast.expected.players),
              assumptionsBlock(forecast.expected.assumptions, forecast.expected.unknowns)
            )
          : null,
        horizonSteps.length
          ? el(
              'div',
              { class: 'econ-foundation-horizon' },
              el('h4', {}, L('economyFoundation.horizon_steps')),
              ...horizonSteps.map(step =>
                el(
                  'div',
                  { class: 'econ-foundation-step' },
                  el(
                    'div',
                    { class: 'econ-suggestion-head' },
                    el(
                      'b',
                      {},
                      keyStr('economyFoundation.step_heading', {
                        step: step.step ?? '?',
                        round: step.targetRound ?? '?'
                      })
                    ),
                    el(
                      'span',
                      { class: 'hint' },
                      keyStr('economyFoundation.step_branch_count', { count: step.branches?.length ?? 0 })
                    ),
                    step.expected ? el('span', { class: 'hint' }, L('economyFoundation.expected_mixture')) : null
                  ),
                  stepExpectedSummary(step)
                    ? el('div', { class: 'hint' }, stepExpectedSummary(step))
                    : null,
                  step.sixClassOutcome ? sixClassBlock(step.sixClassOutcome, { compact: true }) : null,
                  step.assumptions?.length
                    ? assumptionsBlock(step.assumptions, step.unknowns)
                    : null
                )
              )
            )
          : null,
        el(
          'div',
          { class: 'econ-foundation-branches' },
          el('h4', {}, L('economyFoundation.scenario_branches')),
          ...(forecast.branches || []).map(branchCard)
        ),
        assumptionsBlock(forecast.assumptions, forecast.unknowns),
        evidenceBlock(forecast.evidence, forecast.versions, forecast.method, forecast.intervalNominalCoverage)
      );
    }

    function foundationCard(st) {
      const f = ensure(st);
      const shaped = st.shaped;
      const features = featuresOf(st);
      const filter = f.subject || 'both';
      const matchesFilter = estimate =>
        filter === 'both' ? true : (estimate.subjectKind || '').toLowerCase() === filter.toLowerCase() || estimate.side === filter;
      const snapshotEstimates = (shaped?.economyEstimates || []).filter(matchesFilter);
      const snapshotForecasts = (shaped?.economyForecasts || []).filter(matchesFilter);
      const estimateResult = f.estimateResult;
      const forecastResult = f.forecastResult;
      const estimateChoices = [
        ['both', 'economyFoundation.subject_both'],
        ['ownTeam', 'economyFoundation.subject_own_team'],
        ['enemyTeam', 'economyFoundation.subject_enemy_team'],
        ['localPlayer', 'economyFoundation.subject_local_player']
      ];
      const strategyOptions = [
        el('option', { value: '', selected: !f.strategyId ? true : undefined }, L('economyFoundation.strategy_adaptive_default')),
        ...(f.strategy?.estimators || []).map(item =>
          el('option', { value: item.id, selected: f.strategyId === item.id ? true : undefined }, item.id)
        )
      ];
      const horizonOptions = [1, 2, 3, 4].map(value =>
        el(
          'option',
          { value: String(value), selected: Number(f.horizon) === value ? true : undefined },
          keyStr(value === 1 ? 'economyFoundation.horizon_option_one' : 'economyFoundation.horizon_option_many', { n: value })
        )
      );
      return el(
        'section',
        { class: 'card econ-card econ-foundation-card' },
        el(
          'div',
          { class: 'econ-card-head' },
          el('h3', {}, L('economyFoundation.title')),
          !features.foundation
            ? el('span', { class: 'pill warn' }, L('economyFoundation.feature_missing_pill'))
            : el('span', { class: 'pill ok' }, L('economyFoundation.feature_ready_pill')),
          el('span', { class: 'spacer' }),
          el(
            'button',
            {
              class: 'btn sm',
              type: 'button',
              disabled: f.strategyLoading || !features.adaptive,
              onclick: () => controller.refresh({ quiet: false })
            },
            f.strategyLoading ? el('span', { class: 'spinner' }) : null,
            L('economyFoundation.refresh_strategy')
          )
        ),
        el('div', { class: 'desc' }, L('economyFoundation.description')),
        el(
          'div',
          { class: 'info-box econ-foundation-basis-note' },
          L('economyFoundation.basis_explainer')
        ),
        !features.foundation
          ? el('div', { class: 'warn-box' }, L('economyFoundation.feature_missing_note'))
          : null,
        el(
          'div',
          { class: 'econ-foundation-controls' },
          el(
            'label',
            { class: 'econ-field' },
            el('span', {}, L('economyFoundation.subject_label')),
            el(
              'select',
              {
                'aria-label': keyStr('economyFoundation.subject_label'),
                onchange: event => {
                  const current = store();
                  ensure(current).subject = event.target.value;
                  if (typeof paint === 'function') paint();
                }
              },
              ...estimateChoices.map(([value, key]) =>
                el('option', { value, selected: filter === value ? true : undefined }, L(key))
              )
            )
          ),
          el(
            'label',
            { class: 'econ-field' },
            el('span', {}, L('economyFoundation.strategy_label')),
            el(
              'select',
              {
                'aria-label': keyStr('economyFoundation.strategy_label'),
                onchange: event => {
                  const current = store();
                  ensure(current).strategyId = event.target.value;
                  if (typeof paint === 'function') paint();
                }
              },
              ...strategyOptions
            )
          ),
          el(
            'button',
            {
              class: 'btn primary',
              type: 'button',
              disabled: f.estimateLoading || !features.foundation,
              onclick: () => controller.estimate()
            },
            f.estimateLoading ? el('span', { class: 'spinner' }) : null,
            L('economyFoundation.estimate_now')
          )
        ),
        f.estimateError ? el('div', { class: 'err-box' }, f.estimateError) : null,
        el('h4', {}, L('economyFoundation.snapshot_estimates')),
        snapshotEstimates.length
          ? el('div', { class: 'econ-foundation-list' }, ...snapshotEstimates.map(estimate => estimateCard(estimate)))
          : el('div', { class: 'econ-empty' }, L('economyFoundation.no_snapshot_estimates')),
        estimateResult
          ? el(
              'div',
              { class: 'econ-foundation-requested' },
              el('h4', {}, L('economyFoundation.requested_estimate')),
              estimateResult.assumptions?.length ? assumptionsBlock(estimateResult.assumptions, estimateResult.unknowns) : null,
              estimateResult.estimates?.length
                ? el('div', { class: 'econ-foundation-list' }, ...estimateResult.estimates.map(estimate => estimateCard(estimate, { latest: true })))
                : el('div', { class: 'econ-empty' }, L('economyFoundation.no_estimate_rows')),
              evidenceBlock(estimateResult.evidence, estimateResult.versions, '', null)
            )
          : null,
        el('h4', {}, L('economyFoundation.forecast_title')),
        el('div', { class: 'desc' }, L('economyFoundation.forecast_explainer')),
        el(
          'div',
          { class: 'econ-foundation-controls' },
          el(
            'label',
            { class: 'econ-field' },
            el('span', {}, L('economyFoundation.forecast_model_label')),
            el(
              'select',
              {
                'aria-label': keyStr('economyFoundation.forecast_model_label'),
                onchange: event => {
                  const current = store();
                  ensure(current).outcomeModel = event.target.value === 'speculative' ? 'speculative' : 'calibrated';
                  if (typeof paint === 'function') paint();
                }
              },
              el(
                'option',
                { value: 'calibrated', selected: (f.outcomeModel || 'calibrated') === 'calibrated' ? true : undefined },
                L('economyFoundation.forecast_model_calibrated')
              ),
              el(
                'option',
                { value: 'speculative', selected: f.outcomeModel === 'speculative' ? true : undefined },
                L('economyFoundation.forecast_model_speculative')
              )
            )
          ),
          el(
            'label',
            { class: 'econ-field' },
            el('span', {}, L('economyFoundation.interval_mode_label')),
            el(
              'select',
              {
                'aria-label': keyStr('economyFoundation.interval_mode_label'),
                onchange: event => {
                  const current = store();
                  ensure(current).expectedIntervalMode = event.target.value === 'envelope' ? 'envelope' : 'quantile_mixture';
                  if (typeof paint === 'function') paint();
                }
              },
              el(
                'option',
                { value: 'quantile_mixture', selected: (f.expectedIntervalMode || 'quantile_mixture') !== 'envelope' ? true : undefined },
                L('economyFoundation.interval_mode_quantile_mixture')
              ),
              el(
                'option',
                { value: 'envelope', selected: f.expectedIntervalMode === 'envelope' ? true : undefined },
                L('economyFoundation.interval_mode_envelope')
              )
            )
          ),
          el(
            'label',
            { class: 'econ-field' },
            el('span', {}, L('economyFoundation.horizon_label')),
            el(
              'select',
              {
                'aria-label': keyStr('economyFoundation.horizon_label'),
                onchange: event => {
                  const current = store();
                  const value = Number(event.target.value);
                  ensure(current).horizon = Number.isFinite(value) ? value : 1;
                  if (typeof paint === 'function') paint();
                }
              },
              ...horizonOptions
            )
          ),
          (f.outcomeModel || 'calibrated') === 'speculative'
            ? el(
                'label',
                { class: 'econ-field' },
                el('span', {}, L('economyFoundation.win_probability_label')),
                el('input', {
                  type: 'number',
                  min: '0',
                  max: '1',
                  step: '0.05',
                  value: String(f.winProbability ?? 0.5),
                  disabled: !!f.forecastLoading,
                  oninput: event => {
                    const current = store();
                    ensure(current).winProbability = event.target.value;
                  }
                })
              )
            : null,
          (f.outcomeModel || 'calibrated') === 'speculative'
            ? el(
                'label',
                { class: 'econ-field' },
                el('span', {}, L('economyFoundation.objective_probability_label')),
                el('input', {
                  type: 'number',
                  min: '0',
                  max: '1',
                  step: '0.05',
                  value: String(f.objectiveProbability ?? 0.3),
                  disabled: !!f.forecastLoading,
                  oninput: event => {
                    const current = store();
                    ensure(current).objectiveProbability = event.target.value;
                  }
                })
              )
            : null,
          el(
            'label',
            { class: 'econ-field econ-foundation-check' },
            el('input', {
              type: 'checkbox',
              checked: f.useForecastIntervalCalibration !== false ? true : undefined,
              disabled: !!f.forecastLoading || f.expectedIntervalMode === 'envelope',
              onchange: event => {
                const current = store();
                ensure(current).useForecastIntervalCalibration = event.target.checked;
                if (typeof paint === 'function') paint();
              }
            }),
            el('span', {}, L('economyFoundation.forecast_interval_calibration_label'))
          ),
          el(
            'button',
            {
              class: 'btn primary',
              type: 'button',
              disabled: f.forecastLoading || !features.forecast,
              onclick: () => controller.forecast()
            },
            f.forecastLoading ? el('span', { class: 'spinner' }) : null,
            L('economyFoundation.forecast_now')
          )
        ),
        el(
          'div',
          { class: 'hint' },
          (f.outcomeModel || 'calibrated') === 'speculative'
            ? L('economyFoundation.horizon_note')
            : L('economyFoundation.forecast_calibrated_hint')
        ),
        f.forecastError ? el('div', { class: 'err-box' }, f.forecastError) : null,
        forecastResult?.forecasts?.length
          ? el(
              'div',
              { class: 'econ-foundation-requested' },
              el('h4', {}, L('economyFoundation.requested_forecast')),
              forecastResult.assumptions?.length ? assumptionsBlock(forecastResult.assumptions, forecastResult.unknowns) : null,
              el('div', { class: 'econ-foundation-list' }, ...forecastResult.forecasts.map(forecast => forecastCard(forecast, { latest: true }))),
              evidenceBlock(forecastResult.evidence, forecastResult.versions, '', null)
            )
          : null,
        snapshotForecasts.length
          ? el(
              'div',
              {},
              el('h4', {}, L('economyFoundation.snapshot_forecasts')),
              el('div', { class: 'econ-foundation-list' }, ...snapshotForecasts.map(forecast => forecastCard(forecast)))
            )
          : el('div', { class: 'econ-empty' }, L('economyFoundation.no_snapshot_forecasts')),
        el('h4', {}, L('economyFoundation.smooth_title')),
        el('div', { class: 'warn-box' }, L('economyFoundation.smooth_non_causal_warning')),
        el('div', { class: 'info-box econ-foundation-smooth-note' }, L('economyFoundation.smooth_tradeoff_note')),
        el(
          'div',
          { class: 'econ-foundation-controls' },
          el(
            'label',
            { class: 'econ-field' },
            el('span', {}, L('economyFoundation.smooth_mode_label')),
            el(
              'select',
              {
                'aria-label': keyStr('economyFoundation.smooth_mode_label'),
                onchange: event => {
                  const current = store();
                  ensure(current).smoothMode = SMOOTH_MODE_KEYS[event.target.value] ? event.target.value : 'team';
                  if (typeof paint === 'function') paint();
                }
              },
              ...Object.entries(SMOOTH_MODE_KEYS).map(([value, key]) =>
                el('option', { value, selected: (f.smoothMode || 'team') === value ? true : undefined }, L(key))
              )
            )
          ),
          el(
            'label',
            { class: 'econ-field econ-foundation-check' },
            el('input', {
              type: 'checkbox',
              checked: f.smoothCausalPriors === true ? true : undefined,
              disabled: !!f.smoothLoading,
              onchange: event => {
                const current = store();
                ensure(current).smoothCausalPriors = event.target.checked;
                if (typeof paint === 'function') paint();
              }
            }),
            el('span', {}, L('economyFoundation.smooth_causal_priors_label'))
          ),
          el(
            'label',
            { class: 'econ-field econ-foundation-check' },
            el('input', {
              type: 'checkbox',
              checked: f.smoothUseCalibration !== false ? true : undefined,
              disabled: !!f.smoothLoading,
              onchange: event => {
                const current = store();
                ensure(current).smoothUseCalibration = event.target.checked;
                if (typeof paint === 'function') paint();
              }
            }),
            el('span', {}, L('economyFoundation.smooth_interval_calibration_label'))
          )
        ),
        (f.smoothMode || 'team') !== 'team'
          ? el(
              'div',
              { class: 'econ-foundation-controls' },
              el(
                'label',
                { class: 'econ-field' },
                el('span', {}, L('economyFoundation.smooth_particles_label')),
                el('input', {
                  type: 'number',
                  min: '16',
                  max: '4096',
                  step: '1',
                  value: String(f.smoothParticles ?? '256'),
                  disabled: !!f.smoothLoading,
                  oninput: event => {
                    const current = store();
                    ensure(current).smoothParticles = event.target.value;
                  }
                })
              ),
              el(
                'label',
                { class: 'econ-field' },
                el('span', {}, L('economyFoundation.smooth_trajectories_label')),
                el('input', {
                  type: 'number',
                  min: '16',
                  max: '4096',
                  step: '1',
                  value: String(f.smoothTrajectories ?? '256'),
                  disabled: !!f.smoothLoading,
                  oninput: event => {
                    const current = store();
                    ensure(current).smoothTrajectories = event.target.value;
                  }
                })
              ),
              el(
                'label',
                { class: 'econ-field' },
                el('span', {}, L('economyFoundation.smooth_cash_cap_label')),
                el('input', {
                  type: 'number',
                  min: '1',
                  max: '5000000',
                  step: '100',
                  value: String(f.smoothCashCap ?? '16000'),
                  disabled: !!f.smoothLoading,
                  oninput: event => {
                    const current = store();
                    ensure(current).smoothCashCap = event.target.value;
                  }
                })
              ),
              el(
                'label',
                { class: 'econ-field' },
                el('span', {}, L('economyFoundation.smooth_seed_label')),
                el('input', {
                  type: 'number',
                  min: '0',
                  step: '1',
                  placeholder: keyStr('economyFoundation.smooth_seed_placeholder'),
                  value: String(f.smoothSeed ?? ''),
                  disabled: !!f.smoothLoading,
                  oninput: event => {
                    const current = store();
                    ensure(current).smoothSeed = event.target.value;
                  }
                })
              )
            )
          : null,
        el(
          'div',
          { class: 'econ-card-actions' },
          el(
            'button',
            {
              class: 'btn',
              type: 'button',
              disabled: f.smoothLoading || !features.smooth,
              onclick: () => controller.smoothSample()
            },
            f.smoothLoading ? el('span', { class: 'spinner' }) : null,
            L('economyFoundation.smooth_sample_button')
          )
        ),
        el(
          'label',
          { class: 'econ-field econ-foundation-json-field' },
          el('span', {}, L('economyFoundation.smooth_json_label')),
          el('textarea', {
            rows: '3',
            placeholder: keyStr('economyFoundation.smooth_json_placeholder'),
            'aria-label': keyStr('economyFoundation.smooth_json_label'),
            disabled: !!f.smoothLoading,
            oninput: event => {
              const current = store();
              ensure(current).smoothJson = event.target.value;
            }
          }, f.smoothJson || '')
        ),
        el(
          'div',
          { class: 'econ-card-actions' },
          el(
            'button',
            {
              class: 'btn',
              type: 'button',
              disabled: f.smoothLoading || !features.smooth,
              onclick: () => controller.smoothFromJson()
            },
            f.smoothLoading ? el('span', { class: 'spinner' }) : null,
            L('economyFoundation.smooth_send_json')
          )
        ),
        el('div', { class: 'hint' }, L('economyFoundation.smooth_limits_note')),
        f.smoothError ? el('div', { class: 'err-box' }, f.smoothError) : null,
        f.smoothResult
          ? el(
              'div',
              { class: 'econ-foundation-smooth' },
              el(
                'div',
                { class: 'econ-suggestion-head' },
                el('b', {}, L('economyFoundation.smooth_result_title')),
                el('span', { class: 'econ-basis basis-speculative' }, L('economyFoundation.smooth_non_causal_chip')),
                el(
                  'span',
                  { class: 'econ-round-tag' },
                  f.smoothResult.playerMode ? L('economyFoundation.smooth_mode_chip_player') : L('economyFoundation.smooth_mode_chip_team')
                ),
                f.smoothResult.exactPlayerCaps
                  ? el('span', { class: 'econ-round-tag' }, L('economyFoundation.smooth_exact_caps_chip'))
                  : null,
                f.smoothResult.intervalCalibrationVersion
                  ? el(
                      'span',
                      { class: 'econ-basis basis-calibrated_prior' },
                      keyStr('economyFoundation.smooth_calibration_chip', { version: f.smoothResult.intervalCalibrationVersion })
                    )
                  : null,
                el('span', { class: 'hint' }, `${f.smoothResult.method || ''}${f.smoothResult.version ? ` · ${f.smoothResult.version}` : ''}`),
                el('span', { class: 'hint' }, L(f.smoothSource === 'custom' ? 'economyFoundation.smooth_custom_label' : 'economyFoundation.smooth_sample_label'))
              ),
              f.lastSmoothPlayerRequested && !f.smoothResult.playerMode
                ? el('div', { class: 'warn-box' }, L('economyFoundation.smooth_player_fallback_note'))
                : null,
              ...(f.smoothResult.rounds || []).map(round =>
                el(
                  'div',
                  { class: 'econ-foundation-smooth-round' },
                  el(
                    'div',
                    { class: 'econ-suggestion-head' },
                    el('b', {}, keyStr('economyFoundation.smooth_round_label', { round: round.round ?? '?' })),
                    round.evidenceClass && EVIDENCE_CLASS_KEYS[round.evidenceClass]
                      ? el('span', { class: 'econ-round-tag' }, L(EVIDENCE_CLASS_KEYS[round.evidenceClass]))
                      : null,
                    round.statePrior ? el('span', { class: 'econ-round-tag' }, L('economyFoundation.smooth_state_prior_chip')) : null,
                    round.hasObservation ? el('span', { class: 'econ-round-tag' }, L('economyFoundation.smooth_has_observation')) : null,
                    round.exactPlayerCaps ? el('span', { class: 'econ-round-tag' }, L('economyFoundation.smooth_exact_caps_chip')) : null
                  ),
                  el('h4', {}, L('economyFoundation.smooth_team_channel')),
                  el(
                    'div',
                    { class: 'econ-kv-grid' },
                    ...['preBuyMoney', 'postBuyMoney', 'spent', 'endCash'].map(field => {
                      const band = round[field];
                      const labelKey =
                        field === 'preBuyMoney'
                          ? 'economyFoundation.metric_pre_buy_money'
                          : field === 'postBuyMoney'
                            ? 'economyFoundation.metric_post_buy_money'
                            : field === 'spent'
                              ? 'economyFoundation.metric_spent'
                              : 'economyFoundation.metric_round_end_cash';
                      return el(
                        'div',
                        { class: 'econ-kv-row' },
                        el('span', { class: 'econ-kv-label' }, L(labelKey)),
                        el(
                          'span',
                          { class: 'econ-kv-value' },
                          `${fmtMoney(band.point)} (${fmtMoney(band.low)} – ${fmtMoney(band.high)})`
                        )
                      );
                    })
                  ),
                  round.players?.length
                    ? el(
                        'div',
                        { class: 'econ-foundation-smooth-players' },
                        el('h4', {}, L('economyFoundation.smooth_player_channel')),
                        el(
                          'div',
                          { class: 'econ-foundation-smooth-player-grid' },
                          ...round.players.map(player =>
                            el(
                              'div',
                              { class: 'econ-foundation-smooth-player' },
                              el(
                                'div',
                                { class: 'econ-suggestion-head' },
                                el('b', {}, player.label),
                                player.hasObservation
                                  ? el('span', { class: 'econ-round-tag' }, L('economyFoundation.smooth_player_observation_chip'))
                                  : null,
                                el('span', { class: 'hint' }, keyStr('economyFoundation.smooth_player_income', { amount: fmtMoney(player.income) }))
                              ),
                              ...['preBuyMoney', 'postBuyMoney', 'spent', 'endCash'].map(field => {
                                const band = player[field];
                                const labelKey =
                                  field === 'preBuyMoney'
                                    ? 'economyFoundation.metric_pre_buy_money'
                                    : field === 'postBuyMoney'
                                      ? 'economyFoundation.metric_post_buy_money'
                                      : field === 'spent'
                                        ? 'economyFoundation.metric_spent'
                                        : 'economyFoundation.metric_round_end_cash';
                                return el(
                                  'div',
                                  { class: 'econ-kv-row' },
                                  el('span', { class: 'econ-kv-label econ-foundation-smooth-player-label' }, L(labelKey)),
                                  el(
                                    'span',
                                    { class: 'econ-kv-value' },
                                    `${fmtMoney(band.point)} (${fmtMoney(band.low)} – ${fmtMoney(band.high)})`
                                  )
                                );
                              })
                            )
                          )
                        )
                      )
                    : null,
                  round.assumptions?.length ? assumptionsBlock(round.assumptions, []) : null
                )
              )
            )
          : null
      );
    }

    function armSummaryRows(adaptive) {
      return (adaptive?.global || []).map(arm =>
        el(
          'div',
          { class: 'econ-kv-row' },
          el('span', { class: 'econ-kv-label' }, arm.arm),
          el(
            'span',
            { class: 'econ-kv-value' },
            keyStr('economyFoundation.arm_stats', {
              count: Math.round(arm.count * 10) / 10,
              reward: fmtPercent(arm.meanReward, 1)
            })
          )
        )
      );
    }

    function overlayView(overlay) {
      if (!overlay) {
        return el('div', { class: 'hint' }, L('economyFoundation.overlay_inactive'));
      }
      return el(
        'div',
        { class: 'econ-foundation-overlay' },
        el(
          'div',
          { class: 'econ-suggestion-head' },
          el('b', {}, L('economyFoundation.overlay_title')),
          el('span', { class: 'econ-round-tag' }, overlay.version || keyStr('economyFoundation.unknown')),
          el('span', { class: 'hint' }, keyStr('economyFoundation.overlay_observations', { count: overlay.observations ?? 0 }))
        ),
        ...(overlay.buckets || []).map(bucket =>
          el(
            'div',
            { class: 'econ-kv-row' },
            el('span', { class: 'econ-kv-label' }, bucket.key),
            el(
              'span',
              { class: 'econ-kv-value' },
              keyStr('economyFoundation.overlay_bucket_stats', {
                observations: Math.round((bucket.observations || 0) * 10) / 10,
                spend: fmtPercent(bucket.meanSpendRatio, 1),
                equip: fmtPercent(bucket.meanEquipRatio, 1)
              })
            )
          )
        ),
        el('div', { class: 'hint' }, L('economyFoundation.overlay_limitations'))
      );
    }

    function adaptiveCard(st) {
      const f = ensure(st);
      const shaped = st.shaped;
      const features = featuresOf(st);
      const strategy = f.strategy;
      const observation = f.observeLast?.summary || shaped?.economyObservations || strategy?.observationSummary || null;
      const adaptive = shaped?.economyAdaptive || strategy?.adaptivePolicy || null;
      const overlay = shaped?.behaviorOverlay || strategy?.behaviorOverlay || null;
      const evidence = observation?.evidence || null;
      const vision = f.vision || null;
      return el(
        'section',
        { class: 'card econ-card econ-adaptive-card' },
        el(
          'div',
          { class: 'econ-card-head' },
          el('h3', {}, L('economyFoundation.adaptive_title')),
          !features.foundation
            ? el('span', { class: 'pill warn' }, L('economyFoundation.feature_missing_pill'))
            : null,
          el('span', { class: 'spacer' }),
          el(
            'button',
            {
              class: 'btn sm',
              type: 'button',
              disabled: f.strategyLoading || !features.adaptive,
              onclick: () => controller.refresh({ quiet: false })
            },
            f.strategyLoading ? el('span', { class: 'spinner' }) : null,
            L('economyFoundation.refresh_strategy')
          )
        ),
        el('div', { class: 'desc' }, L('economyFoundation.adaptive_description')),
        f.strategyError ? el('div', { class: 'err-box' }, f.strategyError) : null,
        !features.adaptive
          ? el('div', { class: 'warn-box' }, L('economyFoundation.adaptive_feature_missing'))
          : null,
        strategy
          ? el(
              'div',
              { class: 'econ-foundation-strategy' },
              el(
                'div',
                { class: 'econ-kv-grid' },
                el('div', { class: 'econ-kv-row' }, el('span', { class: 'econ-kv-label' }, L('economyFoundation.default_estimator')), el('span', { class: 'econ-kv-value' }, strategy.defaultEstimator || '—')),
                el('div', { class: 'econ-kv-row' }, el('span', { class: 'econ-kv-label' }, L('economyFoundation.default_forecaster')), el('span', { class: 'econ-kv-value' }, strategy.defaultForecaster || '—'))
              ),
              strategy.estimators?.length
                ? el(
                    'div',
                    { class: 'econ-foundation-descriptors' },
                    el('h4', {}, L('economyFoundation.estimators_title')),
                    ...strategy.estimators.map(item =>
                      el(
                        'div',
                        { class: 'econ-foundation-descriptor' },
                        el('b', {}, item.id),
                        basisNode(item.info),
                        el('span', { class: 'hint' }, item.description),
                        el('span', { class: 'hint' }, [item.versions?.estimatorVersion, item.versions?.calibrationVersion, item.versions?.rulesetVersion].filter(Boolean).join(' · '))
                      )
                    )
                  )
                : null,
              strategy.forecasters?.length
                ? el(
                    'div',
                    { class: 'econ-foundation-descriptors' },
                    el('h4', {}, L('economyFoundation.forecasters_title')),
                    ...strategy.forecasters.map(item =>
                      el(
                        'div',
                        { class: 'econ-foundation-descriptor' },
                        el('b', {}, item.id),
                        basisNode(item.info),
                        el('span', { class: 'hint' }, item.description),
                        el('span', { class: 'hint' }, [item.versions?.estimatorVersion, item.versions?.calibrationVersion, item.versions?.rulesetVersion].filter(Boolean).join(' · '))
                      )
                    )
                  )
                : null,
              strategy.selectedArms?.length
                ? el(
                    'div',
                    { class: 'econ-context-row' },
                    ...strategy.selectedArms.map(arm =>
                      el('span', { class: 'econ-context-chip' }, `${arm.context} → ${arm.arm}`)
                    )
                  )
                : null
            )
          : null,
        el('h4', {}, L('economyFoundation.adaptive_policy_title')),
        adaptive
          ? el(
              'div',
              { class: 'econ-foundation-adaptive' },
              el(
                'div',
                { class: 'econ-kv-grid' },
                el('div', { class: 'econ-kv-row' }, el('span', { class: 'econ-kv-label' }, L('economyFoundation.policy_version')), el('span', { class: 'econ-kv-value' }, adaptive.version || '—')),
                el('div', { class: 'econ-kv-row' }, el('span', { class: 'econ-kv-label' }, L('economyFoundation.policy_updates')), el('span', { class: 'econ-kv-value' }, String(adaptive.updates ?? 0))),
                el('div', { class: 'econ-kv-row' }, el('span', { class: 'econ-kv-label' }, L('economyFoundation.policy_contexts')), el('span', { class: 'econ-kv-value' }, String(adaptive.contextCount ?? 0))),
                el('div', { class: 'econ-kv-row' }, el('span', { class: 'econ-kv-label' }, L('economyFoundation.policy_arms')), el('span', { class: 'econ-kv-value' }, (adaptive.arms || []).join(', ') || '—'))
              ),
              ...armSummaryRows(adaptive),
              el('div', { class: 'hint' }, L('economyFoundation.adaptive_limitations'))
            )
          : el('div', { class: 'econ-empty' }, L('economyFoundation.no_adaptive_policy')),
        el('h4', {}, L('economyFoundation.overlay_title')),
        overlayView(overlay),
        el('h4', {}, L('economyFoundation.observations_title')),
        observation
          ? el(
              'div',
              { class: 'econ-foundation-observations' },
              el(
                'div',
                { class: 'econ-kv-grid' },
                el('div', { class: 'econ-kv-row' }, el('span', { class: 'econ-kv-label' }, L('economyFoundation.obs_rounds')), el('span', { class: 'econ-kv-value' }, String(observation.rounds ?? 0))),
                el('div', { class: 'econ-kv-row' }, el('span', { class: 'econ-kv-label' }, L('economyFoundation.obs_batches')), el('span', { class: 'econ-kv-value' }, String(observation.batches ?? 0))),
                el('div', { class: 'econ-kv-row' }, el('span', { class: 'econ-kv-label' }, L('economyFoundation.obs_conflicts')), el('span', { class: 'econ-kv-value' }, String(observation.conflicts ?? 0))),
                el('div', { class: 'econ-kv-row' }, el('span', { class: 'econ-kv-label' }, L('economyFoundation.obs_rejections')), el('span', { class: 'econ-kv-value' }, String(observation.rejections ?? 0))),
                el('div', { class: 'econ-kv-row' }, el('span', { class: 'econ-kv-label' }, L('economyFoundation.obs_revision')), el('span', { class: 'econ-kv-value' }, String(observation.revision ?? 0))),
                observation.latestRound !== null && observation.latestRound !== undefined
                  ? el('div', { class: 'econ-kv-row' }, el('span', { class: 'econ-kv-label' }, L('economyFoundation.obs_latest_round')), el('span', { class: 'econ-kv-value' }, String(observation.latestRound)))
                  : null
              ),
              evidence
                ? el(
                    'div',
                    { class: 'hint' },
                    keyStr('economyFoundation.obs_evidence_line', {
                      sources: evidence.sources?.join(', ') || '—',
                      ingested: evidence.observationsIngested ?? 0,
                      accepted: evidence.observationsAccepted ?? 0,
                      rejected: evidence.observationsRejected ?? 0,
                      duplicates: evidence.duplicatesRejected ?? 0,
                      conflicts: evidence.conflictsRecorded ?? 0
                    })
                  )
                : null
            )
          : el('div', { class: 'econ-empty' }, L('economyFoundation.no_observations')),
        f.observeLast?.reports?.length
          ? el(
              'div',
              { class: 'econ-foundation-observe-last' },
              el('h4', {}, L('economyFoundation.last_observation_event')),
              ...f.observeLast.reports.map(report =>
                el(
                  'div',
                  { class: 'hint' },
                  `${report.batchId} · R${report.round ?? '?'} · ${keyStr('economyFoundation.report_line', {
                    accepted: report.accepted ?? 0,
                    rejected: report.rejected ?? 0,
                    duplicates: report.duplicates ?? 0,
                    conflicts: report.conflicts ?? 0
                  })}`
                )
              ),
              f.observeLast.updatesScored
                ? el('div', { class: 'hint' }, keyStr('economyFoundation.updates_scored_line', { count: f.observeLast.updatesScored }))
                : null
            )
          : null,
        el('h4', {}, L('economyFoundation.vision_title')),
        el(
          'div',
          { class: 'econ-foundation-vision' },
          el(
            'div',
            { class: 'econ-kv-grid' },
            el(
              'div',
              { class: 'econ-kv-row' },
              el('span', { class: 'econ-kv-label' }, L('economyFoundation.vision_available')),
              el('span', { class: 'econ-kv-value' }, vision ? (vision.available ? L('economyFoundation.vision_available_yes') : L('economyFoundation.vision_available_no')) : keyStr('economyFoundation.unknown'))
            ),
            el('div', { class: 'econ-kv-row' }, el('span', { class: 'econ-kv-label' }, L('economyFoundation.vision_provider')), el('span', { class: 'econ-kv-value' }, vision?.provider || '—')),
            el(
              'div',
              { class: 'econ-kv-row' },
              el('span', { class: 'econ-kv-label' }, L('economyFoundation.vision_capabilities')),
              el('span', { class: 'econ-kv-value' }, vision?.capabilities?.length ? vision.capabilities.join(', ') : '—')
            )
          ),
          el('div', { class: 'hint' }, L('economyFoundation.vision_note')),
          f.visionError ? el('div', { class: 'warn-box' }, f.visionError) : null,
          el(
            'div',
            { class: 'econ-foundation-controls' },
            el(
              'button',
              {
                class: 'btn sm',
                type: 'button',
                'data-econ-event': 'vision-dependencies',
                onclick: () => globalThis.DependencyPreflight?.open?.('ocr')
              },
              L('dependencies.preflight_open_button')
            )
          )
        ),
        el('h4', {}, L('economyFoundation.ingest_title')),
        el('div', { class: 'desc' }, L('economyFoundation.ingest_description')),
        el(
          'div',
          { class: 'econ-foundation-controls' },
          el(
            'label',
            { class: 'econ-field' },
            el('span', {}, L('economyFoundation.observe_round_label')),
            el('input', {
              type: 'number',
              min: '1',
              max: '10000',
              step: '1',
              value: f.observeRound !== '' && f.observeRound !== null && f.observeRound !== undefined ? String(f.observeRound) : String(st.shaped?.match?.round ?? 5),
              disabled: !!f.observeLoading,
              oninput: event => {
                const current = store();
                ensure(current).observeRound = event.target.value;
              }
            })
          ),
          el(
            'button',
            {
              class: 'btn',
              type: 'button',
              disabled: f.observeLoading || !features.observations,
              onclick: () => controller.observeSample('scoreboard')
            },
            L('economyFoundation.observe_sample_scoreboard')
          ),
          el(
            'button',
            {
              class: 'btn',
              type: 'button',
              disabled: f.observeLoading || !features.observations,
              onclick: () => controller.observeSample('vision')
            },
            L('economyFoundation.observe_sample_vision')
          )
        ),
        !features.observations
          ? el('div', { class: 'warn-box' }, L('economyFoundation.observations_feature_missing'))
          : null,
        el(
          'label',
          { class: 'econ-field econ-foundation-json-field' },
          el('span', {}, L('economyFoundation.observe_json_label')),
          el('textarea', {
            rows: '3',
            placeholder: keyStr('economyFoundation.observe_json_placeholder'),
            'aria-label': keyStr('economyFoundation.observe_json_label'),
            disabled: !!f.observeLoading,
            oninput: event => {
              const current = store();
              ensure(current).observeJson = event.target.value;
            }
          }, f.observeJson || '')
        ),
        el(
          'div',
          { class: 'econ-card-actions' },
          el(
            'button',
            {
              class: 'btn',
              type: 'button',
              disabled: f.observeLoading || !features.observations,
              onclick: () => controller.observePayloadFromJson()
            },
            f.observeLoading ? el('span', { class: 'spinner' }) : null,
            L('economyFoundation.observe_send_json')
          )
        ),
        f.observeError ? el('div', { class: 'err-box' }, f.observeError) : null,
        f.observeNotice ? el('div', { class: 'info-box' }, f.observeNotice) : null,
        f.observeResult?.reports?.length
          ? el(
              'div',
              { class: 'econ-foundation-observe-result' },
              ...f.observeResult.reports.map(report =>
                el(
                  'div',
                  { class: 'hint' },
                  `${report.batchId} · R${report.round ?? '?'} · ${keyStr('economyFoundation.report_line', {
                    accepted: report.accepted ?? 0,
                    rejected: report.rejected ?? 0,
                    duplicates: report.duplicates ?? 0,
                    conflicts: report.conflicts ?? 0
                  })}`
                )
              )
            )
          : null,
        el('div', { class: 'hint econ-footnote' }, L('economyFoundation.local_only_note'))
      );
    }

    return { foundationCard, adaptiveCard };
  }

  return {
    defaultState,
    ensure,
    featuresOf,
    syncFromStatus,
    applyObservation,
    createController,
    createUI,
    SMOOTH_SAMPLE_ROUNDS
  };
})();

if (typeof globalThis !== 'undefined') globalThis.EconomyFoundation = EconomyFoundation;
if (typeof module !== 'undefined' && module.exports) module.exports = EconomyFoundation;
