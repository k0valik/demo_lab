// Scripted fake Gegenschlag sidecar for client/service/UI tests: newline-delimited JSON over stdio.
// Shapes mirror the Gegenschlag protocol v0 contract (pinned engine commit f174ce9: TrackedValue snapshot,
// additive team/enemy fields, manual override schema, no-session/historical-session edge behavior).
// Usage: node fake-gegenschlag-engine.js [scenario] [--data-dir <dir>] [--cs2-dir <dir>] [--csgo-dir <dir>] [--port <n>]
// Scenarios: happy (default), no-session, events, crash-after-hello, crash-on-start, exit-on-hello,
//   hello-error, hello-timeout, slow-hello, malformed-hello, oversized-hello, chunked,
//   silent-after-hello, warning
// Env switches: FAKE_GEGENSCHLAG_SCENARIO, FAKE_GEGENSCHLAG_NO_SESSION, FAKE_GEGENSCHLAG_EMPTY,
//   FAKE_GEGENSCHLAG_DISCONNECTED, FAKE_GEGENSCHLAG_FAIL_METHOD, FAKE_GEGENSCHLAG_FAIL_CODE,
//   FAKE_GEGENSCHLAG_FAIL_MESSAGE, FAKE_GEGENSCHLAG_DUMP, FAKE_GEGENSCHLAG_LEAK_TOKEN,
//   FAKE_GEGENSCHLAG_CRASH_ONCE_FILE, FAKE_GEGENSCHLAG_CRASH_AFTER_MS,
//   FAKE_GEGENSCHLAG_HELLO_DELAY_MS, FAKE_GEGENSCHLAG_FEATURES, FAKE_GEGENSCHLAG_OVERRIDES_FILE
const fs = require('fs');
const os = require('os');
const path = require('path');

const START_MS = Date.now();
const LOCAL_STEAMID = '76561198000000001';
const SESSION_ID = 'sess-fake-001';
const HISTORICAL_SESSION_ID = 'sess-fake-old';
const SAFE_SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/;

function parseArgs(argv) {
  const out = { positional: [], flags: {} };
  const valued = new Set(['--data-dir', '--cs2-dir', '--csgo-dir', '--port', '--config', '--scenario']);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq > 0) {
        out.flags[arg.slice(0, eq)] = arg.slice(eq + 1);
      } else if (valued.has(arg)) {
        out.flags[arg] = argv[++i];
      } else {
        out.flags[arg] = true;
      }
    } else {
      out.positional.push(arg);
    }
  }
  return out;
}

const parsed = parseArgs(process.argv.slice(2));
const dataDir = parsed.flags['--data-dir'] || process.env.GEGENSCHLAG_DATA_DIR || path.join(os.tmpdir(), 'fake-gegenschlag');
const scenario =
  parsed.flags['--scenario'] || parsed.positional[0] || process.env.FAKE_GEGENSCHLAG_SCENARIO || 'happy';
const bootPort = Number(parsed.flags['--port']) || 3791;
const envFlag = name => process.env[name] === '1';
const envNumber = (name, fallback) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};
const clone = value => JSON.parse(JSON.stringify(value));

function tv(value, source = 'gsi', confidence = 'high', assumptions) {
  const out = { value, source, confidence };
  if (Array.isArray(assumptions) && assumptions.length) out.assumptions = [...assumptions];
  return out;
}

function unknown(assumptions) {
  return tv(null, 'unknown', 'unknown', assumptions);
}

function normalizeAssumptions(value) {
  if (typeof value === 'string') return value.trim() ? [value.trim()] : [];
  if (Array.isArray(value)) {
    const out = [];
    for (const item of value) {
      if (typeof item !== 'string') continue;
      const trimmed = item.trim();
      if (trimmed && !out.includes(trimmed)) out.push(trimmed);
    }
    return out;
  }
  return [];
}

function normalizeTag(value) {
  if (typeof value !== 'string') return '';
  return value.trim().toLowerCase();
}

