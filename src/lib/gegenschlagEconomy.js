// Validation, feature gating and safe-error helpers for the Gegenschlag generic economy foundation
// (protocol slice 5 methods: economy.estimate / economy.forecast / economy.observe /
// economy.strategy and the additive post-match economy.smooth). Kept pure/main-side so IPC can
// whitelist renderer input without bloating the service or engine client.
'use strict';

const ECONOMY_FEATURES = Object.freeze({
  foundation: 'economy-foundation',
  forecast: 'economy-forecast',
  observations: 'economy-observations',
  adaptive: 'economy-adaptive',
  smoothing: 'economy-smoothing'
});

const FEATURE_ERROR_CODES = Object.freeze({
  foundation: 'ECONOMY_FOUNDATION_UNSUPPORTED',
  forecast: 'ECONOMY_FORECAST_UNSUPPORTED',
  observations: 'ECONOMY_OBSERVATIONS_UNSUPPORTED',
  adaptive: 'ECONOMY_ADAPTIVE_UNSUPPORTED',
  smooth: 'ECONOMY_SMOOTH_UNSUPPORTED',
  smoothing: 'ECONOMY_SMOOTHING_UNSUPPORTED'
});

const FEATURE_METHODS = Object.freeze({
  foundation: 'economy.estimate',
  forecast: 'economy.forecast',
  observations: 'economy.observe',
  adaptive: 'economy.strategy',
  smooth: 'economy.smooth',
  smoothing: 'session.smooth'
});

const BASIS_VALUES = new Set(['deterministic_rules', 'direct_observation', 'calibrated_prior', 'speculative', 'unknown']);
const SOURCE_VALUES = new Set(['gsi', 'manual', 'vision', 'inferred', 'rules', 'unknown']);
const SIDES = new Set(['CT', 'T']);
const MAX_SUBJECTS = 16;
const MAX_SCENARIOS = 32;
const MAX_BATCHES = 64;
const MAX_OBSERVATIONS_PER_BATCH = 256;
const MAX_VISION_OBSERVATIONS = 256;
const MAX_TEXT = 512;
const MAX_ID = 128;
const MAX_SMOOTH_ROUNDS = 500;
const SECRET_KEY = /token|secret|password|authorization|api_?key/i;

const SUBJECT_SHORTCUTS = new Map([
  ['ownTeam', 'ownTeam'],
  ['own_team', 'ownTeam'],
  ['own', 'ownTeam'],
  ['enemyTeam', 'enemyTeam'],
  ['enemy_team', 'enemyTeam'],
  ['enemy', 'enemyTeam'],
  ['localPlayer', 'localPlayer'],
  ['local_player', 'localPlayer'],
  ['local', 'localPlayer']
]);

const OBSERVATION_TYPES = new Set([
  'public',
  'roster',
  'playerState',
  'scoreboardRow',
  'kill',
  'bomb',
  'roundOutcome',
  'nameMention'
]);

const OBSERVATION_FIELDS = {
  public: new Set([
    'mapName',
    'mode',
    'phase',
    'localSide',
    'enemySide',
    'scoreCt',
    'scoreT',
    'lossStreakCt',
    'lossStreakT',
    'halfStart',
    'overtime',
    'startMoney',
    'bombState',
    'roundWinner',
    'localPlayerId',
    'localPlayerName'
  ]),
  roster: new Set(['playerId', 'name', 'side', 'observerSlot']),
  playerState: new Set([
    'moment',
    'playerId',
    'name',
    'side',
    'observerSlot',
    'alive',
    'health',
    'armor',
    'helmet',
    'defuseKit',
    'money',
    'equipmentValue',
    'roundKills',
    'roundHeadshotKills',
    'weapons',
    'matchStats',
    'preBuyMoney',
    'spent'
  ]),
  scoreboardRow: new Set([
    'moment',
    'playerId',
    'name',
    'side',
    'kills',
    'deaths',
    'assists',
    'headshots',
    'damage',
    'money',
    'equipmentValue',
    'alive',
    'weapons',
    'preBuyMoney',
    'spent'
  ]),
  kill: new Set([
    'attackerId',
    'attackerName',
    'attackerSide',
    'victimId',
    'victimName',
    'victimSide',
    'assisterId',
    'assisterName',
    'weapon',
    'headshot',
    'teamkill',
    'suicide'
  ]),
  bomb: new Set(['kind', 'playerId', 'playerName', 'side', 'site']),
  roundOutcome: new Set([
    'winner',
    'reason',
    'planted',
    'defused',
    'exploded',
    'planterId',
    'planterName',
    'defuserId',
    'defuserName'
  ]),
  nameMention: new Set(['text'])
};

const SIDE_FIELDS = new Set([
  'side',
  'localSide',
  'enemySide',
  'attackerSide',
  'victimSide',
  'roundWinner',
  'winner'
]);
const BOOL_FIELDS = new Set([
  'halfStart',
  'overtime',
  'alive',
  'helmet',
  'defuseKit',
  'headshot',
  'teamkill',
  'suicide',
  'planted',
  'defused',
  'exploded'
]);
const INT_FIELDS = new Set([
  'scoreCt',
  'scoreT',
  'lossStreakCt',
  'lossStreakT',
  'startMoney',
  'observerSlot',
  'health',
  'armor',
  'money',
  'equipmentValue',
  'roundKills',
  'roundHeadshotKills',
  'preBuyMoney',
  'spent',
  'kills',
  'deaths',
  'assists',
  'headshots',
  'damage'
]);
const MATCH_STATS_FIELDS = new Set(['kills', 'assists', 'deaths', 'headshots', 'damage', 'mvps', 'score']);

const VISION_OBSERVATION_FIELDS = new Set(['killfeedKill', 'scoreboardRow', 'bombEvent', 'playerNameSeen']);
const VISION_BATCH_FIELDS = new Set(['seq', 'observedAtMs', 'source', 'confidence', 'frame', 'observations']);
const VISION_FRAME_FIELDS = new Set(['id', 'capturedAtMs', 'width', 'height']);

