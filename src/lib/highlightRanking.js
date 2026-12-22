// Explainable, deterministic ranking for highlight moment candidates.
// Ranking is deliberately separate from candidate generation: raw metrics stay on the candidate,
// thresholds and weights are applied here at read/scoring time, and the full lane breakdown is kept
// for review/calibration.

const { isLucky } = require('./killMoves');

const VERSION = 2;

const CONFIG = Object.freeze({
  secondaryShare: 0.35,
  thirdShare: 0.15,
  fourthShare: 0.05,
  maxScore: 100,
  lowHp: 40,
  criticalHp: 25,
  bombPressureSec: 15,
  flickDeg: 25,
  fastReactionMs: 200,
  veryFastGapMs: 400,
  sprayTransferGapMs: 1500,
  fastSequenceMs: { 2: 1000, 3: 2500, 4: 4000, 5: 8000 },
  tradeTiers: { immediate: 1000, fast: 2000, standard: 5250 },
  rangeByClass: {
    sniper: { notable: 40, extreme: 55 },
    rifle: { notable: 28, extreme: 45 },
    pistol: { notable: 22, extreme: 35 },
    smg: { notable: 18, extreme: 28 },
    shotgun: { notable: 10, extreme: 18 },
    heavy: { notable: 25, extreme: 40 }
  }
});

const SEQUENCE_BASE = { 2: 28, 3: 48, 4: 68, 5: 88 };
const CLUTCH_ENEMY_BASE = { 1: 2, 2: 10, 3: 20, 4: 26, 5: 30 };
const EXECUTION_WEIGHTS = {
  noscope: 45,
  wallbang: 30,
  smoke: 34,
  blind: 38,
  inAir: 32,
  knife: 55,
  zeus: 45,
  he: 28,
  molotov: 24,
  collateral: 60
};
const TRADE_WEIGHTS = { immediate: 24, fast: 18, standard: 12 };
const RANGE_BONUS = { notable: 5, extreme: 10 };

const clamp = (value, max = CONFIG.maxScore) => Math.max(0, Math.min(max, value));
const num = value => (Number.isFinite(value) ? value : 0);
const r1 = v => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null);

function cfgOf(config) {
  return {
    ...CONFIG,
    ...config,
    fastSequenceMs: { ...CONFIG.fastSequenceMs, ...config.fastSequenceMs },
    tradeTiers: { ...CONFIG.tradeTiers, ...config.tradeTiers },
    rangeByClass: { ...CONFIG.rangeByClass, ...config.rangeByClass }
  };
}

function sequenceFast(candidate, cfg) {
  const f = candidate.facets?.sequence;
  if (!f || num(f.killCount) < 2) return false;
  const count = Math.min(5, f.killCount);
  const limit = cfg.fastSequenceMs[count] ?? cfg.fastSequenceMs[5];
  return Number.isFinite(limit) && Number.isFinite(f.durationMs) && f.durationMs <= limit;
}

function sequenceLane(candidate, cfg) {
  const f = candidate.facets?.sequence;
  if (!f || num(f.killCount) < 2) return { score: 0, reasons: [] };
  const count = Math.min(5, f.killCount);
  let score = SEQUENCE_BASE[count] ?? SEQUENCE_BASE[5];
  const reasons = [`${f.killCount}K sequence`];
  const fast = sequenceFast(candidate, cfg);
  if (fast) {
    score += 14;
    reasons.push('fast multikill');
    const limit = cfg.fastSequenceMs[count] ?? cfg.fastSequenceMs[5];
    const ratio = 1 - Math.min(1, num(f.durationMs) / limit);
    score += Math.round(ratio * 8);
  }
  if (Number.isFinite(f.fastestGapMs) && f.fastestGapMs <= cfg.veryFastGapMs) {
    score += 4;
    reasons.push('very fast follow-up');
  }
  return { score: clamp(score), reasons };
}

function bombPressureValue(candidate) {
  const values = [
    candidate.facets?.clutch?.minBombRemainingSec,
    candidate.facets?.clutch?.bombRemainingSec,
    candidate.facets?.pressure?.minBombRemainingSec
  ].filter(Number.isFinite);
  return values.length ? Math.min(...values) : null;
}