function optionalNotes(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function dumpRequest(method, params) {
  const file = process.env.FAKE_GEGENSCHLAG_DUMP;
  if (!file) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify({ method, params })}\n`);
  } catch {}
}

function send(payload, callback) {
  const line = `${JSON.stringify(payload)}\n`;
  if (scenario === 'chunked' && payload.id === 1) {
    process.stdout.write(line.slice(0, 11));
    setTimeout(() => process.stdout.write(line.slice(11), callback), 10);
    return;
  }
  if (callback) process.stdout.write(line, callback);
  else process.stdout.write(line);
}

function ok(id, result = {}) {
  send({ id, ok: true, result });
}

function fail(id, code, message, details) {
  const error = { code, message };
  if (details !== undefined) error.details = details;
  send({ id, ok: false, error });
}

function emitEvent(event, params, seq) {
  const message = { event, params };
  if (seq !== undefined) message.seq = seq;
  send(message);
}

function maybeFail(id, method) {
  if (process.env.FAKE_GEGENSCHLAG_FAIL_METHOD !== method) return false;
  fail(
    id,
    process.env.FAKE_GEGENSCHLAG_FAIL_CODE || 'FAKE_ERROR',
    process.env.FAKE_GEGENSCHLAG_FAIL_MESSAGE || `simulated failure for ${method}`,
    { method }
  );
  return true;
}

const hasSession = scenario !== 'no-session' && !envFlag('FAKE_GEGENSCHLAG_NO_SESSION');
const gsiState = {
  running: true,
  port: bootPort,
  boundAddr: `127.0.0.1:${bootPort}`,
  cfgPath: path.join(
    parsed.flags['--csgo-dir'] ? path.join(parsed.flags['--csgo-dir'], 'cfg') : dataDir,
    'gamestate_integration_Gegenschlag.cfg'
  ),
  cfgInstalled: false,
  cfgMatchesCurrent: false,
  requiresCs2Restart: false,
  observerMode: !!parsed.flags['--observer-mode'],
  localPlayerSteamId: hasSession ? LOCAL_STEAMID : null,
  lastPayloadAtMs: !hasSession || envFlag('FAKE_GEGENSCHLAG_DISCONNECTED') ? null : Date.now() - 500,
  payloadCount: !hasSession || envFlag('FAKE_GEGENSCHLAG_DISCONNECTED') ? 0 : 12,
  connected: hasSession && !envFlag('FAKE_GEGENSCHLAG_DISCONNECTED'),
  sessionId: hasSession ? SESSION_ID : null,
  warnings: []
};
const configureState = {
  port: gsiState.port,
  observerMode: gsiState.observerMode,
  cs2Dir: parsed.flags['--cs2-dir'] || null,
  cfgDir: parsed.flags['--csgo-dir'] ? path.join(parsed.flags['--csgo-dir'], 'cfg') : null
};
let snapshotSeq = 1;
let eventSeq = 0;
let overrides = {};
let overridesUpdatedAtMs = null;
let historicalOverrides = {};
if (process.env.FAKE_GEGENSCHLAG_OVERRIDES_FILE) {
  try {
    overrides = JSON.parse(fs.readFileSync(process.env.FAKE_GEGENSCHLAG_OVERRIDES_FILE, 'utf8')) || {};
    overridesUpdatedAtMs = Date.now();
  } catch {}
}

function featureList() {
  return (
    process.env.FAKE_GEGENSCHLAG_FEATURES ||
    'gsi,sessions,economy-ledger,suggestions,manual-overrides,vision-stub,rules-parity,replay-frames,enemy-priors,calibration,enemy-economy,obs-capture,economy-foundation,economy-forecast,economy-observations,economy-adaptive,economy-smoothing,vision-local-runtime'
  )
    .split(',')
    .map(item => item.trim())
    .filter(Boolean)
    .filter(feature => !(feature === 'obs-capture' && (scenario === 'capture-unsupported' || envFlag('FAKE_GEGENSCHLAG_CAPTURE_UNSUPPORTED'))));
}

function hasFeature(feature) {
  return featureList().includes(feature);
}

// --- Generic economy foundation (additive slice 5) fake state ---
const FOUNDATION_SESSION_ID = SESSION_ID;
const seenObservationBatches = new Set();
const observationState = {
  rounds: new Set(),
  batches: 0,
  conflicts: 0,
  rejections: 0,
  latestRound: null,
  revision: 0,
  sources: new Set(),
  observationsIngested: 0,
  observationsAccepted: 0,
  observationsRejected: 0,
  duplicatesRejected: 0,
  conflictsRecorded: 0,
  roundsCommitted: 0,
  killsObserved: 0,
  scoreboardRowsObserved: 0,
  directRowsObserved: 0,
  manualRowsIngested: 0
};
const adaptiveState = {
  updates: 0,
  global: { 'generic-rules': { count: 1992.0, meanReward: 0.48 } }
};
let behaviorOverlayState = null;
let foundationEstimateSeq = 0;
let foundationForecastSeq = 0;
let foundationObservationSeq = 0;

function emptyObservationSummary() {
  return {
    rounds: 0,
    batches: 0,
    conflicts: 0,
    rejections: 0,
    manualActive: Object.keys(overrides || {}).length > 0,
    evidence: {
      sources: [],
      observationsIngested: 0,
      observationsAccepted: 0,
      observationsRejected: 0,
      duplicatesRejected: 0,
      conflictsRecorded: 0,
      roundsCommitted: 0,
      killsObserved: 0,
      scoreboardRowsObserved: 0,
      directRowsObserved: 0
    },
    revision: 0
  };
}

function currentObservationSummary({ includeLatestRound = true } = {}) {
  const summary = {
    rounds: observationState.rounds.size,
    batches: observationState.batches,
    conflicts: observationState.conflicts,
    rejections: observationState.rejections,
    manualActive: Object.keys(overrides || {}).length > 0,
    evidence: {
      sources: [...observationState.sources].sort(),
      observationsIngested: observationState.observationsIngested,
      observationsAccepted: observationState.observationsAccepted,
      observationsRejected: observationState.observationsRejected,
      duplicatesRejected: observationState.duplicatesRejected,
      conflictsRecorded: observationState.conflictsRecorded,
      roundsCommitted: observationState.roundsCommitted,
      killsObserved: observationState.killsObserved,
      scoreboardRowsObserved: observationState.scoreboardRowsObserved,
      directRowsObserved: observationState.directRowsObserved
    },
    revision: observationState.revision
  };
  if (includeLatestRound && observationState.latestRound !== null) summary.latestRound = observationState.latestRound;
  return summary;
}

function adaptivePolicySummary() {
  return {
    version: 'adaptive-2025.12.1',
    arms: ['generic-rules', 'enemy-economy-particle', 'enemy-economy-intervals', 'static-prior'],
    updates: adaptiveState.updates,
    contextCount: 48,
    global: clone(adaptiveState.global)
  };
}

function selectedArmsMap() {
  const side = localObservedValues().side;
  const enemySide = side === 'CT' ? 'T' : 'CT';
  return { [`own:${side}`]: 'enemy-economy-particle', [`enemy:${enemySide}`]: 'enemy-economy-particle' };
}

function strategyVersions(strategyId = 'generic-rules') {
  if (strategyId === 'enemy-economy-particle') {
    return {
      strategyId,
      estimatorVersion: 'enemy-economy-2025.12.1',
      calibrationVersion: CALIBRATION_VERSION,
      rulesetVersion: 'cs2-2025.12'
    };
  }
  if (strategyId === 'scenario-rules') {
    return {
      strategyId,
      estimatorVersion: 'economy-scenario-forecast-2025.12.1',
      calibrationVersion: CALIBRATION_VERSION,
      rulesetVersion: 'cs2-2025.12'
    };
  }
  return {
    strategyId,
    estimatorVersion: 'economy-rules-baseline-2025.12.1',
    calibrationVersion: CALIBRATION_VERSION,
    rulesetVersion: 'cs2-2025.12'
  };
}

function strategyMethod(strategyId = 'generic-rules') {
  if (strategyId === 'enemy-economy-particle') return 'particle_filter';
  if (strategyId === 'enemy-economy-intervals') return 'rule_intervals';
  if (strategyId === 'static-prior') return 'static_prior';
  return 'generic_rules_baseline';
}

function foundationEvidence() {
  const summary = currentObservationSummary();
  return {
    sources: summary.evidence.sources.length ? [...summary.evidence.sources] : ['public', 'gsi', 'roster'],
    observationsIngested: summary.evidence.observationsIngested,
    observationsAccepted: summary.evidence.observationsAccepted,
    observationsRejected: summary.evidence.observationsRejected,
    duplicatesRejected: summary.evidence.duplicatesRejected,
    conflictsRecorded: summary.evidence.conflictsRecorded,
    roundsCommitted: 4,
    killsObserved: summary.evidence.killsObserved,
    scoreboardRowsObserved: summary.evidence.scoreboardRowsObserved,
    directRowsObserved: summary.evidence.directRowsObserved
  };
}

function foundationMoneyEstimate(point, low, high, source = 'inferred', confidence = 'low') {
  return { point, low, high, source, confidence };
}

function foundationMetric(point, low, high, { source = 'inferred', confidence = 'low', basis = 'calibrated_prior' } = {}) {
  return { point, low, high, source, confidence, basis };
}

function foundationTag(point, distribution, { source = 'inferred', confidence = 'low', basis = 'calibrated_prior' } = {}) {
  return { point, distribution, source, confidence, basis };
}

function canonicalSubject(subject) {
  if (typeof subject === 'string') {
    const trimmed = subject.trim();
    const map = {
      ownTeam: 'ownTeam',
      own_team: 'ownTeam',
      own: 'ownTeam',
      enemyTeam: 'enemyTeam',
      enemy_team: 'enemyTeam',
      enemy: 'enemyTeam',
      localPlayer: 'localPlayer',
      local_player: 'localPlayer',
      local: 'localPlayer'
    };
    if (!map[trimmed]) return { error: `invalid subject string: ${trimmed}` };
    return { kind: map[trimmed] };
  }
  if (!subject || typeof subject !== 'object' || Array.isArray(subject)) return { error: 'invalid subject' };
  const kind = subject.kind;
  if (!['ownTeam', 'enemyTeam', 'localPlayer', 'team', 'player'].includes(kind)) return { error: 'invalid subject kind' };
  const out = { kind };
  if (kind === 'team' || kind === 'player') {
    const side = String(subject.side || '').toUpperCase();
    if (side !== 'CT' && side !== 'T') return { error: 'subject side must be CT or T' };
    out.side = side;
    if (kind === 'player') {
      if (subject.playerId !== undefined) out.playerId = String(subject.playerId);
      if (subject.name !== undefined) out.name = String(subject.name);
      if (subject.slot !== undefined) out.slot = Number(subject.slot);
    }
  }
  return out;
}

function resolveSubject(subject) {
  const observedSide = localObservedValues().side;
  const enemySide = observedSide === 'CT' ? 'T' : 'CT';
  if (subject.kind === 'ownTeam') return { kind: 'team', side: observedSide };
  if (subject.kind === 'enemyTeam') return { kind: 'team', side: enemySide };
  if (subject.kind === 'localPlayer') {
    return { kind: 'player', side: observedSide, playerId: LOCAL_STEAMID, name: localObservedValues().name };
  }
  if (subject.kind === 'team') return { kind: 'team', side: subject.side };
  const out = { kind: 'player', side: subject.side };
  if (subject.playerId !== undefined) out.playerId = subject.playerId;
  if (subject.name !== undefined) out.name = subject.name;
  if (subject.slot !== undefined) out.slot = subject.slot;
  return out;
}

function buildEconomyEstimate(rawSubject, strategyId = 'generic-rules', round = 5) {
  const subject = canonicalSubject(rawSubject);
  const canonical = subject.error ? { kind: 'ownTeam' } : subject;
  const resolved = resolveSubject(canonical);
  const isEnemy = canonical.kind === 'enemyTeam' || (canonical.kind === 'team' && resolved.side !== localObservedValues().side);
  const isLocalPlayer = canonical.kind === 'localPlayer' || resolved.kind === 'player';
  const side = resolved.side || localObservedValues().side;
  const obs = localObservedValues();
  const base = isEnemy
    ? { preBuy: 15150, preLow: 10100, preHigh: 20200, post: 8500, postLow: 4000, postHigh: 13000, spent: 6650, spentLow: 3000, spentHigh: 10300, equip: 14500, equipLow: 9500, equipHigh: 19500 }
    : isLocalPlayer
      ? { preBuy: obs.money + 3500, preLow: obs.money + 3000, preHigh: obs.money + 4000, post: obs.money, postLow: obs.money, postHigh: obs.money, spent: 3500, spentLow: 3200, spentHigh: 3800, equip: obs.equipmentValue, equipLow: obs.equipmentValue, equipHigh: obs.equipmentValue }
      : { preBuy: 18650, preLow: 18100, preHigh: 19200, post: 10500, postLow: 6700, postHigh: 14300, spent: 8150, spentLow: 5000, spentHigh: 11000, equip: 19500, equipLow: 15000, equipHigh: 24000 };
  const direct = isLocalPlayer && typeof obs.money === 'number';
  const metricSource = direct ? 'gsi' : 'inferred';
  const metricConfidence = direct ? 'high' : 'low';
  const metricBasis = direct ? 'direct_observation' : 'calibrated_prior';
  const method = strategyMethod(strategyId);
  const basis = direct ? 'direct_observation' : 'calibrated_prior';
  const distribution = isEnemy
    ? { full: 60, half: 20, force: 10, eco: 10 }
    : { full: 78, half: 14, force: 5, eco: 3 };
  const normalizedDistribution = Object.fromEntries(Object.entries(distribution).map(([k, v]) => [k, v / 100]));
  return {
    subject: canonical,
    resolved,
    round,
    phase: 'freeze_end',
    metrics: {
      preBuyMoney: foundationMetric(base.preBuy, base.preLow, base.preHigh, { source: metricSource, confidence: metricConfidence, basis: metricBasis }),
      postBuyMoney: foundationMetric(base.post, base.postLow, base.postHigh, { source: metricSource, confidence: metricConfidence, basis: metricBasis }),
      spent: foundationMetric(base.spent, base.spentLow, base.spentHigh, { source: metricSource, confidence: metricConfidence, basis: metricBasis }),
      equipValue: foundationMetric(base.equip, base.equipLow, base.equipHigh, { source: metricSource, confidence: metricConfidence, basis: metricBasis })
    },
    tags: {
      teamBuyTag: foundationTag(isEnemy ? 'force' : 'full', normalizedDistribution, {
        source: metricSource,
        confidence: metricConfidence,
        basis: metricBasis
      })
    },
    players: [],
    source: metricSource,
    confidence: metricConfidence,
    basis,
    assumptions: [strategyId === 'generic-rules' ? 'generic rules-baseline method' : `${strategyId} estimator with calibrated prior`],
    unknowns: isEnemy
      ? [
          {
            path: 'estimate.enemyTeam.postBuyMoney',
            reason: 'hidden purchases/remaining cash not directly observed for all players',
            hint: 'Capture scoreboard money rows or enter manual enemy/team estimates'
          }
        ]
      : [],
    evidence: foundationEvidence(),
    versions: strategyVersions(strategyId),
    method,
    intervalNominalCoverage: 0.8
  };
}

function buildEstimateResult(params, sessionId) {
  const rawSubjects = Array.isArray(params.subjects) && params.subjects.length ? params.subjects : ['ownTeam', 'enemyTeam'];
  for (const raw of rawSubjects) {
    const canonical = canonicalSubject(raw);
    if (canonical.error) return { error: { code: 'INVALID_REQUEST', message: canonical.error } };
  }
  const strategyId = typeof params.strategy === 'string' && params.strategy ? params.strategy : 'generic-rules';
  if (!['generic-rules', 'enemy-economy-particle', 'enemy-economy-intervals', 'static-prior'].includes(strategyId)) {
    return { error: { code: 'STRATEGY_ERROR', message: `unknown estimator strategy: ${strategyId}` } };
  }
  const round = 5;
  const estimates = rawSubjects.map(raw => buildEconomyEstimate(raw, strategyId, round));
  const primary = estimates[0];
  return {
    result: {
      sessionId,
      round,
      estimates,
      evidence: { sources: primary.evidence.sources },
      assumptions: [...primary.assumptions],
      unknowns: [
        {
          path: 'estimate.enemyTeam.postBuyMoney',
          reason: 'hidden purchases/remaining cash not directly observed for all players',
          hint: 'Capture scoreboard money rows or enter manual enemy/team estimates'
        }
      ],
      versions: clone(primary.versions)
    }
  };
}

function foundationScenarioFromInput(raw, fallbackLabel = 'unit_win', fallbackWinner = 'CT') {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { label: fallbackLabel, probability: 0.5, winner: fallbackWinner, basis: 'speculative', assumptions: ['default transparent scenario probability'] };
  }
  const out = {
    label: typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : fallbackLabel
  };
  if (typeof raw.probability === 'number' && Number.isFinite(raw.probability)) out.probability = raw.probability;
  if (raw.winner === 'CT' || raw.winner === 'T') out.winner = raw.winner;
  if (typeof raw.planted === 'boolean') out.planted = raw.planted;
  if (typeof raw.defused === 'boolean') out.defused = raw.defused;
  if (typeof raw.exploded === 'boolean') out.exploded = raw.exploded;
  out.basis = typeof raw.basis === 'string' && raw.basis ? raw.basis : 'speculative';
  const assumptions = Array.isArray(raw.assumptions)
    ? raw.assumptions.filter(item => typeof item === 'string' && item.trim())
    : typeof raw.assumptions === 'string' && raw.assumptions.trim()
      ? [raw.assumptions.trim()]
      : [];
  out.assumptions = assumptions.length ? assumptions : ['default transparent scenario probability'];
  return out;
}

function foundationBranchMetrics(winner, side) {
  const won = !winner || winner === side;
  const pre = won ? 18250 : 13450;
  const post = won ? 6100 : 4200;
  return {
    nextRoundPreBuyMoney: foundationMetric(pre, Math.round(pre * 0.5), pre + 1200),
    nextRoundPostBuyMoney: foundationMetric(post, Math.max(0, post - 2500), post + 2500),
    nextRoundSpent: foundationMetric(pre - post, 3000, Math.min(pre, pre - post + 1800)),
    nextRoundEquipValue: foundationMetric(won ? 16250 : 12500, 5000, 20000),
    nextPreBuyMoney: foundationMetric(pre, Math.round(pre * 0.5), pre + 1200),
    roundEndCash: foundationMetric(pre, Math.round(pre * 0.5), pre + 1200)
  };
}

function buildForecastBranch(scenario, targetRound, resolved) {
  const side = resolved.side || localObservedValues().side;
  const calibrated = scenario.basis === 'calibrated_prior';
  const assumptions = calibrated
    ? [...(scenario.assumptions || [])]
    : [`scenario '${scenario.label}' uses speculative/transparent default assumptions`];
  return {
    scenario,
    targetRound,
    metrics: foundationBranchMetrics(scenario.winner, side),
    tags: {
      teamBuyTag: foundationTag('full', { full: 0.6, half: 0.2, force: 0.1, eco: 0.1 })
    },
    source: 'inferred',
    confidence: 'low',
    basis: scenario.basis || 'speculative',
    assumptions,
    unknowns: []
  };
}

function calibratedObjectiveFlags(side) {
  return side === 'T'
    ? { planted: true, defused: false, exploded: true }
    : { planted: true, defused: true, exploded: false };
}

function calibratedEliminationFlags(planted) {
  return { planted, defused: false, exploded: false };
}

function calibratedScenariosForSide(side) {
  const opponent = side === 'CT' ? 'T' : 'CT';
  const assumption =
    'probabilities from calibrated future-outcome model future-outcome-2025.12.2 using causal public context + estimated target/opponent pre-buy/equipment and planted/non-objective split (basis calibrated_prior, not observed outcome)';
  const scenarios = [];
  const push = (label, probability, winner, flags) => {
    if (probability <= 1e-9) return;
    scenarios.push(
      foundationScenarioFromInput({
        label,
        probability: Math.round(probability * 1e6) / 1e6,
        winner,
        ...flags,
        basis: 'calibrated_prior',
        assumptions: [assumption]
      })
    );
  };
  const pushElimination = (prefix, winner, winProbability, objectiveProbability, plantedProbability) => {
    const elimination = winProbability * (1 - objectiveProbability);
    if (elimination <= 1e-9) return;
    if (plantedProbability <= 0.02) {
      push(`${prefix}_no_plant`, elimination, winner, calibratedEliminationFlags(false));
    } else if (plantedProbability >= 0.98) {
      push(`${prefix}_planted`, elimination, winner, calibratedEliminationFlags(true));
    } else {
      push(`${prefix}_planted`, elimination * plantedProbability, winner, calibratedEliminationFlags(true));
      push(`${prefix}_no_plant`, elimination * (1 - plantedProbability), winner, calibratedEliminationFlags(false));
    }
  };
  const targetWin = 0.62;
  const objectiveGivenWin = side === 'T' ? 0.4 : 0.3;
  const objectiveGivenLoss = 0.25;
  const plantedGivenWin = side === 'T' ? 0.84 : 0.0;
  const plantedGivenLoss = opponent === 'T' ? 0.84 : 0.0;
  push('target_win_objective', targetWin * objectiveGivenWin, side, calibratedObjectiveFlags(side));
  pushElimination('target_win_elimination', side, targetWin, objectiveGivenWin, plantedGivenWin);
  push('target_loss_objective', (1 - targetWin) * objectiveGivenLoss, opponent, calibratedObjectiveFlags(opponent));
  pushElimination('target_loss_elimination', opponent, 1 - targetWin, objectiveGivenLoss, plantedGivenLoss);
  return scenarios;
}

function buildExpectedForecastBranch(branches, targetRound, options = {}) {
  const allScored = branches.length > 0 && branches.every(branch => typeof branch.scenario.probability === 'number');
  if (!allScored) return null;
  const calibrated = options.calibrated === true;
  const mixture = options.expectedIntervalMode !== 'envelope';
  const useCalibration = calibrated && mixture && options.useForecastIntervalCalibration !== false;
  const total = branches.reduce((sum, branch) => sum + branch.scenario.probability, 0) || 1;
  const weighted = field => {
    const point = branches.reduce((sum, branch) => sum + branch.metrics[field].point * branch.scenario.probability, 0) / total;
    const envelopeLow = Math.min(...branches.map(branch => branch.metrics[field].low));
    const envelopeHigh = Math.max(...branches.map(branch => branch.metrics[field].high));
    let low = envelopeLow;
    let high = envelopeHigh;
    const nominalCoverage = mixture ? 0.8 : 1.0;
    if (mixture) {
      const factor = useCalibration ? 0.55 : 0.7;
      low = Math.max(0, Math.round(point - factor * (point - envelopeLow)));
      high = Math.round(point + factor * (envelopeHigh - point));
    }
    const metric = foundationMetric(Math.round(point), low, high, {
      basis: calibrated ? 'calibrated_prior' : 'speculative'
    });
    if (calibrated) {
      metric.nominalCoverage = nominalCoverage;
      metric.assumptions = [];
      if (useCalibration) {
        metric.assumptions.push(
          `forecast interval calibrated by forecast-interval-conformal-2025.12.2 step ${options.step ?? 1} regime public role ${options.role || 'enemy'} target pre width_bucket 0 (lower x0.800, upper x0.800)`
        );
      }
    }
    return metric;
  };
  const intervalAssumption = calibrated
    ? mixture
      ? 'probability-weighted quantile mixture of branch metric distributions at quantiles 0.10/0.90 (nominal coverage 0.80)'
      : 'probability-weighted mixture of scenario branch point estimates; interval envelope spans branch scenarios (nominal coverage 1.00)'
    : 'probability-weighted mixture of scenario branch point estimates';
  const assumptions = calibrated
    ? [
        intervalAssumption,
        ...(useCalibration
          ? [
              `forecast interval calibrated by forecast-interval-conformal-2025.12.2 step ${options.step ?? 1} regime public role ${options.role || 'enemy'} target pre width_bucket 0 (lower x0.800, upper x0.800)`
            ]
          : []),
        'scenario probabilities use calibrated future-outcome model/context probabilities (causal estimates, not observed outcomes)'
      ]
    : ['probability-weighted mixture of scenario branch point estimates'];
  const basis = calibrated ? 'calibrated_prior' : 'speculative';
  return {
    scenario: { label: 'expected', probability: 1.0, basis },
    targetRound,
    metrics: { nextRoundPreBuyMoney: weighted('nextRoundPreBuyMoney') },
    tags: {},
    source: 'inferred',
    confidence: 'low',
    basis,
    assumptions,
    unknowns: []
  };
}

function buildForecastForSubject(rawSubject, fromRound, options = {}) {
  const subject = canonicalSubject(rawSubject);
  if (subject.error) return { error: subject.error };
  const resolved = resolveSubject(subject);
  const horizon = Number.isInteger(options.horizon) && options.horizon > 0 ? options.horizon : 1;
  const side = resolved.side || localObservedValues().side;
  const hasExplicitScenarios = Array.isArray(options.scenarios) && options.scenarios.length > 0;
  const requestedModel = options.futureOutcomeModel === 'speculative' ? 'speculative' : 'calibrated';
  const hasExplicitDefaults = options.defaultWinProbability !== undefined || options.defaultObjectiveProbability !== undefined;
  const calibrated = !hasExplicitScenarios && requestedModel === 'calibrated' && !hasExplicitDefaults;
  const expectedIntervalMode = options.expectedIntervalMode === 'envelope' ? 'envelope' : 'quantile_mixture';
  const useForecastIntervalCalibration = options.useForecastIntervalCalibration !== false;
  const initialScenarios = hasExplicitScenarios
    ? options.scenarios.map(item => foundationScenarioFromInput(item))
    : calibrated
      ? calibratedScenariosForSide(side)
      : [
          foundationScenarioFromInput({ label: 'target_win_objective', probability: 0.5 * (options.defaultObjectiveProbability ?? 0.3), winner: side, planted: true, defused: side === 'CT', basis: 'speculative' }),
          foundationScenarioFromInput({ label: 'target_win_elimination', probability: 0.5 * (1 - (options.defaultObjectiveProbability ?? 0.3)), winner: side, basis: 'speculative' }),
          foundationScenarioFromInput({ label: 'target_loss_objective', probability: 0.5 * (options.defaultObjectiveProbability ?? 0.3), winner: side === 'CT' ? 'T' : 'CT', planted: true, exploded: side === 'T', basis: 'speculative' }),
          foundationScenarioFromInput({ label: 'target_loss_elimination', probability: 0.5 * (1 - (options.defaultObjectiveProbability ?? 0.3)), winner: side === 'CT' ? 'T' : 'CT', basis: 'speculative' })
        ];
  const role = subject.kind === 'ownTeam' || subject.kind === 'localPlayer' ? 'own' : 'enemy';
  const expectedOptions = { calibrated, expectedIntervalMode, useForecastIntervalCalibration, role };
  const steps = [];
  let previousBranches = initialScenarios.map(scenario => buildForecastBranch(scenario, fromRound + 1, resolved));
  if (horizon > 1) {
    const futureSteps = Array.isArray(options.futureStepScenarios) ? options.futureStepScenarios : [];
    for (let step = 1; step <= horizon; step++) {
      const targetRound = fromRound + step;
      let branches;
      if (step === 1) {
        branches = previousBranches;
      } else {
        const supplied = Array.isArray(futureSteps[step - 2]) && futureSteps[step - 2].length ? futureSteps[step - 2] : null;
        const stepScenarios = supplied
          ? supplied.map(item => foundationScenarioFromInput(item))
          : calibrated
            ? calibratedScenariosForSide(side)
            : [
                foundationScenarioFromInput({ label: 'win', probability: 0.5, winner: side, basis: 'speculative' }),
                foundationScenarioFromInput({ label: 'loss', probability: 0.5, winner: side === 'CT' ? 'T' : 'CT', basis: 'speculative' })
              ];
        const parentBranches = previousBranches;
        branches = [];
        for (const parent of parentBranches) {
          for (const child of stepScenarios) {
            const probability =
              typeof child.probability === 'number' && typeof parent.scenario.probability === 'number'
                ? child.probability * parent.scenario.probability
                : undefined;
            const scenario = {
              ...child,
              label: `${parent.scenario.label}>${child.label}`,
              ...(probability !== undefined ? { probability: Math.round(probability * 1e6) / 1e6 } : {})
            };
            branches.push(buildForecastBranch(scenario, targetRound, resolved));
          }
        }
      }
      const expected = buildExpectedForecastBranch(branches, targetRound, { ...expectedOptions, step });
      steps.push({
        step,
        targetRound,
        branches,
        ...(expected ? { expected } : {}),
        assumptions:
          step > 1
            ? [calibrated ? 'future outcome probabilities use calibrated outcome model (causal estimates)' : 'future round outcome probabilities are speculative']
            : ['current round outcome not observed'],
        unknowns: []
      });
      previousBranches = branches;
    }
  }
  const terminalTarget = fromRound + horizon;
  const branches = previousBranches;
  const expected = buildExpectedForecastBranch(branches, terminalTarget, expectedOptions);
  const calibratedAssumption =
    'probabilities from calibrated future-outcome model future-outcome-2025.12.2 using causal public context + estimated target/opponent pre-buy/equipment and planted/non-objective split (basis calibrated_prior, not observed outcome)';
  const forecastAssumptions = calibrated
    ? ['current round outcome not observed', calibratedAssumption]
    : ['current round outcome not observed'];
  const adaptiveContext = {
    side: resolved.side || localObservedValues().side,
    roundBucket: 'mid',
    scoreState: 'tied',
    lossStreakBin: '0',
    subjectKind: resolved.kind === 'player' ? 'player' : 'team',
    evidence: ['forecast'],
    ownSide: subject.kind === 'ownTeam' || subject.kind === 'localPlayer'
  };
  return {
    forecast: {
      subject,
      resolved,
      fromRound,
      targetRound: terminalTarget,
      horizon,
      branches,
      ...(expected ? { expected } : {}),
      ...(horizon > 1 ? { horizonSteps: steps } : {}),
      source: 'inferred',
      confidence: 'low',
      basis: calibrated ? 'calibrated_prior' : 'speculative',
      ...(calibrated ? { outcomeModelVersion: 'future-outcome-2025.12.2' } : {}),
      evidence: { sources: ['forecast_scenario'] },
      method: 'rule_scenario',
      versions: strategyVersions('scenario-rules'),
      assumptions: forecastAssumptions,
      unknowns: [],
      intervalNominalCoverage: expectedIntervalMode === 'envelope' && calibrated ? 1.0 : 0.8,
      adaptiveContext
    }
  };
}

function buildForecastResult(params, sessionId) {
  const rawSubjects = Array.isArray(params.subjects) && params.subjects.length ? params.subjects : ['ownTeam', 'enemyTeam'];
  const options = params.options && typeof params.options === 'object' && !Array.isArray(params.options) ? params.options : {};
  const horizon = options.horizon === undefined ? 1 : Number(options.horizon);
  if (!Number.isInteger(horizon) || horizon < 1 || horizon > 4) {
    return { error: { code: 'INVALID_REQUEST', message: 'horizon must be between 1 and 4' } };
  }
  if (horizon > 1 && options.includeNextBuy === false) {
    return { error: { code: 'INVALID_REQUEST', message: 'horizon > 1 requires includeNextBuy=true' } };
  }
  if (options.futureOutcomeModel !== undefined && !['calibrated', 'speculative'].includes(options.futureOutcomeModel)) {
    return { error: { code: 'INVALID_REQUEST', message: 'options.futureOutcomeModel must be calibrated or speculative' } };
  }
  if (options.expectedIntervalMode !== undefined && !['quantile_mixture', 'envelope'].includes(options.expectedIntervalMode)) {
    return { error: { code: 'INVALID_REQUEST', message: 'options.expectedIntervalMode must be quantile_mixture or envelope' } };
  }
  if (options.useForecastIntervalCalibration !== undefined && typeof options.useForecastIntervalCalibration !== 'boolean') {
    return { error: { code: 'INVALID_REQUEST', message: 'options.useForecastIntervalCalibration must be boolean' } };
  }
  const forecasts = [];
  for (const raw of rawSubjects) {
    const built = buildForecastForSubject(raw, 5, options);
    if (built.error) return { error: { code: 'INVALID_REQUEST', message: built.error } };
    forecasts.push(built.forecast);
  }
  const primary = forecasts[0];
  return {
    result: {
      sessionId,
      fromRound: 5,
      forecasts,
      evidence: { sources: ['forecast_scenario'] },
      assumptions: primary?.assumptions || ['current round outcome not observed'],
      unknowns: [],
      versions: strategyVersions('scenario-rules')
    }
  };
}

function strategyResult() {
  return {
    defaultEstimator: 'generic-rules',
    defaultForecaster: 'scenario-rules',
    estimators: [
      {
        id: 'generic-rules',
        description: 'Deterministic rules + calibrated behavior mean-field baseline for any team/player subject',
        kind: 'estimator',
        basis: 'calibrated_prior',
        versions: strategyVersions('generic-rules')
      },
      {
        id: 'enemy-economy-particle',
        description: 'Adapted legacy enemy-economy particle_filter estimator via generic subject/observation API',
        kind: 'estimator',
        basis: 'calibrated_prior',
        versions: strategyVersions('enemy-economy-particle')
      }
    ],
    forecasters: [
      {
        id: 'scenario-rules',
        description: 'Deterministic rules + calibrated behavior scenario/horizon forecaster',
        kind: 'forecaster',
        basis: 'calibrated_prior',
        versions: strategyVersions('scenario-rules')
      }
    ],
    adaptivePolicy: adaptivePolicySummary(),
    behaviorOverlay: behaviorOverlayState ? clone(behaviorOverlayState) : null,
    observationSummary: currentObservationSummary(),
    selectedArms: selectedArmsMap()
  };
}

function validateFakeObservationBatch(batch, index) {
  if (!batch || typeof batch !== 'object' || Array.isArray(batch)) return { error: `batches[${index}] must be an object` };
  if (typeof batch.batchId !== 'string' || !batch.batchId.trim() || batch.batchId.length > 128) return { error: `batches[${index}].batchId invalid` };
  if (!Number.isInteger(batch.round) || batch.round < 1 || batch.round > 10000) return { error: `batches[${index}].round invalid` };
  if (typeof batch.moment !== 'string' || !batch.moment.trim()) return { error: `batches[${index}].moment invalid` };
  if (typeof batch.channel !== 'string' || !batch.channel.trim()) return { error: `batches[${index}].channel invalid` };
  if (typeof batch.confidence !== 'number' || !Number.isFinite(batch.confidence) || batch.confidence < 0 || batch.confidence > 1) {
    return { error: `batches[${index}].confidence must be 0..=1` };
  }
  if (!Array.isArray(batch.observations)) return { error: `batches[${index}].observations must be an array` };
  if (batch.observations.length > 256) return { error: `batches[${index}].observations too many` };
  for (const [obsIndex, obs] of batch.observations.entries()) {
    if (!obs || typeof obs !== 'object' || Array.isArray(obs)) return { error: `observation ${obsIndex} invalid` };
    if (typeof obs.type !== 'string' || !obs.type) return { error: `observation ${obsIndex}.type missing` };
  }
  return null;
}

function visionParamsToBatch(vision, index) {
  if (!vision || typeof vision !== 'object' || Array.isArray(vision)) return { error: `visionBatches[${index}] must be an object` };
  if (!Number.isInteger(vision.round) || vision.round < 1 || vision.round > 10000) return { error: `visionBatches[${index}].round invalid` };
  const batch = vision.batch;
  if (!batch || typeof batch !== 'object' || Array.isArray(batch)) return { error: `visionBatches[${index}].batch invalid` };
  if (typeof batch.confidence !== 'number' || !Number.isFinite(batch.confidence) || batch.confidence < 0 || batch.confidence > 1) {
    return { error: `visionBatches[${index}].batch.confidence must be 0..=1` };
  }
  if (!Array.isArray(batch.observations)) return { error: `visionBatches[${index}].batch.observations invalid` };
  const source = typeof batch.source === 'string' && batch.source ? batch.source : 'vision';
  return {
    batch: {
      batchId: `vision-${batch.seq ?? index}-${source}`,
      round: vision.round,
      moment: typeof vision.moment === 'string' && vision.moment ? vision.moment : 'freeze_end',
      observedAtMs: Number.isFinite(batch.observedAtMs) ? batch.observedAtMs : Date.now(),
      source: 'vision',
      channel: 'vision_bridge',
      confidence: batch.confidence,
      observations: batch.observations.map(entry => {
        const key = entry && typeof entry === 'object' && !Array.isArray(entry) ? Object.keys(entry)[0] : null;
        if (key === 'killfeedKill') return { type: 'kill', source: 'vision', confidence: Number(entry[key]?.confidence ?? batch.confidence) };
        if (key === 'scoreboardRow') {
          const row = entry[key] || {};
          return {
            type: 'scoreboardRow',
            moment: 'freeze_end',
            playerId: row.steamidOrName || row.identityKey,
            name: row.canonicalName || row.steamidOrName,
            side: row.side === 'CT' || row.side === 'T' ? row.side : undefined,
            kills: Number.isFinite(row.kills) ? row.kills : undefined,
            deaths: Number.isFinite(row.deaths) ? row.deaths : undefined,
            money: Number.isFinite(row.money) ? row.money : undefined,
            equipmentValue: Number.isFinite(row.equipmentValue) ? row.equipmentValue : undefined,
            source: 'vision',
            confidence: Number(row.confidence ?? batch.confidence)
          };
        }
        if (key === 'bombEvent') {
          const bomb = entry[key] || {};
          return { type: 'bomb', kind: bomb.kind || 'planted', source: 'vision', confidence: Number(bomb.confidence ?? batch.confidence) };
        }
        return { type: 'nameMention', text: entry?.[key]?.text || 'unknown', source: 'vision', confidence: Number(entry?.[key]?.confidence ?? batch.confidence) };
      })
    }
  };
}

function observeResult(params, sessionId) {
  const rawBatches = Array.isArray(params.batches) ? params.batches : [];
  const rawVision = Array.isArray(params.visionBatches) ? params.visionBatches : [];
  if (rawBatches.length + rawVision.length === 0) {
    return { error: { code: 'INVALID_REQUEST', message: 'batches or visionBatches must supply at least one observation batch' } };
  }
  if (rawBatches.length + rawVision.length > 64) {
    return { error: { code: 'INVALID_REQUEST', message: 'at most 64 observation batches per request' } };
  }
  const batches = [];
  for (const [index, batch] of rawBatches.entries()) {
    const problem = validateFakeObservationBatch(batch, index);
    if (problem) return { error: { code: 'INVALID_REQUEST', message: problem.error } };
    batches.push(clone(batch));
  }
  for (const [index, vision] of rawVision.entries()) {
    const adapted = visionParamsToBatch(vision, index);
    if (adapted.error) return { error: { code: 'INVALID_REQUEST', message: adapted.error } };
    batches.push(adapted.batch);
  }
  const reports = [];
  let updatesScored = 0;
  let anyAccepted = false;
  for (const batch of batches) {
    const batchConfidence = Number(batch.confidence);
    const duplicate = seenObservationBatches.has(batch.batchId);
    const total = batch.observations.length;
    let accepted = 0;
    let rejected = 0;
    let duplicates = 0;
    if (duplicate) {
      duplicates = total;
      observationState.duplicatesRejected += total;
    } else {
      seenObservationBatches.add(batch.batchId);
      observationState.batches += 1;
      observationState.rounds.add(batch.round);
      observationState.latestRound = Math.max(observationState.latestRound ?? 0, batch.round);
      if (typeof batch.source === 'string' && batch.source) observationState.sources.add(batch.source.toLowerCase());
      if (typeof batch.channel === 'string' && batch.channel) observationState.sources.add(batch.channel.toLowerCase());
      for (const obs of batch.observations) {
        observationState.observationsIngested += 1;
        const obsConfidence = Number.isFinite(obs.confidence) ? obs.confidence : batchConfidence;
        if (obsConfidence < 0.35) {
          rejected += 1;
          observationState.observationsRejected += 1;
          observationState.rejections += 1;
          continue;
        }
        accepted += 1;
        observationState.observationsAccepted += 1;
        if (obs.type === 'kill') observationState.killsObserved += 1;
        if (obs.type === 'scoreboardRow') observationState.scoreboardRowsObserved += 1;
        if (obs.type === 'playerState') observationState.directRowsObserved += 1;
        if (obs.type === 'scoreboardRow' && (obs.preBuyMoney !== undefined || obs.spent !== undefined)) observationState.manualRowsIngested += 1;
        const trusted = (obs.source === 'gsi' || (obs.source === 'vision' && obsConfidence >= 0.6)) && ['scoreboardRow', 'playerState', 'roundOutcome'].includes(obs.type);
        if (trusted) updatesScored += 1;
      }
      if (accepted > 0) anyAccepted = true;
    }
    reports.push({
      batchId: batch.batchId,
      round: batch.round,
      accepted,
      rejected,
      duplicates,
      conflicts: 0
    });
  }
  if (anyAccepted) {
    observationState.revision += 1;
    adaptiveState.updates += 1;
    adaptiveState.global = { 'generic-rules': { count: Number(adaptiveState.updates), meanReward: 0.8 } };
    const accepted = observationState.observationsAccepted;
    behaviorOverlayState = {
      version: 'adaptive-behavior-2025.12.1',
      observations: accepted,
      buckets: { '*': { observations: Number(accepted), meanSpendRatio: 0.0, meanEquipRatio: 0.8 } },
      evidence: { sources: ['online_behavior'], observationsAccepted: accepted }
    };
  }
  const summary = currentObservationSummary();
  const snapshot = buildSnapshot(++snapshotSeq);
  return {
    result: {
      sessionId,
      reports,
      summary,
      adaptivePolicy: adaptivePolicySummary(),
      behaviorOverlay: behaviorOverlayState ? clone(behaviorOverlayState) : null,
      updatesScored,
      snapshot
    },
    reports,
    summary,
    updatesScored,
    snapshot
  };
}

function smoothRoundPriorFieldsValid(input, label) {
  for (const [priorKey, sigmaKey] of [
    ['preBuyPrior', 'preBuyPriorSigma'],
    ['postBuyPrior', 'postBuyPriorSigma']
  ]) {
    if (input[priorKey] !== undefined) {
      if (typeof input[priorKey] !== 'number' || !Number.isFinite(input[priorKey]) || input[priorKey] < 0) {
        return `${label}.${priorKey} invalid`;
      }
      if (typeof input[sigmaKey] !== 'number' || !Number.isFinite(input[sigmaKey]) || input[sigmaKey] <= 0) {
        return `${label}.${sigmaKey} must be > 0 when ${priorKey} is set`;
      }
    }
  }
  if (input.observedPostBuy !== undefined) {
    if (typeof input.observedPostBuy !== 'number' || !Number.isFinite(input.observedPostBuy) || input.observedPostBuy < 0) {
      return `${label}.observedPostBuy invalid`;
    }
    if (typeof input.observationSigma !== 'number' || !Number.isFinite(input.observationSigma) || input.observationSigma <= 0) {
      return `${label}.observationSigma must be > 0 when observedPostBuy is set`;
    }
  }
  return null;
}

function smoothPlayerInputValid(player, label) {
  if (!player || typeof player !== 'object' || Array.isArray(player)) return `${label} must be an object`;
  if (typeof player.income !== 'number' || !Number.isFinite(player.income)) return `${label}.income invalid`;
  if (player.incomeSigma !== undefined && (typeof player.incomeSigma !== 'number' || !Number.isFinite(player.incomeSigma) || player.incomeSigma < 0)) {
    return `${label}.incomeSigma invalid`;
  }
  if (typeof player.spendRatioMean !== 'number' || player.spendRatioMean < 0 || player.spendRatioMean > 1) {
    return `${label}.spendRatioMean invalid`;
  }
  if (typeof player.spendRatioSigma !== 'number' || !Number.isFinite(player.spendRatioSigma) || player.spendRatioSigma <= 0) {
    return `${label}.spendRatioSigma invalid`;
  }
  if (player.preReset !== undefined && (typeof player.preReset !== 'number' || !Number.isFinite(player.preReset) || player.preReset < 0)) {
    return `${label}.preReset invalid`;
  }
  const priorProblem = smoothRoundPriorFieldsValid(player, label);
  if (priorProblem) return priorProblem;
  return null;
}

function clampSmoothBand(band, cap) {
  const point = Math.min(Math.max(0, band.point), cap);
  const low = Math.min(Math.max(0, band.low), point);
  const high = Math.max(point, Math.min(cap, band.high));
  return { point, low, high };
}

function widenSmoothBand(band, factor, cap) {
  if (band.low === band.point && band.high === band.point) return clampSmoothBand(band, cap);
  return clampSmoothBand(
    {
      point: band.point,
      low: Math.round(band.point - factor * (band.point - band.low)),
      high: Math.round(band.point + factor * (band.high - band.point))
    },
    cap
  );
}

function smoothResult(params) {
  const rounds = params.rounds;
  if (!Array.isArray(rounds) || rounds.length === 0) {
    return { error: { code: 'INVALID_REQUEST', message: 'rounds must supply at least one smoothing round input' } };
  }
  const config = params.config && typeof params.config === 'object' && !Array.isArray(params.config) ? params.config : {};
  const maxCash = typeof config.maxCash === 'number' && config.maxCash > 0 ? config.maxCash : 80000;
  const gridStep = typeof config.gridStep === 'number' && config.gridStep > 0 ? config.gridStep : 250;
  if (gridStep > maxCash) return { error: { code: 'INVALID_REQUEST', message: 'maxCash must be >= gridStep' } };
  const useCalibration = config.useIntervalCalibration !== false;
  const playerParticles = typeof config.playerParticles === 'number' ? config.playerParticles : 256;
  const playerTrajectories = typeof config.playerTrajectories === 'number' ? config.playerTrajectories : 256;
  const playerCashCap = typeof config.playerCashCap === 'number' && config.playerCashCap > 0 ? config.playerCashCap : 16000;
  const playerSeed = typeof config.playerSeed === 'number' ? config.playerSeed : 1195856453;
  if (!Number.isInteger(playerParticles) || playerParticles < 16 || playerParticles > 4096) {
    return { error: { code: 'INVALID_REQUEST', message: 'playerParticles must be in 16..=4096' } };
  }
  if (!Number.isInteger(playerTrajectories) || playerTrajectories < 16 || playerTrajectories > 4096) {
    return { error: { code: 'INVALID_REQUEST', message: 'playerTrajectories must be in 16..=4096' } };
  }
  const playerMode = rounds.some(round => Array.isArray(round?.players) && round.players.length > 0);
  const firstPlayerKeys = [];
  for (const [index, input] of rounds.entries()) {
    const name = `rounds[${index}]`;
    if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: { code: 'INVALID_REQUEST', message: `${name} must be an object` } };
    if (!Number.isInteger(input.round) || input.round < 1) return { error: { code: 'INVALID_REQUEST', message: `${name}.round invalid` } };
    if (index > 0 && input.round <= rounds[index - 1].round) {
      return { error: { code: 'INVALID_REQUEST', message: 'rounds must be strictly increasing' } };
    }
    if (typeof input.teamIncome !== 'number' || !Number.isFinite(input.teamIncome)) return { error: { code: 'INVALID_REQUEST', message: `${name}.teamIncome invalid` } };
    if (typeof input.spendRatioMean !== 'number' || input.spendRatioMean < 0 || input.spendRatioMean > 1) return { error: { code: 'INVALID_REQUEST', message: `${name}.spendRatioMean invalid` } };
    if (typeof input.spendRatioSigma !== 'number' || !Number.isFinite(input.spendRatioSigma) || input.spendRatioSigma <= 0) {
      return { error: { code: 'INVALID_REQUEST', message: `${name}.spendRatioSigma invalid` } };
    }
    if (input.incomeSigma !== undefined && (typeof input.incomeSigma !== 'number' || !Number.isFinite(input.incomeSigma) || input.incomeSigma < 0)) {
      return { error: { code: 'INVALID_REQUEST', message: `${name}.incomeSigma invalid` } };
    }
    const priorProblem = smoothRoundPriorFieldsValid(input, name);
    if (priorProblem) return { error: { code: 'INVALID_REQUEST', message: priorProblem } };
    if (input.preReset !== undefined && (typeof input.preReset !== 'number' || !Number.isFinite(input.preReset) || input.preReset < 0 || input.preReset > maxCash)) {
      return { error: { code: 'INVALID_REQUEST', message: `${name}.preReset must be in 0..=maxCash` } };
    }
    if (playerMode) {
      if (!Array.isArray(input.players) || input.players.length === 0) {
        return { error: { code: 'INVALID_REQUEST', message: `${name}: player-aware smoothing requires per-player inputs on every round` } };
      }
      if (input.players.length > 5) {
        return { error: { code: 'INVALID_REQUEST', message: `${name}: at most 5 players are supported` } };
      }
      if (index === 0) {
        for (const player of input.players) firstPlayerKeys.push(player?.playerId || player?.name || null);
      } else if (input.players.length !== firstPlayerKeys.length) {
        return { error: { code: 'INVALID_REQUEST', message: `${name}.players count differs from first round` } };
      }
      for (const [pIndex, player] of input.players.entries()) {
        const problem = smoothPlayerInputValid(player, `${name}.players[${pIndex}]`);
        if (problem) return { error: { code: 'INVALID_REQUEST', message: problem } };
        const key = player.playerId || player.name || null;
        if (index > 0 && key && firstPlayerKeys[pIndex] && key !== firstPlayerKeys[pIndex]) {
          return { error: { code: 'INVALID_REQUEST', message: `${name}.players[${pIndex}] identity differs from first round` } };
        }
        if (player.preReset !== undefined && player.preReset > Math.max(playerCashCap, maxCash)) {
          return { error: { code: 'INVALID_REQUEST', message: `${name}.players[${pIndex}].preReset out of range` } };
        }
      }
    }
  }
  if (!playerMode && rounds[0].preReset === undefined && rounds[0].preBuyPrior === undefined && config.initialPreMean === undefined) {
    return { error: { code: 'INVALID_REQUEST', message: 'first round needs preReset, preBuyPrior or config.initialPreMean' } };
  }
  if (playerMode && rounds[0].preReset === undefined && rounds[0].preBuyPrior === undefined && config.initialPreMean === undefined) {
    for (const [pIndex, player] of rounds[0].players.entries()) {
      if (player.preReset === undefined && player.preBuyPrior === undefined) {
        return { error: { code: 'INVALID_REQUEST', message: `first round player ${pIndex} needs preReset or preBuyPrior` } };
      }
    }
  }
  const factored = playerMode && rounds.some(round => round.players.some(player => player.observedPostBuy !== undefined));
  const method = playerMode
    ? factored
      ? 'player_factored_grid_smoother_v1'
      : 'player_particle_smoother_v1'
    : 'team_grid_map_smoother_v1';
  const version = playerMode
    ? factored
      ? 'economy-postmatch-player-factored-2025.12.1'
      : 'economy-postmatch-player-smoothing-2025.12.1'
    : 'economy-postmatch-smoothing-2025.12.1';
  const isResetRound = input =>
    input.preReset !== undefined ||
    (playerMode && input.players.every(player => player.preReset !== undefined));
  const segments = [];
  let current = [];
  for (const input of rounds) {
    if (current.length && isResetRound(input)) {
      segments.push(current);
      current = [];
    }
    current.push(input);
  }
  if (current.length) segments.push(current);
  const evidenceByRound = new Map();
  for (const segment of segments) {
    const segmentObserved = segment.some(input =>
      input.observedPostBuy !== undefined ||
      (playerMode && input.players.some(player => player.observedPostBuy !== undefined))
    );
    for (const input of segment) {
      const roundObserved =
        input.observedPostBuy !== undefined ||
        (playerMode && input.players.some(player => player.observedPostBuy !== undefined));
      const statePrior =
        input.preBuyPrior !== undefined ||
        input.postBuyPrior !== undefined ||
        (playerMode && input.players.some(player => player.preBuyPrior !== undefined || player.postBuyPrior !== undefined));
      evidenceByRound.set(input.round, {
        evidenceClass: !segmentObserved ? 'prior_only' : roundObserved ? 'observed' : 'interpolated',
        statePrior
      });
    }
  }
  const bandFrom = (point, sigma, cap) =>
    clampSmoothBand({ point: Math.round(point), low: Math.round(point - sigma), high: Math.round(point + sigma) }, cap);
  const out = [];
  if (playerMode) {
    const playerCount = rounds[0].players.length;
    const prevEnd = Array.from({ length: playerCount }, () => 800);
    for (const [index, input] of rounds.entries()) {
      const info = evidenceByRound.get(input.round) || { evidenceClass: 'prior_only', statePrior: false };
      const roundPlayers = [];
      const teamBands = { pre: [], post: [], spent: [], end: [] };
      for (const [pIndex, player] of input.players.entries()) {
        const preReset = player.preReset ?? (input.preReset !== undefined ? input.preReset / playerCount : undefined);
        let pre = preReset !== undefined ? preReset : player.preBuyPrior ?? prevEnd[pIndex];
        if (player.preBuyPrior !== undefined && preReset === undefined) pre = (pre + player.preBuyPrior) / 2;
        const observed = player.observedPostBuy;
        let post = observed !== undefined ? observed : Math.max(0, pre * (1 - player.spendRatioMean));
        if (player.postBuyPrior !== undefined) post = (post + player.postBuyPrior) / 2;
        const spent = Math.max(0, pre - post);
        const end = Math.min(playerCashCap, Math.max(0, post + player.income));
        prevEnd[pIndex] = end;
        const preSigma = Math.max(80, Math.round(pre * player.spendRatioSigma * 0.7));
        const postSigma = Math.max(
          60,
          observed !== undefined ? player.observationSigma : Math.max(80, post * 0.2)
        );
        const spentSigma = Math.max(80, Math.round(Math.hypot(preSigma, postSigma)));
        const endSigma = Math.max(60, Math.round(Math.hypot(postSigma, Math.max(50, player.income * 0.3))));
        let preBand = bandFrom(pre, preSigma, playerCashCap);
        let postBand = bandFrom(post, postSigma, playerCashCap);
        let spentBand = bandFrom(spent, spentSigma, playerCashCap);
        let endBand = bandFrom(end, endSigma, playerCashCap);
        if (useCalibration) {
          const factor = factored ? 1.2 : 1.35;
          preBand = widenSmoothBand(preBand, factor, playerCashCap);
          postBand = widenSmoothBand(postBand, factor, playerCashCap);
          spentBand = widenSmoothBand(spentBand, factor, playerCashCap);
          endBand = widenSmoothBand(endBand, factor, playerCashCap);
        }
        const row = {
          ...(player.playerId !== undefined ? { playerId: player.playerId } : {}),
          ...(player.name !== undefined ? { name: player.name } : {}),
          preBuyMoney: preBand,
          postBuyMoney: postBand,
          spent: spentBand,
          endCash: endBand,
          income: player.income,
          hasObservation: observed !== undefined
        };
        roundPlayers.push(row);
        teamBands.pre.push(preBand);
        teamBands.post.push(postBand);
        teamBands.spent.push(spentBand);
        teamBands.end.push(endBand);
      }
      const combine = bands => {
        const point = bands.reduce((sum, band) => sum + band.point, 0);
        const lowerVar = bands.reduce((sum, band) => sum + (band.point - band.low) ** 2, 0);
        const upperVar = bands.reduce((sum, band) => sum + (band.high - band.point) ** 2, 0);
        return clampSmoothBand(
          {
            point,
            low: Math.round(point - Math.sqrt(lowerVar)),
            high: Math.round(point + Math.sqrt(upperVar))
          },
          maxCash
        );
      };
      const assumptions = [
        'post-match non-causal smoothing uses the completed round sequence and future observations in the same half/OT segment',
        `player-aware ${factored ? 'factored independent per-player grid DP' : 'particle smoother'} (${playerCount} players, exact per-player $${Math.round(playerCashCap)} cap, player income/attribution${factored ? '; team bands aggregated by independence approximation' : `; ${playerParticles} particles, ${playerTrajectories} trajectories, seed ${playerSeed}`})`
      ];
      if (useCalibration) {
        assumptions.push(
          `smoothing interval calibrated by smoothing-interval-conformal-2025.12.2 evidence ${info.evidenceClass} state_prior ${info.statePrior} (targets player/team aggregates)`
        );
      }
      const round = {
        round: input.round,
        preBuyMoney: combine(teamBands.pre),
        postBuyMoney: combine(teamBands.post),
        spent: combine(teamBands.spent),
        endCash: combine(teamBands.end),
        teamIncome: input.players.reduce((sum, player) => sum + player.income, 0),
        hasObservation: input.observedPostBuy !== undefined || input.players.some(player => player.observedPostBuy !== undefined),
        postMatch: true,
        causal: false,
        method,
        version,
        intervalNominalCoverage: 0.8,
        evidenceClass: info.evidenceClass,
        statePrior: info.statePrior,
        assumptions,
        players: roundPlayers,
        exactPlayerCaps: true
      };
      out.push(round);
    }
    return {
      result: {
        postMatch: true,
        causal: false,
        method,
        version,
        playerMode: true,
        exactPlayerCaps: true,
        rounds: out
      }
    };
  }
  let prevEnd = null;
  for (const [index, input] of rounds.entries()) {
    const info = evidenceByRound.get(input.round) || { evidenceClass: 'prior_only', statePrior: false };
    const hasObservation = input.observedPostBuy !== undefined;
    const reset = input.preReset;
    let pre;
    if (reset !== undefined) pre = reset;
    else if (input.preBuyPrior !== undefined && prevEnd === null) pre = input.preBuyPrior;
    else if (input.preBuyPrior !== undefined) pre = (prevEnd + input.preBuyPrior) / 2;
    else if (prevEnd !== null) pre = prevEnd;
    else if (config.initialPreMean !== undefined) pre = config.initialPreMean;
    else pre = hasObservation ? input.observedPostBuy + input.teamIncome : Math.max(0, 4000 + input.teamIncome);
    let post = hasObservation ? input.observedPostBuy : Math.max(0, pre * (1 - input.spendRatioMean));
    if (input.postBuyPrior !== undefined) post = (post + input.postBuyPrior) / 2;
    const spent = Math.max(0, pre - post);
    const endCash = Math.min(maxCash, Math.max(0, post + input.teamIncome));
    const preSigma = Math.max(100, Math.round(pre * (typeof input.spendRatioSigma === 'number' ? input.spendRatioSigma : 0.2)));
    const postSigma = Math.max(100, Math.round(input.observationSigma && input.observationSigma > 0 ? input.observationSigma : 400));
    const spentSigma = Math.max(100, Math.round(Math.hypot(preSigma, postSigma)));
    const incomeSigma = typeof input.incomeSigma === 'number' && input.incomeSigma > 0 ? input.incomeSigma : 0;
    const factor = useCalibration ? 1.35 : 1;
    const preBand = widenSmoothBand(
      clampSmoothBand({ point: Math.round(pre), low: Math.round(pre - preSigma), high: Math.round(pre + preSigma) }, maxCash),
      factor,
      maxCash
    );
    const postBand = widenSmoothBand(
      clampSmoothBand({ point: Math.round(post), low: Math.round(post - postSigma), high: Math.round(post + postSigma) }, maxCash),
      factor,
      maxCash
    );
    const spentBand = widenSmoothBand(
      clampSmoothBand({ point: Math.round(spent), low: Math.round(spent - spentSigma), high: Math.round(spent + spentSigma) }, maxCash),
      factor,
      maxCash
    );
    const endSigma = Math.sqrt(postSigma * postSigma + incomeSigma * incomeSigma);
    const endBand = widenSmoothBand(
      clampSmoothBand({ point: Math.round(endCash), low: Math.round(endCash - endSigma), high: Math.round(endCash + endSigma) }, maxCash),
      factor,
      maxCash
    );
    prevEnd = endCash;
    const assumptions = [
      'post-match non-causal team-level smoother; never feeds live causal estimates automatically',
      hasObservation ? 'observed post-buy snapshot fused with supplied observation sigma' : 'no direct post-buy snapshot for this round; trajectory inferred between/prior to snapshots'
    ];
    if (useCalibration) {
      assumptions.push(
        `smoothing interval calibrated by smoothing-interval-conformal-2025.12.2 evidence ${info.evidenceClass} state_prior ${info.statePrior} (targets pre/post/spent/end_cash)`
      );
    }
    out.push({
      round: input.round,
      preBuyMoney: preBand,
      postBuyMoney: postBand,
      spent: spentBand,
      endCash: endBand,
      teamIncome: input.teamIncome,
      hasObservation,
      postMatch: true,
      causal: false,
      method,
      version,
      intervalNominalCoverage: 0.8,
      evidenceClass: info.evidenceClass,
      statePrior: info.statePrior,
      assumptions,
      exactPlayerCaps: false
    });
  }
  return {
    result: {
      postMatch: true,
      causal: false,
      method,
      version,
      playerMode: false,
      exactPlayerCaps: false,
      rounds: out
    }
  };
}


// --- Saved-session post-match smoothing (additive slice 6) fake implementation ---
const SS_TOP_FIELDS = new Set(['sessionId', 'side', 'subject', 'rounds', 'options', 'priors', 'observations', 'config']);
const SS_OPTION_FIELDS = new Set([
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
const SS_PRIOR_FIELDS = new Set([
  'round',
  'preBuyPrior',
  'preBuyPriorSigma',
  'postBuyPrior',
  'postBuyPriorSigma',
  'spendRatioMean',
  'spendRatioSigma'
]);
const SS_OBS_FIELDS = new Set(['round', 'teamPostBuy', 'teamSigma', 'players']);
const SS_OBS_PLAYER_FIELDS = new Set(['playerId', 'name', 'postBuy', 'sigma']);
const SS_CONFIG_FIELDS = new Set([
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
const SS_SECRET_KEY = /token|secret|password|authorization|api_?key/i;
const SS_ROSTER = [
  { playerId: '76561198000000001', name: 'alice', sources: ['raw_gsi', 'ledger_scoreboard'] },
  { playerId: '76561198000000002', name: 'bob', sources: ['ledger_scoreboard'] },
  { playerId: '76561198000000003', name: 'carol', sources: ['ledger_scoreboard'] },
  { playerId: '76561198000000004', name: 'dave', sources: ['ledger_scoreboard'] },
  { playerId: '76561198000000005', name: 'erin', sources: ['ledger_scoreboard'] }
];

function ssPlain(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function ssInvalid(message) {
  return { error: { code: 'INVALID_REQUEST', message } };
}

function ssAllowed(obj, allowed, name) {
  if (!ssPlain(obj)) return `${name} must be an object`;
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) return `Unknown ${name} field: ${key}`;
    if (SS_SECRET_KEY.test(key)) return `${name} must not contain credential-like fields`;
  }
  return null;
}

function ssPositive(value, name, { max = 1000000, integer = false, min = 0 } = {}) {
  if (value === undefined || value === null) return { value: undefined };
  if (typeof value !== 'number' || !Number.isFinite(value)) return { error: `${name} must be a finite number` };
  if (integer && !Number.isInteger(value)) return { error: `${name} must be an integer` };
  if (value < min || value > max) return { error: `${name} must be between ${min} and ${max}` };
  return { value };
}

function ssNormalizeSessionId(raw) {
  if (raw === undefined || raw === null) {
    if (!hasSession) return { error: { code: 'INVALID_REQUEST', message: 'sessionId is required when there is no active session' } };
    return { value: SESSION_ID };
  }
  if (typeof raw !== 'string') return ssInvalid('sessionId must be a string');
  if (!SAFE_SESSION_ID.test(raw)) return { error: { code: 'SESSION_ID_INVALID', message: `invalid session id: ${raw}` } };
  if (!hasSession || (raw !== SESSION_ID && raw !== HISTORICAL_SESSION_ID)) {
    return { error: { code: 'SESSION_NOT_FOUND', message: `session not found: ${raw}` } };
  }
  return { value: raw };
}

function ssResolveSide(params) {
  let side = null;
  if (params.side !== undefined && params.side !== null) {
    if (typeof params.side !== 'string' || !['CT', 'T'].includes(params.side.trim().toUpperCase())) {
      return ssInvalid('side must be CT or T');
    }
    side = params.side.trim().toUpperCase();
  }
  let subjectSide = null;
  const subject = params.subject;
  if (subject !== undefined && subject !== null) {
    if (typeof subject === 'string') {
      const trimmed = subject.trim();
      if (['ownTeam', 'own_team', 'own', 'localPlayer', 'local_player', 'local'].includes(trimmed)) subjectSide = 'CT';
      else if (['enemyTeam', 'enemy_team', 'enemy'].includes(trimmed)) subjectSide = 'T';
      else if (['CT', 'ct'].includes(trimmed)) subjectSide = 'CT';
      else if (['T', 't'].includes(trimmed)) subjectSide = 'T';
      else return ssInvalid(`invalid subject string: ${subject}`);
    } else if (ssPlain(subject)) {
      const problem = ssAllowed(subject, new Set(['kind', 'side', 'playerId', 'name', 'slot']), 'subject');
      if (problem) return ssInvalid(problem);
      if (subject.kind === 'ownTeam' || subject.kind === 'own_team' || subject.kind === 'localPlayer') subjectSide = 'CT';
      else if (subject.kind === 'enemyTeam' || subject.kind === 'enemy_team') subjectSide = 'T';
      else if (subject.kind === 'team' || subject.kind === 'player') {
        if (typeof subject.side !== 'string' || !['CT', 'T'].includes(subject.side.trim().toUpperCase())) {
          return ssInvalid(`${subject.kind} subject side must be CT or T`);
        }
        subjectSide = subject.side.trim().toUpperCase();
      } else return ssInvalid(`invalid subject kind: ${subject.kind}`);
    } else return ssInvalid('subject must be a string or object');
  }
  if (side && subjectSide && side !== subjectSide) return ssInvalid('side and subject resolve to different teams');
  return { value: side || subjectSide || 'CT' };
}

function ssAvailableRounds(sessionId) {
  if (envFlag('FAKE_GEGENSCHLAG_SMOOTH_NO_ROUNDS')) return [];
  if (envFlag('FAKE_GEGENSCHLAG_SMOOTH_MULTISEGMENT')) return [1, 2, 3, 13, 14];
  if (sessionId === HISTORICAL_SESSION_ID) return [1, 2, 3];
  const count = Math.min(40, Math.max(1, Math.round(envNumber('FAKE_GEGENSCHLAG_SMOOTH_ROUNDS', 4))));
  return Array.from({ length: count }, (_, index) => index + 1);
}

function ssSelectRounds(raw, available) {
  if (raw === undefined || raw === null) {
    return { selection: { mode: 'all', rounds: [...available] }, selected: [...available] };
  }
  if (Array.isArray(raw)) {
    if (!raw.length) return ssInvalid('rounds selection array must not be empty');
    if (raw.length > 500) return ssInvalid('too many rounds selected (max 500)');
    const list = [];
    for (const item of raw) {
      if (!Number.isInteger(item) || item < 1) return ssInvalid('rounds selection entries must be positive integers');
      if (!available.includes(item)) {
        return ssInvalid(`round ${item} is not a completed recorded round (available: ${available.join(', ')})`);
      }
      list.push(item);
    }
    const unique = [...new Set(list)].sort((a, b) => a - b);
    return { selection: { mode: 'list', rounds: unique }, selected: unique };
  }
  if (ssPlain(raw)) {
    const problem = ssAllowed(raw, new Set(['from', 'to']), 'rounds');
    if (problem) return ssInvalid(problem);
    const parse = key => {
      const value = raw[key];
      if (value === undefined || value === null) return { value: undefined };
      if (!Number.isInteger(value) || value < 1) return { error: `rounds.${key} must be a positive integer` };
      return { value };
    };
    const from = parse('from');
    if (from.error) return ssInvalid(from.error);
    const to = parse('to');
    if (to.error) return ssInvalid(to.error);
    if (from.value === undefined && to.value === undefined) return ssInvalid('rounds range needs at least one of from/to');
    if (from.value !== undefined && to.value !== undefined && from.value > to.value) {
      return ssInvalid('rounds.from must be <= rounds.to');
    }
    const selected = available.filter(round => (from.value === undefined || round >= from.value) && (to.value === undefined || round <= to.value));
    if (!selected.length) return ssInvalid(`round selection matched no completed rounds (available: ${available.join(', ')})`);
    const selection = { mode: 'range', rounds: selected };
    if (from.value !== undefined) selection.from = from.value;
    if (to.value !== undefined) selection.to = to.value;
    return { selection, selected };
  }
  return ssInvalid('rounds must be an array of round numbers or {from?, to?}');
}

function ssNormalizeOptions(raw) {
  const out = {
    useLedgerObservations: true,
    useRawSnapshots: true,
    includeManualObservations: true,
    playerMode: 'auto',
    playerAttribution: 'observed',
    causalPrior: 'prefix',
    teamObservationSigma: 450,
    playerObservationSigma: 250,
    manualObservationSigma: 1000,
    callerObservationSigma: null
  };
  if (raw === undefined || raw === null) return { value: out };
  const problem = ssAllowed(raw, SS_OPTION_FIELDS, 'options');
  if (problem) return ssInvalid(problem);
  for (const key of ['useLedgerObservations', 'useRawSnapshots', 'includeManualObservations']) {
    if (raw[key] !== undefined) {
      if (typeof raw[key] !== 'boolean') return ssInvalid(`options.${key} must be true or false`);
      out[key] = raw[key];
    }
  }
  if (raw.playerMode !== undefined) {
    const value = String(raw.playerMode).trim().toLowerCase();
    if (!['auto', 'team', 'player'].includes(value)) return ssInvalid('options.playerMode must be auto, team or player');
    out.playerMode = value;
  }
  if (raw.playerAttribution !== undefined) {
    const value = String(raw.playerAttribution).trim().toLowerCase();
    if (!['observed', 'anonymous'].includes(value)) return ssInvalid('options.playerAttribution must be observed or anonymous');
    out.playerAttribution = value;
  }
  if (raw.causalPrior !== undefined) {
    const value = String(raw.causalPrior).trim().toLowerCase();
    if (!['none', 'caller', 'prefix'].includes(value)) return ssInvalid('options.causalPrior must be none, caller or prefix');
    out.causalPrior = value;
  }
  for (const [key, target] of [
    ['teamObservationSigma', 'teamObservationSigma'],
    ['playerObservationSigma', 'playerObservationSigma'],
    ['manualObservationSigma', 'manualObservationSigma'],
    ['callerObservationSigma', 'callerObservationSigma']
  ]) {
    if (raw[key] !== undefined) {
      const checked = ssPositive(raw[key], `options.${key}`);
      if (checked.error) return ssInvalid(checked.error);
      if (typeof raw[key] !== 'number' || raw[key] <= 0) return ssInvalid(`options.${key} must be greater than 0`);
      out[target] = raw[key];
    }
  }
  return { value: out };
}

function ssNormalizeConfig(raw) {
  const out = {
    gridStep: 250,
    maxCash: 80000,
    intervalLowQuantile: 0.1,
    intervalHighQuantile: 0.9,
    initialPreMean: null,
    initialPreSigma: 8000,
    useIntervalCalibration: true,
    playerParticles: 256,
    playerTrajectories: 256,
    playerCashCap: 16000,
    playerSeed: 1195856453
  };
  if (raw === undefined || raw === null) return { value: out };
  const problem = ssAllowed(raw, SS_CONFIG_FIELDS, 'config');
  if (problem) return ssInvalid(problem);
  const check = (key, opts) => {
    if (raw[key] === undefined) return null;
    const checked = ssPositive(raw[key], `config.${key}`, opts);
    if (checked.error) return ssInvalid(checked.error);
    return null;
  };
  for (const [key, opts] of [
    ['gridStep', { min: 1, max: 100000 }],
    ['maxCash', { min: 1, max: 5000000 }],
    ['intervalLowQuantile', { min: 0, max: 1 }],
    ['intervalHighQuantile', { min: 0, max: 1 }],
    ['initialPreMean', { min: 0, max: 1000000 }],
    ['initialPreSigma', { min: 0.0001, max: 1000000 }],
    ['playerParticles', { min: 16, max: 4096, integer: true }],
    ['playerTrajectories', { min: 16, max: 4096, integer: true }],
    ['playerCashCap', { min: 1, max: 5000000 }],
    ['playerSeed', { min: 0, max: Number.MAX_SAFE_INTEGER, integer: true }]
  ]) {
    const failed = check(key, opts);
    if (failed) return failed;
    if (raw[key] !== undefined) out[key] = raw[key];
  }
  if (raw.initialPreMean === null) out.initialPreMean = null;
  if (raw.useIntervalCalibration !== undefined) {
    if (typeof raw.useIntervalCalibration !== 'boolean') return ssInvalid('config.useIntervalCalibration must be true or false');
    out.useIntervalCalibration = raw.useIntervalCalibration;
  }
  if (raw.intervalCalibration !== undefined && raw.intervalCalibration !== null) {
    if (!ssPlain(raw.intervalCalibration)) return ssInvalid('config.intervalCalibration must be an object');
    out.intervalCalibration = clone(raw.intervalCalibration);
  }
  if (out.intervalLowQuantile >= out.intervalHighQuantile) {
    return ssInvalid('config.intervalLowQuantile must be smaller than intervalHighQuantile');
  }
  if (out.gridStep > out.maxCash) return ssInvalid('config.maxCash must be >= gridStep');
  return { value: out };
}

function ssNormalizePriors(raw, available) {
  if (raw === undefined || raw === null) return { value: [] };
  if (!Array.isArray(raw)) return ssInvalid('priors must be an array');
  if (raw.length > 500) return ssInvalid('too many priors (max 500)');
  const seen = new Set();
  const out = [];
  for (const [index, item] of raw.entries()) {
    const name = `priors[${index}]`;
    const problem = ssAllowed(item, SS_PRIOR_FIELDS, name);
    if (problem) return ssInvalid(problem);
    if (!Number.isInteger(item.round) || item.round < 1) return ssInvalid(`${name}.round must be a positive integer`);
    if (!available.includes(item.round)) return ssInvalid(`prior supplied for round ${item.round}, which is not a completed recorded round`);
    if (seen.has(item.round)) return ssInvalid(`duplicate priors entry for round ${item.round}`);
    seen.add(item.round);
    const outItem = { round: item.round };
    for (const [priorKey, sigmaKey] of [
      ['preBuyPrior', 'preBuyPriorSigma'],
      ['postBuyPrior', 'postBuyPriorSigma']
    ]) {
      if (item[priorKey] !== undefined) {
        if (typeof item[priorKey] !== 'number' || !Number.isFinite(item[priorKey]) || item[priorKey] < 0) {
          return ssInvalid(`${name}.${priorKey} invalid`);
        }
        if (typeof item[sigmaKey] !== 'number' || !Number.isFinite(item[sigmaKey]) || item[sigmaKey] <= 0) {
          return ssInvalid(`${name}.${sigmaKey} is required when ${priorKey} is supplied`);
        }
        outItem[priorKey] = item[priorKey];
        outItem[sigmaKey] = item[sigmaKey];
      } else if (item[sigmaKey] !== undefined) {
        if (typeof item[sigmaKey] !== 'number' || !Number.isFinite(item[sigmaKey]) || item[sigmaKey] <= 0) {
          return ssInvalid(`${name}.${sigmaKey} invalid`);
        }
        outItem[sigmaKey] = item[sigmaKey];
      }
    }
    if (item.spendRatioMean !== undefined) {
      if (typeof item.spendRatioMean !== 'number' || !Number.isFinite(item.spendRatioMean) || item.spendRatioMean < 0 || item.spendRatioMean > 1) {
        return ssInvalid(`${name}.spendRatioMean must be between 0 and 1`);
      }
      outItem.spendRatioMean = item.spendRatioMean;
    }
    if (item.spendRatioSigma !== undefined) {
      if (typeof item.spendRatioSigma !== 'number' || !Number.isFinite(item.spendRatioSigma) || item.spendRatioSigma <= 0) {
        return ssInvalid(`${name}.spendRatioSigma must be > 0`);
      }
      outItem.spendRatioSigma = item.spendRatioSigma;
    }
    out.push(outItem);
  }
  return { value: out };
}

function ssNormalizeObservations(raw, available) {
  if (raw === undefined || raw === null) return { value: [] };
  if (!Array.isArray(raw)) return ssInvalid('observations must be an array');
  if (raw.length > 500) return ssInvalid('too many observations (max 500)');
  const seen = new Set();
  const out = [];
  for (const [index, item] of raw.entries()) {
    const name = `observations[${index}]`;
    const problem = ssAllowed(item, SS_OBS_FIELDS, name);
    if (problem) return ssInvalid(problem);
    if (!Number.isInteger(item.round) || item.round < 1) return ssInvalid(`${name}.round must be a positive integer`);
    if (!available.includes(item.round)) {
      return ssInvalid(`observation supplied for round ${item.round}, which is not a completed recorded round`);
    }
    if (seen.has(item.round)) return ssInvalid(`duplicate observations entry for round ${item.round}`);
    seen.add(item.round);
    const outItem = { round: item.round };
    if (item.teamPostBuy !== undefined) {
      if (typeof item.teamPostBuy !== 'number' || !Number.isFinite(item.teamPostBuy) || item.teamPostBuy < 0) {
        return ssInvalid(`${name}.teamPostBuy invalid`);
      }
      outItem.teamPostBuy = item.teamPostBuy;
    }
    if (item.teamSigma !== undefined) {
      if (typeof item.teamSigma !== 'number' || !Number.isFinite(item.teamSigma) || item.teamSigma <= 0) {
        return ssInvalid(`${name}.teamSigma must be > 0`);
      }
      outItem.teamSigma = item.teamSigma;
    }
    const players = [];
    if (item.players !== undefined && item.players !== null) {
      if (!Array.isArray(item.players)) return ssInvalid(`${name}.players must be an array`);
      if (item.players.length > 16) return ssInvalid(`${name}.players has too many entries (max 16)`);
      for (const [pIndex, player] of item.players.entries()) {
        const pName = `${name}.players[${pIndex}]`;
        const playerProblem = ssAllowed(player, SS_OBS_PLAYER_FIELDS, pName);
        if (playerProblem) return ssInvalid(playerProblem);
        if ((!player.playerId || typeof player.playerId !== 'string') && (!player.name || typeof player.name !== 'string')) {
          return ssInvalid(`${pName} needs playerId or name`);
        }
        const pOut = {};
        if (player.playerId !== undefined) pOut.playerId = String(player.playerId).trim().slice(0, 64);
        if (player.name !== undefined) pOut.name = String(player.name).trim().slice(0, 80);
        if (player.postBuy !== undefined) {
          if (typeof player.postBuy !== 'number' || !Number.isFinite(player.postBuy) || player.postBuy < 0) {
            return ssInvalid(`${pName}.postBuy invalid`);
          }
          pOut.postBuy = player.postBuy;
        }
        if (player.sigma !== undefined) {
          if (typeof player.sigma !== 'number' || !Number.isFinite(player.sigma) || player.sigma <= 0) {
            return ssInvalid(`${pName}.sigma must be > 0`);
          }
          pOut.sigma = player.sigma;
        }
        players.push(pOut);
      }
    }
    outItem.players = players;
    out.push(outItem);
  }
  return { value: out };
}

function ssBand(point, sigma, cap, widen = 1) {
  const clampedPoint = Math.min(cap, Math.max(0, Math.round(point)));
  const width = Math.round(Math.max(sigma, 0) * widen);
  return {
    point: clampedPoint,
    low: Math.max(0, Math.min(clampedPoint, clampedPoint - width)),
    high: Math.min(cap, Math.max(clampedPoint, clampedPoint + width))
  };
}

function sessionSmoothResult(params) {
  if (!ssPlain(params)) return ssInvalid('session.smooth request must be an object');
  const topProblem = ssAllowed(params, SS_TOP_FIELDS, 'session.smooth request');
  if (topProblem) return ssInvalid(topProblem);
  const session = ssNormalizeSessionId(params.sessionId);
  if (session.error) return session;
  const sessionId = session.value;
  const side = ssResolveSide(params);
  if (side.error) return side;
  const targetSide = side.value;
  const available = ssAvailableRounds(sessionId);
  if (!available.length) return ssInvalid('session has no completed recorded rounds to smooth');
  const selection = ssSelectRounds(params.rounds, available);
  if (selection.error) return selection;
  const optionsRes = ssNormalizeOptions(params.options);
  if (optionsRes.error) return optionsRes;
  const options = optionsRes.value;
  const configRes = ssNormalizeConfig(params.config);
  if (configRes.error) return configRes;
  const config = configRes.value;
  const priorsRes = ssNormalizePriors(params.priors, available);
  if (priorsRes.error) return priorsRes;
  const priors = priorsRes.value;
  const observationsRes = ssNormalizeObservations(params.observations, available);
  if (observationsRes.error) return observationsRes;
  const observations = observationsRes.value;
  const callerPriors = new Map(priors.map(item => [item.round, item]));
  const callerObservations = new Map(observations.map(item => [item.round, item]));

  const partialEnv = process.env.FAKE_GEGENSCHLAG_SMOOTH_PARTIAL_ROSTER;
  let knownCount = targetSide === 'CT' ? 5 : 0;
  if (partialEnv !== undefined && partialEnv !== '' && Number.isFinite(Number(partialEnv))) {
    knownCount = Math.min(5, Math.max(0, Math.round(Number(partialEnv))));
  }
  const roster = targetSide === 'CT' ? SS_ROSTER.slice(0, knownCount) : [];
  const unknownSlots = 5 - roster.length;
  const evidenceOn = options.useRawSnapshots || options.useLedgerObservations;
  const hasCallerObs = observations.length > 0;
  const desiredPlayerMode = options.playerMode === 'player' || (options.playerMode === 'auto' && roster.length > 0 && (evidenceOn || hasCallerObs));
  const method = desiredPlayerMode
    ? hasCallerObs || evidenceOn
      ? 'player_factored_grid_smoother_v1'
      : 'player_particle_smoother_v1'
    : 'team_grid_map_smoother_v1';
  const version = desiredPlayerMode
    ? method === 'player_factored_grid_smoother_v1'
      ? 'economy-postmatch-player-factored-2025.12.1'
      : 'economy-postmatch-player-smoothing-2025.12.1'
    : 'economy-postmatch-smoothing-2025.12.1';
  const maxCash = config.maxCash;
  const playerCap = config.playerCashCap;
  const useCalibration = config.useIntervalCalibration !== false;
  const segmentStarts = new Set([available[0], 13, 25, 28, 31].filter(round => available.includes(round)));
  const segments = [];
  for (const round of available) {
    if (!segments.length || segmentStarts.has(round)) segments.push([]);
    segments[segments.length - 1].push(round);
  }
  const evidenceSources = new Set();
  if (options.useRawSnapshots) {
    evidenceSources.add('raw_gsi');
    evidenceSources.add('raw_gsi:first_live');
  }
  if (options.useLedgerObservations) {
    evidenceSources.add('ledger_vision');
    evidenceSources.add('ledger_vision:freeze_end');
  }
  if (options.includeManualObservations && sessionId !== HISTORICAL_SESSION_ID) evidenceSources.add('manual_static');
  if (hasCallerObs) evidenceSources.add('caller');
  if (!evidenceSources.size) evidenceSources.add('prior_only');
  const assumptions = ['post-match non-causal smoothing over persisted completed rounds; not a causal live estimate'];
  if (!options.useRawSnapshots) assumptions.push('raw GSI post-buy snapshots disabled by options.useRawSnapshots=false');
  if (!options.useLedgerObservations) {
    assumptions.push('normalized observation ledger disabled by options.useLedgerObservations=false');
  }
  if (!options.includeManualObservations) {
    assumptions.push('manual override observations disabled by options.includeManualObservations=false; manual data not used as snapshots');
  }
  if (desiredPlayerMode && roster.length < 5) {
    assumptions.push(
      `segment roster models all 5 slots: ${roster.length} observed identity slots and ${unknownSlots} anonymous unknown slots with exact $${Math.round(playerCap)} per-player cap`
    );
  }
  if (desiredPlayerMode && options.playerAttribution === 'anonymous') {
    assumptions.push('playerAttribution=anonymous equalized team income across 5 slots instead of observed planter/defuser/kill attribution');
  }
  if (options.causalPrior === 'none') assumptions.push('causal prefix priors disabled by options.causalPrior=none');
  assumptions.push(
    `observation sigmas: team $${Math.round(options.teamObservationSigma)}, player $${Math.round(options.playerObservationSigma)}, manual $${Math.round(options.manualObservationSigma)} (modeled measurement noise; configurable)`
  );
  const inputs = [];
  const rounds = [];
  const unknowns = [
    {
      path: 'session.smooth.inputs',
      reason: 'unobserved killfeed/T-death kill awards are modeled with incomeSigma rather than fabricated as exact'
    }
  ];
  const segmentsMeta = [];
  let segmentIndex = 0;
  for (const segment of segments) {
    const segmentHasObs =
      hasCallerObs ||
      (options.useRawSnapshots && segment.some(round => round % 2 === 1)) ||
      (options.useLedgerObservations && segment.some(round => round % 2 === 0)) ||
      segment.some(round => callerObservations.has(round));
    let prevTeamEnd = 4000;
    let prevPlayerEnd = Array.from({ length: 5 }, () => 800);
    let segmentMethod = method;
    let segmentVersion = version;
    for (const [segPos, round] of segment.entries()) {
      const isReset = segPos === 0 || round === 13 || round === 25 || round === 28 || round === 31;
      const hasRawObs = options.useRawSnapshots && round % 2 === 1;
      const hasLedgerObs = options.useLedgerObservations && round % 2 === 0;
      const callerObs = callerObservations.get(round);
      const hasObservation = hasRawObs || hasLedgerObs || !!callerObs;
      const evidenceClass = hasObservation ? 'observed' : segmentHasObs ? 'interpolated' : 'prior_only';
      const callerPrior = callerPriors.get(round);
      const prefixUsed = options.causalPrior !== 'none' && !isReset;
      const priorSource = callerPrior && prefixUsed ? 'prefix_rules+caller' : callerPrior ? 'caller' : prefixUsed ? 'prefix_rules' : 'none';
      const statePrior = !!callerPrior || prefixUsed;
      const preResetTeam = isReset ? 4000 : null;
      const preBuy = isReset ? 4000 : prevTeamEnd;
      const spend = Math.min(preBuy, 1600 + round * 120);
      const postBuy = Math.max(0, preBuy - spend);
      const teamIncome = 3200 + round * 180;
      const endCash = Math.min(maxCash, postBuy + teamIncome);
      const preSigma = Math.round(Math.max(120, preBuy * 0.06));
      const postSigma = Math.round(callerObs?.teamSigma || options.teamObservationSigma);
      const spentSigma = Math.round(Math.hypot(preSigma, postSigma));
      const endSigma = Math.round(Math.hypot(postSigma, Math.round(teamIncome * 0.15)));
      const widen = useCalibration ? 1.25 : 1;
      const teamBand = (point, sigma) => ssBand(point, sigma, maxCash, widen);
      const roundAssumptions = [
        'post-match non-causal smoothing uses the completed round sequence and future observations in the same half/OT segment'
      ];
      if (useCalibration) {
        roundAssumptions.push(
          desiredPlayerMode
            ? `smoothing interval calibrated by smoothing-interval-conformal-2025.12.2 evidence ${evidenceClass} state_prior ${statePrior} (targets player/team aggregates)`
            : `smoothing interval calibrated by smoothing-interval-conformal-2025.12.2 evidence ${evidenceClass} state_prior ${statePrior} (targets pre/post/spent/end_cash)`
        );
      }
      if (desiredPlayerMode) {
        roundAssumptions.push(
          `player-aware ${method === 'player_factored_grid_smoother_v1' ? 'factored independent per-player grid DP' : 'particle smoother'} (${Math.max(1, roster.length)} players, exact per-player $${Math.round(playerCap)} cap, player income/attribution${method === 'player_factored_grid_smoother_v1' ? '; team bands aggregated by independence approximation' : `; ${config.playerParticles} particles, ${config.playerTrajectories} trajectories, seed ${config.playerSeed}`})`
        );
      }
      const playerSummaries = [];
      const playerRows = [];
      const eachIncome = options.playerAttribution === 'anonymous' ? teamIncome / 5 : teamIncome / Math.max(1, roster.length || 5);
      for (let slot = 0; slot < 5; slot += 1) {
        const known = roster[slot] || null;
        const playerObs = known && (hasRawObs || hasLedgerObs || (callerObs?.players || []).some(item => (item.playerId && item.playerId === known.playerId) || (item.name && item.name === known.name)));
        const callerPlayer = callerObs?.players?.find(item => (item.playerId && known && item.playerId === known.playerId) || (item.name && known && item.name === known.name));
        const pre = isReset ? 800 : prevPlayerEnd[slot];
        const spent = Math.min(pre, 240 + slot * 35 + (round % 3) * 20);
        const post = Math.max(0, pre - spent);
        const end = Math.min(playerCap, post + eachIncome);
        prevPlayerEnd[slot] = end;
        const playerSigma = Math.round(callerPlayer?.sigma || options.playerObservationSigma);
        if (desiredPlayerMode) {
          const row = {
            ...(known ? { playerId: known.playerId, name: known.name } : {}),
            preBuyMoney: ssBand(pre, Math.round(Math.max(40, pre * 0.06)), playerCap, widen),
            postBuyMoney: ssBand(post, desiredPlayerMode ? playerSigma : 120, playerCap, widen),
            spent: ssBand(spent, Math.round(Math.hypot(Math.max(40, pre * 0.06), playerSigma)), playerCap, widen),
            endCash: ssBand(end, Math.round(Math.hypot(playerSigma, 160)), playerCap, widen),
            income: Math.round(eachIncome * 100) / 100,
            hasObservation: !!playerObs,
            unknownSlot: !known
          };
          playerRows.push(row);
        }
        if (known) {
          if (playerObs) {
            playerSummaries.push({
              slot,
              playerId: known.playerId,
              name: known.name,
              known: true,
              postBuyMoney: post,
              sigma: playerSigma,
              source: callerPlayer ? 'caller' : hasRawObs ? 'raw_gsi' : 'ledger_vision',
              confidence: callerPlayer ? 1.0 : hasRawObs ? 1.0 : 0.8,
              moment: hasRawObs && !callerPlayer ? 'first_live' : 'freeze_end'
            });
          } else {
            playerSummaries.push({ slot, playerId: known.playerId, name: known.name, known: true, source: 'none' });
          }
        } else {
          playerSummaries.push({ slot, known: false, unknownSlot: true, source: 'anonymous_prior' });
        }
      }
      prevTeamEnd = endCash;
      inputs.push({
        round,
        teamIncome: Math.round(teamIncome * 100) / 100,
        incomeSigma: Math.round(Math.max(140, teamIncome * 0.2) * 100) / 100,
        incomeBasis: ['win reward $3500 x5 (objective)', `defuser bonus $300`],
        preReset: preResetTeam,
        teamObservation: callerObs?.teamPostBuy !== undefined
          ? {
              postBuyMoney: callerObs.teamPostBuy,
              sigma: callerObs.teamSigma || options.callerObservationSigma || options.teamObservationSigma,
              source: 'caller',
              confidence: 1.0,
              moment: null
            }
          : hasLedgerObs || hasRawObs
            ? {
                postBuyMoney: postBuy,
                sigma: postSigma,
                source: hasRawObs ? 'raw_gsi' : 'ledger_vision',
                confidence: hasRawObs ? 1.0 : 0.8,
                moment: hasRawObs ? 'first_live' : 'freeze_end'
              }
            : null,
        playerObservations: playerSummaries,
        prior: {
          source: priorSource,
          preBuyPrior: callerPrior ? callerPrior.preBuyPrior ?? null : prefixUsed ? preBuy : null,
          preBuyPriorSigma: callerPrior ? callerPrior.preBuyPriorSigma ?? null : prefixUsed ? 900 : null,
          postBuyPrior: callerPrior ? callerPrior.postBuyPrior ?? null : prefixUsed ? postBuy : null,
          postBuyPriorSigma: callerPrior ? callerPrior.postBuyPriorSigma ?? null : prefixUsed ? 800 : null,
          spentPrior: callerPrior ? null : prefixUsed ? spend : null,
          spentPriorSigma: callerPrior ? null : prefixUsed ? spentSigma : null,
          ...(callerPrior && callerPrior.spendRatioMean !== undefined ? { spendRatioMean: callerPrior.spendRatioMean } : {}),
          ...(callerPrior && callerPrior.spendRatioSigma !== undefined ? { spendRatioSigma: callerPrior.spendRatioSigma } : {})
        },
        spendRatioMean: 0.62,
        spendRatioSigma: 0.28,
        playerMode: desiredPlayerMode
      });
      const teamRound = {
        round,
        preBuyMoney: teamBand(preBuy, preSigma),
        postBuyMoney: teamBand(postBuy, postSigma),
        spent: teamBand(spend, spentSigma),
        endCash: teamBand(endCash, endSigma),
        teamIncome,
        hasObservation,
        postMatch: true,
        causal: false,
        method: segmentMethod,
        version: segmentVersion,
        intervalNominalCoverage: 0.8,
        evidenceClass,
        statePrior,
        exactPlayerCaps: desiredPlayerMode,
        assumptions: roundAssumptions
      };
      if (desiredPlayerMode) teamRound.players = playerRows;
      rounds.push(teamRound);
    }
    segmentsMeta.push({
      index: segmentIndex,
      fromRound: segment[0],
      toRound: segment[segment.length - 1],
      roundCount: segment.length,
      playerMode: desiredPlayerMode,
      exactPlayerCaps: desiredPlayerMode,
      method: segmentMethod,
      version: segmentVersion,
      knownPlayers: roster.length,
      unknownSlots,
      roster: clone(roster)
    });
    segmentIndex += 1;
  }
  if (unknownSlots > 0) {
    for (const round of available) {
      unknowns.push({
        path: 'session.smooth.inputs',
        reason: `round ${round}: ${unknownSlots} of 5 roster slots are unknown; anonymous slots share residual team income`
      });
    }
  }
  if (!evidenceOn && !hasCallerObs) {
    for (const round of available) {
      unknowns.push({
        path: 'session.smooth.inputs',
        reason: `round ${round}: no direct post-buy observations; prior-only trajectory bands` 
      });
    }
  }
  const selectedSet = new Set(selection.selected);
  const keptInputs = inputs.filter(item => selectedSet.has(item.round));
  const keptRounds = rounds.filter(item => selectedSet.has(item.round));
  const causalPriorRounds = options.causalPrior !== 'none'
    ? available.filter(round => !segmentStarts.has(round) || round !== available[0]).length
    : 0;
  const causalPriorSource =
    priors.length > 0 && causalPriorRounds > 0
      ? 'prefix_rules+caller'
      : priors.length > 0
        ? 'caller'
        : causalPriorRounds > 0
          ? 'prefix_rules'
          : 'none';
  const result = {
    sessionId,
    postMatch: true,
    causal: false,
    deterministic: true,
    side: targetSide,
    method,
    version,
    playerMode: desiredPlayerMode,
    exactPlayerCaps: desiredPlayerMode,
    roster: clone(roster),
    knownPlayers: roster.length,
    unknownSlots,
    distinctKnownPlayers: roster.length,
    segments: segmentsMeta,
    selection: selection.selection,
    availableRounds: available,
    causalPriorSource,
    versions: {
      smoothingMethod: method,
      smoothingVersion: version,
      intervalCalibrationVersion: useCalibration ? 'smoothing-interval-conformal-2025.12.2' : 'none',
      rulesetVersion: 'cs2-2025.12',
      calibrationVersion: CALIBRATION_VERSION,
      behaviorVersion: 'behavior-2025.12.1',
      modelSource: 'builtin'
    },
    evidence: {
      sources: [...evidenceSources].sort(),
      rawPayloadCount: sessionId === HISTORICAL_SESSION_ID ? 8 : 12,
      ledgerBatchCount: evidenceOn ? 3 : 0,
      recordedRounds: available.length,
      selectedRounds: selection.selected.length,
      causalPriorRounds,
      callerPriorRounds: priors.length,
      manualOverrideActive: sessionId !== HISTORICAL_SESSION_ID
    },
    inputs: keptInputs,
    rounds: keptRounds,
    assumptions,
    unknowns
  };
  return { result };
}

function replaySmoothingSummary(sessionId) {
  if (!hasFeature('economy-smoothing')) return undefined;
  if (envFlag('FAKE_GEGENSCHLAG_SMOOTH_NO_ROUNDS')) {
    return {
      available: false,
      postMatch: true,
      causal: false,
      reason: 'session has no completed recorded rounds'
    };
  }
  const built = sessionSmoothResult({ sessionId });
  if (built.error) {
    return {
      available: false,
      postMatch: true,
      causal: false,
      reason: built.error.message
    };
  }
  const result = built.result;
  const last = result.rounds.length ? result.rounds[result.rounds.length - 1] : null;
  const latestRound = last
    ? {
        round: last.round,
        preBuyMoney: last.preBuyMoney,
        postBuyMoney: last.postBuyMoney,
        spent: last.spent,
        endCash: last.endCash,
        teamIncome: last.teamIncome,
        hasObservation: last.hasObservation,
        postMatch: last.postMatch,
        causal: last.causal,
        method: last.method,
        version: last.version,
        exactPlayerCaps: last.exactPlayerCaps
      }
    : null;
  return {
    available: true,
    postMatch: true,
    causal: false,
    method: result.method,
    version: result.version,
    side: result.side,
    playerMode: result.playerMode,
    exactPlayerCaps: result.exactPlayerCaps,
    roundCount: result.rounds.length,
    latestRound,
    versions: { rulesetVersion: result.versions.rulesetVersion },
    unknownCount: result.unknowns.length
  };
}

// --- OBS display-capture (additive slice 3) fake state ---
const CAPTURE_ALLOWED_KINDS = [
  'monitor_capture',
  'xshm_input_v2',
  'xshm_input',
  'display_capture',
  'screen_capture',
  'pipewire-screen-capture-source'
];
const CAPTURE_IMAGE_FORMATS = ['jpg', 'png', 'jpeg', 'bmp'];
let captureSampleImage = null;
try {
  captureSampleImage = fs.readFileSync(path.join(__dirname, 'gegenschlag-capture', 'frame-sample.jpg'));
} catch {}
const captureDefaultConfig = {
  launchMode: 'managed',
  obsExecutable: null,
  obsWebSocketPort: 4460,
  webSocketPasswordConfigured: true,
  profileName: 'GegenschlagCapture',
  collectionName: 'GegenschlagCapture',
  sceneName: 'GegenschlagCapture',
  sourceName: 'GegenschlagDisplay',
  sourceKind: null,
  displayIndex: 0,
  intervalMs: 1000,
  captureOnTransitions: true,
  imageFormat: 'jpg',
  imageWidth: 1280,
  imageCompressionQuality: 80,
  maxFrames: 300,
  skewToleranceMs: 250,
  requireCleanGame: true,
  requestTimeoutMs: 5000,
  startTimeoutMs: 45000
};
const captureConfig = clone(captureDefaultConfig);
const captureFramesBySession = {
  [SESSION_ID]: [],
  [HISTORICAL_SESSION_ID]: []
};
let captureFrameSeq = 0;
let captureTicking = null;

function captureGuardReport() {
  const hlaeDetected =
    scenario === 'capture-hlae' || envFlag('FAKE_GEGENSCHLAG_CAPTURE_HLAE') ? true : false;
  const detected = hlaeDetected
    ? [{ kind: 'process', pid: 4242, processName: 'HLAE.exe', detail: 'HLAE.exe' }]
    : [];
  return {
    cleanGame: !hlaeDetected,
    hlaeDetected,
    requireCleanGame: captureConfig.requireCleanGame,
    checkedAtMs: Date.now(),
    method: 'linux-proc',
    bestEffort: true,
    detected,
    warnings: [],
    limitations: [
      'best-effort process/module/cmdline name match only; renamed or custom HLAE hooks may be missed',
      'no game memory, anti-cheat or VAC integrity verification is performed'
    ]
  };
}

function captureStatusView() {
  return clone(captureStatus);
}

function ensureInitialCaptureStatus() {
  const guard = captureGuardReport();
  return {
    provider: 'obs-websocket-v5',
    state: scenario === 'capture-error' ? 'error' : 'idle',
    running: false,
    connected: false,
    launchMode: captureConfig.launchMode,
    captureMethod: 'obs-display-capture',
    safety: {
      displayCaptureOnly: true,
      gameInjection: false,
      hlaeIntegration: false,
      hlaeGuardBestEffort: true
    },
    obsExecutable: captureConfig.obsExecutable,
    obsRunning: false,
    obsVersion: null,
    obsWebSocketVersion: null,
    obsWebSocketEndpoint: `ws://127.0.0.1:${captureConfig.obsWebSocketPort}`,
    profileName: captureConfig.profileName,
    collectionName: captureConfig.collectionName,
    sceneName: captureConfig.sceneName,
    sourceName: captureConfig.sourceName,
    sourceKind: captureConfig.sourceKind || 'xshm_input_v2',
    displayIndex: captureConfig.displayIndex,
    displaySelected: null,
    intervalMs: captureConfig.intervalMs,
    imageFormat: captureConfig.imageFormat,
    imageWidth: captureConfig.imageWidth,
    imageCompressionQuality: captureConfig.imageCompressionQuality,
    maxFrames: captureConfig.maxFrames,
    skewToleranceMs: captureConfig.skewToleranceMs,
    captureOnTransitions: captureConfig.captureOnTransitions,
    requireCleanGame: captureConfig.requireCleanGame,
    guard,
    sessionId: hasSession ? SESSION_ID : null,
    framesCaptured: 0,
    framesEvicted: 0,
    framesSkipped: 0,
    lastFrame: null,
    lastError: scenario === 'capture-error' ? 'simulated capture error' : null,
    warnings: scenario === 'capture-error' ? [{ code: 'CAPTURE_OBS_CONNECT_FAILED', message: 'could not connect to OBS' }] : []
  };
}
let captureStatus = ensureInitialCaptureStatus();