const ESTIMATE_OPTION_FIELDS = new Set([
  'strategy',
  'seed',
  'particles',
  'intervalLowQuantile',
  'intervalHighQuantile',
  'intervalInflation',
  'includePlayers',
  'useScoreboardMoney',
  'useDirectPlayers'
]);
const FORECAST_OUTCOME_MODELS = new Set(['calibrated', 'speculative']);
const FORECAST_INTERVAL_MODES = new Set(['quantile_mixture', 'envelope']);
const FORECAST_OPTION_FIELDS = new Set([
  'horizon',
  'scenarios',
  'futureStepScenarios',
  'defaultWinProbability',
  'defaultObjectiveProbability',
  'futureOutcomeModel',
  'expectedIntervalMode',
  'useForecastIntervalCalibration',
  'includeNextBuy',
  'intervalLowQuantile',
  'intervalHighQuantile'
]);
const FORECAST_SCENARIO_FIELDS = new Set([
  'label',
  'probability',
  'winner',
  'planted',
  'defused',
  'exploded',
  'basis',
  'assumptions'
]);
const SMOOTH_ROUND_FIELDS = new Set([
  'round',
  'teamIncome',
  'incomeSigma',
  'preReset',
  'observedPostBuy',
  'observationSigma',
  'spendRatioMean',
  'spendRatioSigma',
  'spendSigmaFloor',
  'preBuyPrior',
  'preBuyPriorSigma',
  'postBuyPrior',
  'postBuyPriorSigma',
  'players'
]);
const SMOOTH_PLAYER_FIELDS = new Set([
  'playerId',
  'name',
  'income',
  'incomeSigma',
  'preReset',
  'observedPostBuy',
  'observationSigma',
  'spendRatioMean',
  'spendRatioSigma',
  'spendSigmaFloor',
  'preBuyPrior',
  'preBuyPriorSigma',
  'postBuyPrior',
  'postBuyPriorSigma'
]);
const SMOOTH_CONFIG_FIELDS = new Set([
  'gridStep',
  'maxCash',
  'intervalLowQuantile',
  'intervalHighQuantile',
  'initialPreMean',
  'initialPreSigma',
  'useIntervalCalibration',
  'intervalCalibration',
  'playerParticles',
  'playerTrajectories',
  'playerCashCap',
  'playerSeed'
]);
const MAX_SMOOTH_PLAYERS = 5;
const MAX_SMOOTH_PRIORS = 500;
const MAX_SMOOTH_OBSERVATIONS = 500;
const MAX_SMOOTH_OBSERVATION_PLAYERS = 16;
const SESSION_SMOOTH_FIELDS = new Set([
  'sessionId',
  'side',
  'subject',
  'rounds',
  'options',
  'priors',
  'observations',
  'config'
]);
const SMOOTH_OPTION_FIELDS = new Set([
  'useLedgerObservations',
  'useRawSnapshots',
  'includeManualObservations',
  'playerMode',
  'playerAttribution',
  'causalPrior',
  'teamObservationSigma',
  'playerObservationSigma',
  'manualObservationSigma',
  'callerObservationSigma'
]);
const SMOOTH_PRIOR_FIELDS = new Set([
  'round',
  'preBuyPrior',
  'preBuyPriorSigma',
  'postBuyPrior',
  'postBuyPriorSigma',
  'spendRatioMean',
  'spendRatioSigma'
]);
const SMOOTH_OBSERVATION_FIELDS = new Set(['round', 'teamPostBuy', 'teamSigma', 'players']);
const SMOOTH_OBSERVATION_PLAYER_FIELDS = new Set(['playerId', 'name', 'postBuy', 'sigma']);
const SAFE_SESSION_ID = /^[A-Za-z0-9_-]+$/;

function codedError(message, code = 'INVALID_REQUEST') {
  const error = new Error(message);
  error.code = code;
  return error;
}

function redactText(value) {
  return String(value ?? '')
    .replace(/("(?:[^"]*token[^"]*)"\s*:\s*)"(?:[^"\\]|\\.)*"/gi, '$1"[redacted]"')
    .replace(/\b((?:auth[_-]?)?token)\s*[=:]\s*[^\s,;]+/gi, '$1=[redacted]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [redacted]');
}

function safeEconomyError(error, fallbackCode = 'ECONOMY_ERROR') {
  const code = typeof error?.code === 'string' && error.code.trim() ? error.code.trim() : fallbackCode;
  const rawMessage =
    typeof error?.message === 'string' && error.message.trim()
      ? error.message.trim()
      : typeof error === 'string' && error.trim()
        ? error.trim()
        : 'Economy foundation request failed.';
  return { code, message: redactText(rawMessage).slice(0, 1000) };
}

function economyFeaturesFromHello(hello) {
  const list = Array.isArray(hello?.features) ? hello.features.filter(item => typeof item === 'string') : [];
  const has = feature => list.includes(feature);
  const foundation = has(ECONOMY_FEATURES.foundation);
  return {
    foundation,
    forecast: has(ECONOMY_FEATURES.forecast),
    observations: has(ECONOMY_FEATURES.observations),
    adaptive: has(ECONOMY_FEATURES.adaptive),
    // economy.smooth landed with the foundation/iteration-2 methods and has no separate hello feature.
    smooth: foundation,
    // Saved-session smoothing (session.smooth + session.replay.postMatchSmoothing) is slice-6 additive.
    smoothing: has(ECONOMY_FEATURES.smoothing)
  };
}

function economyUnsupportedError(featureKey, method = '') {
  const code = FEATURE_ERROR_CODES[featureKey] || 'ECONOMY_FEATURE_UNSUPPORTED';
  const feature = ECONOMY_FEATURES[featureKey] || 'economy-foundation';
  const target = method || FEATURE_METHODS[featureKey] || 'economy method';
  return codedError(
    `This Gegenschlag sidecar build does not advertise the ${feature} feature (${target} is unavailable). Update the sidecar to enable the generic economy foundation.`,
    code
  );
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function requireObject(value, name) {
  if (value === undefined || value === null) return {};
  if (!isPlainObject(value)) throw codedError(`${name} must be an object`);
  return value;
}

function assertAllowedKeys(raw, allowed, name) {
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) throw codedError(`Unknown ${name} field: ${key}`);
    if (SECRET_KEY.test(key)) throw codedError(`${name} must not contain credential-like fields`);
  }
}

function cleanString(value, name, { required = false, max = MAX_ID, pattern = null } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw codedError(`${name} is required`);
    return undefined;
  }
  if (typeof value !== 'string') throw codedError(`${name} must be a string`);
  const text = value.trim();
  if (!text) {
    if (required) throw codedError(`${name} is required`);
    return undefined;
  }
  if (text.length > max) throw codedError(`${name} is too long (max ${max} characters)`);
  if (pattern && !pattern.test(text)) throw codedError(`${name} contains unsupported characters`);
  return text;
}

function cleanStrategyId(value, name = 'strategy') {
  return cleanString(value, name, { max: 64, pattern: /^[A-Za-z0-9_.-]+$/ });
}

function finiteNumber(value, name, { min = -Infinity, max = Infinity, required = false, integer = false } = {}) {
  if (value === undefined || value === null) {
    if (required) throw codedError(`${name} is required`);
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) throw codedError(`${name} must be a finite number`);
  if (integer && !Number.isInteger(value)) throw codedError(`${name} must be an integer`);
  if (value < min || value > max) {
    throw codedError(`${name} must be between ${min} and ${max}`);
  }
  return value;
}

function boolValue(value, name) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'boolean') throw codedError(`${name} must be true or false`);
  return value;
}

function normalizeSideValue(value) {
  if (typeof value !== 'string') return '';
  const upper = value.trim().toUpperCase();
  if (upper === 'CT' || upper === 'T') return upper;
  return '';
}

