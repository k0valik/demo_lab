/* global module, globalThis, EconomyShapeCore */
'use strict';
// Generic economy foundation shaping (protocol slice 5): generic estimates/forecasts with explicit
// basis (deterministic rules vs direct observation vs calibrated prior vs speculative), evidence,
// observation summaries, adaptive policy/behavior overlay, strategy descriptors, observation
// ingestion results, vision status and the additive post-match (non-causal) smoothing output.
const EconomyShapeFoundation = (() => {
  const Core =
    typeof EconomyShapeCore !== 'undefined'
      ? EconomyShapeCore
      : typeof require === 'function'
        ? require('./economy-shape-core')
        : {};
  const {
    cleanString,
    pickNumber,
    normalizeAssumptions,
    normalizeUnknowns,
    normalizeSource,
    normalizeConfidence,
    normalizeBuyTag,
    normalizeSide,
    buildInfo,
    entryInfo,
    firstKnownInfo,
    formatMoney
  } = Core;

  const BASIS_LABELS = {
    deterministic_rules: 'Deterministic rules',
    direct_observation: 'Direct observation',
    calibrated_prior: 'Calibrated prior',
    speculative: 'Speculative',
    unknown: 'Unknown'
  };
  const BASIS_DESCRIPTIONS = {
    deterministic_rules: 'Exact versioned CS2 rules calculation',
    direct_observation: 'Observed directly from GSI, manual input or vision evidence',
    calibrated_prior: 'Transparent calibrated prior/statistical model; not ground truth',
    speculative: 'Illustrative/transparent guesswork; no calibrated probability claim',
    unknown: 'Unavailable or unknown'
  };
  const METRIC_LABELS = {
    preBuyMoney: 'Pre-buy money',
    postBuyMoney: 'Post-buy money',
    spent: 'Spent',
    equipValue: 'Equipment value',
    nextRoundPreBuyMoney: 'Next pre-buy money',
    nextRoundPostBuyMoney: 'Next post-buy money',
    nextRoundSpent: 'Next spent',
    nextRoundEquipValue: 'Next equipment',
    nextPreBuyMoney: 'Next pre-buy money',
    roundEndCash: 'Round-end cash'
  };
  const TAG_LABELS = {
    teamBuyTag: 'Team buy tag',
    playerBuyTag: 'Player buy tag'
  };
  const METRIC_ORDER = [
    'preBuyMoney',
    'postBuyMoney',
    'spent',
    'equipValue',
    'nextRoundPreBuyMoney',
    'nextPreBuyMoney',
    'nextRoundPostBuyMoney',
    'nextRoundSpent',
    'nextRoundEquipValue',
    'roundEndCash'
  ];
  const SUBJECT_SHORTCUTS = new Set(['ownTeam', 'enemyTeam', 'localPlayer']);
  const SIX_CLASS_DEFINITIONS = [
    { key: 'win_objective', side: 'win', objective: true, planted: null, label: 'Win · objective' },
    { key: 'win_elimination_planted', side: 'win', objective: false, planted: true, label: 'Win · elimination (planted)' },
    { key: 'win_elimination_no_plant', side: 'win', objective: false, planted: false, label: 'Win · elimination (no plant)' },
    { key: 'loss_objective', side: 'loss', objective: true, planted: null, label: 'Loss · objective' },
    { key: 'loss_elimination_planted', side: 'loss', objective: false, planted: true, label: 'Loss · elimination (planted)' },
    { key: 'loss_elimination_no_plant', side: 'loss', objective: false, planted: false, label: 'Loss · elimination (no plant)' }
  ];
  const FORECAST_CALIBRATION_RE = /forecast interval calibrated by\s+([A-Za-z0-9_.-]+)/i;
  const SMOOTHING_CALIBRATION_RE = /smoothing interval calibrated by\s+([A-Za-z0-9_.-]+)/i;

  function normalizeBasis(value) {
    const key = typeof value === 'string' ? value.trim().toLowerCase() : '';
    if (key === 'deterministic_rules' || key === 'rules' || key === 'deterministic') return 'deterministic_rules';
    if (key === 'direct_observation' || key === 'direct' || key === 'observed') return 'direct_observation';
    if (key === 'calibrated_prior' || key === 'calibrated' || key === 'prior') return 'calibrated_prior';
    if (key === 'speculative' || key === 'guess' || key === 'guesswork') return 'speculative';
    return 'unknown';
  }

  function basisLabel(basis) {
    return BASIS_LABELS[normalizeBasis(basis)] || BASIS_LABELS.unknown;
  }

  function basisDescription(basis) {
    return BASIS_DESCRIPTIONS[normalizeBasis(basis)] || BASIS_DESCRIPTIONS.unknown;
  }

  function metricLabel(key) {
    return METRIC_LABELS[key] || cleanString(key, 80).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ');
  }

  function tagLabel(key) {
    return TAG_LABELS[key] || cleanString(key, 80).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ');
  }

  function withBasis(info, basis) {
    const normalized = normalizeBasis(basis);
    return {
      ...info,
      basis: normalized,
      basisLabel: basisLabel(normalized),
      basisDescription: basisDescription(normalized),
      isSpeculative: normalized === 'speculative',
      isDeterministic: normalized === 'deterministic_rules',
      isDirect: normalized === 'direct_observation',
      isPrior: normalized === 'calibrated_prior',
      isUnknown: normalized === 'unknown'
    };
  }

  function evidenceInfo(source, confidence, assumptions, basis, notes) {
    return withBasis(entryInfo({ source: source || 'unknown', confidence: confidence || 'unknown', assumptions: assumptions || [], notes: notes || '' }), basis);
  }

  function shapeVersions(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    return {
      strategyId: cleanString(src.strategyId, 80),
      estimatorVersion: cleanString(src.estimatorVersion, 100),
      calibrationVersion: cleanString(src.calibrationVersion, 100),
      rulesetVersion: cleanString(src.rulesetVersion, 60)
    };
  }

  function shapeEvidence(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    return {
      sources: normalizeAssumptions(src.sources, 20),
      observationsIngested: pickNumber(src.observationsIngested) ?? 0,
      observationsAccepted: pickNumber(src.observationsAccepted) ?? 0,
      observationsRejected: pickNumber(src.observationsRejected) ?? 0,
      duplicatesRejected: pickNumber(src.duplicatesRejected) ?? 0,
      conflictsRecorded: pickNumber(src.conflictsRecorded) ?? 0,
      roundsCommitted: pickNumber(src.roundsCommitted) ?? 0,
      killsObserved: pickNumber(src.killsObserved) ?? 0,
      scoreboardRowsObserved: pickNumber(src.scoreboardRowsObserved) ?? 0,
      directRowsObserved: pickNumber(src.directRowsObserved) ?? 0,
      moneyRowsAssimilated: pickNumber(src.moneyRowsAssimilated) ?? 0,
      directRowsAssimilated: pickNumber(src.directRowsAssimilated) ?? 0,
      notes: normalizeAssumptions(src.notes, 10)
    };
  }

  function shapeSubject(rawSubject, rawResolved = null) {
    const rawSubjectObj = typeof rawSubject === 'string' ? { kind: rawSubject } : rawSubject && typeof rawSubject === 'object' ? rawSubject : {};
    const resolvedObj = rawResolved && typeof rawResolved === 'object' && !Array.isArray(rawResolved) ? rawResolved : {};
    const kindRaw = cleanString(rawSubjectObj.kind || resolvedObj.kind || '', 32);
    let kind = 'unknown';
    let side = '';
    const sourceKind = SUBJECT_SHORTCUTS.has(kindRaw) ? kindRaw : kindRaw;
    if (sourceKind === 'ownTeam') kind = 'ownTeam';
    else if (sourceKind === 'enemyTeam') kind = 'enemyTeam';
    else if (sourceKind === 'localPlayer') kind = 'localPlayer';
    else if (sourceKind === 'team' || resolvedObj.kind === 'team') kind = 'team';
    else if (sourceKind === 'player' || resolvedObj.kind === 'player') kind = 'player';
    side = normalizeSide(resolvedObj.side ?? rawSubjectObj.side);
    const playerId = cleanString(resolvedObj.playerId ?? rawSubjectObj.playerId, 64);
    const name = cleanString(resolvedObj.name ?? rawSubjectObj.name, 80);
    let label = '';
    if (kind === 'ownTeam') label = 'Own team';
    else if (kind === 'enemyTeam') label = 'Enemy team';
    else if (kind === 'localPlayer') label = 'Local player';
    else if (kind === 'team') label = side ? `${side} team` : 'Team';
    else if (kind === 'player') label = name || playerId || (side ? `Player (${side})` : 'Player');
    else label = cleanString(kindRaw, 40) || 'Unknown subject';
    return {
      kind,
      selectorKind: kindRaw,
      side,
      playerId,
      name,
      label,
      subject: { ...rawSubjectObj, ...(kind !== 'unknown' ? { kind } : {}) },
      resolved: { ...resolvedObj, kind: resolvedObj.kind || (kind === 'ownTeam' || kind === 'enemyTeam' || kind === 'team' ? 'team' : kind === 'localPlayer' || kind === 'player' ? 'player' : resolvedObj.kind || '') }
    };
  }

  function shapeNumericEstimate(key, raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const point = pickNumber(src.point);
    const low = pickNumber(src.low);
    const high = pickNumber(src.high);
    const basis = normalizeBasis(src.basis);
    const assumptions = normalizeAssumptions(src.assumptions);
    const info = withBasis(
      buildInfo(src.source || (point === null ? 'unknown' : 'inferred'), src.confidence || (point === null ? 'unknown' : 'low'), assumptions),
      basis
    );
    const quantiles = [];
    if (src.quantiles && typeof src.quantiles === 'object' && !Array.isArray(src.quantiles)) {
      for (const [qKey, qValue] of Object.entries(src.quantiles)) {
        const value = pickNumber(qValue);
        if (value !== null) quantiles.push({ key: qKey, value });
      }
    }
    return {
      key,
      label: metricLabel(key),
      point,
      low,
      high,
      median: pickNumber(src.median),
      stdDev: pickNumber(src.stdDev ?? src.std_dev),
      nominalCoverage: pickNumber(src.nominalCoverage ?? src.nominal_coverage),
      quantiles,
      source: normalizeSource(src.source),
      confidence: normalizeConfidence(src.confidence),
      basis,
      basisLabel: info.basisLabel,
      basisDescription: info.basisDescription,
      assumptions,
      info,
      hasValue: point !== null,
      hasInterval: point !== null && low !== null && high !== null && (low !== point || high !== point),
      isExact: point !== null && low !== null && high !== null && low === point && high === point,
      isSpeculative: basis === 'speculative',
      interval: low !== null && high !== null ? { low, high, width: Math.max(0, high - low) } : null
    };
  }

  function shapeCategoricalEstimate(key, raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const basis = normalizeBasis(src.basis);
    const assumptions = normalizeAssumptions(src.assumptions);
    const distribution = [];
    if (src.distribution && typeof src.distribution === 'object' && !Array.isArray(src.distribution)) {
      for (const [tag, rawValue] of Object.entries(src.distribution)) {
        const value = pickNumber(rawValue);
        if (value === null) continue;
        distribution.push({ tag, label: tag, value, percent: Math.round(value * 1000) / 10 });
      }
      distribution.sort((a, b) => b.value - a.value);
    }
    const info = withBasis(buildInfo(src.source || 'inferred', src.confidence || 'low', assumptions), basis);
    const point = normalizeBuyTag(src.point) || cleanString(src.point, 32).toLowerCase();
    return {
      key,
      label: tagLabel(key),
      point,
      distribution,
      source: normalizeSource(src.source),
      confidence: normalizeConfidence(src.confidence),
      basis,
      basisLabel: info.basisLabel,
      basisDescription: info.basisDescription,
      assumptions,
      info
    };
  }

  function orderedMetricEntries(metrics) {
    if (!metrics || typeof metrics !== 'object' || Array.isArray(metrics)) return [];
    const keys = Object.keys(metrics);
    keys.sort((a, b) => {
      const ai = METRIC_ORDER.indexOf(a);
      const bi = METRIC_ORDER.indexOf(b);
      if (ai !== -1 || bi !== -1) return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
      return a.localeCompare(b);
    });
    return keys.map(key => shapeNumericEstimate(key, metrics[key]));
  }

  function orderedTagEntries(tags) {
    if (!tags || typeof tags !== 'object' || Array.isArray(tags)) return [];
    return Object.keys(tags)
      .sort()
      .map(key => shapeCategoricalEstimate(key, tags[key]));
  }

  function shapePlayerEstimate(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const name = cleanString(src.name, 80);
    const playerId = cleanString(src.playerId, 64);
    const side = normalizeSide(src.side);
    const basis = normalizeBasis(src.basis);
    const assumptions = normalizeAssumptions(src.assumptions);
    const info = withBasis(buildInfo(src.source || 'inferred', src.confidence || 'low', assumptions), basis);
    return {
      playerId,
      name,
      label: name || playerId || (side ? `Player (${side})` : 'Player'),
      side,
      slot: pickNumber(src.slot),
      identified: src.identified === true,
      metrics: orderedMetricEntries(src.metrics),
      tags: orderedTagEntries(src.tags),
      source: normalizeSource(src.source),
      confidence: normalizeConfidence(src.confidence),
      basis,
      basisLabel: info.basisLabel,
      assumptions,
      unknowns: normalizeUnknowns(src.unknowns),
      info
    };
  }

  function shapeEstimate(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const subject = shapeSubject(src.subject, src.resolved);
    const basis = normalizeBasis(src.basis);
    const assumptions = normalizeAssumptions(src.assumptions, 10);
    const info = withBasis(
      firstKnownInfo(
        [
          buildInfo(src.source || 'unknown', src.confidence || 'unknown', assumptions),
          entryInfo(src)
        ],
        buildInfo('', '', [], '')
      ),
      basis
    );
    const metrics = orderedMetricEntries(src.metrics);
    const tags = orderedTagEntries(src.tags);
    const players = Array.isArray(src.players) ? src.players.map(shapePlayerEstimate) : [];
    const hasSpeculativeMetric = metrics.some(metric => metric.isSpeculative) || tags.some(tag => tag.basis === 'speculative');
    return {
      subject: subject.subject,
      resolved: subject.resolved,
      subjectKind: subject.kind,
      side: subject.side,
      subjectLabel: subject.label,
      playerId: subject.playerId,
      name: subject.name,
      round: pickNumber(src.round),
      phase: cleanString(src.phase, 40),
      metrics,
      tags,
      players,
      source: normalizeSource(src.source),
      confidence: normalizeConfidence(src.confidence),
      basis,
      basisLabel: info.basisLabel,
      basisDescription: info.basisDescription,
      isSpeculative: basis === 'speculative' || hasSpeculativeMetric,
      isDeterministic: basis === 'deterministic_rules',
      isDirect: basis === 'direct_observation',
      isPrior: basis === 'calibrated_prior',
      assumptions,
      unknowns: normalizeUnknowns(src.unknowns),
      evidence: shapeEvidence(src.evidence),
      versions: shapeVersions(src.versions),
      method: cleanString(src.method, 80),
      intervalNominalCoverage: pickNumber(src.intervalNominalCoverage),
      info
    };
  }

  function shapeScenario(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const basis = normalizeBasis(src.basis);
    const label = cleanString(src.label, 80) || 'scenario';
    const assumptions = normalizeAssumptions(src.assumptions, 8);
    const info = withBasis(buildInfo('inferred', basis === 'speculative' ? 'low' : 'medium', assumptions), basis);
    const planted = typeof src.planted === 'boolean' ? src.planted : null;
    const defused = typeof src.defused === 'boolean' ? src.defused : null;
    const exploded = typeof src.exploded === 'boolean' ? src.exploded : null;
    return {
      label,
      probability: pickNumber(src.probability),
      winner: normalizeSide(src.winner) || cleanString(src.winner, 6),
      planted,
      defused,
      exploded,
      basis,
      basisLabel: info.basisLabel,
      basisDescription: info.basisDescription,
      assumptions,
      info,
      isObservedOutcome: label === 'observed_outcome' || basis === 'direct_observation',
      isSpeculative: basis === 'speculative',
      isPlanted: planted === true,
      isNoPlant: planted === false,
      isObjective: defused === true || exploded === true
    };
  }

  function shapeForecastBranch(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const scenario = shapeScenario(src.scenario);
    const basis = normalizeBasis(src.basis);
    const assumptions = normalizeAssumptions(src.assumptions, 10);
    const info = withBasis(
      firstKnownInfo([buildInfo(src.source || 'inferred', src.confidence || 'low', assumptions), entryInfo(src)], buildInfo('', '', [], '')),
      basis
    );
    return {
      scenario,
      targetRound: pickNumber(src.targetRound),
      metrics: orderedMetricEntries(src.metrics),
      tags: orderedTagEntries(src.tags),
      players: Array.isArray(src.players) ? src.players.map(shapePlayerEstimate) : [],
      source: normalizeSource(src.source),
      confidence: normalizeConfidence(src.confidence),
      basis,
      basisLabel: info.basisLabel,
      basisDescription: info.basisDescription,
      assumptions,
      unknowns: normalizeUnknowns(src.unknowns),
      info,
      isSpeculative: basis === 'speculative' || scenario.isSpeculative,
      isObserved: scenario.isObservedOutcome
    };
  }

  function classifyForecastBranch(branch, targetSide) {
    const scenario = branch?.scenario || branch || {};
    const label = typeof scenario.label === 'string' ? scenario.label : '';
    const resolvedSide = normalizeSide(targetSide);
    const winner = normalizeSide(scenario.winner);
    const objective = scenario.defused === true || scenario.exploded === true;
    let side = '';
    if (resolvedSide && winner) side = winner === resolvedSide ? 'win' : 'loss';
    else if (label.startsWith('target_win')) side = 'win';
    else if (label.startsWith('target_loss')) side = 'loss';
    if (!side) return '';
    if (label.includes('objective') || objective) return `${side}_objective`;
    if (label.endsWith('_planted') || label.includes('elimination_planted')) return `${side}_elimination_planted`;
    if (label.endsWith('_no_plant') || label.includes('no_plant')) return `${side}_elimination_no_plant`;
    return scenario.planted === true ? `${side}_elimination_planted` : `${side}_elimination_no_plant`;
  }

  function decorateForecastBranch(branch, targetSide) {
    const outcomeClass = classifyForecastBranch(branch, targetSide);
    return {
      ...branch,
      outcomeClass,
      isObjective: outcomeClass.endsWith('_objective'),
      isElimination: outcomeClass.includes('_elimination_'),
      isPlantedElimination: outcomeClass.endsWith('_elimination_planted'),
      isUnplantedElimination: outcomeClass.endsWith('_elimination_no_plant')
    };
  }

  function buildSixClassOutcome(branches, targetSide) {
    const list = Array.isArray(branches) ? branches : [];
    const sums = Object.fromEntries(SIX_CLASS_DEFINITIONS.map(def => [def.key, 0]));
    let scoredBranches = 0;
    let scoredClasses = 0;
    let allScored = list.length > 0;
    let observedClass = '';
    let basis = 'unknown';
    for (const branch of list) {
      const scenario = branch?.scenario || branch || {};
      const outcomeClass = branch?.outcomeClass || classifyForecastBranch(branch, targetSide);
      const probability = pickNumber(scenario.probability);
      if (outcomeClass && Object.prototype.hasOwnProperty.call(sums, outcomeClass) && probability !== null && probability >= 0) {
        sums[outcomeClass] += probability;
        scoredBranches += 1;
        scoredClasses += 1;
      } else {
        allScored = false;
      }
      if (scenario.isObservedOutcome || scenario.basis === 'direct_observation' || branch?.isObserved) {
        observedClass = outcomeClass || observedClass;
      }
      if (scenario.basis) {
        const normalized = normalizeBasis(scenario.basis);
        if (basis === 'unknown' || normalized === 'speculative' || normalized === 'calibrated_prior') {
          basis = basis === 'speculative' || normalized === 'speculative' ? 'speculative' : normalized;
        }
      }
    }
    const hasProbabilities = scoredBranches > 0;
    const complete = allScored && hasProbabilities;
    const classes = SIX_CLASS_DEFINITIONS.map(def => {
      const probability = hasProbabilities ? sums[def.key] : null;
      return {
        ...def,
        probability,
        percent: probability === null ? null : Math.round(probability * 1000) / 10,
        hasProbability: probability !== null
      };
    });
    const totalProbability = complete ? classes.reduce((sum, item) => sum + (item.probability || 0), 0) : null;
    const sumKeys = keys =>
      complete ? classes.filter(item => keys.includes(item.key)).reduce((sum, item) => sum + (item.probability || 0), 0) : null;
    return {
      classes,
      hasProbabilities,
      complete,
      totalProbability,
      targetWinProbability: sumKeys(['win_objective', 'win_elimination_planted', 'win_elimination_no_plant']),
      targetLossProbability: sumKeys(['loss_objective', 'loss_elimination_planted', 'loss_elimination_no_plant']),
      objectiveProbability: sumKeys(['win_objective', 'loss_objective']),
      plantedEliminationProbability: sumKeys(['win_elimination_planted', 'loss_elimination_planted']),
      noPlantEliminationProbability: sumKeys(['win_elimination_no_plant', 'loss_elimination_no_plant']),
      observedClass,
      observed: observedClass.length > 0,
      basis,
      isCalibrated: list.some(branch => normalizeBasis(branch?.scenario?.basis || branch?.basis) === 'calibrated_prior'),
      isSpeculative: list.some(branch => normalizeBasis(branch?.scenario?.basis || branch?.basis) === 'speculative')
    };
  }

  function collectForecastAssumptions(forecast, branches, expected) {
    const texts = [];
    const push = list => {
      if (!Array.isArray(list)) return;
      for (const item of list) if (typeof item === 'string' && item.trim()) texts.push(item.trim());
    };
    push(forecast?.assumptions);
    for (const branch of branches || []) {
      push(branch?.assumptions);
      push(branch?.scenario?.assumptions);
      for (const metric of branch?.metrics || []) push(metric?.assumptions);
    }
    if (expected) {
      push(expected.assumptions);
      push(expected.scenario?.assumptions);
      for (const metric of expected.metrics || []) push(metric?.assumptions);
    }
    return texts;
  }

  function forecastCalibrationMetadata(forecast, branches, expected, outcomeModelVersion) {
    const texts = collectForecastAssumptions(forecast, branches, expected);
    let calibrationVersion = '';
    for (const text of texts) {
      const match = text.match(FORECAST_CALIBRATION_RE);
      if (match && match[1]) {
        calibrationVersion = match[1];
        break;
      }
    }
    let intervalMode = '';
    if (texts.some(text => /quantile mixture/i.test(text))) intervalMode = 'quantile_mixture';
    else if (texts.some(text => /interval envelope/i.test(text))) intervalMode = 'envelope';
    if (!intervalMode && typeof forecast?.expectedIntervalMode === 'string') {
      intervalMode = forecast.expectedIntervalMode === 'envelope' ? 'envelope' : 'quantile_mixture';
    }
    return {
      outcomeModelVersion,
      forecastIntervalCalibrationVersion: calibrationVersion,
      intervalCalibrationVersion: calibrationVersion,
      intervalCalibrated: calibrationVersion.length > 0,
      intervalMode
    };
  }

  function shapeForecastStep(raw, targetSide = '') {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const branches = Array.isArray(src.branches) ? src.branches.map(branch => decorateForecastBranch(shapeForecastBranch(branch), targetSide)) : [];
    const expected = src.expected && typeof src.expected === 'object' ? decorateForecastBranch(shapeForecastBranch(src.expected), targetSide) : null;
    return {
      step: pickNumber(src.step),
      targetRound: pickNumber(src.targetRound),
      branches,
      expected,
      sixClassOutcome: buildSixClassOutcome(branches, targetSide),
      assumptions: normalizeAssumptions(src.assumptions, 10),
      unknowns: normalizeUnknowns(src.unknowns)
    };
  }

  function shapeForecast(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const subject = shapeSubject(src.subject, src.resolved);
    const basis = normalizeBasis(src.basis);
    const assumptions = normalizeAssumptions(src.assumptions, 10);
    const targetSide = subject.side;
    const branches = Array.isArray(src.branches) ? src.branches.map(branch => decorateForecastBranch(shapeForecastBranch(branch), targetSide)) : [];
    const horizonSteps = Array.isArray(src.horizonSteps || src.horizon_steps)
      ? (src.horizonSteps || src.horizon_steps).map(step => shapeForecastStep(step, targetSide))
      : [];
    const expected = src.expected && typeof src.expected === 'object' ? decorateForecastBranch(shapeForecastBranch(src.expected), targetSide) : null;
    const info = withBasis(
      firstKnownInfo([buildInfo(src.source || 'inferred', src.confidence || 'low', assumptions), entryInfo(src)], buildInfo('', '', [], '')),
      basis
    );
    const adaptiveContextRaw = src.adaptiveContext && typeof src.adaptiveContext === 'object' && !Array.isArray(src.adaptiveContext) ? src.adaptiveContext : null;
    const adaptiveContext = adaptiveContextRaw
      ? {
          side: normalizeSide(adaptiveContextRaw.side) || cleanString(adaptiveContextRaw.side, 6),
          roundBucket: cleanString(adaptiveContextRaw.roundBucket, 40),
          scoreState: cleanString(adaptiveContextRaw.scoreState, 40),
          lossStreakBin: cleanString(adaptiveContextRaw.lossStreakBin, 20),
          subjectKind: cleanString(adaptiveContextRaw.subjectKind, 20),
          evidence: normalizeAssumptions(adaptiveContextRaw.evidence, 10),
          ownSide: adaptiveContextRaw.ownSide === true
        }
      : null;
    const hasSpeculativeBranch = branches.some(branch => branch.isSpeculative);
    const outcomeModelVersion = cleanString(src.outcomeModelVersion ?? src.outcome_model_version, 100);
    const sixClassOutcome = buildSixClassOutcome(branches, targetSide);
    const calibrationMetadata = forecastCalibrationMetadata(src, branches, expected, outcomeModelVersion);
    return {
      subject: subject.subject,
      resolved: subject.resolved,
      subjectKind: subject.kind,
      side: subject.side,
      subjectLabel: subject.label,
      playerId: subject.playerId,
      name: subject.name,
      fromRound: pickNumber(src.fromRound),
      targetRound: pickNumber(src.targetRound),
      horizon: pickNumber(src.horizon) ?? 1,
      branches,
      expected,
      horizonSteps,
      sixClassOutcome,
      outcomeModelVersion,
      calibrationMetadata,
      hasPlantedEliminationBranch: branches.some(branch => branch.isPlantedElimination),
      hasUnplantedEliminationBranch: branches.some(branch => branch.isUnplantedElimination),
      source: normalizeSource(src.source),
      confidence: normalizeConfidence(src.confidence),
      basis,
      basisLabel: info.basisLabel,
      basisDescription: info.basisDescription,
      isSpeculative: basis === 'speculative' || hasSpeculativeBranch,
      isDeterministic: basis === 'deterministic_rules',
      isDirect: basis === 'direct_observation',
      isPrior: basis === 'calibrated_prior',
      evidence: shapeEvidence(src.evidence),
      versions: shapeVersions(src.versions),
      method: cleanString(src.method, 80),
      assumptions,
      unknowns: normalizeUnknowns(src.unknowns),
      intervalNominalCoverage: pickNumber(src.intervalNominalCoverage),
      adaptiveContext,
      info
    };
  }

  function shapeEconomicsList(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.map(shapeEstimate);
  }

  function shapeForecastsList(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.map(shapeForecast);
  }

  function shapeObservationSummary(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const evidence = shapeEvidence(raw.evidence);
    return {
      rounds: pickNumber(raw.rounds) ?? 0,
      batches: pickNumber(raw.batches) ?? 0,
      conflicts: pickNumber(raw.conflicts) ?? 0,
      rejections: pickNumber(raw.rejections) ?? 0,
      manualActive: raw.manualActive === true,
      evidence,
      revision: pickNumber(raw.revision) ?? 0,
      latestRound: pickNumber(raw.latestRound),
      raw
    };
  }

  function shapeAdaptivePolicy(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const arms = normalizeAssumptions(raw.arms, 16);
    const global = [];
    if (raw.global && typeof raw.global === 'object' && !Array.isArray(raw.global)) {
      for (const [arm, stats] of Object.entries(raw.global)) {
        if (!stats || typeof stats !== 'object') continue;
        const count = pickNumber(stats.count) ?? 0;
        const meanReward = pickNumber(stats.meanReward) ?? 0;
        global.push({ arm, count, meanReward, percent: Math.round(meanReward * 1000) / 10 });
      }
      global.sort((a, b) => b.count - a.count);
    }
    return {
      version: cleanString(raw.version, 80),
      arms,
      updates: pickNumber(raw.updates) ?? 0,
      contextCount: pickNumber(raw.contextCount) ?? 0,
      global,
      raw
    };
  }

  function shapeBehaviorOverlay(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const buckets = [];
    if (raw.buckets && typeof raw.buckets === 'object' && !Array.isArray(raw.buckets)) {
      for (const [key, bucket] of Object.entries(raw.buckets)) {
        if (!bucket || typeof bucket !== 'object') continue;
        buckets.push({
          key,
          observations: pickNumber(bucket.observations) ?? 0,
          meanSpendRatio: pickNumber(bucket.meanSpendRatio),
          meanEquipRatio: pickNumber(bucket.meanEquipRatio)
        });
      }
    }
    const evidence = shapeEvidence(raw.evidence);
    return {
      version: cleanString(raw.version, 80),
      observations: pickNumber(raw.observations) ?? 0,
      buckets,
      evidence,
      limitations: normalizeAssumptions(raw.limitations, 8),
      raw
    };
  }

  function shapeStrategyDescriptor(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const basis = normalizeBasis(src.basis);
    const info = withBasis(buildInfo('inferred', 'medium', []), basis);
    return {
      id: cleanString(src.id, 80),
      description: cleanString(src.description, 300),
      kind: cleanString(src.kind, 40),
      basis,
      basisLabel: info.basisLabel,
      basisDescription: info.basisDescription,
      versions: shapeVersions(src.versions),
      info
    };
  }

  function shapeStrategyResult(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const selectedArms = [];
    if (src.selectedArms && typeof src.selectedArms === 'object' && !Array.isArray(src.selectedArms)) {
      for (const [context, arm] of Object.entries(src.selectedArms)) {
        const [subject, side] = String(context).split(':');
        selectedArms.push({
          context,
          subject: subject || '',
          side: normalizeSide(side) || cleanString(side, 4),
          arm: cleanString(arm, 80)
        });
      }
      selectedArms.sort((a, b) => a.context.localeCompare(b.context));
    }
    return {
      defaultEstimator: cleanString(src.defaultEstimator, 80),
      defaultForecaster: cleanString(src.defaultForecaster, 80),
      estimators: Array.isArray(src.estimators) ? src.estimators.map(shapeStrategyDescriptor) : [],
      forecasters: Array.isArray(src.forecasters) ? src.forecasters.map(shapeStrategyDescriptor) : [],
      adaptivePolicy: shapeAdaptivePolicy(src.adaptivePolicy),
      behaviorOverlay: shapeBehaviorOverlay(src.behaviorOverlay),
      observationSummary: shapeObservationSummary(src.observationSummary),
      selectedArms
    };
  }

  function shapeEstimateResult(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    return {
      sessionId: cleanString(src.sessionId, 100),
      round: pickNumber(src.round),
      estimates: shapeEconomicsList(src.estimates),
      evidence: shapeEvidence(src.evidence),
      assumptions: normalizeAssumptions(src.assumptions, 12),
      unknowns: normalizeUnknowns(src.unknowns),
      versions: shapeVersions(src.versions)
    };
  }

  function shapeForecastResult(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    return {
      sessionId: cleanString(src.sessionId, 100),
      fromRound: pickNumber(src.fromRound),
      forecasts: shapeForecastsList(src.forecasts),
      evidence: shapeEvidence(src.evidence),
      assumptions: normalizeAssumptions(src.assumptions, 12),
      unknowns: normalizeUnknowns(src.unknowns),
      versions: shapeVersions(src.versions)
    };
  }

  function shapeObserveReport(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    return {
      batchId: cleanString(src.batchId, 128),
      round: pickNumber(src.round),
      accepted: pickNumber(src.accepted) ?? 0,
      rejected: pickNumber(src.rejected) ?? 0,
      duplicates: pickNumber(src.duplicates) ?? 0,
      conflicts: pickNumber(src.conflicts) ?? 0,
      notes: normalizeAssumptions(src.notes, 8)
    };
  }

  function shapeObserveResult(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    return {
      sessionId: cleanString(src.sessionId, 100),
      reports: Array.isArray(src.reports) ? src.reports.map(shapeObserveReport) : [],
      summary: shapeObservationSummary(src.summary),
      adaptivePolicy: shapeAdaptivePolicy(src.adaptivePolicy),
      behaviorOverlay: shapeBehaviorOverlay(src.behaviorOverlay),
      updatesScored: pickNumber(src.updatesScored) ?? 0,
      snapshotRaw: src.snapshot && typeof src.snapshot === 'object' && !Array.isArray(src.snapshot) ? src.snapshot : null
    };
  }

  function shapeSmoothingBand(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const point = pickNumber(src.point);
    const low = pickNumber(src.low);
    const high = pickNumber(src.high);
    return {
      point,
      low,
      high,
      hasValue: point !== null && low !== null && high !== null,
      width: low !== null && high !== null ? Math.max(0, high - low) : null
    };
  }

  function shapeSmoothedPlayer(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const playerId = cleanString(src.playerId ?? src.player_id, 64);
    const name = cleanString(src.name, 80);
    const unknownSlot = src.unknownSlot === true || src.unknown_slot === true;
    return {
      playerId,
      name,
      label: name || playerId || (unknownSlot ? 'Anonymous slot' : 'Player'),
      preBuyMoney: shapeSmoothingBand(src.preBuyMoney),
      postBuyMoney: shapeSmoothingBand(src.postBuyMoney),
      spent: shapeSmoothingBand(src.spent),
      endCash: shapeSmoothingBand(src.endCash),
      income: pickNumber(src.income),
      hasObservation: src.hasObservation === true,
      unknownSlot
    };
  }

  function shapeSmoothRound(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const players = Array.isArray(src.players) ? src.players.map(shapeSmoothedPlayer) : [];
    return {
      round: pickNumber(src.round),
      preBuyMoney: shapeSmoothingBand(src.preBuyMoney),
      postBuyMoney: shapeSmoothingBand(src.postBuyMoney),
      spent: shapeSmoothingBand(src.spent),
      endCash: shapeSmoothingBand(src.endCash),
      teamIncome: pickNumber(src.teamIncome),
      hasObservation: src.hasObservation === true,
      postMatch: src.postMatch !== false,
      causal: src.causal === true,
      method: cleanString(src.method, 80),
      version: cleanString(src.version, 100),
      intervalNominalCoverage: pickNumber(src.intervalNominalCoverage),
      evidenceClass: cleanString(src.evidenceClass ?? src.evidence_class, 32),
      statePrior: src.statePrior === true || src.state_prior === true,
      exactPlayerCaps: src.exactPlayerCaps === true || src.exact_player_caps === true,
      players,
      hasPlayers: players.length > 0,
      assumptions: normalizeAssumptions(src.assumptions, 10)
    };
  }

  function shapeSmoothResult(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const rounds = Array.isArray(src.rounds) ? src.rounds.map(shapeSmoothRound) : [];
    let calibrationVersion = '';
    for (const round of rounds) {
      for (const assumption of round.assumptions || []) {
        const match = assumption.match(SMOOTHING_CALIBRATION_RE);
        if (match && match[1]) {
          calibrationVersion = match[1];
          break;
        }
      }
      if (calibrationVersion) break;
    }
    const playerMode = src.playerMode === true || rounds.some(round => round.hasPlayers);
    const exactPlayerCaps = src.exactPlayerCaps === true || rounds.some(round => round.exactPlayerCaps);
    return {
      postMatch: src.postMatch !== false,
      causal: src.causal === true,
      method: cleanString(src.method, 80),
      version: cleanString(src.version, 100),
      playerMode,
      exactPlayerCaps,
      hasPlayers: rounds.some(round => round.hasPlayers),
      evidenceClasses: [...new Set(rounds.map(round => round.evidenceClass).filter(Boolean))],
      intervalCalibrationVersion: calibrationVersion,
      rounds,
      nonCausal: src.causal !== true
    };
  }

  function shapeSmoothRosterEntry(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const playerId = cleanString(src.playerId, 64);
    const name = cleanString(src.name, 80);
    return {
      playerId,
      name,
      label: name || playerId || 'Anonymous slot',
      sources: normalizeAssumptions(src.sources, 12)
    };
  }

  function shapeSmoothSegment(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    return {
      index: pickNumber(src.index) ?? 0,
      fromRound: pickNumber(src.fromRound),
      toRound: pickNumber(src.toRound),
      roundCount: pickNumber(src.roundCount) ?? 0,
      playerMode: src.playerMode === true,
      exactPlayerCaps: src.exactPlayerCaps === true,
      method: cleanString(src.method, 80),
      version: cleanString(src.version, 100),
      knownPlayers: pickNumber(src.knownPlayers) ?? 0,
      unknownSlots: pickNumber(src.unknownSlots) ?? 0,
      roster: Array.isArray(src.roster) ? src.roster.map(shapeSmoothRosterEntry) : []
    };
  }

  function shapeSmoothSelection(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const rounds = Array.isArray(src.rounds)
      ? src.rounds.map(round => pickNumber(round)).filter(round => round !== null)
      : [];
    return {
      mode: cleanString(src.mode, 20) || 'all',
      from: pickNumber(src.from),
      to: pickNumber(src.to),
      rounds
    };
  }

  function shapeSmoothObservation(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    return {
      slot: pickNumber(src.slot),
      playerId: cleanString(src.playerId, 64),
      name: cleanString(src.name, 80),
      known: src.known === true,
      unknownSlot: src.unknownSlot === true || src.known === false,
      postBuyMoney: pickNumber(src.postBuyMoney),
      sigma: pickNumber(src.sigma),
      source: normalizeSource(src.source),
      confidence: pickNumber(src.confidence),
      moment: cleanString(src.moment, 40)
    };
  }

  function shapeSmoothInput(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const priorSrc = src.prior && typeof src.prior === 'object' && !Array.isArray(src.prior) ? src.prior : {};
    const teamObsSrc = src.teamObservation && typeof src.teamObservation === 'object' && !Array.isArray(src.teamObservation) ? src.teamObservation : null;
    return {
      round: pickNumber(src.round),
      teamIncome: pickNumber(src.teamIncome),
      incomeSigma: pickNumber(src.incomeSigma),
      incomeBasis: normalizeAssumptions(src.incomeBasis, 10),
      preReset: pickNumber(src.preReset),
      teamObservation: teamObsSrc
        ? {
            postBuyMoney: pickNumber(teamObsSrc.postBuyMoney),
            sigma: pickNumber(teamObsSrc.sigma),
            source: normalizeSource(teamObsSrc.source),
            confidence: pickNumber(teamObsSrc.confidence),
            moment: cleanString(teamObsSrc.moment, 40)
          }
        : null,
      playerObservations: Array.isArray(src.playerObservations)
        ? src.playerObservations.map(shapeSmoothObservation)
        : [],
      prior: {
        source: cleanString(priorSrc.source, 40) || 'none',
        preBuyPrior: pickNumber(priorSrc.preBuyPrior),
        preBuyPriorSigma: pickNumber(priorSrc.preBuyPriorSigma),
        postBuyPrior: pickNumber(priorSrc.postBuyPrior),
        postBuyPriorSigma: pickNumber(priorSrc.postBuyPriorSigma),
        spentPrior: pickNumber(priorSrc.spentPrior),
        spentPriorSigma: pickNumber(priorSrc.spentPriorSigma)
      },
      spendRatioMean: pickNumber(src.spendRatioMean),
      spendRatioSigma: pickNumber(src.spendRatioSigma),
      playerMode: src.playerMode === true
    };
  }

  function shapeSessionSmoothVersions(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const interval = cleanString(src.intervalCalibrationVersion, 100);
    return {
      smoothingMethod: cleanString(src.smoothingMethod, 80),
      smoothingVersion: cleanString(src.smoothingVersion, 100),
      intervalCalibrationVersion: interval === 'none' ? '' : interval,
      rulesetVersion: cleanString(src.rulesetVersion, 60),
      calibrationVersion: cleanString(src.calibrationVersion, 100),
      behaviorVersion: cleanString(src.behaviorVersion, 100),
      modelSource: cleanString(src.modelSource, 80)
    };
  }

  function smoothingCalibrationFromRounds(rounds, versions) {
    let version = versions?.intervalCalibrationVersion || '';
    if (version === 'none') version = '';
    if (version) return version;
    for (const round of rounds || []) {
      for (const assumption of round.assumptions || []) {
        const match = assumption.match(SMOOTHING_CALIBRATION_RE);
        if (match && match[1]) return match[1];
      }
    }
    return '';
  }

  function shapeSessionSmoothResult(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const rounds = Array.isArray(src.rounds) ? src.rounds.map(shapeSmoothRound) : [];
    const roster = Array.isArray(src.roster) ? src.roster.map(shapeSmoothRosterEntry) : [];
    const segments = Array.isArray(src.segments) ? src.segments.map(shapeSmoothSegment) : [];
    const versions = shapeSessionSmoothVersions(src.versions);
    const calibrationVersion = smoothingCalibrationFromRounds(rounds, versions);
    if (calibrationVersion) versions.intervalCalibrationVersion = calibrationVersion;
    const evidenceSrc = src.evidence && typeof src.evidence === 'object' && !Array.isArray(src.evidence) ? src.evidence : {};
    const selection = shapeSmoothSelection(src.selection);
    const availableRounds = Array.isArray(src.availableRounds)
      ? src.availableRounds.map(round => pickNumber(round)).filter(round => round !== null)
      : [];
    const knownPlayers = pickNumber(src.knownPlayers) ?? roster.length;
    const unknownSlots = pickNumber(src.unknownSlots) ?? 0;
    const distinctKnownPlayers = pickNumber(src.distinctKnownPlayers) ?? roster.length;
    const playerMode = src.playerMode === true || rounds.some(round => round.hasPlayers);
    const exactPlayerCaps = src.exactPlayerCaps === true || rounds.some(round => round.exactPlayerCaps);
    const method = cleanString(src.method, 80);
    const version = cleanString(src.version, 100);
    const hasUnknownSlots =
      unknownSlots > 0 ||
      segments.some(segment => segment.unknownSlots > 0) ||
      rounds.some(round => round.players.some(player => player.unknownSlot));
    const causalPriorSource = cleanString(src.causalPriorSource, 40) || 'none';
    return {
      sessionId: cleanString(src.sessionId, 100),
      postMatch: src.postMatch !== false,
      causal: src.causal === true,
      deterministic: src.deterministic === true,
      nonCausal: src.causal !== true,
      side: normalizeSide(src.side) || cleanString(src.side, 4),
      method,
      version,
      mixedSegments: method === 'mixed_segment_methods' || version === 'mixed_segment_versions',
      playerMode,
      exactPlayerCaps,
      roster,
      knownPlayers,
      unknownSlots,
      distinctKnownPlayers,
      hasUnknownSlots,
      segments,
      selection,
      availableRounds,
      causalPriorSource,
      causalPriorEnabled: causalPriorSource !== 'none',
      versions,
      intervalCalibrationVersion: calibrationVersion,
      evidence: {
        sources: normalizeAssumptions(evidenceSrc.sources, 20),
        rawPayloadCount: pickNumber(evidenceSrc.rawPayloadCount) ?? 0,
        ledgerBatchCount: pickNumber(evidenceSrc.ledgerBatchCount) ?? 0,
        recordedRounds: pickNumber(evidenceSrc.recordedRounds) ?? availableRounds.length,
        selectedRounds: pickNumber(evidenceSrc.selectedRounds) ?? rounds.length,
        causalPriorRounds: pickNumber(evidenceSrc.causalPriorRounds) ?? 0,
        callerPriorRounds: pickNumber(evidenceSrc.callerPriorRounds) ?? 0,
        manualOverrideActive: evidenceSrc.manualOverrideActive === true
      },
      inputs: Array.isArray(src.inputs) ? src.inputs.map(shapeSmoothInput) : [],
      rounds,
      assumptions: normalizeAssumptions(src.assumptions, 30),
      unknowns: normalizeUnknowns(src.unknowns),
      hasPlayers: rounds.some(round => round.hasPlayers),
      evidenceClasses: [...new Set(rounds.map(round => round.evidenceClass).filter(Boolean))]
    };
  }

  function shapeReplayPostMatchSmoothing(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const available = raw.available === true;
    const versions = shapeSessionSmoothVersions(raw.versions);
    if (!available) {
      return {
        available: false,
        postMatch: raw.postMatch !== false,
        causal: raw.causal === true,
        nonCausal: raw.causal !== true,
        reason: cleanString(raw.reason, 300),
        method: '',
        version: '',
        side: '',
        playerMode: false,
        exactPlayerCaps: false,
        roundCount: pickNumber(raw.roundCount) ?? 0,
        latestRound: null,
        versions,
        unknownCount: pickNumber(raw.unknownCount) ?? 0
      };
    }
    const latestRound = raw.latestRound && typeof raw.latestRound === 'object' && !Array.isArray(raw.latestRound)
      ? shapeSmoothRound(raw.latestRound)
      : null;
    const calibrationVersion = smoothingCalibrationFromRounds(latestRound ? [latestRound] : [], versions);
    if (calibrationVersion) versions.intervalCalibrationVersion = calibrationVersion;
    return {
      available: true,
      postMatch: raw.postMatch !== false,
      causal: raw.causal === true,
      nonCausal: raw.causal !== true,
      reason: '',
      method: cleanString(raw.method, 80),
      version: cleanString(raw.version, 100),
      side: normalizeSide(raw.side) || cleanString(raw.side, 4),
      playerMode: raw.playerMode === true,
      exactPlayerCaps: raw.exactPlayerCaps === true,
      roundCount: pickNumber(raw.roundCount) ?? 0,
      latestRound,
      versions,
      intervalCalibrationVersion: calibrationVersion,
      unknownCount: pickNumber(raw.unknownCount) ?? 0
    };
  }

  function shapeVisionStatus(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    return {
      available: src.available === true,
      provider: cleanString(src.provider, 60) || 'unknown',
      capabilities: normalizeAssumptions(src.capabilities, 20),
      layoutProfile: cleanString(src.layoutProfile, 100),
      modelVersion: cleanString(src.modelVersion, 100),
      warnings: normalizeAssumptions(src.warnings, 10)
    };
  }

  function shapeLegacyEnemyMoney(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const point = pickNumber(src.point);
    const info = buildInfo(src.source || 'unknown', src.confidence || (point === null ? 'unknown' : 'low'), src.assumptions);
    return {
      point,
      low: pickNumber(src.low),
      high: pickNumber(src.high),
      source: info.source,
      confidence: info.confidence,
      assumptions: info.assumptions,
      info
    };
  }

  function shapeLegacyEnemyEconomy(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const src = raw;
    const metrics = [
      ['teamPreBuyMoney', shapeLegacyEnemyMoney(src.teamPreBuyMoney)],
      ['teamPostBuyMoney', shapeLegacyEnemyMoney(src.teamPostBuyMoney)],
      ['teamSpent', shapeLegacyEnemyMoney(src.teamSpent)],
      ['teamEquipValue', shapeLegacyEnemyMoney(src.teamEquipValue)],
      ['teamNextPreBuyMoney', shapeLegacyEnemyMoney(src.teamNextPreBuyMoney)]
    ]
      .filter(([, metric]) => metric.point !== null || metric.low !== null || metric.high !== null)
      .map(([key, metric]) => ({
        key,
        label: metricLabel(key.replace(/^team/, '').replace(/^./, c => c.toLowerCase())),
        ...metric
      }));
    const tagSrc = src.teamBuyTag && typeof src.teamBuyTag === 'object' ? src.teamBuyTag : {};
    const tag = shapeCategoricalEstimate('teamBuyTag', {
      ...tagSrc,
      basis: tagSrc.source === 'manual' ? 'direct_observation' : 'calibrated_prior'
    });
    const players = Array.isArray(src.players)
      ? src.players.map(player => ({
          playerId: cleanString(player?.playerId, 64),
          name: cleanString(player?.name, 80),
          side: normalizeSide(player?.side),
          identified: player?.identified === true,
          metrics: [
            ['preBuyMoney', player?.preBuyMoney],
            ['postBuyMoney', player?.postBuyMoney],
            ['spent', player?.spent],
            ['equipValue', player?.equipValue]
          ]
            .filter(([, value]) => value && typeof value === 'object')
            .map(([key, value]) => ({ key, label: metricLabel(key), ...shapeLegacyEnemyMoney(value) }))
        }))
      : [];
    return {
      round: pickNumber(src.round),
      enemySide: normalizeSide(src.enemySide) || cleanString(src.enemySide, 4),
      phase: cleanString(src.phase, 40),
      metrics,
      buyTag: tag,
      players,
      evidence: shapeEvidence(src.evidence),
      assumptions: normalizeAssumptions(src.assumptions, 10),
      unknowns: normalizeUnknowns(src.unknowns),
      estimatorVersion: cleanString(src.estimatorVersion, 100),
      calibrationVersion: cleanString(src.calibrationVersion, 100),
      rulesetVersion: cleanString(src.rulesetVersion, 60),
      method: cleanString(src.method, 80),
      intervalNominalCoverage: pickNumber(src.intervalNominalCoverage),
      confidence: normalizeConfidence(src.confidence),
      info: buildInfo('inferred', src.confidence || 'low', src.assumptions)
    };
  }

  return {
    BASIS_LABELS,
    BASIS_DESCRIPTIONS,
    METRIC_LABELS,
    TAG_LABELS,
    normalizeBasis,
    basisLabel,
    basisDescription,
    metricLabel,
    tagLabel,
    shapeVersions,
    shapeEvidence,
    shapeSubject,
    shapeNumericEstimate,
    shapeCategoricalEstimate,
    shapePlayerEstimate,
    shapeEstimate,
    shapeEstimateResult,
    shapeScenario,
    shapeForecastBranch,
    shapeForecastStep,
    shapeForecast,
    shapeForecastResult,
    classifyForecastBranch,
    buildSixClassOutcome,
    shapeEconomicsList,
    shapeForecastsList,
    shapeObservationSummary,
    shapeAdaptivePolicy,
    shapeBehaviorOverlay,
    shapeStrategyDescriptor,
    shapeStrategyResult,
    shapeObserveReport,
    shapeObserveResult,
    shapeSmoothingBand,
    shapeSmoothedPlayer,
    shapeSmoothRound,
    shapeSmoothResult,
    shapeSmoothRosterEntry,
    shapeSmoothSegment,
    shapeSmoothSelection,
    shapeSmoothInput,
    shapeSessionSmoothVersions,
    shapeSessionSmoothResult,
    shapeReplayPostMatchSmoothing,
    shapeVisionStatus,
    shapeLegacyEnemyMoney,
    shapeLegacyEnemyEconomy,
    formatMoney
  };
})();

if (typeof globalThis !== 'undefined') globalThis.EconomyShapeFoundation = EconomyShapeFoundation;
if (typeof module !== 'undefined' && module.exports) module.exports = EconomyShapeFoundation;