function pressureLane(candidate, cfg) {
  const f = candidate.facets;
  const clutch = f?.clutch;
  let score = 0;
  const reasons = [];

  if (clutch) {
    const enemies = Math.max(1, num(clutch.initialEnemies));
    score += CLUTCH_ENEMY_BASE[Math.min(5, enemies)] ?? CLUTCH_ENEMY_BASE[5];
    reasons.push(`1v${enemies} clutch`);

    const kills = Math.min(5, num(clutch.killsDuring));
    if (kills > 0) {
      score += kills * 8;
      reasons.push(`${kills}K in clutch`);
    }
    if (clutch.won) {
      score += enemies === 1 ? 12 : 22;
      reasons.push('clutch won');
    } else {
      score -= 12;
      if (clutch.lostWithKills) reasons.push('clutch lost with kills');
    }

    const hp = Number.isFinite(clutch.minHp) ? clutch.minHp : f.pressure?.minHp;
    if (Number.isFinite(hp)) {
      if (hp <= cfg.criticalHp) {
        score += 12;
        reasons.push(`critical HP (${hp})`);
      } else if (hp <= cfg.lowHp) {
        score += 7;
        reasons.push(`low HP (${hp})`);
      }
    }

    const minBomb = bombPressureValue(candidate);
    if (minBomb != null && minBomb <= cfg.bombPressureSec) {
      score += 8;
      reasons.push(`bomb pressure (${minBomb}s)`);
    }
    if (clutch.retake) {
      score += 5;
      reasons.push('retake');
      if (!clutch.hasDefuser) {
        score += 3;
        reasons.push('no defuse kit');
      }
    } else if (clutch.postPlant) {
      score += 5;
      reasons.push('post-plant');
    }

    const enemyEquipment = (clutch.enemiesAtStart || []).map(e => e.equipment).filter(Number.isFinite);
    if (Number.isFinite(clutch.initialEquipment) && enemyEquipment.length) {
      const avg = enemyEquipment.reduce((sum, value) => sum + value, 0) / enemyEquipment.length;
      if (clutch.initialEquipment + 1000 < avg) {
        score += 6;
        reasons.push('equipment disadvantage');
      }
    }
  } else if (f?.pressure) {
    const p = f.pressure;
    if (Number.isFinite(p.minHp)) {
      if (p.minHp <= cfg.criticalHp) {
        score += 22;
        reasons.push(`critical HP (${p.minHp})`);
      } else if (p.minHp <= cfg.lowHp) {
        score += 12;
        reasons.push(`low HP (${p.minHp})`);
      }
    }
    if (Number.isFinite(p.minBombRemainingSec) && p.minBombRemainingSec <= cfg.bombPressureSec) {
      score += 12;
      reasons.push(`bomb pressure (${p.minBombRemainingSec}s)`);
    }
    if (p.outnumbered) {
      score += 10;
      reasons.push('outnumbered');
    }
    if (p.lastAlive) {
      score += 6;
      reasons.push('last alive');
    }
    if (Number.isFinite(p.maxEquipmentDeficit) && p.maxEquipmentDeficit >= 1000) {
      score += 5;
      reasons.push('equipment disadvantage');
    }
  }

  return { score: clamp(score), reasons };
}

function weaponClass(weapon) {
  const w = weapon || '';
  if (/^(awp|ssg08|g3sg1|scar20)$/.test(w)) return 'sniper';
  if (/^(ak47|m4a1|m4a1_silencer|famas|galilar|aug|sg556)$/.test(w)) return 'rifle';
  if (/^(mac10|mp9|mp7|mp5sd|ump45|p90|bizon)$/.test(w)) return 'smg';
  if (/^(nova|xm1014|mag7|sawedoff)$/.test(w)) return 'shotgun';
  if (/^(m249|negev)$/.test(w)) return 'heavy';
  if (/^(deagle|revolver|glock|usp_silencer|hkp2000|p250|fiveseven|tec9|cz75a|elite)$/.test(w)) return 'pistol';
  return null;
}

function rangeBonusFor(member, cfg) {
  const cls = weaponClass(member.weapon);
  const thresholds = cls && cfg.rangeByClass[cls];
  if (!thresholds || !Number.isFinite(member.distance)) return { points: 0, reason: null };
  const label = member.weaponName || member.weapon || 'weapon';
  if (member.distance >= thresholds.extreme) {
    return { points: RANGE_BONUS.extreme, reason: `extreme-range ${label} (${r1(member.distance)}m)` };
  }
  if (member.distance >= thresholds.notable) {
    return { points: RANGE_BONUS.notable, reason: `long-range ${label} (${r1(member.distance)}m)` };
  }
  return { points: 0, reason: null };
}

function aimTuple(member) {
  const c = member.execution?.crosshair;
  const bullet = member.execution?.bulletIndex;
  if (!c || !Number.isFinite(bullet)) return null;
  if (![c.miss, c.above, c.side, c.turn].every(Number.isFinite)) return null;
  return [c.miss, c.above, c.side, c.turn, bullet];
}