function normalizeSubjects(raw) {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) throw codedError('subjects must be an array');
  if (raw.length > MAX_SUBJECTS) throw codedError(`too many subjects (max ${MAX_SUBJECTS})`);
  const out = [];
  for (const item of raw) {
    if (typeof item === 'string') {
      const shortcut = SUBJECT_SHORTCUTS.get(item.trim());
      if (!shortcut) throw codedError(`invalid subject string: ${item}`);
      out.push(shortcut);
      continue;
    }
    if (!isPlainObject(item)) throw codedError('subject entries must be strings or objects');
    assertAllowedKeys(item, new Set(['kind', 'side', 'playerId', 'name', 'slot']), 'subject');
    const kind = cleanString(item.kind, 'subject.kind', { required: true, max: 32 });
    if (kind === 'ownTeam' || kind === 'enemyTeam' || kind === 'localPlayer') {
      out.push({ kind });
      continue;
    }
    if (kind === 'team') {
      const side = normalizeSideValue(item.side);
      if (!SIDES.has(side)) throw codedError('team subject side must be CT or T');
      out.push({ kind: 'team', side });
      continue;
    }
    if (kind === 'player') {
      const side = normalizeSideValue(item.side);
      if (!SIDES.has(side)) throw codedError('player subject side must be CT or T');
      const subject = { kind: 'player', side };
      const playerId = cleanString(item.playerId, 'subject.playerId', { max: 64 });
      const name = cleanString(item.name, 'subject.name', { max: 80 });
      const slot = finiteNumber(item.slot, 'subject.slot', { integer: true, min: 0, max: 9 });
      if (playerId !== undefined) subject.playerId = playerId;
      if (name !== undefined) subject.name = name;
      if (slot !== undefined) subject.slot = slot;
      out.push(subject);
      continue;
    }
    throw codedError(`invalid subject kind: ${kind}`);
  }
  return out;
}

function normalizeEstimateOptions(raw, name = 'options') {
  if (raw === undefined || raw === null) return undefined;
  const src = requireObject(raw, name);
  assertAllowedKeys(src, ESTIMATE_OPTION_FIELDS, name);
  const out = {};
  const strategy = cleanStrategyId(src.strategy, `${name}.strategy`);
  if (strategy !== undefined) out.strategy = strategy;
  const seed = finiteNumber(src.seed, `${name}.seed`, { integer: true, min: 0, max: Number.MAX_SAFE_INTEGER });
  if (seed !== undefined) out.seed = seed;
  const particles = finiteNumber(src.particles, `${name}.particles`, { integer: true, min: 1, max: 2048 });
  if (particles !== undefined) out.particles = particles;
  const low = finiteNumber(src.intervalLowQuantile, `${name}.intervalLowQuantile`, { min: 0, max: 1 });
  const high = finiteNumber(src.intervalHighQuantile, `${name}.intervalHighQuantile`, { min: 0, max: 1 });
  if (low !== undefined && high !== undefined && low >= high) {
    throw codedError(`${name}.intervalLowQuantile must be smaller than intervalHighQuantile`);
  }
  if (low !== undefined) out.intervalLowQuantile = low;
  if (high !== undefined) out.intervalHighQuantile = high;
  const inflation = finiteNumber(src.intervalInflation, `${name}.intervalInflation`, { min: 0.01, max: 20 });
  if (inflation !== undefined) out.intervalInflation = inflation;
  for (const field of ['includePlayers', 'useScoreboardMoney', 'useDirectPlayers']) {
    const flag = boolValue(src[field], `${name}.${field}`);
    if (flag !== undefined) out[field] = flag;
  }
  return out;
}

function normalizeForecastScenario(raw, name) {
  if (!isPlainObject(raw)) throw codedError(`${name} must be an object`);
  assertAllowedKeys(raw, FORECAST_SCENARIO_FIELDS, name);
  const out = { label: cleanString(raw.label, `${name}.label`, { required: true, max: 64 }) };
  const probability = finiteNumber(raw.probability, `${name}.probability`, { min: 0, max: 1 });
  if (probability !== undefined) out.probability = probability;
  if (raw.winner !== undefined && raw.winner !== null) {
    const winner = normalizeSideValue(raw.winner);
    if (!SIDES.has(winner)) throw codedError(`${name}.winner must be CT or T`);
    out.winner = winner;
  }
  for (const field of ['planted', 'defused', 'exploded']) {
    const flag = boolValue(raw[field], `${name}.${field}`);
    if (flag !== undefined) out[field] = flag;
  }
  if (raw.basis !== undefined && raw.basis !== null) {
    const basis = cleanString(raw.basis, `${name}.basis`, { max: 32 });
    if (!BASIS_VALUES.has(basis)) throw codedError(`${name}.basis is invalid`);
    out.basis = basis;
  }
  if (raw.assumptions !== undefined && raw.assumptions !== null) {
    const list = cleanStringList(raw.assumptions, `${name}.assumptions`, 6, 300);
    if (list.length) out.assumptions = list;
  }
  return out;
}

function cleanStringList(value, name, maxItems = 8, maxLength = 300) {
  const items = typeof value === 'string' ? [value] : value;
  if (!Array.isArray(items)) throw codedError(`${name} must be a string or array of strings`);
  if (items.length > maxItems) throw codedError(`${name} has too many entries (max ${maxItems})`);
  const out = [];
  for (const item of items) {
    if (typeof item !== 'string') throw codedError(`${name} must contain strings`);
    const text = item.trim();
    if (!text) continue;
    if (text.length > maxLength) throw codedError(`${name} entry is too long (max ${maxLength} characters)`);
    if (!out.includes(text)) out.push(text);
  }
  return out;
}

function normalizeForecastOptions(raw) {
  if (raw === undefined || raw === null) return undefined;
  const src = requireObject(raw, 'options');
  assertAllowedKeys(src, FORECAST_OPTION_FIELDS, 'forecast options');
  const out = {};
  const horizon = finiteNumber(src.horizon, 'options.horizon', { integer: true, min: 1, max: 4 });
  if (horizon !== undefined) out.horizon = horizon;
  if (src.scenarios !== undefined && src.scenarios !== null) {
    if (!Array.isArray(src.scenarios)) throw codedError('options.scenarios must be an array');
    if (src.scenarios.length > MAX_SCENARIOS) throw codedError(`too many scenarios (max ${MAX_SCENARIOS})`);
    out.scenarios = src.scenarios.map((item, index) => normalizeForecastScenario(item, `options.scenarios[${index}]`));
  }
  if (src.futureStepScenarios !== undefined && src.futureStepScenarios !== null) {
    if (!Array.isArray(src.futureStepScenarios)) throw codedError('options.futureStepScenarios must be an array');
    if (src.futureStepScenarios.length > 4) throw codedError('options.futureStepScenarios has too many steps (max 4)');
    out.futureStepScenarios = src.futureStepScenarios.map((step, stepIndex) => {
      if (!Array.isArray(step)) throw codedError(`options.futureStepScenarios[${stepIndex}] must be an array`);
      if (step.length > MAX_SCENARIOS) throw codedError(`too many scenarios in futureStepScenarios[${stepIndex}]`);
      return step.map((item, index) =>
        normalizeForecastScenario(item, `options.futureStepScenarios[${stepIndex}][${index}]`)
      );
    });
  }
  const winProb = finiteNumber(src.defaultWinProbability, 'options.defaultWinProbability', { min: 0, max: 1 });
  if (winProb !== undefined) out.defaultWinProbability = winProb;
  const objectiveProb = finiteNumber(src.defaultObjectiveProbability, 'options.defaultObjectiveProbability', {
    min: 0,
    max: 1
  });
  if (objectiveProb !== undefined) out.defaultObjectiveProbability = objectiveProb;
  if (src.futureOutcomeModel !== undefined && src.futureOutcomeModel !== null) {
    const model = cleanString(src.futureOutcomeModel, 'options.futureOutcomeModel', { max: 32 });
    if (!model || !FORECAST_OUTCOME_MODELS.has(model)) {
      throw codedError('options.futureOutcomeModel must be calibrated or speculative');
    }
    out.futureOutcomeModel = model;
  }
  if (src.expectedIntervalMode !== undefined && src.expectedIntervalMode !== null) {
    const mode = cleanString(src.expectedIntervalMode, 'options.expectedIntervalMode', { max: 32 });
    if (!mode || !FORECAST_INTERVAL_MODES.has(mode)) {
      throw codedError('options.expectedIntervalMode must be quantile_mixture or envelope');
    }
    out.expectedIntervalMode = mode;
  }
  const useForecastCalibration = boolValue(src.useForecastIntervalCalibration, 'options.useForecastIntervalCalibration');
  if (useForecastCalibration !== undefined) out.useForecastIntervalCalibration = useForecastCalibration;
  const includeNextBuy = boolValue(src.includeNextBuy, 'options.includeNextBuy');
  if (includeNextBuy !== undefined) out.includeNextBuy = includeNextBuy;
  const low = finiteNumber(src.intervalLowQuantile, 'options.intervalLowQuantile', { min: 0, max: 1 });
  const high = finiteNumber(src.intervalHighQuantile, 'options.intervalHighQuantile', { min: 0, max: 1 });
  if (low !== undefined && high !== undefined && low >= high) {
    throw codedError('options.intervalLowQuantile must be smaller than intervalHighQuantile');
  }
  if (low !== undefined) out.intervalLowQuantile = low;
  if (high !== undefined) out.intervalHighQuantile = high;
  if ((out.horizon || 1) > 1 && out.includeNextBuy === false) {
    throw codedError('horizon > 1 requires options.includeNextBuy=true so next-round purchases can propagate');
  }
  return out;
}

