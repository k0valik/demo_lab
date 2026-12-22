// Explainable, deterministic ranking for highlight moment candidates.
// Ranking is deliberately separate from candidate generation: each lane is computed from the
// candidate's observed facets, the final score is the strongest lane plus capped bonuses for
// independent supporting lanes, and the full breakdown is kept for review/calibration.

const VERSION = 1;

const CONFIG = Object.freeze({
  secondaryShare: 0.35,
  thirdShare: 0.15,
  fourthShare: 0.05,
  maxScore: 100
});

const SEQUENCE_BASE = { 2: 28, 3: 48, 4: 68, 5: 88 };
const FAST_SEQUENCE_MS = { 2: 1000, 3: 2500, 4: 4000, 5: 8000 };
const EXECUTION_WEIGHTS = {
  noscope: 45,
  wallbang: 30,
  smoke: 34,
  blind: 38,
  inAir: 32,
  knife: 55,
  zeus: 45,
  collateral: 60
};
const TRADE_WEIGHTS = { immediate: 24, fast: 18, standard: 12 };

const clamp = (value, max = CONFIG.maxScore) => Math.max(0, Math.min(max, value));
const num = value => (Number.isFinite(value) ? value : 0);

function sequenceLane(candidate) {
  const f = candidate.facets?.sequence;
  if (!f || num(f.killCount) < 2) return { score: 0, reasons: [] };
  const count = Math.min(5, f.killCount);
  let score = SEQUENCE_BASE[count] ?? SEQUENCE_BASE[5];
  const reasons = [`${f.killCount}K sequence`];
  if (f.fast) {
    score += 14;
    reasons.push('fast multikill');
    const limit = FAST_SEQUENCE_MS[count] ?? FAST_SEQUENCE_MS[5];
    const ratio = 1 - Math.min(1, num(f.durationMs) / limit);
    score += Math.round(ratio * 8);
  }
  if (Number.isFinite(f.fastestGapMs) && f.fastestGapMs <= 400) {
    score += 4;
    reasons.push('very fast follow-up');
  }
  return { score: clamp(score), reasons };
}

function pressureLane(candidate) {
  const f = candidate.facets;
  const clutch = f?.clutch;
  let score = 0;
  const reasons = [];

  if (clutch) {
    const enemies = Math.max(1, num(clutch.initialEnemies));
    score += (enemies === 1 ? 4 : 10) + Math.min(4, enemies - 1) * 8;
    reasons.push(`1v${enemies} clutch`);

    const kills = Math.min(5, num(clutch.killsDuring));
    if (kills > 0) {
      score += kills * 10;
      reasons.push(`${kills}K in clutch`);
    }
    if (clutch.won) {
      score += enemies === 1 ? 14 : 20;
      reasons.push('clutch won');
    } else {
      score -= 8;
      if (clutch.lostWithKills) reasons.push('clutch lost with kills');
    }

    const hp = Number.isFinite(clutch.minHp) ? clutch.minHp : f.pressure?.minHp;
    if (Number.isFinite(hp) && hp <= 25) {
      score += 12;
      reasons.push(`critical HP (${hp})`);
    } else if (Number.isFinite(hp) && hp <= 40) {
      score += 7;
      reasons.push(`low HP (${hp})`);
    }

    if (clutch.bombPressure) {
      score += 8;
      reasons.push(`bomb pressure (${clutch.bombRemainingSec}s)`);
    }
    if (clutch.retake) {
      score += 5;
      reasons.push('retake');
    } else if (clutch.postPlant) {
      score += 5;
      reasons.push('post-plant');
    }
  } else if (f?.pressure) {
    const p = f.pressure;
    if (p.criticalHp) {
      score += 26;
      reasons.push('critical HP');
    } else if (p.lowHp) {
      score += 14;
      reasons.push('low HP');
    }
    if (p.bombPressure) {
      score += 16;
      reasons.push('bomb pressure');
    }
    if (p.outnumbered) {
      score += 14;
      reasons.push('outnumbered');
    }
    if (p.lastAlive) {
      score += 6;
      reasons.push('last alive');
    }
  }

  return { score: clamp(score), reasons };
}

function executionLane(candidate) {
  const flags = candidate.facets?.spectacle?.flags;
  if (!flags) return { score: 0, reasons: [] };
  let score = 0;
  const reasons = [];
  for (const [key, weight] of Object.entries(EXECUTION_WEIGHTS)) {
    if (flags[key]) {
      score += weight;
      reasons.push(key === 'inAir' ? 'jumpshot' : key);
    }
  }
  const headshots = Math.min(3, num(flags.headshots));
  if (headshots > 0) {
    score += headshots * 5;
    reasons.push(`${headshots} headshot${headshots === 1 ? '' : 's'}`);
  }
  return { score: clamp(score), reasons };
}

function impactLane(candidate) {
  const f = candidate.facets?.impact;
  if (!f) return { score: 0, reasons: [] };
  let score = 0;
  const reasons = [];
  if (f.opening) {
    score += 18;
    reasons.push('opening kill');
  }
  if (f.trade) {
    const weight = TRADE_WEIGHTS[f.trade.tier] || 10;
    score += weight;
    reasons.push(`${f.trade.tier} trade`);
  }
  if (f.roundWinningKill) {
    score += 26;
    reasons.push('round-winning kill');
  } else if (f.closing) {
    score += 6;
    reasons.push('closing kill');
  }
  if (f.roundWon) {
    score += 4;
    reasons.push('round won');
  }
  return { score: clamp(score), reasons };
}