function emitCaptureStatusEvent() {
  emitEvent('capture.status', captureStatusView(), ++eventSeq);
}

function emitCaptureWarning(code, message) {
  emitEvent('warning', { code, message }, ++eventSeq);
}

function captureStatusWithConfig() {
  const guard = captureGuardReport();
  Object.assign(captureStatus, {
    launchMode: captureConfig.launchMode,
    obsExecutable: captureConfig.obsExecutable,
    obsWebSocketEndpoint: `ws://127.0.0.1:${captureConfig.obsWebSocketPort}`,
    profileName: captureConfig.profileName,
    collectionName: captureConfig.collectionName,
    sceneName: captureConfig.sceneName,
    sourceName: captureConfig.sourceName,
    sourceKind: captureConfig.sourceKind || 'xshm_input_v2',
    displayIndex: captureConfig.displayIndex,
    intervalMs: captureConfig.intervalMs,
    imageFormat: captureConfig.imageFormat,
    imageWidth: captureConfig.imageWidth,
    imageCompressionQuality: captureConfig.imageCompressionQuality,
    maxFrames: captureConfig.maxFrames,
    skewToleranceMs: captureConfig.skewToleranceMs,
    captureOnTransitions: captureConfig.captureOnTransitions,
    requireCleanGame: captureConfig.requireCleanGame,
    guard
  });
}