function normalizeEstimateInput(raw) {
  const src = requireObject(raw, 'economy.estimate request');
  assertAllowedKeys(src, new Set(['sessionId', 'subjects', 'strategy', 'options']), 'economy.estimate request');
  const out = {};
  const sessionId = cleanString(src.sessionId, 'sessionId', {
    max: MAX_ID,
    pattern: /^[A-Za-z0-9_-]+$/
  });
  if (sessionId !== undefined) out.sessionId = sessionId;
  const subjects = normalizeSubjects(src.subjects);
  if (subjects !== undefined) out.subjects = subjects;
  const strategy = cleanStrategyId(src.strategy, 'strategy');
  if (strategy !== undefined) out.strategy = strategy;
  const options = normalizeEstimateOptions(src.options);
  if (options !== undefined) out.options = options;
  return out;
}

function normalizeForecastInput(raw) {
  const src = requireObject(raw, 'economy.forecast request');
  assertAllowedKeys(
    src,
    new Set(['sessionId', 'subjects', 'strategy', 'estimateOptions', 'options']),
    'economy.forecast request'
  );
  const out = {};
  const sessionId = cleanString(src.sessionId, 'sessionId', {
    max: MAX_ID,
    pattern: /^[A-Za-z0-9_-]+$/
  });
  if (sessionId !== undefined) out.sessionId = sessionId;
  const subjects = normalizeSubjects(src.subjects);
  if (subjects !== undefined) out.subjects = subjects;
  const strategy = cleanStrategyId(src.strategy, 'strategy');
  if (strategy !== undefined) out.strategy = strategy;
  const estimateOptions = normalizeEstimateOptions(src.estimateOptions, 'estimateOptions');
  if (estimateOptions !== undefined) out.estimateOptions = estimateOptions;
  const options = normalizeForecastOptions(src.options);
  if (options !== undefined) out.options = options;
  return out;
}

function normalizeObservationValue(key, value, name) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (SIDE_FIELDS.has(key)) {
    const side = normalizeSideValue(value);
    if (!SIDES.has(side)) throw codedError(`${name} must be CT or T`);
    return side;
  }
  if (BOOL_FIELDS.has(key)) {
    if (typeof value !== 'boolean') throw codedError(`${name} must be true or false`);
    return value;
  }
  if (key === 'source') {
    if (typeof value !== 'string' || !SOURCE_VALUES.has(value.trim().toLowerCase())) {
      throw codedError(`${name} is not a valid provenance source`);
    }
    return value.trim().toLowerCase();
  }
  if (key === 'confidence') {
    return finiteNumber(value, name, { min: 0, max: 1 });
  }
  if (INT_FIELDS.has(key)) {
    return finiteNumber(value, name, { integer: true, min: -1000000, max: 1000000 });
  }
  if (key === 'weapons') {
    if (!Array.isArray(value)) throw codedError(`${name} must be an array of strings`);
    if (value.length > 32) throw codedError(`${name} has too many weapons (max 32)`);
    return value.map((item, index) => {
      if (typeof item !== 'string') throw codedError(`${name}[${index}] must be a string`);
      const text = item.trim();
      if (!text || text.length > 64) throw codedError(`${name}[${index}] must be 1..64 characters`);
      return text;
    });
  }
  if (key === 'matchStats') {
    if (!isPlainObject(value)) throw codedError(`${name} must be an object`);
    assertAllowedKeys(value, MATCH_STATS_FIELDS, name);
    const stats = {};
    for (const [statKey, statValue] of Object.entries(value)) {
      if (statValue === undefined || statValue === null) continue;
      stats[statKey] = finiteNumber(statValue, `${name}.${statKey}`, { integer: true, min: -1000000, max: 1000000 });
    }
    return stats;
  }
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) return undefined;
    if (text.length > MAX_TEXT) throw codedError(`${name} is too long (max ${MAX_TEXT} characters)`);
    return text;
  }
  if (typeof value === 'number') return finiteNumber(value, name, { min: -1000000, max: 1000000 });
  if (typeof value === 'boolean') return value;
  throw codedError(`${name} has an unsupported value`);
}

function normalizeObservation(raw, name) {
  if (!isPlainObject(raw)) throw codedError(`${name} must be an object`);
  const type = cleanString(raw.type, `${name}.type`, { required: true, max: 32 });
  if (!OBSERVATION_TYPES.has(type)) throw codedError(`${name}.type is not supported: ${type}`);
  assertAllowedKeys(raw, new Set(['type', 'source', 'confidence', ...OBSERVATION_FIELDS[type]]), name);
  const out = { type };
  for (const key of ['source', 'confidence', ...OBSERVATION_FIELDS[type]]) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue;
    const clean = normalizeObservationValue(key, raw[key], `${name}.${key}`);
    if (clean !== undefined) out[key] = clean;
  }
  if (type === 'bomb' && !out.kind) throw codedError(`${name}.kind is required for bomb observations`);
  if (type === 'nameMention' && !out.text) throw codedError(`${name}.text is required for nameMention observations`);
  return out;
}

