// Deterministic evaluation-stage moment extraction from cached demo facts.
// This is the first slice of the highlight recommendation design:
//  - reconstruct round state at relevant event ticks (from state snapshots),
//  - derive kill sequences, pressure, trades, bomb and clutch context,
//  - emit one local moment candidate per action, with facets and evidence.
// Ranking and review are deliberately separate; candidates are not scores.

const { weaponName } = require('./highlights');

const VERSION = 1;
const DEFAULTS = Object.freeze({
  sequenceGapMs: 5000,
  tradeWindowMs: 5250,
  clipPadMs: 2000,
  lowHp: 40,
  criticalHp: 25,
  bombFuseSec: 40,
  bombPressureSec: 15
});

const SNAPSHOT_PROPS = [
  'health',
  'is_alive',
  'active_weapon_name',
  'inventory',
  'has_defuser',
  'has_helmet',
  'armor_value',
  'balance',
  'current_equip_value',
  'team_num'
];

const FAST_SEQUENCE_MS = { 2: 1000, 3: 2500, 4: 4000, 5: 8000 };
const TRADE_TIERS = [
  ['immediate', 1000],
  ['fast', 2000],
  ['standard', 5250]
];

const r1 = v => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null);
const sec = (ticks, tr) => Math.round((ticks / tr) * 100) / 100;
const ms = (ticks, tr) => Math.round((ticks * 1000) / tr);
const otherTeam = team => (team === 'T' ? 'CT' : team === 'CT' ? 'T' : null);

function snapshotTicks(core) {
  const ticks = new Set();
  for (const k of core.kills || []) ticks.add(Math.max(1, k.tick - 1));
  return [...ticks].sort((a, b) => a - b);
}

// rows from parser.parseTicks -> tick -> steamid -> row.
function indexSnapshots(rows) {
  const byTick = new Map();
  for (const row of rows || []) {
    if (!row?.steamid || !Number.isFinite(row.tick)) continue;
    let at = byTick.get(row.tick);
    if (!at) {
      at = new Map();
      byTick.set(row.tick, at);
    }
    at.set(row.steamid, row);
  }
  return byTick;
}

function emptyState() {
  return {
    health: 100,
    armor: 0,
    helmet: false,
    hasDefuser: false,
    weapon: null,
    inventory: [],
    equipment: null,
    balance: null
  };
}

function normaliseState(row, previous = emptyState()) {
  if (!row) return { ...previous, inventory: [...(previous.inventory || [])] };
  return {
    health: Number.isFinite(row.health) ? row.health : previous.health,
    armor: Number.isFinite(row.armor_value) ? row.armor_value : previous.armor,
    helmet: row.has_helmet == null ? previous.helmet : !!row.has_helmet,
    hasDefuser: row.has_defuser == null ? previous.hasDefuser : !!row.has_defuser,
    weapon: row.active_weapon_name || previous.weapon,
    inventory: Array.isArray(row.inventory) ? row.inventory : previous.inventory || [],
    equipment: Number.isFinite(row.current_equip_value) ? row.current_equip_value : previous.equipment,
    balance: Number.isFinite(row.balance) ? row.balance : previous.balance
  };
}

function publicState(state) {
  if (!state) return null;
  return {
    health: state.health,
    armor: state.armor,
    helmet: state.helmet,
    hasDefuser: state.hasDefuser,
    weapon: state.weapon,
    equipment: state.equipment
  };
}

function bombTimeline(bombEvents, roundNum, tr) {
  const events = (bombEvents || []).filter(b => b.round === roundNum).sort((a, b) => a.tick - b.tick);
  const planted = events.find(b => b.type === 'planted');
  const defused = planted && events.find(b => b.type === 'defused' && b.tick >= planted.tick);
  const exploded = planted && events.find(b => b.type === 'exploded' && b.tick >= planted.tick);
  return tick => {
    if (!planted || tick < planted.tick) {
      return { planted: false, active: false, remainingSec: null };
    }
    let ended = null;
    if (defused && defused.tick <= tick) ended = 'defused';
    else if (exploded && exploded.tick <= tick) ended = 'exploded';
    const remainingSec = r1(Math.max(0, DEFAULTS.bombFuseSec - (tick - planted.tick) / tr));
    if (ended) {
      return { planted: true, active: false, plantedTick: planted.tick, ended, remainingSec: 0 };
    }
    return {
      planted: true,
      active: remainingSec > 0,
      plantedTick: planted.tick,
      remainingSec
    };
  };
}