function isSprayTransfer(candidate, cfg) {
  const seq = candidate.facets?.sequence;
  const members = candidate.members || [];
  if (!seq || num(seq.killCount) < 2 || members.length < 2) return false;
  for (let i = 1; i < members.length; i++) {
    const prev = members[i - 1];
    const current = members[i];
    const bullet = current.execution?.bulletIndex;
    const gapMs = Number.isFinite(current.timeMs) && Number.isFinite(prev.timeMs) ? current.timeMs - prev.timeMs : null;
    if (
      current.weapon &&
      current.weapon === prev.weapon &&
      Number.isFinite(bullet) &&
      bullet > 0 &&
      gapMs != null &&
      gapMs <= cfg.sprayTransferGapMs
    ) {
      return true;
    }
  }
  return false;
}

function bestRangeBonus(candidate, cfg) {
  let best = { points: 0, reason: null };
  for (const member of candidate.members || []) {
    const bonus = rangeBonusFor(member, cfg);
    if (bonus.points > best.points) best = bonus;
  }
  return best;
}

function luckyCount(candidate) {
  let count = 0;
  for (const member of candidate.members || []) {
    const tuple = aimTuple(member);
    if (tuple && isLucky(member, tuple)) count++;
  }
  return count;
}

function executionLane(candidate, cfg) {
  const flags = candidate.facets?.spectacle?.flags;
  const ex = candidate.facets?.execution;
  let score = 0;
  const reasons = [];

  if (flags) {
    for (const [key, weight] of Object.entries(EXECUTION_WEIGHTS)) {
      if (flags[key]) {
        score += weight;
        reasons.push(key === 'inAir' ? 'jumpshot' : key);
      }
    }
    const headshots = Math.min(2, num(flags.headshots));
    if (headshots > 0) {
      score += headshots * 4;
      reasons.push(`${headshots} headshot${headshots === 1 ? '' : 's'}`);
    }
  }

  if (ex) {
    if (Number.isFinite(ex.maxSweepDeg) && ex.maxSweepDeg >= cfg.flickDeg) {
      const over = Math.min(50, ex.maxSweepDeg - cfg.flickDeg);
      score += 14 + Math.round(over * 0.2);
      reasons.push(`flick ${ex.maxSweepDeg}°`);
    }
    if (Number.isFinite(ex.minReactionMs) && ex.minReactionMs <= cfg.fastReactionMs) {
      score += 15;
      reasons.push(`fast reaction (${ex.minReactionMs}ms)`);
    }
    const shotFacts = ex.shotFacts;
    if (shotFacts?.available) {
      const headshots = num(shotFacts.firstShotHeadshots);
      const bodyKills = Math.max(0, num(shotFacts.firstShotKills) - headshots);
      if (headshots > 0) {
        score += 8;
        reasons.push(headshots === 1 ? 'first-shot headshot' : `${headshots} first-shot headshots`);
      }
      if (bodyKills > 0) {
        score += 6;
        reasons.push(bodyKills === 1 ? 'first-shot body kill' : `${bodyKills} first-shot body kills`);
      } else if (headshots === 0 && num(shotFacts.firstShotHits) > 0) {
        score += 4;
        reasons.push('first-shot hit');
      }
    } else {
      const firstBulletKills = num(ex.firstBulletKills);
      const firstBulletHeadshots = num(ex.firstBulletHeadshots);
      if (firstBulletKills > 0) {
        score += 6;
        reasons.push(firstBulletKills === 1 ? 'first-bullet kill' : `${firstBulletKills} first-bullet kills`);
      }
      if (firstBulletHeadshots > 0) {
        score += 8;
        reasons.push(firstBulletHeadshots === 1 ? 'first-bullet headshot' : `${firstBulletHeadshots} first-bullet headshots`);
      }
    }
    if (Number.isFinite(ex.maxPenetrations) && ex.maxPenetrations >= 2) {
      score += 4;
      reasons.push(`${ex.maxPenetrations} surfaces penetrated`);
    }
    if (luckyCount(candidate) > 0) {
      score += 12;
      reasons.push('lucky/spread kill');
    }
    const rangeBonus = bestRangeBonus(candidate, cfg);
    if (rangeBonus.points > 0) {
      score += rangeBonus.points;
      reasons.push(rangeBonus.reason);
    }
    if (isSprayTransfer(candidate, cfg)) {
      score += 10;
      reasons.push('spray transfer');
    }
  }

  return { score: clamp(score), reasons };
}

function tradeTierFor(gapMs, cfg) {
  if (!Number.isFinite(gapMs)) return null;
  if (gapMs <= cfg.tradeTiers.immediate) return 'immediate';
  if (gapMs <= cfg.tradeTiers.fast) return 'fast';
  if (gapMs <= cfg.tradeTiers.standard) return 'standard';
  return null;
}