function normalizeObservationBatch(raw, index) {
  const name = `batches[${index}]`;
  if (!isPlainObject(raw)) throw codedError(`${name} must be an object`);
  assertAllowedKeys(
    raw,
    new Set(['batchId', 'round', 'moment', 'observedAtMs', 'source', 'channel', 'confidence', 'observations']),
    name
  );
  const batchId = cleanString(raw.batchId, `${name}.batchId`, { required: true, max: MAX_ID });
  const round = finiteNumber(raw.round, `${name}.round`, { required: true, integer: true, min: 1, max: 10000 });
  const moment = cleanString(raw.moment, `${name}.moment`, { required: true, max: 64 });
  const channel = cleanString(raw.channel, `${name}.channel`, { required: true, max: 64 });
  if (documentHasSecret(raw)) throw codedError(`${name} must not contain credential-like fields`);
  const out = {
    batchId,
    round,
    moment,
    channel,
    confidence: finiteNumber(raw.confidence, `${name}.confidence`, { required: true, min: 0, max: 1 }),
    observations: []
  };
  const observedAtMs = finiteNumber(raw.observedAtMs, `${name}.observedAtMs`, {
    integer: true,
    min: 0,
    max: Number.MAX_SAFE_INTEGER
  });
  if (observedAtMs !== undefined) out.observedAtMs = observedAtMs;
  if (raw.source !== undefined && raw.source !== null) {
    out.source = normalizeObservationValue('source', raw.source, `${name}.source`);
  }
  if (!Array.isArray(raw.observations)) throw codedError(`${name}.observations must be an array`);
  if (raw.observations.length > MAX_OBSERVATIONS_PER_BATCH) {
    throw codedError(`${name}.observations has too many entries (max ${MAX_OBSERVATIONS_PER_BATCH})`);
  }
  out.observations = raw.observations.map((item, obsIndex) =>
    normalizeObservation(item, `${name}.observations[${obsIndex}]`)
  );
  return out;
}

// Bounded scalar/object cleaner for the reserved vision ObservationBatch shape. The sidecar still
// runs the authoritative typed validation; main-side we only enforce size/depth/secret safety and
// the core fields needed to route the batch.
function cleanBoundedValue(value, path, depth = 0) {
  if (depth > 8) throw codedError(`${path} exceeds maximum nesting depth`);
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (value.length > MAX_TEXT) throw codedError(`${path} is too long (max ${MAX_TEXT} characters)`);
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw codedError(`${path} must be finite`);
    return value;
  }
  if (typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    if (value.length > 64) throw codedError(`${path} has too many entries (max 64)`);
    return value.map((item, index) => cleanBoundedValue(item, `${path}[${index}]`, depth + 1));
  }
  if (!isPlainObject(value)) throw codedError(`${path} has an unsupported value`);
  const keys = Object.keys(value);
  if (keys.length > 128) throw codedError(`${path} has too many fields (max 128)`);
  const out = {};
  for (const key of keys) {
    if (SECRET_KEY.test(key)) throw codedError(`${path} must not contain credential-like fields`);
    out[key] = cleanBoundedValue(value[key], `${path}.${key}`, depth + 1);
  }
  return out;
}

function normalizeVisionBatch(raw, index) {
  const name = `visionBatches[${index}]`;
  if (!isPlainObject(raw)) throw codedError(`${name} must be an object`);
  assertAllowedKeys(raw, new Set(['round', 'moment', 'batch']), name);
  const round = finiteNumber(raw.round, `${name}.round`, { required: true, integer: true, min: 1, max: 10000 });
  const moment = cleanString(raw.moment, `${name}.moment`, { max: 64 });
  if (!isPlainObject(raw.batch)) throw codedError(`${name}.batch must be an object`);
  const batch = raw.batch;
  assertAllowedKeys(batch, VISION_BATCH_FIELDS, `${name}.batch`);
  const seq = finiteNumber(batch.seq, `${name}.batch.seq`, {
    required: true,
    integer: true,
    min: 0,
    max: Number.MAX_SAFE_INTEGER
  });
  const observedAtMs = finiteNumber(batch.observedAtMs, `${name}.batch.observedAtMs`, {
    required: true,
    integer: true,
    min: 0,
    max: Number.MAX_SAFE_INTEGER
  });
  const source = cleanString(batch.source, `${name}.batch.source`, { required: true, max: 64 });
  const confidence = finiteNumber(batch.confidence, `${name}.batch.confidence`, { required: true, min: 0, max: 1 });
  const cleanedBatch = { seq, observedAtMs, source, confidence, observations: [] };
  if (batch.frame !== undefined && batch.frame !== null) {
    if (!isPlainObject(batch.frame)) throw codedError(`${name}.batch.frame must be an object`);
    assertAllowedKeys(batch.frame, VISION_FRAME_FIELDS, `${name}.batch.frame`);
    cleanedBatch.frame = cleanBoundedValue(batch.frame, `${name}.batch.frame`);
  }
  if (!Array.isArray(batch.observations)) throw codedError(`${name}.batch.observations must be an array`);
  if (batch.observations.length > MAX_VISION_OBSERVATIONS) {
    throw codedError(`${name}.batch.observations has too many entries (max ${MAX_VISION_OBSERVATIONS})`);
  }
  cleanedBatch.observations = batch.observations.map((item, obsIndex) => {
    const obsPath = `${name}.batch.observations[${obsIndex}]`;
    if (!isPlainObject(item)) throw codedError(`${obsPath} must be an object`);
    const keys = Object.keys(item);
    if (keys.length !== 1 || !VISION_OBSERVATION_FIELDS.has(keys[0])) {
      throw codedError(`${obsPath} must contain exactly one vision observation field`);
    }
    return { [keys[0]]: cleanBoundedValue(item[keys[0]], `${obsPath}.${keys[0]}`) };
  });
  const out = { round, batch: cleanedBatch };
  if (moment !== undefined) out.moment = moment;
  return out;
}