function captureConfigInvalid(message) {
  return { code: 'CAPTURE_CONFIG_INVALID', message, details: { reason: message } };
}

function applyCaptureConfigure(params) {
  const next = clone(captureConfig);
  if (params.launchMode !== undefined) {
    if (!['managed', 'existing'].includes(params.launchMode)) return { error: captureConfigInvalid('launchMode must be managed or existing') };
    next.launchMode = params.launchMode;
  }
  if (params.obsExecutable !== undefined) {
    if (typeof params.obsExecutable !== 'string') return { error: captureConfigInvalid('obsExecutable must be a string') };
    next.obsExecutable = params.obsExecutable.trim() || null;
  }
  if (params.obsWebSocketPort !== undefined) {
    if (!Number.isInteger(params.obsWebSocketPort) || params.obsWebSocketPort < 1 || params.obsWebSocketPort > 65535) {
      return { error: captureConfigInvalid('obsWebSocketPort must be 1..65535') };
    }
    next.obsWebSocketPort = params.obsWebSocketPort;
  }
  if (params.webSocketPassword !== undefined) {
    if (typeof params.webSocketPassword !== 'string' || !params.webSocketPassword.length || params.webSocketPassword.length > 256) {
      return { error: captureConfigInvalid('webSocketPassword must be 1..=256 characters') };
    }
    next.webSocketPasswordConfigured = true;
  }
  if (params.sourceKind !== undefined) {
    if (typeof params.sourceKind !== 'string') return { error: captureConfigInvalid('sourceKind must be a string') };
    const kind = params.sourceKind.trim();
    if (!kind) next.sourceKind = null;
    else if (!CAPTURE_ALLOWED_KINDS.includes(kind)) {
      return { error: captureConfigInvalid(`sourceKind '${kind}' is not an allowed display capture kind; allowed: ${CAPTURE_ALLOWED_KINDS.join(', ')}`) };
    } else next.sourceKind = kind;
  }
  if (params.displayIndex !== undefined) {
    if (!Number.isInteger(params.displayIndex) || params.displayIndex < 0 || params.displayIndex > 15) {
      return { error: captureConfigInvalid('displayIndex must be 0..=15') };
    }
    next.displayIndex = params.displayIndex;
  }
  if (params.intervalMs !== undefined) {
    if (!Number.isInteger(params.intervalMs) || params.intervalMs < 250 || params.intervalMs > 60000) {
      return { error: captureConfigInvalid('intervalMs must be 250..=60000') };
    }
    next.intervalMs = params.intervalMs;
  }
  if (params.captureOnTransitions !== undefined) {
    if (typeof params.captureOnTransitions !== 'boolean') return { error: captureConfigInvalid('captureOnTransitions must be a boolean') };
    next.captureOnTransitions = params.captureOnTransitions;
  }
  if (params.imageFormat !== undefined) {
    const format = String(params.imageFormat).trim().toLowerCase();
    if (!CAPTURE_IMAGE_FORMATS.includes(format)) return { error: captureConfigInvalid(`imageFormat must be one of ${CAPTURE_IMAGE_FORMATS.join(', ')}`) };
    next.imageFormat = format;
  }
  if (params.imageWidth !== undefined) {
    if (!Number.isInteger(params.imageWidth) || params.imageWidth < 0 || params.imageWidth > 4096) {
      return { error: captureConfigInvalid('imageWidth must be 8..=4096 or null for full resolution') };
    }
    if (params.imageWidth > 0 && params.imageWidth < 8) return { error: captureConfigInvalid('imageWidth must be 8..=4096 or null for full resolution') };
    next.imageWidth = params.imageWidth === 0 ? null : params.imageWidth;
  }
  if (params.imageCompressionQuality !== undefined) {
    if (!Number.isInteger(params.imageCompressionQuality) || params.imageCompressionQuality < -1 || params.imageCompressionQuality > 100) {
      return { error: captureConfigInvalid('imageCompressionQuality must be -1..=100') };
    }
    next.imageCompressionQuality = params.imageCompressionQuality;
  }
  if (params.maxFrames !== undefined) {
    if (!Number.isInteger(params.maxFrames) || params.maxFrames < 1 || params.maxFrames > 10000) {
      return { error: captureConfigInvalid('maxFrames must be 1..=10000') };
    }
    next.maxFrames = params.maxFrames;
  }
  if (params.skewToleranceMs !== undefined) {
    if (!Number.isInteger(params.skewToleranceMs) || params.skewToleranceMs < 0 || params.skewToleranceMs > 60000) {
      return { error: captureConfigInvalid('skewToleranceMs must be 0..=60000') };
    }
    next.skewToleranceMs = params.skewToleranceMs;
  }
  if (params.requireCleanGame !== undefined) {
    if (typeof params.requireCleanGame !== 'boolean') return { error: captureConfigInvalid('requireCleanGame must be a boolean') };
    next.requireCleanGame = params.requireCleanGame;
  }
  if (params.requestTimeoutMs !== undefined) {
    if (!Number.isInteger(params.requestTimeoutMs) || params.requestTimeoutMs < 500 || params.requestTimeoutMs > 60000) {
      return { error: captureConfigInvalid('requestTimeoutMs must be 500..=60000') };
    }
    next.requestTimeoutMs = params.requestTimeoutMs;
  }
  if (params.startTimeoutMs !== undefined) {
    if (!Number.isInteger(params.startTimeoutMs) || params.startTimeoutMs < 1000 || params.startTimeoutMs > 120000) {
      return { error: captureConfigInvalid('startTimeoutMs must be 1000..=120000') };
    }
    next.startTimeoutMs = params.startTimeoutMs;
  }
  for (const field of ['profileName', 'collectionName', 'sceneName', 'sourceName']) {
    if (params[field] !== undefined) {
      if (typeof params[field] !== 'string' || !/^[A-Za-z0-9 _-]{1,64}$/.test(params[field]) || params[field].includes('..')) {
        return { error: captureConfigInvalid(`${field} must be 1..=64 chars of [A-Za-z0-9 _-] and must not contain '..'`) };
      }
      next[field] = params[field];
    }
  }
  return { next };
}