function tradeTier(gapMs) {
  for (const [tier, limit] of TRADE_TIERS) if (gapMs <= limit) return tier;
  return null;
}

function processRound(round, allKills, snapshots, bombEvents, tr, opts) {
  const rosterIds = Object.keys(round.roster || {});
  const teams = new Map(rosterIds.map(id => [id, round.roster[id].team]));
  const alive = new Set(rosterIds);
  const state = new Map(rosterIds.map(id => [id, emptyState()]));
  const kills = allKills
    .filter(k => k.round === round.num)
    .map((k, order) => ({ ...k, _order: order }))
    .sort((a, b) => a.tick - b.tick || a._order - b._order);

  const bombAt = bombTimeline(bombEvents, round.num, tr);
  const enriched = [];
  const teammateDeaths = [];
  const clutches = [];
  const activeClutch = new Map();

  for (let idx = 0; idx < kills.length; idx++) {
    const raw = kills[idx];
    const { _order, ...kill } = raw;
    const snapTick = Math.max(1, kill.tick - 1);
    const rows = snapshots.get(snapTick);
    if (rows) {
      for (const id of alive) {
        const row = rows.get(id);
        if (row) state.set(id, normaliseState(row, state.get(id)));
      }
    }

    const counts = { T: 0, CT: 0 };
    for (const id of alive) {
      const team = teams.get(id);
      if (team) counts[team]++;
    }

    const attackerTeam = kill.attackerTeam || teams.get(kill.attacker) || null;
    const victimTeam = kill.victimTeam || teams.get(kill.victim) || null;
    const attackerState = kill.attacker ? state.get(kill.attacker) || emptyState() : null;
    const victimState = kill.victim ? state.get(kill.victim) || emptyState() : null;
    const attackerAlive = !!kill.attacker && alive.has(kill.attacker);
    const attackerLastAlive = attackerAlive && attackerTeam && counts[attackerTeam] === 1 && counts[otherTeam(attackerTeam)] > 0;

    let trade = null;
    if (kill.attacker && kill.victim && attackerTeam && victimTeam && attackerTeam !== victimTeam) {
      for (let i = teammateDeaths.length - 1; i >= 0; i--) {
        const prior = teammateDeaths[i];
        if (prior.victimTeam !== attackerTeam || prior.attacker !== kill.victim) continue;
        const gapMs = ms(kill.tick - prior.tick, tr);
        if (gapMs <= opts.tradeWindowMs) {
          trade = {
            gapMs,
            tier: tradeTier(gapMs),
            teammate: prior.victim,
            teammateName: prior.victimName,
            killedBy: kill.victim
          };
        }
        break;
      }
    }

    const bomb = bombAt(kill.tick);
    const closing = idx === kills.length - 1;
    const eliminatedRound = closing && String(round.reason || '').endsWith('_killed');
    const roundWinningKill = eliminatedRound && !!attackerTeam && attackerTeam === round.winner;
    const enrichedKill = {
      ...kill,
      order: idx,
      round: round.num,
      attackerTeam,
      victimTeam,
      timeMs: Math.max(0, ms(kill.tick - round.freezeEndTick, tr)),
      opening: idx === 0,
      closing,
      roundWinningKill,
      trade,
      before: {
        aliveAllies: attackerTeam ? counts[attackerTeam] : null,
        aliveEnemies: attackerTeam ? counts[otherTeam(attackerTeam)] : null,
        attackerLastAlive,
        attacker: publicState(attackerState),
        victim: publicState(victimState),
        bomb
      }
    };
    enriched.push(enrichedKill);

    if (kill.victim) alive.delete(kill.victim);
    if (victimTeam && attackerTeam && kill.victim && kill.attacker && victimTeam !== attackerTeam) {
      teammateDeaths.push({
        victim: kill.victim,
        victimName: kill.victimName,
        victimTeam,
        attacker: kill.attacker,
        attackerTeam,
        tick: kill.tick
      });
    }

    // The victim may have been the last player alive on their team in a clutch.
    const victimClutch = activeClutch.get(kill.victim);
    if (victimClutch) {
      victimClutch.endTick = kill.tick;
      victimClutch.won = false;
      victimClutch.endReason = 'died';
      activeClutch.delete(kill.victim);
    }

    // After the death, a surviving last player starts a clutch.
    for (const team of ['T', 'CT']) {
      const survivors = [];
      for (const id of alive) if (teams.get(id) === team) survivors.push(id);
      const enemiesAlive = alive.size - survivors.length;
      if (survivors.length !== 1 || enemiesAlive < 1) continue;
      const player = survivors[0];
      if (activeClutch.has(player) || clutches.some(c => c.player === player)) continue;
      const pstate = state.get(player) || emptyState();
      const enemies = [];
      for (const id of alive) {
        if (teams.get(id) === team) continue;
        const es = state.get(id) || emptyState();
        enemies.push({
          steamid: id,
          health: es.health,
          weapon: es.weapon,
          equipment: es.equipment
        });
      }
      const clutch = {
        player,
        team,
        startTick: kill.tick,
        startTimeMs: Math.max(0, ms(kill.tick - round.freezeEndTick, tr)),
        initialEnemies: enemies.length,
        initialHp: pstate.health,
        initialWeapon: pstate.weapon,
        initialEquipment: pstate.equipment,
        hasDefuser: pstate.hasDefuser,
        enemies,
        bombAtStart: bombAt(kill.tick),
        endTick: null,
        won: null,
        endReason: null
      };
      clutches.push(clutch);
      activeClutch.set(player, clutch);
    }
  }

  for (const clutch of activeClutch.values()) {
    if (clutch.endTick != null) continue;
    clutch.endTick = round.endTick;
    clutch.won = round.winner === clutch.team;
    clutch.endReason = 'round_end';
  }

  for (const clutch of clutches) {
    const clutchKills = enriched.filter(
      k =>
        k.attacker === clutch.player &&
        k.attackerTeam === clutch.team &&
        k.victimTeam !== clutch.team &&
        k.tick >= clutch.startTick &&
        k.tick <= clutch.endTick
    );
    clutch.killsDuring = clutchKills.length;
    clutch.durationMs = Math.max(0, ms(clutch.endTick - clutch.startTick, tr));
    const hpValues = [clutch.initialHp, ...clutchKills.map(k => k.before?.attacker?.health).filter(Number.isFinite)].filter(
      Number.isFinite
    );
    clutch.minHp = hpValues.length ? Math.min(...hpValues) : null;
    clutch.finalHp = clutchKills.length ? (clutchKills.at(-1).before?.attacker?.health ?? clutch.initialHp) : clutch.initialHp;
    clutch.lostWithKills = !clutch.won && clutch.killsDuring > 0;
  }

  return { kills: enriched, clutches };
}