function impactLane(candidate, cfg) {
  const f = candidate.facets?.impact;
  if (!f) return { score: 0, reasons: [] };
  let score = 0;
  const reasons = [];

  if (f.opening) {
    score += 12;
    reasons.push('opening kill');
    if (f.openingContext?.traded) {
      score += 3;
      reasons.push('opening traded');
    }
  }
  if (f.trade) {
    const tier = tradeTierFor(f.trade.gapMs, cfg);
    if (tier) {
      score += TRADE_WEIGHTS[tier];
      reasons.push(`${tier} trade`);
    }
  }
  if (f.roundWinningKill) {
    score += 26;
    reasons.push('round-winning kill');
  } else if (f.closing) {
    score += 4;
    reasons.push('closing kill');
  }
  const utility = candidate.facets?.utility;
  if (utility) {
    const teamplay = num(utility.flashAssists) + num(utility.blindedKills);
    if (teamplay > 0) {
      score += Math.min(8, teamplay * 4);
      reasons.push(utility.flashAssists ? 'flash-assisted kill' : 'blinded kill');
    }
  }
  return { score: clamp(score), reasons };
}

function deriveTags(candidate, cfg) {
  const extras = [];
  if (sequenceFast(candidate, cfg)) {
    extras.push(`fast_${Math.min(5, candidate.facets.sequence.killCount)}k`);
  }
  const hp = Number.isFinite(candidate.facets?.clutch?.minHp) ? candidate.facets.clutch.minHp : candidate.facets?.pressure?.minHp;
  if (Number.isFinite(hp)) {
    if (hp <= cfg.criticalHp) extras.push('critical_hp');
    if (hp <= cfg.lowHp) extras.push('low_hp');
  }
  const minBomb = bombPressureValue(candidate);
  if (minBomb != null && minBomb <= cfg.bombPressureSec) extras.push('bomb_pressure');
  const tradeTier = tradeTierFor(candidate.facets?.impact?.trade?.gapMs, cfg);
  if (tradeTier) extras.push(`trade_${tradeTier}`);
  const ex = candidate.facets?.execution;
  if (ex) {
    if (Number.isFinite(ex.maxSweepDeg) && ex.maxSweepDeg >= cfg.flickDeg) extras.push('flick');
    if (Number.isFinite(ex.minReactionMs) && ex.minReactionMs <= cfg.fastReactionMs) extras.push('fast_reaction');
    if (ex.shotFacts?.available) {
      if (num(ex.shotFacts.firstShotKills) > 0) extras.push('first_shot_kill');
      if (num(ex.shotFacts.firstShotHeadshots) > 0) extras.push('first_shot_headshot');
      if (num(ex.shotFacts.firstShotHits) > 0 && num(ex.shotFacts.firstShotKills) === 0) extras.push('first_shot_hit');
    } else {
      if (num(ex.firstBulletKills) > 0) extras.push('first_bullet_kill');
      if (num(ex.firstBulletHeadshots) > 0) extras.push('first_bullet_headshot');
    }
    if (luckyCount(candidate) > 0) extras.push('lucky');
    if (isSprayTransfer(candidate, cfg)) extras.push('spray_transfer');
    if (bestRangeBonus(candidate, cfg).points > 0) extras.push('long_range');
  }
  return [...new Set([...(candidate.tags || []), ...extras])];
}

const LANE_ORDER = ['sequence', 'pressure', 'execution', 'impact'];

// Scores a candidate without mutating it. Confidence remains a separate field on the candidate.
function scoreCandidate(candidate, config = CONFIG) {
  const cfg = cfgOf(config);
  const lanes = {
    sequence: sequenceLane(candidate, cfg),
    pressure: pressureLane(candidate, cfg),
    execution: executionLane(candidate, cfg),
    impact: impactLane(candidate, cfg)
  };
  const ordered = LANE_ORDER.map(name => ({ name, ...lanes[name] })).sort(
    (a, b) => b.score - a.score || LANE_ORDER.indexOf(a.name) - LANE_ORDER.indexOf(b.name)
  );
  const [first, second, third, fourth] = ordered;
  const shares = [1, cfg.secondaryShare, cfg.thirdShare, cfg.fourthShare];
  const contributions = ordered
    .map((lane, index) => ({
      lane: lane.name,
      score: lane.score,
      points: Math.round(lane.score * shares[index] * 10) / 10
    }))
    .filter(entry => entry.score > 0);
  const rawTotal = first.score + second.score * cfg.secondaryShare + third.score * cfg.thirdShare + fourth.score * cfg.fourthShare;
  const rawScore = Math.round(rawTotal * 10) / 10;
  const total = clamp(Math.round(rawTotal), cfg.maxScore);
  return {
    ...candidate,
    tags: deriveTags(candidate, cfg),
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