function captureSessionIdFromParams(params) {
  const sessionId = params?.sessionId;
  if (sessionId === undefined || sessionId === null) return { sessionId: hasSession ? SESSION_ID : null };
  if (typeof sessionId !== 'string') return { error: { code: 'INVALID_REQUEST', message: 'sessionId must be a string' } };
  if (!SAFE_SESSION_ID.test(sessionId)) return { error: { code: 'SESSION_ID_INVALID', message: `invalid session id: ${sessionId}` } };
  if (!hasSession || (sessionId !== SESSION_ID && sessionId !== HISTORICAL_SESSION_ID)) {
    return { error: { code: 'SESSION_NOT_FOUND', message: `session not found: ${sessionId}` } };
  }
  return { sessionId };
}

function captureFrameRecord(trigger = 'manual') {
  const now = Date.now();
  const requestLatencyMs = 20;
  const requestedAtMs = now;
  const responseAtMs = requestedAtMs + requestLatencyMs;
  const capturedAtMs = requestedAtMs + Math.floor(requestLatencyMs / 2);
  const frameId = ++captureFrameSeq;
  const format = captureConfig.imageFormat || 'jpg';
  const ext = format === 'jpeg' ? 'jpg' : format;
  const width = captureConfig.imageWidth || 1920;
  const height = Math.round((width * 9) / 16);
  const tolerance = captureConfig.skewToleranceMs;
  const deltaMs = 10;
  const withinTolerance = Math.abs(deltaMs) <= tolerance;
  return {
    frameId,
    sessionId: SESSION_ID,
    capturedAtMs,
    requestedAtMs,
    responseAtMs,
    requestLatencyMs,
    trigger,
    sourceName: captureConfig.sourceName,
    sourceKind: captureStatus.sourceKind || captureConfig.sourceKind || 'xshm_input_v2',
    displayIndex: captureConfig.displayIndex,
    roi: { x: 0, y: 0, width, height },
    width,
    height,
    format,
    quality: captureConfig.imageCompressionQuality,
    filePath: `capture/frames/frame-${String(frameId).padStart(8, '0')}.${ext}`,
    bytes: captureSampleImage ? captureSampleImage.length : 2048,
    correlation: {
      sessionId: SESSION_ID,
      payloadSeq: 1,
      payloadReceivedAtMs: capturedAtMs - deltaMs,
      deltaMs,
      absDeltaMs: Math.abs(deltaMs),
      skewToleranceMs: tolerance,
      withinTolerance,
      matchQuality: withinTolerance ? 'within_tolerance' : 'outside_tolerance',
      round: 5,
      roundPhase: 'live',
      map: 'de_dust2',
      mapPhase: 'live',
      assumptions: [
        'frame capturedAtMs is the midpoint of the OBS GetSourceScreenshot request/response timestamps',
        'deltaMs = frame.capturedAtMs - gsi.receivedAtMs (signed; positive means frame after payload receipt)',
        'GSI receivedAtMs is the sidecar HTTP listener receipt time; CS2 GSI buffer/throttle can lag game state',
        'nearest payload is chosen by absolute timestamp delta; this is a temporal correlation, not frame-exact game state'
      ]
    }
  };
}