const LANE_ORDER = ['sequence', 'pressure', 'execution', 'impact'];

// Scores a candidate without mutating it. Confidence remains a separate field on the candidate.
function scoreCandidate(candidate, config = CONFIG) {
  const lanes = {
    sequence: sequenceLane(candidate),
    pressure: pressureLane(candidate),
    execution: executionLane(candidate),
    impact: impactLane(candidate)
  };
  const ordered = LANE_ORDER.map(name => ({ name, ...lanes[name] })).sort(
    (a, b) => b.score - a.score || LANE_ORDER.indexOf(a.name) - LANE_ORDER.indexOf(b.name)
  );
  const [first, second, third, fourth] = ordered;
  const shares = [1, config.secondaryShare, config.thirdShare, config.fourthShare];
  const contributions = ordered
    .map((lane, index) => ({
      lane: lane.name,
      score: lane.score,
      points: Math.round(lane.score * shares[index] * 10) / 10
    }))
    .filter(entry => entry.score > 0);
  const rawTotal = first.score + second.score * config.secondaryShare + third.score * config.thirdShare + fourth.score * config.fourthShare;
  const rawScore = Math.round(rawTotal * 10) / 10;
  const total = clamp(Math.round(rawTotal), config.maxScore);
  return {
    ...candidate,
    score: total,
    scoreBreakdown: {
      version: VERSION,
      total,
      rawScore,
      primaryLane: first.name,
      lanes,
      contributions,
      reasons: ordered.filter(lane => lane.reasons.length).map(lane => `${lane.name}: ${lane.reasons.join(', ')}`)
    }
  };
}

function rankCandidates(candidates, config = CONFIG) {
  return candidates
    .map(candidate => scoreCandidate(candidate, config))
    .sort((a, b) => b.scoreBreakdown.rawScore - a.scoreBreakdown.rawScore || b.score - a.score || a.id.localeCompare(b.id));
}

function overlapRatio(a, b) {
  if (!a.demo?.id || a.demo.id !== b.demo?.id) return 0;
  if (a.round?.num !== b.round?.num) return 0;
  const aw = a.clipWindow;
  const bw = b.clipWindow;
  if (!aw || !bw) return 0;
  const start = Math.max(aw.startTick, bw.startTick);
  const end = Math.min(aw.endTick, bw.endTick);
  if (end <= start) return 0;
  const shortest = Math.min(aw.endTick - aw.startTick, bw.endTick - bw.startTick);
  return shortest > 0 ? (end - start) / shortest : 0;
}

// Soft coverage-aware selection for proposals / review sets. Avoids overlapping clips and gently
// spreads picks across players, demos and primary shapes instead of applying hard quotas.
function selectCandidates(scored, options = {}) {
  const opts = {
    limit: 30,
    playerPenalty: 6,
    demoPenalty: 5,
    primaryPenalty: 6,
    overlapPenalty: 35,
    ...options
  };
  const pool = [...scored];
  const selected = [];
  const byPlayer = new Map();
  const byDemo = new Map();
  const byPrimary = new Map();

  while (selected.length < opts.limit && pool.length) {
    let bestIndex = -1;
    let bestAdjusted = -Infinity;
    for (let i = 0; i < pool.length; i++) {
      const candidate = pool[i];
      const primary = candidate.primary || 'unknown';
      const playerKey = candidate.player.person || candidate.player.steamid;
      let overlap = 0;
      for (const pick of selected) overlap = Math.max(overlap, overlapRatio(candidate, pick));
      const rankingValue = candidate.scoreBreakdown?.rawScore ?? candidate.score;
      const adjusted =
        rankingValue -
        (byPlayer.get(playerKey) || 0) * opts.playerPenalty -
        (byDemo.get(candidate.demo.id) || 0) * opts.demoPenalty -
        (byPrimary.get(primary) || 0) * opts.primaryPenalty -
        overlap * opts.overlapPenalty;
      if (adjusted > bestAdjusted) {
        bestAdjusted = adjusted;
        bestIndex = i;
      }
    }
    if (bestIndex < 0) break;
    const [chosen] = pool.splice(bestIndex, 1);
    selected.push(chosen);
    const playerKey = chosen.player.person || chosen.player.steamid;
    const primary = chosen.primary || 'unknown';
    byPlayer.set(playerKey, (byPlayer.get(playerKey) || 0) + 1);
    byDemo.set(chosen.demo.id, (byDemo.get(chosen.demo.id) || 0) + 1);
    byPrimary.set(primary, (byPrimary.get(primary) || 0) + 1);
  }

  return selected.sort(
    (a, b) => (b.scoreBreakdown?.rawScore ?? b.score) - (a.scoreBreakdown?.rawScore ?? a.score) || a.id.localeCompare(b.id)
  );
}

module.exports = {
  VERSION,
  CONFIG,
  scoreCandidate,
  rankCandidates,
  selectCandidates,
  overlapRatio
};