function documentHasSecret(value, depth = 0) {
  if (depth > 8 || !value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(item => documentHasSecret(item, depth + 1));
  for (const [key, item] of Object.entries(value)) {
    if (SECRET_KEY.test(key)) return true;
    if (item && typeof item === 'object' && documentHasSecret(item, depth + 1)) return true;
  }
  return false;
}

function normalizeObserveInput(raw) {
  const src = requireObject(raw, 'economy.observe request');
  assertAllowedKeys(src, new Set(['sessionId', 'batches', 'visionBatches']), 'economy.observe request');
  const out = {};
  const sessionId = cleanString(src.sessionId, 'sessionId', {
    max: MAX_ID,
    pattern: /^[A-Za-z0-9_-]+$/
  });
  if (sessionId !== undefined) out.sessionId = sessionId;
  const batchCount = (Array.isArray(src.batches) ? src.batches.length : 0) + (Array.isArray(src.visionBatches) ? src.visionBatches.length : 0);
  if (
    (src.batches !== undefined && src.batches !== null && !Array.isArray(src.batches)) ||
    (src.visionBatches !== undefined && src.visionBatches !== null && !Array.isArray(src.visionBatches))
  ) {
    throw codedError('batches and visionBatches must be arrays');
  }
  if (batchCount === 0) throw codedError('batches or visionBatches must supply at least one observation batch');
  if (batchCount > MAX_BATCHES) throw codedError(`at most ${MAX_BATCHES} observation batches per request`);
  if (Array.isArray(src.batches) && src.batches.length) {
    out.batches = src.batches.map((item, index) => normalizeObservationBatch(item, index));
  }
  if (Array.isArray(src.visionBatches) && src.visionBatches.length) {
    out.visionBatches = src.visionBatches.map((item, index) => normalizeVisionBatch(item, index));
  }
  return out;
}

function normalizeStrategyInput(raw) {
  if (raw === undefined || raw === null) return {};
  const src = requireObject(raw, 'economy.strategy request');
  assertAllowedKeys(src, new Set(), 'economy.strategy request');
  return {};
}

function smoothPriorFields(src, out, name) {
  for (const [priorKey, sigmaKey, label] of [
    ['preBuyPrior', 'preBuyPriorSigma', 'preBuyPrior'],
    ['postBuyPrior', 'postBuyPriorSigma', 'postBuyPrior']
  ]) {
    const prior = finiteNumber(src[priorKey], `${name}.${priorKey}`, { min: 0, max: 1000000 });
    const sigma = finiteNumber(src[sigmaKey], `${name}.${sigmaKey}`, { min: 0, max: 1000000 });
    if (prior !== undefined) {
      if (sigma === undefined || sigma <= 0) {
        throw codedError(`${name}.${sigmaKey} must be greater than 0 when ${label} is set`);
      }
      out[priorKey] = prior;
      out[sigmaKey] = sigma;
    } else if (sigma !== undefined) {
      out[sigmaKey] = sigma;
    }
  }
}

function normalizeSmoothPlayer(raw, name) {
  if (!isPlainObject(raw)) throw codedError(`${name} must be an object`);
  assertAllowedKeys(raw, SMOOTH_PLAYER_FIELDS, name);
  const out = {
    income: finiteNumber(raw.income, `${name}.income`, { required: true, min: -1000000, max: 1000000 }),
    spendRatioMean: finiteNumber(raw.spendRatioMean, `${name}.spendRatioMean`, { required: true, min: 0, max: 1 }),
    spendRatioSigma: finiteNumber(raw.spendRatioSigma, `${name}.spendRatioSigma`, { required: true, min: 0.0001, max: 10 })
  };
  const playerId = cleanString(raw.playerId, `${name}.playerId`, { max: 64 });
  if (playerId !== undefined) out.playerId = playerId;
  const playerName = cleanString(raw.name, `${name}.name`, { max: 80 });
  if (playerName !== undefined) out.name = playerName;
  const incomeSigma = finiteNumber(raw.incomeSigma, `${name}.incomeSigma`, { min: 0, max: 1000000 });
  if (incomeSigma !== undefined) out.incomeSigma = incomeSigma;
  const preReset = finiteNumber(raw.preReset, `${name}.preReset`, { min: 0, max: 1000000 });
  if (preReset !== undefined) out.preReset = preReset;
  const observedPostBuy = finiteNumber(raw.observedPostBuy, `${name}.observedPostBuy`, { min: 0, max: 1000000 });
  if (observedPostBuy !== undefined) out.observedPostBuy = observedPostBuy;
  const observationSigma = finiteNumber(raw.observationSigma, `${name}.observationSigma`, { min: 0, max: 1000000 });
  if (observationSigma !== undefined) out.observationSigma = observationSigma;
  if (observedPostBuy !== undefined && (observationSigma === undefined || observationSigma <= 0)) {
    throw codedError(`${name}.observationSigma must be greater than 0 when observedPostBuy is set`);
  }
  const spendSigmaFloor = finiteNumber(raw.spendSigmaFloor, `${name}.spendSigmaFloor`, { min: 0, max: 1000000 });
  if (spendSigmaFloor !== undefined) out.spendSigmaFloor = spendSigmaFloor;
  smoothPriorFields(raw, out, name);
  return out;
}

function normalizeSmoothInput(raw) {
  const src = requireObject(raw, 'economy.smooth request');
  assertAllowedKeys(src, new Set(['rounds', 'config']), 'economy.smooth request');
  if (!Array.isArray(src.rounds)) throw codedError('rounds must supply at least one smoothing round input');
  if (src.rounds.length === 0) throw codedError('rounds must supply at least one smoothing round input');
  if (src.rounds.length > MAX_SMOOTH_ROUNDS) throw codedError(`too many smoothing rounds (max ${MAX_SMOOTH_ROUNDS})`);
  let lastRound = 0;
  let firstPlayerKeys = null;
  let playerMode = false;
  const rounds = src.rounds.map((item, index) => {
    const name = `rounds[${index}]`;
    if (!isPlainObject(item)) throw codedError(`${name} must be an object`);
    assertAllowedKeys(item, SMOOTH_ROUND_FIELDS, name);
    const round = finiteNumber(item.round, `${name}.round`, { required: true, integer: true, min: 1, max: 10000 });
    if (round <= lastRound) throw codedError('rounds must be strictly increasing');
    lastRound = round;
    const out = {
      round,
      teamIncome: finiteNumber(item.teamIncome, `${name}.teamIncome`, { required: true, min: -1000000, max: 1000000 }),
      spendRatioMean: finiteNumber(item.spendRatioMean, `${name}.spendRatioMean`, { required: true, min: 0, max: 1 }),
      spendRatioSigma: finiteNumber(item.spendRatioSigma, `${name}.spendRatioSigma`, { required: true, min: 0.0001, max: 10 })
    };
    const incomeSigma = finiteNumber(item.incomeSigma, `${name}.incomeSigma`, { min: 0, max: 1000000 });
    if (incomeSigma !== undefined) out.incomeSigma = incomeSigma;
    const preReset = finiteNumber(item.preReset, `${name}.preReset`, { min: 0, max: 1000000 });
    if (preReset !== undefined) out.preReset = preReset;
    const observedPostBuy = finiteNumber(item.observedPostBuy, `${name}.observedPostBuy`, { min: 0, max: 1000000 });
    if (observedPostBuy !== undefined) out.observedPostBuy = observedPostBuy;
    const observationSigma = finiteNumber(item.observationSigma, `${name}.observationSigma`, { min: 0, max: 1000000 });
    if (observationSigma !== undefined) out.observationSigma = observationSigma;
    if (observedPostBuy !== undefined && (observationSigma === undefined || observationSigma <= 0)) {
      throw codedError(`${name}.observationSigma must be greater than 0 when observedPostBuy is set`);
    }
    const spendSigmaFloor = finiteNumber(item.spendSigmaFloor, `${name}.spendSigmaFloor`, { min: 0, max: 1000000 });
    if (spendSigmaFloor !== undefined) out.spendSigmaFloor = spendSigmaFloor;
    smoothPriorFields(item, out, name);
    if (item.players !== undefined && item.players !== null) {
      if (!Array.isArray(item.players)) throw codedError(`${name}.players must be an array`);
      if (item.players.length > MAX_SMOOTH_PLAYERS) {
        throw codedError(`${name}.players has too many entries (max ${MAX_SMOOTH_PLAYERS})`);
      }
      if (item.players.length > 0) {
        playerMode = true;
        const players = item.players.map((player, playerIndex) =>
          normalizeSmoothPlayer(player, `${name}.players[${playerIndex}]`)
        );
        if (index === 0) {
          firstPlayerKeys = players.map(player => player.playerId || player.name || null);
        } else if (firstPlayerKeys !== null) {
          if (players.length !== firstPlayerKeys.length) {
            throw codedError(`${name}.players count differs from the first round`);
          }
          players.forEach((player, playerIndex) => {
            const key = player.playerId || player.name || null;
            if (key && firstPlayerKeys[playerIndex] && key !== firstPlayerKeys[playerIndex]) {
              throw codedError(
                `${name}.players[${playerIndex}] identity differs from the first round (keep player order consistent)`
              );
            }
          });
        }
        out.players = players;
      }
    }
    return out;
  });
  if (playerMode) {
    const missing = rounds.findIndex(round => !Array.isArray(round.players) || round.players.length === 0);
    if (missing !== -1) {
      throw codedError('player-aware smoothing requires per-player inputs on every round');
    }
  }
  const result = { rounds };
  if (src.config !== undefined && src.config !== null) {
    result.config = normalizeSmoothConfig(src.config, 'config');
  }
  return result;
}

function positiveNumber(value, name, { max = 1000000 } = {}) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw codedError(`${name} must be a finite number`);
  if (value <= 0) throw codedError(`${name} must be greater than 0`);
  if (value > max) throw codedError(`${name} must be between 0 and ${max}`);
  return value;
}