function storeCapturedFrame(frame) {
  const list = captureFramesBySession[frame.sessionId] || (captureFramesBySession[frame.sessionId] = []);
  list.push(frame);
  let evicted = 0;
  while (list.length > captureConfig.maxFrames) {
    list.shift();
    evicted += 1;
  }
  captureStatus.sessionId = frame.sessionId;
  captureStatus.framesCaptured = (captureStatus.framesCaptured || 0) + 1;
  captureStatus.framesEvicted = (captureStatus.framesEvicted || 0) + evicted;
  captureStatus.lastFrame = frame;
  captureStatus.lastError = null;
  return frame;
}

function startCaptureTimerIfRequested() {
  if (!envFlag('FAKE_GEGENSCHLAG_CAPTURE_AUTO_FRAME')) return;
  if (captureTicking) clearInterval(captureTicking);
  captureTicking = setInterval(() => {
    if (!captureStatus.running || !captureStatus.connected || !hasSession) return;
    const frame = storeCapturedFrame(captureFrameRecord('timed'));
    emitEvent('capture.frame', clone(frame), ++eventSeq);
  }, Math.max(50, Number(process.env.FAKE_GEGENSCHLAG_CAPTURE_AUTO_FRAME_MS) || 120));
  captureTicking.unref?.();
}

function stopCaptureTimer() {
  if (captureTicking) clearInterval(captureTicking);
  captureTicking = null;
}

function teammateOverrideDocs() {
  return overrides?.teammates && typeof overrides.teammates === 'object' && !Array.isArray(overrides.teammates)
    ? Object.entries(overrides.teammates)
    : [];
}

function localObservedValues() {
  return {
    name: 'alice',
    side: 'CT',
    alive: true,
    health: 100,
    armor: 100,
    helmet: true,
    defuseKit: true,
    money: 3500,
    equipmentValue: 5000,
    weapons: ['weapon_knife', 'weapon_glock']
  };
}

const CALIBRATION_VERSION = 'calibration-2025.12';
const PRICE_TABLE_VERSION = 'cs2-prices-2025.12';

function calibrationProfile() {
  return {
    format: 0,
    version: CALIBRATION_VERSION,
    rulesetVersion: 'cs2-2025.12',
    enemyPriors: {
      pistol: {
        full: 0.15,
        half: 0.25,
        force: 0.35,
        eco: 0.25,
        averageMoney: 800,
        moneySpread: 150,
        equipmentValue: 900,
        equipmentSpread: 800,
        notes: ['pistol/half-start prior']
      },
      early: {
        full: 0.25,
        half: 0.3,
        force: 0.25,
        eco: 0.2,
        averageMoney: 2600,
        moneySpread: 1100,
        equipmentValue: 2200,
        equipmentSpread: 1400,
        notes: []
      },
      mid: {
        full: 0.35,
        half: 0.25,
        force: 0.2,
        eco: 0.2,
        averageMoney: 3600,
        moneySpread: 1200,
        equipmentValue: 2900,
        equipmentSpread: 1500,
        notes: []
      },
      late: {
        full: 0.15,
        half: 0.15,
        force: 0.2,
        eco: 0.5,
        averageMoney: 2200,
        moneySpread: 1500,
        equipmentValue: 2000,
        equipmentSpread: 1700,
        notes: []
      },
      earlyRounds: 2,
      lateRounds: 1
    },
    drop: {
      safetyBuffer: 4000,
      minSurplus: 800,
      weaponPriority: ['AWP', 'AK-47', 'M4A1-S', 'M4A4', 'Galil AR', 'FAMAS', 'MP9', 'MAC-10', 'P90'],
      recipientNeedBelow: 3000
    },
    prices: {},
    rules: {},
    notes: ['default priors are transparent low-confidence heuristics; calibrate with local sessions/corpus']
  };
}

const RULE_CONSTANTS = {
  startMoneyRegulation: 800,
  startMoneyOvertime: 12500,
  moneyCap: 16000,
  winRewardElimination: 3250,
  winRewardObjective: 3500,
  defuserBonus: 300,
  planterBonus: 300,
  tDefusedBonus: 600,
  ctTeamKillBonusPerDeath: 50,
  teamkillPenalty: -300,
  lossLadder: [1400, 1900, 2400, 2900, 3400],
  pistolLossOverride: 1900,
  halfStartRounds: '1, 13, and 25+ every 3 (OT)',
  killAwards: {
    pistolRifleLmgGrenade: 300,
    smg: 600,
    p90: 300,
    shotgun: 900,
    xm1014: 300,
    awpZeus: 100,
    knife: 1500,
    teamkill: -300,
    world: 0
  },
  killAwardOverrides: {}
};

const RULE_TEMPLATES = {
  ct: { full: [[['M4A1-S', 'M4A4', 'AUG']], [['Kevlar', 'Helmet']]], gun: [], force: [] },
  t: { full: [[['AK-47']]], gun: [], force: [] }
};

function priorBucket(round) {
  const n = Number(round);
  if (n === 1) return 'pistol';
  if (n >= 1 && n <= 2) return 'early';
  if (n >= 13) return 'late';
  return 'mid';
}

function buildPriors(round, enemyOv) {
  const profile = calibrationProfile().enemyPriors;
  const bucketName = priorBucket(round);
  const bucket = profile[bucketName] || profile.mid;
  const manualMoney = enemyOv && enemyOv.averageMoney !== undefined ? Number(enemyOv.averageMoney) : null;
  const manualEquip = enemyOv && enemyOv.equipmentValue !== undefined ? Number(enemyOv.equipmentValue) : null;
  const manualTag = normalizeTag(enemyOv?.buyTag);
  const manual = value => (value ? ['manual enemy input overrides prior field'] : []);
  const sourceOf = value => (value ? 'manual' : 'inferred');
  const confidenceOf = value => (value ? 'high' : 'low');
  const moneyValue = manualMoney !== null ? manualMoney : bucket.averageMoney;
  const equipValue = manualEquip !== null ? manualEquip : bucket.equipmentValue;
  const probs = ['full', 'half', 'force', 'eco'];
  let bestTag = probs[0];
  for (const tag of probs) if (bucket[tag] > bucket[bestTag]) bestTag = tag;
  const buyTag = manualTag || bestTag;
  return {
    buyTag: tv(buyTag, manualTag ? 'manual' : 'inferred', confidenceOf(!!manualTag), manualTag ? manual(true) : [`most likely tag from bucket ${bucketName} prior`]),
    averageMoney: tv(moneyValue, sourceOf(manualMoney !== null), confidenceOf(manualMoney !== null), manualMoney !== null ? manual(true) : []),
    equipmentValue: tv(equipValue, sourceOf(manualEquip !== null), confidenceOf(manualEquip !== null), manualEquip !== null ? manual(true) : []),
    moneyRange: {
      min: tv(Math.max(0, bucket.averageMoney - bucket.moneySpread), 'inferred', 'low'),
      max: tv(bucket.averageMoney + bucket.moneySpread, 'inferred', 'low')
    },
    equipmentRange: {
      min: tv(Math.max(0, bucket.equipmentValue - bucket.equipmentSpread), 'inferred', 'low'),
      max: tv(bucket.equipmentValue + bucket.equipmentSpread, 'inferred', 'low')
    },
    buyProbabilities: {
      full: tv(bucket.full, 'inferred', 'low'),
      half: tv(bucket.half, 'inferred', 'low'),
      force: tv(bucket.force, 'inferred', 'low'),
      eco: tv(bucket.eco, 'inferred', 'low')
    },
    context: [`bucket=${bucketName}`, `round=${round}`],
    assumptions: [
      `enemy economy is not exposed by live GSI; prior bucket '${bucketName}' from ${CALIBRATION_VERSION} is transparent/inferred`
    ],
    modelVersion: CALIBRATION_VERSION
  };
}

function buildLoadout(observed, localOv) {
  const weapons = [
    { name: 'weapon_knife', class: 'knife' },
    { name: 'weapon_glock', class: 'pistol' }
  ];
  const affordabilityTag = observed.money >= 4700 ? 'full' : observed.money >= 2350 ? 'half' : 'eco';
  return {
    actual: {
      tag: 'full',
      weapons,
      primaryCount: 0,
      utilityCount: 0,
      hasArmor: true,
      hasHelmet: true,
      hasDefuseKit: true,
      equipmentValue: observed.equipmentValue,
      assumptions: ['observed loadout tag is a structural heuristic, not buy intent']
    },
    affordability: {
      tag: affordabilityTag,
      money: observed.money,
      remainingFullCost: 3700,
      remainingGunCost: 1450,
      remainingForceCost: 1150,
      ownedItems: ['Defuse Kit', 'Helmet', 'Kevlar'],
      assumptions: ['affordability uses versioned template remaining cost; it does not predict intent']
    }
  };
}

function buildLedgerEntry(localMoney, localEquip, localName, roundNumber) {
  const incomeLine = {
    code: 'win.round',
    label: 'Round win (bomb objective)',
    amount: tv(3500, 'rules', 'high'),
    assumptions: ['objective win reward inferred from observed bomb state/win reason']
  };
  const playerLine = {
    code: 'win.round',
    label: 'Round win (bomb objective)',
    amount: tv(3500, 'rules', 'high')
  };
  const reconciliation = {
    expectedIncome: tv(3250, 'inferred', 'medium'),
    observedDelta: tv(1400, 'gsi', 'medium'),
    difference: tv(-1850, 'inferred', 'low'),
    note: 'residual may reflect kill awards, planter/defuser bonuses, timing, manual overrides or GSI section gaps'
  };
  return {
    round: roundNumber,
    winner: tv('CT', 'gsi', 'medium', ['observed from round.phase=over/win_team']),
    localSide: tv('CT', 'gsi', 'medium'),
    localOutcome: tv('win', 'gsi', 'medium', ['observed from round winner and local side']),
    observedMoneyDelta: tv(1400, 'gsi', 'medium', ['computed from observed money at round end and next round first payload']),
    estimatedIncome: tv(3250, 'inferred', 'medium', ['sum of versioned rules income lines; unobserved optional bonuses may be excluded']),
    notes: ['derived deterministically from stored raw GSI payloads via the versioned ruleset'],
    reason: tv('bomb_defused', 'inferred', 'medium', ['inferred/observed from round winner and bomb state']),
    planted: tv(true, 'inferred', 'medium', ['observed from bomb/round state when present']),
    defused: tv(true, 'inferred', 'medium', ['observed from bomb/round state when present']),
    bombState: tv('defused', 'gsi', 'high'),
    incomeLines: [incomeLine],
    players: [
      {
        steamId: LOCAL_STEAMID,
        name: tv(localName, 'gsi', 'high'),
        side: tv('CT', 'gsi', 'high'),
        alive: tv(true, 'gsi', 'high'),
        source: 'gsi',
        won: tv(true, 'inferred', 'medium'),
        roundKills: tv(0, 'gsi', 'high'),
        incomeLines: [playerLine],
        estimatedIncome: tv(3500, 'inferred', 'medium'),
        observedMoneyDelta: tv(1400, 'gsi', 'medium'),
        estimatedNextMoney: tv(localMoney + 3500, 'inferred', 'medium'),
        reconciliation: {
          expectedIncome: tv(3500, 'inferred', 'medium'),
          observedDelta: tv(1400, 'gsi', 'medium'),
          difference: tv(-2100, 'inferred', 'low'),
          note: 'residual may reflect kill awards, planter/defuser bonuses, timing, manual overrides or GSI section gaps'
        },
        assumptions: ['defuser identity not observable from live GSI; defuser +$300 excluded unless manual/observed']
      }
    ],
    reconciliation,
    assumptions: ['round end reason not observable from default live GSI; elimination/time reward assumption applied']
  };
}

function buildLegacyEnemyEconomy(round = 5) {
  const observedSide = localObservedValues().side;
  const enemySide = observedSide === 'CT' ? 'T' : 'CT';
  return {
    round,
    enemySide,
    phase: 'freeze_end',
    teamPreBuyMoney: foundationMoneyEstimate(18600, 12100, 25100),
    teamPostBuyMoney: foundationMoneyEstimate(6900, 2100, 13700),
    teamSpent: foundationMoneyEstimate(11700, 5200, 18900),
    teamEquipValue: foundationMoneyEstimate(17800, 10800, 24800),
    teamNextPreBuyMoney: foundationMoneyEstimate(9300, 4400, 15200),
    teamBuyTag: {
      point: 'full',
      distribution: { full: 0.71, half: 0.18, force: 0.07, eco: 0.04 },
      source: 'inferred',
      confidence: 'low'
    },
    players: [],
    evidence: {
      sources: ['public', 'local_player'],
      roundsCommitted: 4,
      killsObserved: observationState.killsObserved,
      scoreboardRowsObserved: observationState.scoreboardRowsObserved,
      moneyRowsAssimilated: observationState.manualRowsIngested,
      directRowsAssimilated: observationState.directRowsObserved
    },
    assumptions: [
      'live GSI does not expose enemy cash; propagated from rules + calibrated behavioral prior',
      'unknown planter/defuser individual identity and late purchases are modeled as bounded noise'
    ],
    unknowns: [
      {
        path: 'enemyTeam.teamPreBuyMoney',
        reason: 'enemy cash/savings are hidden; interval reflects cumulative hidden spend',
        hint: 'Capture a scoreboard money row (if visible) or enter a manual enemy estimate'
      }
    ],
    estimatorVersion: 'enemy-economy-2025.12.1',
    calibrationVersion: 'behavior-2025.12.1',
    rulesetVersion: 'cs2-2025.12',
    method: 'particle_filter',
    intervalNominalCoverage: 0.8,
    confidence: 'low'
  };
}