function splitChains(kills, gapMs, tr) {
  const chains = [];
  let chain = [];
  for (const kill of kills) {
    const prev = chain.at(-1);
    if (prev && ms(kill.tick - prev.tick, tr) > gapMs) {
      chains.push(chain);
      chain = [];
    }
    chain.push(kill);
  }
  if (chain.length) chains.push(chain);
  return chains;
}

function uniqueKills(kills) {
  const seen = new Set();
  const out = [];
  for (const kill of [...kills].sort((a, b) => a.tick - b.tick || a.order - b.order)) {
    const key = `${kill.tick}:${kill.order}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(kill);
  }
  return out;
}

function sequenceFacet(kills, tr) {
  const killCount = kills.length;
  const gapsMs = [];
  for (let i = 1; i < kills.length; i++) gapsMs.push(Math.max(0, ms(kills[i].tick - kills[i - 1].tick, tr)));
  const durationMs = Math.max(0, ms(kills.at(-1).tick - kills[0].tick, tr));
  const fastLimit = FAST_SEQUENCE_MS[Math.min(killCount, 5)];
  const fast = killCount >= 2 && durationMs <= fastLimit;
  return {
    killCount,
    durationMs,
    gapsMs,
    fastestGapMs: gapsMs.length ? Math.min(...gapsMs) : null,
    multikill: killCount >= 2,
    fast,
    headshots: kills.filter(k => k.headshot).length,
    provenance: 'reconstructed'
  };
}

function pressureFacet(kills) {
  const hp = kills.map(k => k.before?.attacker?.health).filter(Number.isFinite);
  const minHp = hp.length ? Math.min(...hp) : null;
  let damageTakenBetweenKills = 0;
  for (let i = 1; i < hp.length; i++) if (hp[i] < hp[i - 1]) damageTakenBetweenKills += hp[i - 1] - hp[i];
  const planted = kills.map(k => k.before?.bomb).filter(b => b?.planted && b.active);
  const minBombRemainingSec = planted.length ? Math.min(...planted.map(b => b.remainingSec).filter(Number.isFinite)) : null;
  const maxEnemies = Math.max(0, ...kills.map(k => k.before?.aliveEnemies).filter(Number.isFinite));
  const maxAllies = Math.max(0, ...kills.map(k => k.before?.aliveAllies).filter(Number.isFinite));
  return {
    minHp,
    lowHp: minHp != null && minHp <= DEFAULTS.lowHp,
    criticalHp: minHp != null && minHp <= DEFAULTS.criticalHp,
    damageTakenBetweenKills,
    outnumbered: kills.some(k => {
      const allies = k.before?.aliveAllies;
      const enemies = k.before?.aliveEnemies;
      return Number.isFinite(allies) && Number.isFinite(enemies) && enemies > allies;
    }),
    lastAlive: kills.some(k => k.before?.attackerLastAlive),
    maxEnemiesAlive: maxEnemies,
    maxAlliesAlive: maxAllies,
    bombPlanted: kills.some(k => k.before?.bomb?.planted),
    minBombRemainingSec,
    bombPressure: minBombRemainingSec != null && minBombRemainingSec <= DEFAULTS.bombPressureSec,
    provenance: 'reconstructed'
  };
}

function impactFacet(kills, team, round) {
  const trade =
    kills
      .map(k => k.trade)
      .filter(Boolean)
      .sort((a, b) => a.gapMs - b.gapMs)[0] || null;
  const openingKill = kills.find(k => k.opening) || null;
  return {
    opening: !!openingKill,
    openingTimeMs: openingKill ? openingKill.timeMs : null,
    closing: kills.some(k => k.closing),
    roundWinningKill: kills.some(k => k.roundWinningKill),
    roundWon: team === round.winner,
    trade: trade ? { gapMs: trade.gapMs, tier: trade.tier, teammateName: trade.teammateName } : null,
    provenance: 'reconstructed'
  };
}

function spectacleFacet(kills) {
  const flags = {
    noscope: false,
    wallbang: false,
    smoke: false,
    blind: false,
    inAir: false,
    knife: false,
    zeus: false,
    collateral: false,
    headshot: false,
    headshots: 0
  };
  const weaponCounts = new Map();
  const distances = [];
  for (const k of kills) {
    const w = k.weapon || 'unknown';
    weaponCounts.set(w, (weaponCounts.get(w) || 0) + 1);
    if (k.headshot) {
      flags.headshots++;
      flags.headshot = true;
    }
    if (k.noscope) flags.noscope = true;
    if (k.wallbang) flags.wallbang = true;
    if (k.smoke) flags.smoke = true;
    if (k.blind) flags.blind = true;
    if (k.inAir) flags.inAir = true;
    if (/knife|bayonet/.test(w)) flags.knife = true;
    if (w === 'taser') flags.zeus = true;
    if (Number.isFinite(k.distance)) distances.push(k.distance);
  }
  const sameTick = new Map();
  for (const k of kills) sameTick.set(k.tick, (sameTick.get(k.tick) || 0) + 1);
  flags.collateral = [...sameTick.values()].some(n => n >= 2);
  return {
    flags,
    weapons: [...weaponCounts.entries()].map(([id, count]) => ({ id, name: weaponName(id), count })),
    maxDistanceM: distances.length ? r1(Math.max(...distances)) : null,
    provenance: 'direct'
  };
}

function clutchFacet(clutch) {
  const bomb = clutch.bombAtStart || {};
  return {
    initialEnemies: clutch.initialEnemies,
    killsDuring: clutch.killsDuring,
    won: clutch.won,
    lostWithKills: clutch.lostWithKills,
    initialHp: clutch.initialHp,
    minHp: clutch.minHp,
    finalHp: clutch.finalHp,
    initialWeapon: clutch.initialWeapon,
    initialEquipment: clutch.initialEquipment,
    hasDefuser: clutch.hasDefuser,
    bombPlanted: !!bomb.planted,
    bombActive: !!bomb.active,
    bombRemainingSec: bomb.remainingSec ?? null,
    bombPressure: !!bomb.active && Number.isFinite(bomb.remainingSec) && bomb.remainingSec <= DEFAULTS.bombPressureSec,
    retake: clutch.team === 'CT' && !!bomb.planted && !!bomb.active,
    postPlant: clutch.team === 'T' && !!bomb.planted && !!bomb.active,
    enemiesAtStart: clutch.enemies,
    startTick: clutch.startTick,
    endTick: clutch.endTick,
    endReason: clutch.endReason,
    durationMs: clutch.durationMs,
    provenance: 'reconstructed'
  };
}

function addTags(tags, values) {
  const out = new Set();
  for (const v of values) if (v) out.add(v);
  for (const t of tags) out.add(t);
  return [...out];
}

function buildCandidate({ meta, playerId, rosterEntry, team, kills, clutch }) {
  const tr = meta.tickrate;
  const round = meta.round;
  const roundContext = meta.roundContext;
  const sequence = sequenceFacet(kills, tr);
  const pressure = pressureFacet(kills);
  const impact = impactFacet(kills, team, round);
  const spectacle = spectacleFacet(kills);
  const facets = { pressure, impact, spectacle };
  if (kills.length >= 2) facets.sequence = sequence;
  const tags = [];

  if (sequence.killCount >= 2) {
    tags.push(sequence.killCount >= 5 ? 'ace' : `${sequence.killCount}k`);
    if (sequence.fast) tags.push(`fast_${sequence.killCount}k`);
  }
  if (spectacle.flags.headshot) tags.push('headshot');
  for (const flag of ['noscope', 'wallbang', 'smoke', 'blind', 'inAir', 'knife', 'zeus', 'collateral']) {
    if (spectacle.flags[flag]) tags.push(flag === 'inAir' ? 'jumpshot' : flag);
  }
  if (pressure.lowHp) tags.push('low_hp');
  if (pressure.criticalHp) tags.push('critical_hp');
  if (pressure.outnumbered) tags.push('outnumbered');
  if (pressure.lastAlive) tags.push('last_alive');
  if (pressure.bombPlanted) tags.push('bomb_planted');
  if (pressure.bombPressure) tags.push('bomb_pressure');
  if (impact.opening) tags.push('opening_kill');
  if (impact.closing) tags.push('closing_kill');
  if (impact.roundWinningKill) tags.push('round_winning_kill');
  if (impact.roundWon) tags.push('round_won');
  if (impact.trade) tags.push(`trade_${impact.trade.tier}`);

  let actionStart = kills[0].tick;
  let actionEnd = kills.at(-1).tick;
  let primary = sequence.killCount >= 2 ? 'sequence' : 'kill';

  if (clutch && clutch.killsDuring > 0) {
    const cf = clutchFacet(clutch);
    facets.clutch = cf;
    primary = 'clutch';
    actionStart = Math.min(actionStart, clutch.startTick);
    // Include the death that ends a lost clutch, and a quick round-ending defuse/explosion after a won one.
    if (clutch.endTick > actionEnd) {
      const gapTicks = clutch.endTick - actionEnd;
      if (clutch.endReason === 'died' || (clutch.won && gapTicks <= 10 * tr)) actionEnd = clutch.endTick;
    }
    tags.push('clutch', `1v${cf.initialEnemies}`);
    tags.push(cf.won ? 'clutch_won' : 'clutch_lost');
    if (cf.lostWithKills) tags.push('lost_clutch_with_kills');
    if (cf.retake) tags.push('retake');
    if (cf.postPlant) tags.push('post_plant');
    if (cf.bombPressure) tags.push('bomb_pressure');
    if (cf.minHp != null && cf.minHp <= DEFAULTS.criticalHp) tags.push('critical_hp');
    else if (cf.minHp != null && cf.minHp <= DEFAULTS.lowHp) tags.push('low_hp');
  }

  const padTicks = Math.round((DEFAULTS.clipPadMs * tr) / 1000);
  const clipStartTick = Math.max(round.startTick, actionStart - padTicks);
  const upper = round.nextStartTick ?? round.endTick + 3 * tr;
  const clipEndTick = Math.min(upper, actionEnd + padTicks);

  const first = kills[0];
  const weaponNames = [...new Set(spectacle.weapons.map(w => w.name))];
  const weaponText = weaponNames.join(' + ');
  let summary;
  if (facets.clutch) {
    const c = facets.clutch;
    const context = [c.retake ? 'retake' : null, c.postPlant ? 'post-plant' : null, c.bombPressure ? 'bomb pressure' : null]
      .filter(Boolean)
      .join(', ');
    const hp = c.minHp != null ? ` · ${c.minHp} HP` : '';
    const outcome = c.won ? '' : c.lostWithKills ? ' · lost' : '';
    summary = `1v${c.initialEnemies}${context ? ` ${context}` : ''} clutch · ${c.killsDuring}K in ${sec(
      actionEnd - actionStart,
      tr
    )}s${hp}${outcome}`;
  } else if (sequence.killCount >= 2) {
    summary = `${sequence.killCount}K in ${(sequence.durationMs / 1000).toFixed(1)}s · ${weaponText} · ${
      sequence.headshots
    } HS${sequence.fast ? ' · fast' : ''}`;
  } else {
    const extra = [];
    if (spectacle.flags.wallbang) extra.push('wallbang');
    if (spectacle.flags.smoke) extra.push('through smoke');
    if (spectacle.flags.noscope) extra.push('no-scope');
    if (spectacle.flags.blind) extra.push('blind');
    if (spectacle.flags.inAir) extra.push('jumpshot');
    if (spectacle.flags.knife) extra.push('knife');
    if (spectacle.flags.zeus) extra.push('zeus');
    if (pressure.minHp != null && pressure.minHp <= DEFAULTS.lowHp) extra.push(`${pressure.minHp} HP`);
    summary = `${weaponText} kill${extra.length ? ` · ${extra.join(', ')}` : ''}`;
  }

  const finalTags = addTags([], tags);
  return {
    id: `${meta.demoId}-r${round.num}-${playerId}-${first.tick}`,
    version: VERSION,
    kind: 'moment',
    demo: { id: meta.demoId, file: meta.demoFile, map: meta.map },
    match: { map: meta.map, scoreBefore: roundContext.scoreBefore },
    player: {
      steamid: playerId,
      name: meta.playerNames.get(playerId) || playerId,
      person: rosterEntry?.person || rosterEntry?.name || null
    },
    round: {
      num: round.num,
      side: team,
      winner: round.winner,
      reason: round.reason,
      freezeEndTick: round.freezeEndTick,
      endTick: round.endTick
    },
    primary,
    facets,
    tags: finalTags,
    members: kills.map(k => ({
      tick: k.tick,
      timeMs: k.timeMs,
      attacker: k.attacker,
      attackerName: k.attackerName,
      victim: k.victim,
      victimName: k.victimName,
      victimTeam: k.victimTeam,
      weapon: k.weapon,
      weaponName: weaponName(k.weapon),
      headshot: !!k.headshot,
      noscope: !!k.noscope,
      wallbang: !!k.wallbang,
      smoke: !!k.smoke,
      blind: !!k.blind,
      inAir: !!k.inAir,
      distance: k.distance,
      opening: !!k.opening,
      closing: !!k.closing,
      roundWinningKill: !!k.roundWinningKill,
      trade: k.trade || null,
      before: k.before
    })),
    actionWindow: {
      startTick: actionStart,
      endTick: actionEnd,
      startSec: sec(actionStart, tr),
      endSec: sec(actionEnd, tr)
    },
    clipWindow: {
      startTick: clipStartTick,
      endTick: clipEndTick,
      startSec: sec(clipStartTick, tr),
      endSec: sec(clipEndTick, tr)
    },
    confidence: 'high',
    summary,
    evidence: {
      kills: 'direct',
      state: 'reconstructed',
      bomb: 'reconstructed',
      trade: 'reconstructed',
      clutch: facets.clutch ? 'reconstructed' : null
    }
  };
}

// Build all tracked-player moment candidates for one demo.
// rosterByAccount: Map or plain object steamid -> { person, name }.
function buildCandidates({
  demoId,
  demoFile = null,
  core,
  events,
  snapshots,
  rosterByAccount,
  tickrate = core.tickrate || 64,
  options = {}
}) {
  const opts = { ...DEFAULTS, ...options };
  const roster = rosterByAccount instanceof Map ? rosterByAccount : new Map(Object.entries(rosterByAccount || {}));
  const playerNames = new Map((core.players || []).map(p => [p.steamid, p.name]));
  const candidates = [];
  const score = { T: 0, CT: 0 };
  const bombEvents = events?.bomb || [];
  const allKills = core.kills || [];

  for (const round of core.rounds || []) {
    const roundContext = { scoreBefore: { ...score } };
    const ctx = processRound(round, allKills, snapshots, bombEvents, tickrate, opts);
    const byPlayer = new Map();
    for (const k of ctx.kills) {
      if (!roster.has(k.attacker)) continue;
      if (!k.attackerTeam || !k.victimTeam || k.attackerTeam === k.victimTeam) continue;
      if (k.attacker === k.victim) continue;
      if (!byPlayer.has(k.attacker)) byPlayer.set(k.attacker, []);
      byPlayer.get(k.attacker).push(k);
    }

    for (const [playerId, playerKills] of byPlayer) {
      const rosterEntry = roster.get(playerId);
      const team = playerKills[0].attackerTeam;
      // Attach raw kills internally for clutch merging, then strip before returning.
      let chainCandidates = splitChains(playerKills, opts.sequenceGapMs, tickrate).map(kills => ({
        ...buildCandidate({
          meta: { demoId, demoFile, map: core.map, tickrate, round, roundContext, playerNames },
          playerId,
          rosterEntry,
          team,
          kills,
          clutch: null
        }),
        _kills: kills
      }));

      const playerClutches = ctx.clutches.filter(c => c.player === playerId && c.killsDuring > 0);
      for (const clutch of playerClutches) {
        const overlapping = chainCandidates.filter(c => c._kills.some(k => k.tick >= clutch.startTick && k.tick <= clutch.endTick));
        if (!overlapping.length) continue;
        const mergedKills = uniqueKills(overlapping.flatMap(c => c._kills));
        chainCandidates = chainCandidates.filter(c => !overlapping.includes(c));
        const candidate = buildCandidate({
          meta: { demoId, demoFile, map: core.map, tickrate, round, roundContext, playerNames },
          playerId,
          rosterEntry,
          team,
          kills: mergedKills,
          clutch
        });
        candidates.push(candidate);
      }
      for (const c of chainCandidates) {
        delete c._kills;
        candidates.push(c);
      }
    }
    if (round.winner === 'T' || round.winner === 'CT') score[round.winner]++;
  }

  candidates.sort(
    (a, b) =>
      a.round.num - b.round.num || a.actionWindow.startTick - b.actionWindow.startTick || a.player.steamid.localeCompare(b.player.steamid)
  );
  return candidates;
}

// Rough ordering for evaluation triage only; not the final ranker.
function triageValue(candidate) {
  let value = 0;
  const f = candidate.facets;
  if (f.clutch) {
    value += 12 + Math.min(4, Math.max(0, f.clutch.initialEnemies - 1)) * 7;
    value += Math.min(5, Math.max(0, f.clutch.killsDuring)) * 14;
    if (f.clutch.won) value += 12;
    if (f.clutch.lostWithKills) value += 2;
    if (f.clutch.retake || f.clutch.postPlant) value += 3;
  }
  if (f.sequence) {
    value += Math.min(4, Math.max(0, f.sequence.killCount - 1)) * 10;
    if (f.sequence.fast) value += 12;
  }
  if (f.pressure) {
    if (f.pressure.criticalHp) value += 10;
    else if (f.pressure.lowHp) value += 6;
    if (f.pressure.bombPressure) value += 6;
    if (f.pressure.outnumbered) value += 2;
  }
  if (f.impact) {
    if (f.impact.opening) value += 5;
    if (f.impact.trade) value += f.impact.trade.tier === 'immediate' ? 8 : 4;
    if (f.impact.roundWinningKill) value += 5;
  }
  if (f.spectacle) {
    for (const [key, bonus] of [
      ['noscope', 6],
      ['wallbang', 4],
      ['smoke', 4],
      ['blind', 4],
      ['inAir', 4],
      ['knife', 6],
      ['zeus', 5],
      ['collateral', 6]
    ]) {
      if (f.spectacle.flags[key]) value += bonus;
    }
    if (f.spectacle.flags.headshots) value += 1;
  }
  return Math.round(value);
}

module.exports = {
  VERSION,
  DEFAULTS,
  SNAPSHOT_PROPS,
  snapshotTicks,
  indexSnapshots,
  buildCandidates,
  triageValue
};