function normalizeSmoothConfig(raw, name = 'config') {
  if (!isPlainObject(raw)) throw codedError(`${name} must be an object`);
  assertAllowedKeys(raw, SMOOTH_CONFIG_FIELDS, name);
  if (Object.prototype.hasOwnProperty.call(raw, '__proto__')) throw codedError(`${name} is invalid`);
  const config = {};
  const gridStep = finiteNumber(raw.gridStep, `${name}.gridStep`, { min: 1, max: 100000 });
  if (gridStep !== undefined) config.gridStep = gridStep;
  const maxCash = finiteNumber(raw.maxCash, `${name}.maxCash`, { min: 1, max: 5000000 });
  if (maxCash !== undefined) config.maxCash = maxCash;
  const low = finiteNumber(raw.intervalLowQuantile, `${name}.intervalLowQuantile`, { min: 0, max: 1 });
  const high = finiteNumber(raw.intervalHighQuantile, `${name}.intervalHighQuantile`, { min: 0, max: 1 });
  if (low !== undefined && high !== undefined && low >= high) {
    throw codedError(`${name}.intervalLowQuantile must be smaller than intervalHighQuantile`);
  }
  if (low !== undefined) config.intervalLowQuantile = low;
  if (high !== undefined) config.intervalHighQuantile = high;
  const initialPreMean = finiteNumber(raw.initialPreMean, `${name}.initialPreMean`, { min: 0, max: 1000000 });
  if (initialPreMean !== undefined) config.initialPreMean = initialPreMean;
  const initialPreSigma = finiteNumber(raw.initialPreSigma, `${name}.initialPreSigma`, { min: 0.0001, max: 1000000 });
  if (initialPreSigma !== undefined) config.initialPreSigma = initialPreSigma;
  const useIntervalCalibration = boolValue(raw.useIntervalCalibration, `${name}.useIntervalCalibration`);
  if (useIntervalCalibration !== undefined) config.useIntervalCalibration = useIntervalCalibration;
  if (raw.intervalCalibration !== undefined && raw.intervalCalibration !== null) {
    if (!isPlainObject(raw.intervalCalibration)) {
      throw codedError(`${name}.intervalCalibration must be an object`);
    }
    config.intervalCalibration = cleanBoundedValue(raw.intervalCalibration, `${name}.intervalCalibration`);
  }
  const playerParticles = finiteNumber(raw.playerParticles, `${name}.playerParticles`, {
    integer: true,
    min: 16,
    max: 4096
  });
  if (playerParticles !== undefined) config.playerParticles = playerParticles;
  const playerTrajectories = finiteNumber(raw.playerTrajectories, `${name}.playerTrajectories`, {
    integer: true,
    min: 16,
    max: 4096
  });
  if (playerTrajectories !== undefined) config.playerTrajectories = playerTrajectories;
  const playerCashCap = finiteNumber(raw.playerCashCap, `${name}.playerCashCap`, { min: 1, max: 5000000 });
  if (playerCashCap !== undefined) config.playerCashCap = playerCashCap;
  const playerSeed = finiteNumber(raw.playerSeed, `${name}.playerSeed`, {
    integer: true,
    min: 0,
    max: Number.MAX_SAFE_INTEGER
  });
  if (playerSeed !== undefined) config.playerSeed = playerSeed;
  if ((config.maxCash ?? 80000) < (config.gridStep ?? 250)) {
    throw codedError(`${name}.maxCash must be >= gridStep`);
  }
  return config;
}

function normalizeSessionSmoothRoundSelection(raw) {
  if (raw === undefined || raw === null) return undefined;
  if (Array.isArray(raw)) {
    if (raw.length === 0) throw codedError('rounds selection array must not be empty');
    if (raw.length > MAX_SMOOTH_ROUNDS) throw codedError(`too many rounds selected (max ${MAX_SMOOTH_ROUNDS})`);
    const rounds = raw.map((item, index) =>
      finiteNumber(item, `rounds[${index}]`, { required: true, integer: true, min: 1, max: 10000 })
    );
    return [...new Set(rounds)].sort((a, b) => a - b);
  }
  if (!isPlainObject(raw)) throw codedError('rounds must be an array of round numbers or {from?, to?}');
  assertAllowedKeys(raw, new Set(['from', 'to']), 'rounds');
  const from = finiteNumber(raw.from, 'rounds.from', { integer: true, min: 1, max: 10000 });
  const to = finiteNumber(raw.to, 'rounds.to', { integer: true, min: 1, max: 10000 });
  if (from === undefined && to === undefined) throw codedError('rounds range needs at least one of from/to');
  if (from !== undefined && to !== undefined && from > to) throw codedError('rounds.from must be <= rounds.to');
  const out = {};
  if (from !== undefined) out.from = from;
  if (to !== undefined) out.to = to;
  return out;
}

function normalizeSessionSmoothSubject(raw) {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (SUBJECT_SHORTCUTS.has(trimmed)) return SUBJECT_SHORTCUTS.get(trimmed);
    const side = normalizeSideValue(trimmed);
    if (SIDES.has(side)) return side;
    throw codedError(`invalid subject string: ${raw}`);
  }
  if (!isPlainObject(raw)) throw codedError('subject must be a string or object');
  const subjects = normalizeSubjects([raw]);
  return subjects?.[0];
}