function buildSnapshot(seq = snapshotSeq, options = {}) {
  const now = Date.now();
  const sessionId = options.sessionId || SESSION_ID;
  const mapName = options.mapName || 'de_dust2';
  const disconnected = options.disconnected !== undefined ? options.disconnected : envFlag('FAKE_GEGENSCHLAG_DISCONNECTED');
  const replyOverrides = options.overrides !== undefined ? options.overrides : overrides;
  const replyAssumptions = normalizeAssumptions(replyOverrides.assumptions);
  const observed = localObservedValues();
  const localOv = replyOverrides.localPlayer && typeof replyOverrides.localPlayer === 'object' ? replyOverrides.localPlayer : null;
  const enemyOv = replyOverrides.enemyTeam && typeof replyOverrides.enemyTeam === 'object' ? replyOverrides.enemyTeam : null;
  const teamOv = replyOverrides.team && typeof replyOverrides.team === 'object' ? replyOverrides.team : null;
  const conflicts = [];

  const compareLocal = (field, actual, manual) => {
    if (manual === undefined || manual === null) return;
    const differs = Array.isArray(actual)
      ? [...actual].sort().join(',') !== [...manual].sort().join(',')
      : actual !== manual;
    if (differs) {
      conflicts.push({
        path: `localPlayer.${field}`,
        gsi: actual,
        manual,
        message: 'GSI direct fact takes precedence; manual value is ignored for this field'
      });
    }
  };
  if (localOv) {
    for (const field of ['name', 'side', 'alive', 'health', 'armor', 'helmet', 'defuseKit', 'money', 'equipmentValue']) {
      if (localOv[field] !== undefined) compareLocal(field, observed[field], localOv[field]);
    }
    if (localOv.weapons !== undefined)
      compareLocal('weapons', observed.weapons, Array.isArray(localOv.weapons) ? localOv.weapons : []);
  }

  const localMoney = observed.money;
  const localEquip = observed.equipmentValue;
  const localManualBuyTag = normalizeTag(localOv?.buyTag);
  const localBuyTagValue = localManualBuyTag
    ? tv(localManualBuyTag, 'manual', 'high', ['manual local buy tag override'])
    : tv('full', 'inferred', 'low', ['heuristic from observed equipmentValue/loadout']);
  const localNotes = optionalNotes(localOv?.notes);

  const weaponsTracked = tv(
    [
      { name: 'weapon_knife', class: 'knife' },
      { name: 'weapon_glock', class: 'pistol' }
    ],
    'gsi',
    'high'
  );
  const localPlayer = {
    steamId: tv(LOCAL_STEAMID, 'gsi', 'high'),
    name: tv(observed.name, 'gsi', 'high'),
    side: tv(observed.side, 'gsi', 'high'),
    watching: tv(false, 'gsi', 'high'),
    alive: tv(observed.alive, 'gsi', 'high'),
    health: tv(observed.health, 'gsi', 'high'),
    armor: tv(observed.armor, 'gsi', 'high'),
    helmet: tv(observed.helmet, 'gsi', 'high'),
    defuseKit: tv(observed.defuseKit, 'gsi', 'high'),
    money: tv(localMoney, 'gsi', 'high'),
    equipmentValue: tv(localEquip, 'gsi', 'high'),
    roundKills: tv(0, 'gsi', 'high'),
    roundHeadshotKills: tv(0, 'gsi', 'high'),
    matchStats: tv({ kills: 5, assists: 1, deaths: 2, mvps: 1, score: 16 }, 'gsi', 'high'),
    weapons: weaponsTracked,
    buyTag: localBuyTagValue,
    loadout: buildLoadout(observed, localOv),
    ...(localNotes ? { notes: localNotes } : {})
  };

  const manualPlayer = (key, doc) => {
    const tag = normalizeTag(doc.buyTag);
    const notes = optionalNotes(doc.notes);
    const side = typeof doc.side === 'string' ? doc.side.toUpperCase() : null;
    const money = doc.money !== undefined ? Number(doc.money) : null;
    const actualTag = tag || (money !== null && money >= 4000 ? 'full' : money !== null && money >= 2000 ? 'half' : 'eco');
    const affordTag = money !== null && money >= 4700 ? 'full' : money !== null && money >= 2350 ? 'half' : 'eco';
    return {
      steamId: /^7656\d{13}$/.test(key) ? key : null,
      name: tv(doc.name || key, 'manual', 'high', doc.name ? [] : ['override key used as player label']),
      source: 'manual',
      side: side === 'T' || side === 'CT' ? tv(side, 'manual', 'high') : unknown(),
      alive: doc.alive !== undefined ? tv(!!doc.alive, 'manual', 'high') : unknown(),
      money: doc.money !== undefined ? tv(money, 'manual', 'high') : unknown(),
      equipmentValue: doc.equipmentValue !== undefined ? tv(Number(doc.equipmentValue), 'manual', 'high') : unknown(),
      buyTag: tag ? tv(tag, 'manual', 'high', ['manual buy tag override']) : unknown(),
      weapons: Array.isArray(doc.weapons)
        ? tv(doc.weapons.map(name => ({ name })), 'manual', 'high')
        : unknown(),
      actualBuyTag: tv(tag || actualTag, tag ? 'manual' : 'inferred', tag ? 'high' : 'low'),
      affordabilityBuyTag: tv(affordTag, 'inferred', 'low'),
      ...(notes ? { notes } : {})
    };
  };

  const localTeamPlayer = {
    steamId: LOCAL_STEAMID,
    name: tv(observed.name, 'gsi', 'high'),
    source: 'gsi',
    side: tv(observed.side, 'gsi', 'high'),
    alive: tv(observed.alive, 'gsi', 'high'),
    money: tv(localMoney, 'gsi', 'high'),
    equipmentValue: tv(localEquip, 'gsi', 'high'),
    buyTag: localBuyTagValue,
    weapons: weaponsTracked,
    actualBuyTag: tv('full', 'inferred', 'low'),
    affordabilityBuyTag: tv('half', 'inferred', 'low'),
    ...(localNotes ? { notes: localNotes } : {})
  };
  const manualTeammates = teammateOverrideDocs()
    .filter(([key]) => key !== LOCAL_STEAMID)
    .map(([key, doc]) => manualPlayer(key, doc));
  const teamPlayers = [localTeamPlayer, ...manualTeammates];
  const knownCount = teamPlayers.length;
  const effectiveSide = observed.side;

  const teamSideManual = typeof teamOv?.side === 'string' ? teamOv.side.toUpperCase() : null;
  if (teamSideManual && teamSideManual !== effectiveSide && (teamSideManual === 'T' || teamSideManual === 'CT')) {
    conflicts.push({
      path: 'team.side',
      gsi: effectiveSide,
      manual: teamSideManual,
      message: 'GSI local side takes precedence; manual team side is ignored for this field'
    });
  }
  const teamMoney = teamOv?.averageMoney !== undefined
    ? tv(Number(teamOv.averageMoney), 'manual', 'high', ['manual team average money estimate'])
    : unknown();
  const teamEquip = teamOv?.equipmentValue !== undefined
    ? tv(Number(teamOv.equipmentValue), 'manual', 'high', ['manual team equipment value estimate'])
    : tv(localEquip, 'gsi', 'low', ['only local player observed']);
  const teamBuyTag = normalizeTag(teamOv?.buyTag)
    ? tv(normalizeTag(teamOv.buyTag), 'manual', 'high', ['manual team buy tag estimate'])
    : tv('full', 'inferred', 'low');
  const actualTags = teamPlayers.map(player => (player.actualBuyTag && player.actualBuyTag.value) || 'unknown');
  const affordabilityTags = teamPlayers.map(player => (player.affordabilityBuyTag && player.affordabilityBuyTag.value) || 'unknown');
  const distribution = tags => {
    const out = {};
    for (const tag of tags) out[tag] = (out[tag] || 0) + 1;
    return out;
  };
  const actualTeamTag = actualTags[0] || 'unknown';
  const affordabilityTeamTag = affordabilityTags[0] || 'unknown';
  const team = {
    side: tv(effectiveSide, 'gsi', 'high'),
    players: teamPlayers,
    knownPlayers: tv(knownCount, 'gsi', 'high'),
    unknownSlots: tv(Math.max(0, 5 - knownCount), 'inferred', 'medium'),
    averageMoney: teamMoney,
    equipmentValue: teamEquip,
    buyTag: teamBuyTag,
    label: teamOv?.label ? tv(String(teamOv.label), 'manual', 'high', ['manual team label']) : unknown(),
    weapons: Array.isArray(teamOv?.weapons)
      ? tv(teamOv.weapons, 'manual', 'high', ['manual team weapons'])
      : unknown(),
    armor: teamOv?.armor !== undefined ? tv(Number(teamOv.armor), 'manual', 'high', ['manual team armor estimate']) : unknown(),
    helmet: teamOv?.helmet !== undefined ? tv(!!teamOv.helmet, 'manual', 'high', ['manual team helmet estimate']) : unknown(),
    defuseKit: teamOv?.defuseKit !== undefined
      ? tv(!!teamOv.defuseKit, 'manual', 'high', ['manual team defuse kit estimate'])
      : unknown(),
    alive: teamOv?.alive !== undefined ? tv(!!teamOv.alive, 'manual', 'high', ['manual team alive estimate']) : unknown(),
    ...(optionalNotes(teamOv?.notes) ? { notes: optionalNotes(teamOv.notes) } : {}),
    assumptions: replyAssumptions,
    actualBuyTag: tv(actualTeamTag, 'inferred', 'low', ['team actual loadout tag derived from known player actual tags']),
    affordabilityBuyTag: tv(affordabilityTeamTag, 'inferred', 'low', ['team affordability tag derived from known player template capability']),
    buyMetrics: {
      knownPlayers: knownCount,
      actualTags,
      affordabilityTags,
      actualTeamTag,
      affordabilityTeamTag,
      actualDistribution: distribution(actualTags),
      affordabilityDistribution: distribution(affordabilityTags),
      assumptions: [
        'actual observed loadout and affordability are separate; affordability is not intent',
        `only ${knownCount} of 5 team players known; team metrics are partial`
      ]
    }
  };

  const currentRound = 5;
  const priors = buildPriors(currentRound, enemyOv);
  const enemyAssumptions = enemyOv
    ? [
        ...replyAssumptions,
        'enemy estimate comes from manual input and is fed into suggestions/projection as an inferred input; direct GSI facts are never overwritten'
      ]
    : [...replyAssumptions, 'live GSI does not expose enemy economy; add a manual estimate to feed calculations'];
  let enemyTeam;
  let enemyEstimates;
  if (enemyOv) {
    const hasManualEnemy = ['averageMoney', 'equipmentValue', 'buyTag', 'label', 'side', 'weapons', 'armor', 'helmet', 'defuseKit', 'alive', 'notes'].some(
      key => enemyOv[key] !== undefined
    ) || (enemyOv.players && Object.keys(enemyOv.players).length);
    const enemyMoney = enemyOv.averageMoney !== undefined
      ? tv(Number(enemyOv.averageMoney), 'manual', 'high', ['manual enemy average money estimate'])
      : unknown();
    const enemyEquip = enemyOv.equipmentValue !== undefined
      ? tv(Number(enemyOv.equipmentValue), 'manual', 'high', ['manual enemy equipment value estimate'])
      : unknown();
    const enemyTag = normalizeTag(enemyOv.buyTag);
    const enemyBuy = enemyTag ? tv(enemyTag, 'manual', 'high', ['manual enemy buy tag estimate']) : unknown(['enemy buy tag unknown; add a manual enemy buy tag estimate']);
    const enemyPlayers = enemyOv.players && typeof enemyOv.players === 'object' && !Array.isArray(enemyOv.players)
      ? Object.entries(enemyOv.players).map(([key, doc]) => manualPlayer(key, doc))
      : [];
    enemyTeam = {
      known: hasManualEnemy ? tv(true, 'manual', 'high', ['enemy data supplied via manual overrides']) : tv(false, 'unknown', 'unknown'),
      estimatedAverageMoney: enemyMoney,
      estimatedEquipmentValue: enemyEquip,
      buyTag: enemyBuy,
      side: enemyOv.side
        ? tv(String(enemyOv.side).toUpperCase(), 'manual', 'high', ['manual enemy side estimate'])
        : unknown(),
      label: enemyOv.label ? tv(String(enemyOv.label), 'manual', 'high', ['manual enemy label']) : unknown(),
      weapons: Array.isArray(enemyOv.weapons)
        ? tv(enemyOv.weapons, 'manual', 'high', ['manual enemy weapons'])
        : unknown(),
      armor: enemyOv.armor !== undefined ? tv(Number(enemyOv.armor), 'manual', 'high', ['manual enemy armor estimate']) : unknown(),
      helmet: enemyOv.helmet !== undefined ? tv(!!enemyOv.helmet, 'manual', 'high', ['manual enemy helmet estimate']) : unknown(),
      defuseKit: enemyOv.defuseKit !== undefined
        ? tv(!!enemyOv.defuseKit, 'manual', 'high', ['manual enemy defuse kit estimate'])
        : unknown(),
      alive: enemyOv.alive !== undefined ? tv(!!enemyOv.alive, 'manual', 'high', ['manual enemy alive estimate']) : unknown(),
      ...(optionalNotes(enemyOv?.notes) ? { notes: optionalNotes(enemyOv.notes) } : {}),
      assumptions: enemyAssumptions,
      players: enemyPlayers,
      priors: clone(priors)
    };
    enemyEstimates = {
      buyTag: clone(enemyBuy),
      averageMoney: clone(enemyMoney),
      equipmentValue: clone(enemyEquip),
      assumptions: enemyAssumptions,
      feedsInto: ['suggestions', 'projection'],
      priors: clone(priors)
    };
  } else {
    enemyTeam = {
      known: tv(false, 'unknown', 'unknown'),
      estimatedAverageMoney: unknown(),
      estimatedEquipmentValue: unknown(),
      buyTag: unknown(),
      side: unknown(),
      label: unknown(),
      weapons: unknown(),
      armor: unknown(),
      helmet: unknown(),
      defuseKit: unknown(),
      alive: unknown(),
      assumptions: enemyAssumptions,
      players: [],
      priors: clone(priors)
    };
    enemyEstimates = {
      buyTag: unknown(),
      averageMoney: unknown(),
      equipmentValue: unknown(),
      assumptions: enemyAssumptions,
      feedsInto: ['suggestions', 'projection'],
      priors: clone(priors)
    };
  }

  const projection = {
    nextRound: {
      roundNumber: tv(6, 'rules', 'high'),
      isHalfStart: tv(false, 'rules', 'high'),
      startMoney: tv(null, 'rules', 'high'),
      ifWin: {
        outcome: 'win',
        side: tv('CT', 'gsi', 'high'),
        totalMoney: tv(localMoney + 3250, 'inferred', 'medium'),
        lines: [
          {
            code: 'win.round',
            label: 'Round win (elimination/time)',
            amount: tv(3250, 'rules', 'high'),
            assumptions: ['assumes elimination/time win; objective (bomb detonated/defused) win pays $3,500']
          }
        ],
        assumptions: ['assumes local side wins the current round']
      },
      ifLoss: {
        outcome: 'loss',
        side: tv('CT', 'gsi', 'high'),
        totalMoney: tv(localMoney + 1400, 'inferred', 'medium'),
        lines: [
          {
            code: 'loss.bonus',
            label: 'Loss bonus',
            amount: tv(1400, 'inferred', 'medium'),
            assumptions: ['derived from observed completed-round loss-bonus tracker']
          }
        ],
        assumptions: ['assumes local side loses the current round']
      },
      expected: unknown(),
      assumptions: [
        'projection is a rules-based estimate; unknown kill awards/objective details are called out per line',
        'round.bomb may be absent for live players with default GSI sections'
      ]
    },
    local: {
      savedEquipmentValue: tv(localEquip, 'gsi', 'low', ['treated as saved equipment value carried into next round']),
      purchasingPower: tv(localMoney + localEquip, 'inferred', 'low'),
      nextRoundMoneyIfWin: tv(localMoney + 3250, 'inferred', 'medium'),
      nextRoundMoneyIfLoss: tv(localMoney + 1400, 'inferred', 'medium'),
      assumptions: ['purchasing power is cash + saved equipment value; not a guarantee of buy capacity']
    },
    summary: {
      roundsRecorded: tv(1, 'gsi', 'medium'),
      wins: tv(1, 'gsi', 'medium'),
      losses: tv(0, 'gsi', 'medium'),
      totalEstimatedIncome: tv(3500, 'inferred', 'medium'),
      totalObservedMoneyDelta: tv(1400, 'gsi', 'medium')
    },
    ledger: [buildLedgerEntry(localMoney, localEquip, observed.name, currentRound)]
  };

  const enemyInput = clone(enemyEstimates.buyTag);
  const enemyPriorTag = clone(priors.buyTag);
  delete enemyPriorTag.assumptions;
  const commonInputs = {
    enemyBuyTag: enemyInput,
    enemyPriorBuyTag: enemyPriorTag,
    round: tv(currentRound, 'gsi', 'high'),
    lossStreak: tv(0, 'gsi', 'high'),
    teamBuyTag: clone(teamBuyTag),
    teamAffordabilityTag: tv(affordabilityTeamTag, 'inferred', 'low'),
    teamActualTag: tv(actualTeamTag, 'inferred', 'low'),
    teamPlayersKnown: tv(knownCount, 'inferred', 'medium')
  };
  const suggestions = [
    {
      id: 'team-buy',
      kind: 'buy',
      target: 'team',
      title: 'Team buy guidance',
      recommendation: tv('half_buy', 'inferred', 'medium', [
        'classify_individual() affordability tag=half; remaining full-buy template cost=$3700'
      ]),
      rationale: `Local player money $${localMoney} supports a half buy suggestion based on remaining-cost templates. Enemy economy unknown; inferred prior: ${enemyPriorTag.value}.`,
      assumptions: [
        'affordability heuristic uses versioned template prices; it does not predict buy intent',
        "enemy prior buy tag 'force' (inferred, never overrides GSI/manual facts)"
      ],
      inputs: commonInputs,
      side: tv('CT', 'gsi', 'high'),
      context: [`round=${currentRound}`, `enemy_prior=${enemyPriorTag.value}`]
    },
    {
      id: 'team-drop',
      kind: 'drop',
      target: 'team',
      title: 'Team drop guidance',
      recommendation: unknown(['no teammate donor/recipient pairing available']),
      rationale:
        'Local player has $3500; teammate economy is not observed by default live GSI, so no drop is suggested yet.',
      assumptions: [
        'drop suggestions require teammate economy data (manual teammate overrides now, vision later)',
        'no known teammate recipients in slice 1'
      ],
      inputs: commonInputs,
      safetyBuffer: tv(4000, 'inferred', 'medium', ['safety buffer from calibration-2025.12 ($4000)']),
      weaponPriority: ['AWP', 'AK-47', 'M4A1-S', 'M4A4', 'Galil AR', 'FAMAS', 'MP9', 'MAC-10', 'P90'],
      side: tv('CT', 'gsi', 'high'),
      context: [`round=${currentRound}`, `enemy_prior=${enemyPriorTag.value}`]
    },
    {
      id: 'team-force',
      kind: 'buy',
      target: 'team',
      title: 'Team force / save guidance',
      recommendation: tv('half_buy', 'inferred', 'low', [
        'affordability tag=half money=$3500; force template remaining cost=$1150'
      ]),
      rationale: `Local player money $${localMoney} supports half buy (half capability); ${knownCount} known team player(s).`,
      assumptions: [
        'force vs save guidance is an affordability/context heuristic, not buy intent prediction',
        "enemy prior buy tag 'force' (inferred, never overrides GSI/manual facts)"
      ],
      inputs: commonInputs,
      side: tv('CT', 'gsi', 'high'),
      context: [`round=${currentRound}`, 'team_affordability=half']
    }
  ];

  const unknowns = [];
  if (enemyTeam.estimatedAverageMoney.value === null || enemyTeam.estimatedAverageMoney.value === undefined) {
    unknowns.push({
      path: 'enemyTeam.estimatedAverageMoney',
      reason: 'live GSI does not expose enemy economy',
      hint: 'Add a manual enemy estimate in the live UI'
    });
  }
  if (!enemyTeam.buyTag.value) {
    unknowns.push({
      path: 'enemyTeam.buyTag',
      reason: 'live GSI does not expose enemy economy',
      hint: 'Add a manual enemy estimate in the live UI'
    });
  }
  if ((team.unknownSlots.value || 0) > 0) {
    unknowns.push({
      path: 'team.unknownSlots',
      reason: 'live GSI exposes only the local player by default',
      hint: 'Add manual teammate estimates or enable observer sections'
    });
  }

  const result = {
    rulesetVersion: 'cs2-2025.12',
    calibrationVersion: CALIBRATION_VERSION,
    calibrationSource: 'builtin',
    protocol: 0,
    engineVersion: '0.1.0',
    sessionId,
    seq,
    atMs: now,
    gsi: {
      connected: disconnected ? false : true,
      lastPayloadAtMs: gsiState.lastPayloadAtMs,
      payloadCount: gsiState.payloadCount,
      payloadAgeMs: gsiState.lastPayloadAtMs ? Math.max(0, now - gsiState.lastPayloadAtMs) : null
    },
    match: {
      map: tv(mapName, 'gsi', 'high'),
      mode: tv('competitive', 'gsi', 'high'),
      phase: tv('live', 'gsi', 'high'),
      round: tv(currentRound, 'gsi', 'high'),
      roundPhase: tv('live', 'gsi', 'high'),
      score: { ct: tv(3, 'gsi', 'high'), t: tv(1, 'gsi', 'high') },
      lossStreak: {
        ct: tv(0, 'gsi', 'high', ['from map.team_ct.consecutive_round_losses']),
        t: tv(1, 'gsi', 'high', ['from map.team_t.consecutive_round_losses'])
      },
      winTeam: unknown(),
      bomb: tv('none', 'gsi', 'medium', ['round.bomb is not populated for live players with default sections'])
    },
    localPlayer,
    team,
    enemyTeam,
    projection,
    suggestions,
    enemyEstimates,
    overrides: {
      active: Object.keys(replyOverrides).length > 0,
      updatedAtMs: replyOverrides === overrides ? overridesUpdatedAtMs : Date.now(),
      summary: clone(replyOverrides),
      conflicts
    },
    unknowns,
    warnings:
      gsiState.requiresCs2Restart
        ? [{ code: 'GSI_CFG_RESTART_NEEDED', message: 'Restart CS2 to load the GSI config' }]
        : []
  };
  // Additive slice 4/5 fields (legacy enemyEconomy preserved alongside generic foundation data).
  result.enemyEconomy = buildLegacyEnemyEconomy(currentRound);
  result.economyEstimates = [
    buildEconomyEstimate({ kind: 'ownTeam' }, 'generic-rules', currentRound),
    buildEconomyEstimate({ kind: 'enemyTeam' }, 'generic-rules', currentRound)
  ];
  result.economyForecasts = [
    buildForecastForSubject({ kind: 'enemyTeam' }, currentRound, { horizon: 1 }).forecast,
    buildForecastForSubject({ kind: 'ownTeam' }, currentRound, { horizon: 1 }).forecast
  ];
  result.economyObservations = currentObservationSummary();
  result.economyAdaptive = adaptivePolicySummary();
  if (behaviorOverlayState) result.behaviorOverlay = clone(behaviorOverlayState);
  return result;
}

function gsiStatusView() {
  return { ...gsiState, warnings: [...gsiState.warnings] };
}

function engineStatusView() {
  const result = {
    engineVersion: '0.1.0',
    protocol: 0,
    rulesetVersion: 'cs2-2025.12',
    dataDir,
    calibration: {
      version: CALIBRATION_VERSION,
      source: 'builtin',
      rulesetVersion: 'cs2-2025.12',
      priceTableVersion: PRICE_TABLE_VERSION
    },
    retention: { maxSessions: null },
    gsi: gsiStatusView(),
    capture: captureStatusView(),
    session: {
      currentSessionId: hasSession ? SESSION_ID : null,
      sessionCount: hasSession ? 2 : 0
    },
    warnings: []
  };
  if (envFlag('FAKE_GEGENSCHLAG_LEAK_TOKEN')) {
    result.auth = { token: 'fake-secret-token-12345' };
    result.gsi.token = 'fake-secret-token-12345';
  }
  return result;
}

function sessionSummary(id) {
  if (id === HISTORICAL_SESSION_ID) {
    return {
      sessionId: HISTORICAL_SESSION_ID,
      mapName: 'de_inferno',
      mode: 'competitive',
      createdAtMs: START_MS - 3600000,
      updatedAtMs: START_MS - 2400000,
      lastPayloadAtMs: START_MS - 2400000,
      payloadCount: 1,
      roundsSeen: 24,
      localSteamId: LOCAL_STEAMID,
      side: 'CT',
      endedAtMs: START_MS - 2400000,
      rulesetVersion: 'cs2-2025.12',
      engineVersion: '0.1.0'
    };
  }
  return {
    sessionId: SESSION_ID,
    mapName: 'de_dust2',
    mode: 'competitive',
    createdAtMs: START_MS - 60000,
    updatedAtMs: Date.now(),
    lastPayloadAtMs: gsiState.lastPayloadAtMs,
    payloadCount: gsiState.payloadCount,
    roundsSeen: 5,
    localSteamId: LOCAL_STEAMID,
    side: 'CT',
    endedAtMs: null,
    rulesetVersion: 'cs2-2025.12',
    engineVersion: '0.1.0'
  };
}

function sessionList() {
  if (!hasSession) return { sessions: [] };
  return { sessions: [sessionSummary(SESSION_ID), sessionSummary(HISTORICAL_SESSION_ID)] };
}

function replayResult(id) {
  if (!SAFE_SESSION_ID.test(id)) {
    const error = { code: 'SESSION_ID_INVALID', message: `invalid session id: ${id}` };
    return { error };
  }
  if (!hasSession || (id !== SESSION_ID && id !== HISTORICAL_SESSION_ID)) {
    const error = { code: 'SESSION_NOT_FOUND', message: `session not found: ${id}` };
    return { error };
  }
  const meta = sessionSummary(id);
  const snapshot =
    id === SESSION_ID
      ? buildSnapshot(++snapshotSeq, { sessionId: id, mapName: 'de_dust2' })
      : buildSnapshot(++snapshotSeq, {
          sessionId: id,
          mapName: 'de_inferno',
          overrides: historicalOverrides,
          disconnected: true
        });
  const frame = {
    seq: 1,
    receivedAtMs: meta.lastPayloadAtMs || Date.now() - 500,
    map: meta.mapName,
    mode: meta.mode,
    mapPhase: snapshot.match.phase.value,
    round: snapshot.match.round.value,
    roundPhase: snapshot.match.roundPhase.value,
    winner: null,
    bomb: snapshot.match.bomb.value || 'none',
    scoreCt: snapshot.match.score.ct.value,
    scoreT: snapshot.match.score.t.value,
    localSteamId: LOCAL_STEAMID,
    localSide: snapshot.localPlayer.side.value,
    localAlive: snapshot.localPlayer.alive.value,
    localWatching: snapshot.localPlayer.watching.value,
    localMoney: snapshot.localPlayer.money.value,
    localEquipmentValue: snapshot.localPlayer.equipmentValue.value,
    events: ['payload.received', 'round.started']
  };
  const events = [
    { type: 'session.created', atMs: meta.createdAtMs, sessionId: meta.sessionId },
    {
      type: 'payload.received',
      seq: 1,
      receivedAtMs: frame.receivedAtMs,
      map: meta.mapName,
      round: frame.round,
      mapPhase: frame.mapPhase,
      roundPhase: frame.roundPhase
    },
    {
      type: 'round.recorded',
      payloadSeq: 2,
      receivedAtMs: (meta.lastPayloadAtMs || Date.now()) + 100,
      round: frame.round,
      detail: 'CT',
      winner: 'CT',
      bomb: 'defused'
    }
  ];
  const summary = {
    sessionId: meta.sessionId,
    mapName: meta.mapName,
    mode: meta.mode,
    payloadCount: meta.payloadCount,
    frames: 1,
    events: events.length,
    localSide: meta.side || 'CT',
    rulesetVersion: meta.rulesetVersion,
    calibrationVersion: CALIBRATION_VERSION,
    rounds: {
      roundsObserved: 1,
      wins: 1,
      losses: 0,
      totalEstimatedIncome: tv(3500, 'inferred', 'medium'),
      totalObservedMoneyDelta: tv(1400, 'gsi', 'medium')
    }
  };
  return {
    result: {
      sessionId: id,
      meta,
      payloadCount: meta.payloadCount,
      snapshot,
      summary,
      frames: [frame],
      events,
      rounds: snapshot.projection.ledger,
      captureFrames: clone(captureFramesBySession[id] || []),
      ...(hasFeature('economy-smoothing') ? { postMatchSmoothing: replaySmoothingSummary(id) } : {})
    }
  };
}

function currentSnapshot() {
  if (!hasSession) return null;
  if (envFlag('FAKE_GEGENSCHLAG_EMPTY') && !Object.keys(overrides || {}).length) return null;
  return buildSnapshot();
}

function emitEventsAfterGsiStatus() {
  setTimeout(() => {
    const status = gsiStatusView();
    status.payloadCount += 1;
    status.lastPayloadAtMs = Date.now();
    emitEvent('gsi.status', status, ++eventSeq);
    gsiState.payloadCount = status.payloadCount;
    gsiState.lastPayloadAtMs = status.lastPayloadAtMs;
    emitEvent('economy.snapshot', buildSnapshot(++snapshotSeq), ++eventSeq);
    emitEvent('warning', { code: 'GSI_CFG_RESTART_NEEDED', message: 'Restart CS2 to load the GSI config' }, ++eventSeq);
  }, 10);
}

function crashOnceIfNeeded() {
  const marker = process.env.FAKE_GEGENSCHLAG_CRASH_ONCE_FILE;
  if (!marker) return false;
  try {
    if (fs.existsSync(marker)) return false;
    fs.writeFileSync(marker, 'crashed');
  } catch {
    return false;
  }
  setTimeout(() => process.exit(9), envNumber('FAKE_GEGENSCHLAG_CRASH_DELAY_MS', 20));
  return true;
}

if (scenario === 'crash-on-start') process.exit(9);
if (process.env.FAKE_GEGENSCHLAG_CRASH_AFTER_MS) {
  setTimeout(() => process.exit(9), envNumber('FAKE_GEGENSCHLAG_CRASH_AFTER_MS', 20));
}
const crashOnceArmed = crashOnceIfNeeded();
if (process.env.FAKE_GEGENSCHLAG_LEAK_TOKEN) process.stderr.write('debug token=fake-secret-token-12345\n');

process.stdin.setEncoding('utf8');
let buffer = '';
process.stdin.on('data', chunk => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (line) handleLine(line);
  }
});
process.stdin.on('end', () => process.exit(0));

function handleLine(line) {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  const { id, method, params = {} } = message;
  dumpRequest(method, params);
  if (scenario === 'silent-after-hello' && method !== 'hello') return;
  if (method === 'hello') {
    if (scenario === 'exit-on-hello') {
      process.exit(7);
      return;
    }
    if (scenario === 'hello-timeout') return;
    if (scenario === 'hello-error') {
      fail(id, 'HELLO_FAILED', 'fake hello failed');
      return;
    }
    if (scenario === 'malformed-hello') process.stdout.write('this is not json\n');
    if (scenario === 'oversized-hello') process.stdout.write(`${'x'.repeat(4096)}\n`);
    if (scenario === 'warning') {
      emitEvent('warning', { code: 'GSI_CFG_RESTART_NEEDED', message: 'Restart CS2 to load the GSI config' }, ++eventSeq);
    }
    const features = featureList();
    const result = {
      engine: 'gegenschlag-engine',
      engineVersion: '0.1.0',
      protocol: 0,
      rulesetVersion: 'cs2-2025.12',
      features,
      modes: ['live']
    };
    if (crashOnceArmed) {
      ok(id, result);
      return;
    }
    if (scenario === 'crash-after-hello') {
      ok(id, result);
      setTimeout(() => process.exit(9), 15);
      return;
    }
    const delay = envNumber('FAKE_GEGENSCHLAG_HELLO_DELAY_MS', scenario === 'slow-hello' ? 500 : 0);
    if (delay > 0) setTimeout(() => ok(id, result), delay);
    else ok(id, result);
    return;
  }
  if (maybeFail(id, method)) return;
  if (method === 'engine.status') {
    ok(id, engineStatusView());
    return;
  }
  if (method === 'gsi.status') {
    const result = gsiStatusView();
    ok(id, result);
    if (scenario === 'events') emitEventsAfterGsiStatus();
    return;
  }
  if (method === 'gsi.configure') {
    const nextPort = params.port === undefined || params.port === null ? configureState.port : Number(params.port);
    if (!Number.isInteger(nextPort) || nextPort < 0 || nextPort > 65535) {
      fail(id, 'INVALID_REQUEST', 'port must be 1..65535');
      return;
    }
    const boundPort = nextPort === 0 ? 40000 : nextPort;
    const next = {
      port: boundPort,
      observerMode: params.observerMode === undefined ? configureState.observerMode : !!params.observerMode,
      cs2Dir: params.cs2Dir ?? configureState.cs2Dir,
      cfgDir: params.cfgDir ?? configureState.cfgDir
    };
    const changed = JSON.stringify(next) !== JSON.stringify(configureState);
    Object.assign(configureState, next);
    gsiState.port = next.port;
    gsiState.boundAddr = `127.0.0.1:${next.port}`;
    gsiState.observerMode = next.observerMode;
    if (next.cfgDir) gsiState.cfgPath = path.join(next.cfgDir, 'gamestate_integration_Gegenschlag.cfg');
    gsiState.cfgInstalled = true;
    gsiState.cfgMatchesCurrent = true;
    gsiState.requiresCs2Restart = changed;
    gsiState.warnings = changed
      ? [{ code: 'GSI_CFG_RESTART_NEEDED', message: 'Restart CS2 to load the GSI config' }]
      : [];
    const result = { ...gsiStatusView(), changed };
    ok(id, result);
    emitEvent('gsi.status', gsiStatusView(), ++eventSeq);
    if (changed) emitEvent('warning', { code: 'GSI_CFG_RESTART_NEEDED', message: 'Restart CS2 to load the GSI config' }, ++eventSeq);
    return;
  }
  if (method === 'gsi.uninstall') {
    const removed = gsiState.cfgInstalled;
    gsiState.cfgInstalled = false;
    gsiState.cfgMatchesCurrent = false;
    gsiState.requiresCs2Restart = removed;
    ok(id, { ...gsiStatusView(), removed });
    return;
  }
  if (method === 'economy.getState') {
    const sessionId = params.sessionId;
    if (sessionId === undefined || sessionId === null) {
      ok(id, currentSnapshot());
      return;
    }
    if (typeof sessionId !== 'string') {
      fail(id, 'INVALID_REQUEST', 'sessionId must be a string');
      return;
    }
    const replay = replayResult(sessionId);
    if (replay.error) fail(id, replay.error.code, replay.error.message);
    else ok(id, replay.result.snapshot);
    return;
  }
  if (method === 'manual.get') {
    const sessionId = params.sessionId;
    if (sessionId !== undefined && sessionId !== null) {
      if (typeof sessionId !== 'string') {
        fail(id, 'INVALID_REQUEST', 'sessionId must be a string');
        return;
      }
      if (!SAFE_SESSION_ID.test(sessionId)) {
        fail(id, 'SESSION_ID_INVALID', `invalid session id: ${sessionId}`);
        return;
      }
      if (sessionId === SESSION_ID && hasSession) {
        ok(id, { sessionId, overrides: clone(overrides), updatedAtMs: overridesUpdatedAtMs });
        return;
      }
      if (sessionId === HISTORICAL_SESSION_ID && hasSession) {
        ok(id, { sessionId, overrides: clone(historicalOverrides), updatedAtMs: null });
        return;
      }
      fail(id, 'SESSION_NOT_FOUND', `session not found: ${sessionId}`);
      return;
    }
    if (!hasSession) {
      ok(id, { sessionId: null, overrides: {}, updatedAtMs: null });
      return;
    }
    ok(id, { sessionId: SESSION_ID, overrides: clone(overrides), updatedAtMs: overridesUpdatedAtMs });
    return;
  }
  if (method === 'manual.set' || method === 'manual.clear') {
    if (method === 'manual.set') {
      if (params.overrides === null || params.overrides === undefined) {
        fail(id, 'INVALID_REQUEST', 'overrides is required');
        return;
      }
      if (typeof params.overrides !== 'object' || Array.isArray(params.overrides)) {
        fail(id, 'INVALID_REQUEST', 'overrides must be a JSON object');
        return;
      }
    }
    const nextOverrides = method === 'manual.clear' ? {} : params.overrides;
    if (!hasSession || !gsiState.sessionId) {
      fail(id, 'INVALID_REQUEST', 'no active session; wait for a GSI payload first');
      return;
    }
    if (params.sessionId !== undefined && params.sessionId !== null) {
      if (typeof params.sessionId !== 'string') {
        fail(id, 'INVALID_REQUEST', 'sessionId must be a string');
        return;
      }
      if (!SAFE_SESSION_ID.test(params.sessionId)) {
        fail(id, 'SESSION_ID_INVALID', `invalid session id: ${params.sessionId}`);
        return;
      }
      if (params.sessionId !== SESSION_ID) {
        fail(id, 'SESSION_NOT_FOUND', `active session is ${SESSION_ID}; historical sessions are read-only`);
        return;
      }
    }
    overrides = clone(nextOverrides);
    overridesUpdatedAtMs = Date.now();
    const snapshot = buildSnapshot(++snapshotSeq);
    ok(id, snapshot);
    emitEvent('economy.snapshot', snapshot, ++eventSeq);
    return;
  }
  if (method === 'session.list') {
    ok(id, sessionList());
    return;
  }
  if (method === 'session.replay') {
    if (params.sessionId === undefined || params.sessionId === null) {
      fail(id, 'INVALID_REQUEST', 'sessionId is required');
      return;
    }
    if (typeof params.sessionId !== 'string') {
      fail(id, 'INVALID_REQUEST', 'sessionId must be a string');
      return;
    }
    const replay = replayResult(params.sessionId);
    if (replay.error) fail(id, replay.error.code, replay.error.message);
    else ok(id, replay.result);
    return;
  }
  if (method === 'session.smooth') {
    if (!hasFeature('economy-smoothing')) {
      fail(id, 'UNKNOWN_METHOD', `Unknown method: ${method}`);
      return;
    }
    const run = () => {
      const built = sessionSmoothResult(params || {});
      if (built.error) fail(id, built.error.code, built.error.message);
      else ok(id, built.result);
    };
    const delay = envNumber('FAKE_GEGENSCHLAG_SESSION_SMOOTH_DELAY_MS', 0);
    if (delay > 0) setTimeout(run, delay);
    else run();
    return;
  }
  if (method === 'rules.get') {
    ok(id, {
      rulesetVersion: 'cs2-2025.12',
      priceTableVersion: PRICE_TABLE_VERSION,
      calibrationVersion: CALIBRATION_VERSION,
      calibrationSource: 'builtin',
      sources: [
        'clean-room validation against 12 local CS2 demos (raw demos not committed)',
        'compact anonymized parity fixture fixtures/parity/cs2-2025.12.json'
      ],
      constants: clone(RULE_CONSTANTS),
      prices: { 'AK-47': 2700, 'M4A1-S': 2900, AWP: 4750 },
      templates: clone(RULE_TEMPLATES),
      calibration: calibrationProfile(),
      parityFixture: { path: 'fixtures/parity/cs2-2025.12.json', rulesetVersion: 'cs2-2025.12' },
      ruleTable: {
        rulesetVersion: 'cs2-2025.12',
        startMoneyRegulation: RULE_CONSTANTS.startMoneyRegulation,
        startMoneyOvertime: RULE_CONSTANTS.startMoneyOvertime,
        moneyCap: RULE_CONSTANTS.moneyCap,
        winRewardElimination: RULE_CONSTANTS.winRewardElimination,
        winRewardObjective: RULE_CONSTANTS.winRewardObjective,
        defuserBonus: RULE_CONSTANTS.defuserBonus,
        planterBonus: RULE_CONSTANTS.planterBonus,
        tDefusedBonus: RULE_CONSTANTS.tDefusedBonus,
        ctTeamKillBonusPerDeath: RULE_CONSTANTS.ctTeamKillBonusPerDeath,
        teamkillPenalty: RULE_CONSTANTS.teamkillPenalty,
        lossLadder: RULE_CONSTANTS.lossLadder,
        pistolLossOverride: RULE_CONSTANTS.pistolLossOverride,
        killAwardOverrides: RULE_CONSTANTS.killAwardOverrides
      }
    });
    return;
  }
  if (method === 'capture.status') {
    ok(id, captureStatusView());
    return;
  }
  if (method === 'capture.preflight') {
    const guard = captureGuardReport();
    const resolvedExe = captureConfig.obsExecutable || null;
    const launchPlanError =
      captureConfig.launchMode === 'managed' && !resolvedExe
        ? 'OBS executable not found; configure obsExecutable or GEGENSCHLAG_OBS_EXE (expected OBS Studio 33.0.3)'
        : null;
    ok(id, {
      cleanGame: guard.cleanGame,
      hlaeDetected: guard.hlaeDetected,
      requireCleanGame: guard.requireCleanGame,
      checkedAtMs: guard.checkedAtMs,
      method: guard.method,
      bestEffort: true,
      detected: guard.detected,
      warnings: guard.warnings,
      limitations: guard.limitations,
      launchMode: captureConfig.launchMode,
      obsExecutable: resolvedExe,
      obsConfigRoot: captureConfig.launchMode === 'managed' && resolvedExe ? path.join(dataDir, 'obs', 'config') : null,
      launchPlanError,
      webSocketEndpoint: `ws://127.0.0.1:${captureConfig.obsWebSocketPort}`,
      config: {
        launchMode: captureConfig.launchMode,
        obsWebSocketPort: captureConfig.obsWebSocketPort,
        webSocketPasswordConfigured: captureConfig.webSocketPasswordConfigured,
        intervalMs: captureConfig.intervalMs,
        imageFormat: captureConfig.imageFormat,
        maxFrames: captureConfig.maxFrames,
        skewToleranceMs: captureConfig.skewToleranceMs,
        requireCleanGame: captureConfig.requireCleanGame
      }
    });
    return;
  }
  if (method === 'capture.configure') {
    if (captureStatus.running || captureStatus.connected) {
      fail(id, 'CAPTURE_ALREADY_RUNNING', 'stop capture before changing configuration');
      return;
    }
    const before = JSON.stringify(captureConfig);
    const applied = applyCaptureConfigure(params || {});
    if (applied.error) {
      fail(id, applied.error.code, applied.error.message, applied.error.details);
      return;
    }
    Object.assign(captureConfig, applied.next);
    const changed = JSON.stringify(captureConfig) !== before;
    captureStatusWithConfig();
    captureStatus.state = 'idle';
    captureStatus.lastError = null;
    captureStatus.warnings = [];
    ok(id, { ...captureStatusView(), changed });
    emitCaptureStatusEvent();
    return;
  }
  if (method === 'capture.start') {
    if (captureStatus.running || captureStatus.connected) {
      fail(id, 'CAPTURE_ALREADY_RUNNING', 'capture is already running; stop capture before starting again');
      return;
    }
    const guard = captureGuardReport();
    captureStatusWithConfig();
    captureStatus.guard = guard;
    if (guard.hlaeDetected && captureConfig.requireCleanGame) {
      const message = `HLAE appears to be running/injecting (${guard.detected.length} marker(s)); close HLAE/clean game and retry`;
      captureStatus.state = 'blocked';
      captureStatus.running = false;
      captureStatus.connected = false;
      captureStatus.obsRunning = false;
      captureStatus.lastError = message;
      captureStatus.warnings = [{ code: 'CAPTURE_HLAE_DETECTED', message }];
      fail(id, 'CAPTURE_HLAE_DETECTED', message, { guard });
      emitCaptureStatusEvent();
      emitCaptureWarning('CAPTURE_HLAE_DETECTED', message);
      return;
    }
    const forcedError = process.env.FAKE_GEGENSCHLAG_CAPTURE_START_ERROR;
    if (forcedError) {
      const message = `simulated capture start failure: ${forcedError}`;
      captureStatus.state = 'error';
      captureStatus.running = false;
      captureStatus.connected = false;
      captureStatus.obsRunning = false;
      captureStatus.lastError = message;
      captureStatus.warnings = [{ code: forcedError, message }];
      fail(id, forcedError, message);
      emitCaptureStatusEvent();
      emitCaptureWarning(forcedError, message);
      return;
    }
    const obsVersion = process.env.FAKE_GEGENSCHLAG_OBS_VERSION || '33.0.3';
    const wsVersion = process.env.FAKE_GEGENSCHLAG_OBSWS_VERSION || '5.7.6';
    const versionWarnings = [];
    if (obsVersion !== '33.0.3') {
      versionWarnings.push({
        code: 'OBS_VERSION_UNEXPECTED',
        message: `OBS Studio version ${obsVersion} observed; tested/pinned target is 33.0.3 (obs-websocket 5.7.6)`
      });
    } else if (wsVersion !== '5.7.6') {
      versionWarnings.push({
        code: 'OBS_WEBSOCKET_VERSION_UNEXPECTED',
        message: `obs-websocket version ${wsVersion} observed; OBS 33.0.3 bundles 5.7.6`
      });
    }
    captureStatus.state = 'running';
    captureStatus.running = true;
    captureStatus.connected = true;
    captureStatus.obsRunning = true;
    captureStatus.obsVersion = obsVersion;
    captureStatus.obsWebSocketVersion = wsVersion;
    captureStatus.sourceKind = captureConfig.sourceKind || 'xshm_input_v2';
    captureStatus.displaySelected = `Display ${captureConfig.displayIndex + 1}`;
    captureStatus.guard = guard;
    captureStatus.sessionId = hasSession ? SESSION_ID : null;
    captureStatus.lastError = null;
    captureStatus.warnings = versionWarnings;
    ok(id, captureStatusView());
    emitCaptureStatusEvent();
    for (const warning of versionWarnings) emitCaptureWarning(warning.code, warning.message);
    startCaptureTimerIfRequested();
    return;
  }
  if (method === 'capture.stop') {
    stopCaptureTimer();
    if (captureStatus.running || captureStatus.connected || captureStatus.state === 'running' || captureStatus.state === 'starting') {
      captureStatus.state = 'stopping';
      captureStatus.running = false;
    }
    captureStatus.connected = false;
    captureStatus.obsRunning = false;
    captureStatus.state = 'stopped';
    ok(id, captureStatusView());
    emitCaptureStatusEvent();
    return;
  }
  if (method === 'capture.screenshot') {
    if (!captureStatus.running || !captureStatus.connected) {
      fail(id, 'CAPTURE_NOT_RUNNING', 'OBS capture is not running');
      return;
    }
    if (!hasSession) {
      fail(id, 'NO_ACTIVE_SESSION', 'no active GSI session; wait for a GSI payload first');
      return;
    }
    const forcedError = process.env.FAKE_GEGENSCHLAG_CAPTURE_SCREENSHOT_ERROR;
    if (forcedError) {
      const message = `simulated screenshot failure: ${forcedError}`;
      captureStatus.lastError = message;
      captureStatus.warnings = [{ code: forcedError, message }];
      fail(id, forcedError, message);
      emitCaptureStatusEvent();
      emitCaptureWarning(forcedError, message);
      return;
    }
    const frame = storeCapturedFrame(captureFrameRecord('manual'));
    ok(id, clone(frame));
    emitEvent('capture.frame', clone(frame), ++eventSeq);
    return;
  }
  if (method === 'capture.frames') {
    const resolved = captureSessionIdFromParams(params || {});
    if (resolved.error) {
      fail(id, resolved.error.code, resolved.error.message);
      return;
    }
    if (!resolved.sessionId) {
      fail(id, 'NO_ACTIVE_SESSION', 'no active GSI session; wait for a GSI payload first');
      return;
    }
    const frames = clone(captureFramesBySession[resolved.sessionId] || []);
    ok(id, { sessionId: resolved.sessionId, count: frames.length, frames });
    return;
  }
  if (method === 'capture.frame.get') {
    if (params?.frameId === undefined || params?.frameId === null || params?.frameId === '') {
      fail(id, 'INVALID_REQUEST', 'frameId is required');
      return;
    }
    const frameId = typeof params.frameId === 'number' ? params.frameId : Number(String(params.frameId).trim());
    if (!Number.isInteger(frameId) || frameId < 0) {
      fail(id, 'INVALID_REQUEST', 'frameId must be a non-negative integer');
      return;
    }
    if (params.includeImage !== undefined && params.includeImage !== null && typeof params.includeImage !== 'boolean') {
      fail(id, 'INVALID_REQUEST', 'includeImage must be a boolean');
      return;
    }
    const resolved = captureSessionIdFromParams(params);
    if (resolved.error) {
      fail(id, resolved.error.code, resolved.error.message);
      return;
    }
    if (!resolved.sessionId) {
      fail(id, 'NO_ACTIVE_SESSION', 'no active GSI session; wait for a GSI payload first');
      return;
    }
    const frame = (captureFramesBySession[resolved.sessionId] || []).find(item => item.frameId === frameId);
    if (!frame) {
      fail(id, 'FRAME_NOT_FOUND', `capture frame ${frameId} not found in session ${resolved.sessionId}`);
      return;
    }
    const result = clone(frame);
    if (params.includeImage === true) {
      const b64 = captureSampleImage
        ? captureSampleImage.toString('base64')
        : 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
      result.imageData = `data:image/jpeg;base64,${b64}`;
    }
    ok(id, result);
    return;
  }
  if (method === 'economy.strategy') {
    if (!hasFeature('economy-adaptive')) {
      fail(id, 'UNKNOWN_METHOD', `Unknown method: ${method}`);
      return;
    }
    if (params && typeof params === 'object' && !Array.isArray(params) && Object.keys(params).length > 0) {
      fail(id, 'INVALID_REQUEST', 'economy.strategy accepts no parameters');
      return;
    }
    ok(id, strategyResult());
    return;
  }
  if (method === 'economy.estimate' || method === 'economy.forecast' || method === 'economy.observe') {
    const requiredFeature =
      method === 'economy.estimate' ? 'economy-foundation' : method === 'economy.forecast' ? 'economy-forecast' : 'economy-observations';
    if (!hasFeature(requiredFeature)) {
      fail(id, 'UNKNOWN_METHOD', `Unknown method: ${method}`);
      return;
    }
    if (!hasSession) {
      fail(id, 'INVALID_REQUEST', 'no active session; wait for a GSI payload first');
      return;
    }
    let sessionId = SESSION_ID;
    if (params.sessionId !== undefined && params.sessionId !== null) {
      if (typeof params.sessionId !== 'string') {
        fail(id, 'INVALID_REQUEST', 'sessionId must be a string');
        return;
      }
      if (!SAFE_SESSION_ID.test(params.sessionId)) {
        fail(id, 'SESSION_ID_INVALID', `invalid session id: ${params.sessionId}`);
        return;
      }
      if (params.sessionId !== SESSION_ID) {
        fail(id, 'SESSION_NOT_FOUND', `session not found: ${params.sessionId}`);
        return;
      }
      sessionId = params.sessionId;
    }
    const run = () => {
      if (method === 'economy.observe') {
        const observed = observeResult(params, sessionId);
        if (observed.error) {
          fail(id, observed.error.code, observed.error.message);
          return;
        }
        ok(id, observed.result);
        emitEvent(
          'economy.observation',
          {
            sessionId,
            reports: observed.reports,
            summary: observed.summary,
            updatesScored: observed.updatesScored
          },
          ++eventSeq
        );
        emitEvent('economy.snapshot', observed.snapshot, ++eventSeq);
        return;
      }
      const built = method === 'economy.estimate' ? buildEstimateResult(params, sessionId) : buildForecastResult(params, sessionId);
      if (built.error) fail(id, built.error.code, built.error.message);
      else ok(id, built.result);
    };
    const delayEnv =
      method === 'economy.observe'
        ? 'FAKE_GEGENSCHLAG_OBSERVE_DELAY_MS'
        : method === 'economy.estimate'
          ? 'FAKE_GEGENSCHLAG_ESTIMATE_DELAY_MS'
          : 'FAKE_GEGENSCHLAG_FORECAST_DELAY_MS';
    const delay = envNumber(delayEnv, 0);
    if (delay > 0) setTimeout(run, delay);
    else run();
    return;
  }
  if (method === 'economy.smooth') {
    if (!hasFeature('economy-foundation')) {
      fail(id, 'UNKNOWN_METHOD', `Unknown method: ${method}`);
      return;
    }
    const run = () => {
      const built = smoothResult(params || {});
      if (built.error) fail(id, built.error.code, built.error.message);
      else ok(id, built.result);
    };
    const delay = envNumber('FAKE_GEGENSCHLAG_SMOOTH_DELAY_MS', 0);
    if (delay > 0) setTimeout(run, delay);
    else run();
    return;
  }
  if (method === 'vision.status') {
    ok(id, { available: false, provider: 'stub', capabilities: [] });
    return;
  }
  if (method === 'shutdown') {
    ok(id, { shuttingDown: true });
    setTimeout(() => process.exit(0), 5);
    return;
  }
  fail(id, 'UNKNOWN_METHOD', `Unknown method: ${method}`);
}