function normalizeSessionSmoothOptions(raw) {
  if (raw === undefined || raw === null) return undefined;
  const src = requireObject(raw, 'options');
  assertAllowedKeys(src, SMOOTH_OPTION_FIELDS, 'options');
  const out = {};
  for (const [key, label] of [
    ['useLedgerObservations', 'useLedgerObservations'],
    ['useRawSnapshots', 'useRawSnapshots'],
    ['includeManualObservations', 'includeManualObservations']
  ]) {
    const value = boolValue(src[key], `options.${label}`);
    if (value !== undefined) out[key] = value;
  }
  const playerMode = cleanString(src.playerMode, 'options.playerMode', { max: 16 });
  if (playerMode !== undefined) {
    const normalized = playerMode.toLowerCase();
    if (!['auto', 'team', 'player'].includes(normalized)) {
      throw codedError('options.playerMode must be auto, team or player');
    }
    out.playerMode = normalized;
  }
  const attribution = cleanString(src.playerAttribution, 'options.playerAttribution', { max: 16 });
  if (attribution !== undefined) {
    const normalized = attribution.toLowerCase();
    if (!['observed', 'anonymous'].includes(normalized)) {
      throw codedError('options.playerAttribution must be observed or anonymous');
    }
    out.playerAttribution = normalized;
  }
  const causalPrior = cleanString(src.causalPrior, 'options.causalPrior', { max: 16 });
  if (causalPrior !== undefined) {
    const normalized = causalPrior.toLowerCase();
    if (!['none', 'caller', 'prefix'].includes(normalized)) {
      throw codedError('options.causalPrior must be none, caller or prefix');
    }
    out.causalPrior = normalized;
  }
  for (const key of [
    'teamObservationSigma',
    'playerObservationSigma',
    'manualObservationSigma',
    'callerObservationSigma'
  ]) {
    const value = positiveNumber(src[key], `options.${key}`);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

function normalizeSessionSmoothPrior(raw, name) {
  if (!isPlainObject(raw)) throw codedError(`${name} must be an object`);
  assertAllowedKeys(raw, SMOOTH_PRIOR_FIELDS, name);
  const out = {
    round: finiteNumber(raw.round, `${name}.round`, { required: true, integer: true, min: 1, max: 10000 })
  };
  for (const [priorKey, sigmaKey] of [
    ['preBuyPrior', 'preBuyPriorSigma'],
    ['postBuyPrior', 'postBuyPriorSigma']
  ]) {
    const prior = finiteNumber(raw[priorKey], `${name}.${priorKey}`, { min: 0, max: 1000000 });
    const sigma = positiveNumber(raw[sigmaKey], `${name}.${sigmaKey}`);
    if (prior !== undefined) {
      if (sigma === undefined) throw codedError(`${name}.${sigmaKey} is required when ${priorKey} is supplied`);
      out[priorKey] = prior;
      out[sigmaKey] = sigma;
    } else if (sigma !== undefined) {
      out[sigmaKey] = sigma;
    }
  }
  const spendRatioMean = finiteNumber(raw.spendRatioMean, `${name}.spendRatioMean`, { min: 0, max: 1 });
  if (spendRatioMean !== undefined) out.spendRatioMean = spendRatioMean;
  const spendRatioSigma = positiveNumber(raw.spendRatioSigma, `${name}.spendRatioSigma`);
  if (spendRatioSigma !== undefined) out.spendRatioSigma = spendRatioSigma;
  return out;
}

function normalizeSessionSmoothObservationPlayer(raw, name) {
  if (!isPlainObject(raw)) throw codedError(`${name} must be an object`);
  assertAllowedKeys(raw, SMOOTH_OBSERVATION_PLAYER_FIELDS, name);
  const playerId = cleanString(raw.playerId, `${name}.playerId`, { max: 64 });
  const playerName = cleanString(raw.name, `${name}.name`, { max: 80 });
  if (playerId === undefined && playerName === undefined) {
    throw codedError(`${name} needs playerId or name`);
  }
  const out = {};
  if (playerId !== undefined) out.playerId = playerId;
  if (playerName !== undefined) out.name = playerName;
  const postBuy = finiteNumber(raw.postBuy, `${name}.postBuy`, { min: 0, max: 1000000 });
  if (postBuy !== undefined) out.postBuy = postBuy;
  const sigma = positiveNumber(raw.sigma, `${name}.sigma`);
  if (sigma !== undefined) out.sigma = sigma;
  return out;
}

function normalizeSessionSmoothObservation(raw, name) {
  if (!isPlainObject(raw)) throw codedError(`${name} must be an object`);
  assertAllowedKeys(raw, SMOOTH_OBSERVATION_FIELDS, name);
  const out = {
    round: finiteNumber(raw.round, `${name}.round`, { required: true, integer: true, min: 1, max: 10000 })
  };
  const teamPostBuy = finiteNumber(raw.teamPostBuy, `${name}.teamPostBuy`, { min: 0, max: 1000000 });
  if (teamPostBuy !== undefined) out.teamPostBuy = teamPostBuy;
  const teamSigma = positiveNumber(raw.teamSigma, `${name}.teamSigma`);
  if (teamSigma !== undefined) out.teamSigma = teamSigma;
  if (raw.players !== undefined && raw.players !== null) {
    if (!Array.isArray(raw.players)) throw codedError(`${name}.players must be an array`);
    if (raw.players.length > MAX_SMOOTH_OBSERVATION_PLAYERS) {
      throw codedError(`${name}.players has too many entries (max ${MAX_SMOOTH_OBSERVATION_PLAYERS})`);
    }
    out.players = raw.players.map((player, index) =>
      normalizeSessionSmoothObservationPlayer(player, `${name}.players[${index}]`)
    );
  }
  return out;
}

function normalizeSessionSmoothInput(raw) {
  const src = requireObject(raw, 'session.smooth request');
  assertAllowedKeys(src, SESSION_SMOOTH_FIELDS, 'session.smooth request');
  const out = {};
  if (src.sessionId !== undefined && src.sessionId !== null && src.sessionId !== '') {
    out.sessionId = cleanString(src.sessionId, 'sessionId', {
      required: true,
      max: 100,
      pattern: SAFE_SESSION_ID
    });
  }
  if (src.side !== undefined && src.side !== null && src.side !== '') {
    if (typeof src.side !== 'string') throw codedError('side must be a string');
    const side = normalizeSideValue(src.side);
    if (!SIDES.has(side)) throw codedError('side must be CT or T');
    out.side = side;
  }
  const subject = normalizeSessionSmoothSubject(src.subject);
  if (subject !== undefined) out.subject = subject;
  const rounds = normalizeSessionSmoothRoundSelection(src.rounds);
  if (rounds !== undefined) out.rounds = rounds;
  const options = normalizeSessionSmoothOptions(src.options);
  if (options !== undefined) out.options = options;
  if (src.priors !== undefined && src.priors !== null) {
    if (!Array.isArray(src.priors)) throw codedError('priors must be an array');
    if (src.priors.length > MAX_SMOOTH_PRIORS) throw codedError(`too many priors (max ${MAX_SMOOTH_PRIORS})`);
    const seen = new Set();
    const priors = src.priors.map((item, index) => {
      const prior = normalizeSessionSmoothPrior(item, `priors[${index}]`);
      if (seen.has(prior.round)) throw codedError(`duplicate priors entry for round ${prior.round}`);
      seen.add(prior.round);
      return prior;
    });
    out.priors = priors;
  }
  if (src.observations !== undefined && src.observations !== null) {
    if (!Array.isArray(src.observations)) throw codedError('observations must be an array');
    if (src.observations.length > MAX_SMOOTH_OBSERVATIONS) {
      throw codedError(`too many observations (max ${MAX_SMOOTH_OBSERVATIONS})`);
    }
    const seen = new Set();
    const observations = src.observations.map((item, index) => {
      const obs = normalizeSessionSmoothObservation(item, `observations[${index}]`);
      if (seen.has(obs.round)) throw codedError(`duplicate observations entry for round ${obs.round}`);
      seen.add(obs.round);
      return obs;
    });
    out.observations = observations;
  }
  if (src.config !== undefined && src.config !== null) {
    out.config = normalizeSmoothConfig(src.config, 'config');
  }
  return out;
}

module.exports = {
  ECONOMY_FEATURES,
  FEATURE_ERROR_CODES,
  FEATURE_METHODS,
  BASIS_VALUES,
  SOURCE_VALUES,
  SUBJECT_SHORTCUTS,
  codedError,
  redactText,
  safeEconomyError,
  economyFeaturesFromHello,
  economyUnsupportedError,
  normalizeSubjects,
  normalizeEstimateOptions,
  normalizeForecastScenario,
  normalizeForecastOptions,
  normalizeEstimateInput,
  normalizeForecastInput,
  normalizeObservationBatch,
  normalizeVisionBatch,
  normalizeObserveInput,
  normalizeStrategyInput,
  normalizeSmoothInput,
  normalizeSessionSmoothInput
};
