// Deterministic moment candidate extraction from cached demo facts.
// This is the candidate layer of the highlight recommendation design:
//  - reconstruct round state at relevant event ticks (kill snapshots + raw events),
//  - derive kill sequences, pressure, trades, bomb/defuse, clutch, utility and execution facts,
//  - emit one canonical moment candidate per action, with raw facets and evidence.
//
// Candidates store raw values (durations, HP, gaps, bomb seconds, equipment, shot facts). Thresholds
// such as low HP, fast sequence labels, trade tiers and aim limits are applied by highlightRanking.js
// at read/scoring time, so changing them does not require re-parsing demos. Ranking is separate and
// candidates are not scores.

const { weaponName } = require('./weaponNames');

const VERSION = 2;
const DEFAULTS = Object.freeze({
  sequenceGapMs: 5000,
  tradeWindowMs: 5250,
  clipPadMs: 2000,
  bombFuseSec: 40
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
  'team_num',
  'last_place_name'
];

const r1 = v => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null);
const sec = (ticks, tr) => Math.round((ticks / tr) * 100) / 100;
const ms = (ticks, tr) => Math.round((ticks * 1000) / tr);
const otherTeam = team => (team === 'T' ? 'CT' : team === 'CT' ? 'T' : null);
const isKnife = w => !!w && (w.startsWith('knife') || w === 'bayonet');
const isMolotov = w => /^(inferno|molotov|incgrenade)$/.test(w || '');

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
    balance: null,
    place: null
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
    balance: Number.isFinite(row.balance) ? row.balance : previous.balance,
    place: row.last_place_name || previous.place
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
    equipment: state.equipment,
    place: state.place
  };
}

function bombTimeline(bombEvents, roundNum, tr, fuseSec = DEFAULTS.bombFuseSec) {
  const events = (bombEvents || []).filter(b => b.round === roundNum).sort((a, b) => a.tick - b.tick);
  const planted = events.find(b => b.type === 'planted');
  const defused = planted && events.find(b => b.type === 'defused' && b.tick >= planted.tick);
  const exploded = planted && events.find(b => b.type === 'exploded' && b.tick >= planted.tick);
  const empty = {
    planted: false,
    active: false,
    remainingSec: null,
    plantedTick: null,
    defusing: null,
    ended: null
  };
  return tick => {
    if (!planted || tick < planted.tick) return { ...empty };
    const remainingSec = r1(Math.max(0, fuseSec - (tick - planted.tick) / tr));
    let ended = null;
    if (defused && defused.tick <= tick) ended = 'defused';
    else if (exploded && exploded.tick <= tick) ended = 'exploded';
    let defusing = null;
    for (const e of events) {
      if (e.tick > tick) break;
      if (e.type === 'begindefuse') {
        defusing = { tick: e.tick, player: e.player, team: e.team, hasKit: e.hasKit };
      } else if (e.type === 'abortdefuse' || e.type === 'defused' || e.type === 'exploded') {
        defusing = null;
      }
    }
    if (ended) {
      return {
        planted: true,
        active: false,
        plantedTick: planted.tick,
        ended,
        remainingSec: 0,
        defusing: null
      };
    }
    return {
      planted: true,
      active: remainingSec > 0,
      plantedTick: planted.tick,
      remainingSec,
      defusing
    };
  };
}

function latestBulletDamage(byPair, attacker, victim, tick, tr) {
  if (!byPair || !attacker || !victim) return null;
  const list = byPair.get(`${attacker}|${victim}`);
  if (!list) return null;
  let best = null;
  for (const row of list) {
    if (row.tick > tick) break;
    if (row.tick >= tick - 2 * tr) best = row;
  }
  return best;
}

function crosshairOf(aim) {
  if (!Array.isArray(aim)) return null;
  if (![0, 1, 2, 3].every(i => Number.isFinite(aim[i]))) return null;
  return { miss: aim[0], above: aim[1], side: aim[2], turn: aim[3] };
}

function processRound(round, allKills, snapshots, events, tr, opts, execution = {}) {
  const rosterIds = Object.keys(round.roster || {});
  const teams = new Map(rosterIds.map(id => [id, round.roster[id].team]));
  const alive = new Set(
    rosterIds.filter(id => {
      const entry = round.roster[id];
      return entry.alive == null ? true : !!entry.alive;
    })
  );
  const state = new Map(rosterIds.map(id => [id, emptyState()]));
  const kills = allKills
    .filter(k => k.round === round.num && k.tick <= round.endTick)
    .map(k => ({ ...k }))
    .sort((a, b) => a.tick - b.tick || (a._coreIndex ?? 0) - (b._coreIndex ?? 0));

  const bombAt = bombTimeline(events?.bomb, round.num, tr, opts.bombFuseSec);
  const blinds = (events?.blinds || []).filter(b => b.round === round.num);
  const bulletDamageByPair = new Map();
  for (const row of events?.bulletDamage || []) {
    if (row.round !== round.num) continue;
    const key = `${row.attacker}|${row.victim}`;
    if (!bulletDamageByPair.has(key)) bulletDamageByPair.set(key, []);
    bulletDamageByPair.get(key).push(row);
  }
  for (const list of bulletDamageByPair.values()) list.sort((a, b) => a.tick - b.tick);
  const shotsByPlayer = new Map();
  for (const shot of events?.shots || []) {
    if (shot[1] !== round.num || !shot[2]) continue;
    if (!shotsByPlayer.has(shot[2])) shotsByPlayer.set(shot[2], []);
    shotsByPlayer.get(shot[2]).push(shot);
  }
  for (const list of shotsByPlayer.values()) list.sort((a, b) => a[0] - b[0]);
  const damageByPair = new Map();
  for (const row of events?.damage || []) {
    if (row.round !== round.num || !row.attacker || !row.victim) continue;
    const key = `${row.attacker}|${row.victim}`;
    if (!damageByPair.has(key)) damageByPair.set(key, []);
    damageByPair.get(key).push(row);
  }
  for (const list of damageByPair.values()) list.sort((a, b) => a.tick - b.tick);

  // Approximate first-shot facts from raw weapon_fire + player_hurt events. Shots carry no target, so
  // only same-tick shot/damage pairing is treated as a hit; the caller marks this as probable.
  function shotFactsFor(kill) {
    if (!kill.attacker || !kill.victim || !kill.weapon) return null;
    const shots = shotsByPlayer.get(kill.attacker);
    if (!shots?.length) return null;
    let end = -1;
    for (let i = 0; i < shots.length; i++) {
      const shot = shots[i];
      if (shot[0] > kill.tick) break;
      if (shot[6] !== kill.weapon) continue;
      if (kill.tick - shot[0] <= 1) end = i;
    }
    if (end < 0) return null;
    let start = end;
    while (start > 0) {
      const cur = shots[start];
      const prev = shots[start - 1];
      if (cur[6] !== prev[6] || cur[0] - prev[0] > 32) break;
      start--;
    }
    const burst = shots.slice(start, end + 1);
    const firstTick = burst[0][0];
    const damages = (damageByPair.get(`${kill.attacker}|${kill.victim}`) || []).filter(d => d.tick >= firstTick - 1 && d.tick <= kill.tick);
    const firstDamage = damages[0] || null;
    const firstShotDamage = damages.find(d => d.tick >= firstTick && d.tick <= firstTick + 1) || null;
    return {
      shotsInBurst: burst.length,
      shotsBeforeFirstDamage: firstDamage ? burst.filter(s => s[0] < firstDamage.tick).length : null,
      timeToFirstDamageMs: firstDamage ? Math.max(0, ms(firstDamage.tick - firstTick, tr)) : null,
      timeToKillMs: Math.max(0, ms(kill.tick - firstTick, tr)),
      firstShotHit: !!firstShotDamage,
      firstShotHeadshot: firstShotDamage?.hitgroup === 'head',
      firstShotKill: !!firstShotDamage && burst.length === 1 && kill.tick - firstTick <= 1
    };
  }

  const enriched = [];
  const teammateDeaths = [];
  const clutches = [];
  const activeClutch = new Map();

  function countsNow() {
    const counts = { T: 0, CT: 0 };
    for (const id of alive) {
      const team = teams.get(id);
      if (team) counts[team]++;
    }
    return counts;
  }

  function openClutches(tick) {
    const counts = countsNow();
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
        startTick: tick,
        startTimeMs: Math.max(0, ms(tick - round.freezeEndTick, tr)),
        initialEnemies: enemies.length,
        initialHp: pstate.health,
        initialWeapon: pstate.weapon,
        initialEquipment: pstate.equipment,
        hasDefuser: pstate.hasDefuser,
        enemies,
        bombAtStart: bombAt(tick),
        endTick: null,
        won: null,
        endReason: null
      };
      clutches.push(clutch);
      activeClutch.set(player, clutch);
    }
    return counts;
  }

  // A player may technically already be the last one alive at freeze end (e.g. a disconnected mate).
  openClutches(round.freezeEndTick);

  for (let idx = 0; idx < kills.length; idx++) {
    const raw = kills[idx];
    const snapTick = Math.max(1, raw.tick - 1);
    const rows = snapshots.get(snapTick);
    if (rows) {
      for (const id of alive) {
        const row = rows.get(id);
        if (row) state.set(id, normaliseState(row, state.get(id)));
      }
    }

    const counts = countsNow();
    const attackerTeam = raw.attackerTeam || teams.get(raw.attacker) || null;
    const victimTeam = raw.victimTeam || teams.get(raw.victim) || null;
    const attackerState = raw.attacker ? state.get(raw.attacker) || emptyState() : null;
    const victimState = raw.victim ? state.get(raw.victim) || emptyState() : null;
    const attackerAlive = !!raw.attacker && alive.has(raw.attacker);
    const attackerLastAlive = attackerAlive && attackerTeam && counts[attackerTeam] === 1 && counts[otherTeam(attackerTeam)] > 0;
    const enemyKill = !!(
      raw.attacker &&
      raw.victim &&
      raw.attacker !== raw.victim &&
      attackerTeam &&
      victimTeam &&
      attackerTeam !== victimTeam
    );

    let trade = null;
    if (enemyKill) {
      for (let i = teammateDeaths.length - 1; i >= 0; i--) {
        const prior = teammateDeaths[i];
        if (prior.victimTeam !== attackerTeam || prior.attacker !== raw.victim) continue;
        const gapMs = ms(raw.tick - prior.tick, tr);
        if (gapMs <= opts.tradeWindowMs) {
          trade = {
            gapMs,
            teammate: prior.victim,
            teammateName: prior.victimName,
            killedBy: raw.victim
          };
        }
        break;
      }
    }

    const bomb = bombAt(raw.tick);
    const blind = enemyKill
      ? blinds.find(
          b => b.victim === raw.victim && b.attackerTeam === attackerTeam && raw.tick >= b.tick && raw.tick <= b.tick + b.duration * tr
        ) || null
      : null;
    const moveSweep = execution.moves?.sweep?.[raw._coreIndex];
    const aim = execution.moves?.aim?.[raw._coreIndex];
    const reactionMs = execution.reactions?.[raw._coreIndex] ?? null;
    const bulletDamage = latestBulletDamage(bulletDamageByPair, raw.attacker, raw.victim, raw.tick, tr);
    const crosshair = crosshairOf(aim);
    const bulletIndex = Array.isArray(aim) && Number.isFinite(aim[4]) && aim[4] >= 0 ? aim[4] : null;
    const memberExecution = {
      sweepDeg: Number.isFinite(moveSweep) && moveSweep >= 0 ? r1(moveSweep) : null,
      reactionMs: Number.isFinite(reactionMs) ? Math.round(reactionMs) : null,
      crosshair,
      bulletIndex,
      shot: shotFactsFor(raw),
      penetrations: Number.isFinite(bulletDamage?.penetrations)
        ? bulletDamage.penetrations
        : Number.isFinite(raw.penetrated)
          ? raw.penetrated
          : null,
      inaccuracy: bulletDamage?.inaccuracy || null,
      recoil: bulletDamage?.recoil ?? null,
      bulletDistance: bulletDamage?.distance ?? null
    };

    enriched.push({
      ...raw,
      order: idx,
      round: round.num,
      attackerTeam,
      victimTeam,
      enemyKill,
      timeMs: Math.max(0, ms(raw.tick - round.freezeEndTick, tr)),
      trade,
      execution: memberExecution,
      victimBlinded: blind ? { duration: blind.duration, attacker: blind.attacker, bySelf: blind.attacker === raw.attacker } : null,
      before: {
        aliveAllies: attackerTeam ? counts[attackerTeam] : null,
        aliveEnemies: attackerTeam ? counts[otherTeam(attackerTeam)] : null,
        attackerLastAlive,
        attacker: publicState(attackerState),
        victim: publicState(victimState),
        bomb
      }
    });

    if (raw.victim) alive.delete(raw.victim);
    if (enemyKill) {
      teammateDeaths.push({
        victim: raw.victim,
        victimName: raw.victimName,
        victimTeam,
        attacker: raw.attacker,
        attackerTeam,
        tick: raw.tick
      });
    }

    // The victim may have been the last player alive on their team in a clutch.
    const victimClutch = activeClutch.get(raw.victim);
    if (victimClutch) {
      victimClutch.endTick = raw.tick;
      victimClutch.won = false;
      victimClutch.endReason = 'died';
      if (victimState && Number.isFinite(victimState.health)) victimClutch.finalHpAtDeath = victimState.health;
      activeClutch.delete(raw.victim);
    }

    openClutches(raw.tick);
  }

  for (const clutch of activeClutch.values()) {
    if (clutch.endTick != null) continue;
    clutch.endTick = round.endTick;
    clutch.won = round.winner === clutch.team;
    clutch.endReason = 'round_end';
  }

  const enemyKills = enriched.filter(k => k.enemyKill);
  if (enemyKills.length) {
    const first = enemyKills[0];
    first.opening = true;
    const death = enriched.find(k => k.victim === first.attacker && k.tick >= first.tick);
    let traded = false;
    if (death && death.attackerTeam && death.attackerTeam !== death.victimTeam) {
      const trade = enemyKills.find(
        k =>
          k.tick > death.tick &&
          ms(k.tick - death.tick, tr) <= opts.tradeWindowMs &&
          k.attackerTeam === first.attackerTeam &&
          k.victim === death.attacker
      );
      traded = !!trade;
    }
    first.openingContext = {
      diedAfter: !!death,
      diedAfterMs: death ? ms(death.tick - first.tick, tr) : null,
      traded,
      roundWon: first.attackerTeam === round.winner
    };

    const last = enemyKills.at(-1);
    last.closing = true;
    const eliminatedRound = String(round.reason || '').endsWith('_killed');
    if (eliminatedRound && last.attackerTeam === round.winner) last.roundWinningKill = true;
  }

  for (const clutch of clutches) {
    const clutchKills = enriched.filter(
      k => k.attacker === clutch.player && k.enemyKill && k.tick >= clutch.startTick && k.tick <= clutch.endTick
    );
    clutch.killsDuring = clutchKills.length;
    clutch.durationMs = Math.max(0, ms(clutch.endTick - clutch.startTick, tr));
    const hpValues = [
      clutch.initialHp,
      ...clutchKills.map(k => k.before?.attacker?.health).filter(Number.isFinite),
      clutch.finalHpAtDeath
    ].filter(Number.isFinite);
    clutch.minHp = hpValues.length ? Math.min(...hpValues) : null;
    clutch.finalHp = Number.isFinite(clutch.finalHpAtDeath)
      ? clutch.finalHpAtDeath
      : clutchKills.length
        ? (clutchKills.at(-1).before?.attacker?.health ?? clutch.initialHp)
        : clutch.initialHp;
    const bombSamples = [clutch.bombAtStart, ...clutchKills.map(k => k.before?.bomb), bombAt(clutch.endTick)].filter(Boolean);
    const plantedSamples = bombSamples.filter(b => b.planted);
    const activeSamples = bombSamples.filter(b => b.planted && b.active && Number.isFinite(b.remainingSec));
    clutch.bombPlanted = plantedSamples.length > 0;
    clutch.minBombRemainingSec = activeSamples.length ? Math.min(...activeSamples.map(b => b.remainingSec)) : null;
    clutch.bombEnded = bombAt(clutch.endTick).ended;
    clutch.retake = clutch.team === 'CT' && clutch.bombPlanted;
    clutch.postPlant = clutch.team === 'T' && clutch.bombPlanted;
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
  for (const kill of [...kills].sort((a, b) => a.tick - b.tick || (a._coreIndex ?? a.order ?? 0) - (b._coreIndex ?? b.order ?? 0))) {
    const key = `${kill.tick}:${kill._coreIndex ?? kill.order}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(kill);
  }
  return out;
}

function bestSequenceChain(kills, gapMs, tr) {
  const chains = splitChains(uniqueKills(kills), gapMs, tr).filter(chain => chain.length >= 2);
  if (!chains.length) return null;
  chains.sort((a, b) => {
    if (b.length !== a.length) return b.length - a.length;
    return ms(a.at(-1).tick - a[0].tick, tr) - ms(b.at(-1).tick - b[0].tick, tr);
  });
  return chains[0];
}

function sequenceFacet(kills, tr) {
  const killCount = kills.length;
  const gapsMs = [];
  for (let i = 1; i < kills.length; i++) gapsMs.push(Math.max(0, ms(kills[i].tick - kills[i - 1].tick, tr)));
  const durationMs = Math.max(0, ms(kills.at(-1).tick - kills[0].tick, tr));
  return {
    killCount,
    durationMs,
    gapsMs,
    fastestGapMs: gapsMs.length ? Math.min(...gapsMs) : null,
    headshots: kills.filter(k => k.headshot).length,
    provenance: 'reconstructed'
  };
}

function pressureFacet(kills) {
  const hp = kills.map(k => k.before?.attacker?.health).filter(Number.isFinite);
  const minHp = hp.length ? Math.min(...hp) : null;
  let damageTakenBetweenKills = 0;
  for (let i = 1; i < hp.length; i++) if (hp[i] < hp[i - 1]) damageTakenBetweenKills += hp[i - 1] - hp[i];
  const bombSamples = kills.map(k => k.before?.bomb).filter(Boolean);
  const activeBombs = bombSamples.filter(b => b.planted && b.active && Number.isFinite(b.remainingSec));
  const minBombRemainingSec = activeBombs.length ? Math.min(...activeBombs.map(b => b.remainingSec)) : null;
  const maxEnemies = Math.max(0, ...kills.map(k => k.before?.aliveEnemies).filter(Number.isFinite));
  const maxAllies = Math.max(0, ...kills.map(k => k.before?.aliveAllies).filter(Number.isFinite));
  const disadvantages = kills
    .map(k => {
      const allies = k.before?.aliveAllies;
      const enemies = k.before?.aliveEnemies;
      return Number.isFinite(allies) && Number.isFinite(enemies) ? enemies - allies : null;
    })
    .filter(v => v != null);
  const equipmentDeficits = kills
    .map(k => {
      const attacker = k.before?.attacker?.equipment;
      const victim = k.before?.victim?.equipment;
      return Number.isFinite(attacker) && Number.isFinite(victim) ? victim - attacker : null;
    })
    .filter(value => value != null);
  return {
    minHp,
    firstHp: hp.length ? hp[0] : null,
    finalHp: hp.length ? hp.at(-1) : null,
    damageTakenBetweenKills,
    maxEquipmentDeficit: equipmentDeficits.length ? Math.max(0, ...equipmentDeficits) : null,
    outnumbered: kills.some(k => {
      const allies = k.before?.aliveAllies;
      const enemies = k.before?.aliveEnemies;
      return Number.isFinite(allies) && Number.isFinite(enemies) && enemies > allies;
    }),
    lastAlive: kills.some(k => k.before?.attackerLastAlive),
    maxEnemiesAlive: maxEnemies,
    maxAlliesAlive: maxAllies,
    maxEnemyAdvantage: disadvantages.length ? Math.max(0, ...disadvantages) : null,
    bombPlanted: bombSamples.some(b => b.planted),
    minBombRemainingSec,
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
    openingContext: openingKill?.openingContext || null,
    closing: kills.some(k => k.closing),
    roundWinningKill: kills.some(k => k.roundWinningKill),
    roundWon: team === round.winner,
    trade: trade
      ? {
          gapMs: trade.gapMs,
          teammate: trade.teammate,
          teammateName: trade.teammateName,
          killedBy: trade.killedBy
        }
      : null,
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
    he: false,
    molotov: false,
    collateral: false,
    headshot: false,
    headshots: 0
  };
  const weaponCounts = new Map();
  const distances = [];
  let maxPenetrations = null;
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
    if (isKnife(w)) flags.knife = true;
    if (w === 'taser') flags.zeus = true;
    if (w === 'hegrenade') flags.he = true;
    if (isMolotov(w)) flags.molotov = true;
    if (Number.isFinite(k.distance)) distances.push(k.distance);
    if (Number.isFinite(k.penetrated)) maxPenetrations = Math.max(maxPenetrations ?? 0, k.penetrated);
  }
  const sameTick = new Map();
  for (const k of kills) sameTick.set(k.tick, (sameTick.get(k.tick) || 0) + 1);
  flags.collateral = [...sameTick.values()].some(n => n >= 2);
  return {
    flags,
    weapons: [...weaponCounts.entries()].map(([id, count]) => ({ id, name: weaponName(id), count })),
    maxDistanceM: distances.length ? r1(Math.max(...distances)) : null,
    maxPenetrations,
    provenance: 'direct'
  };
}

function utilityFacet(kills) {
  return {
    flashAssists: kills.filter(k => k.flashAssist).length,
    blindedKills: kills.filter(k => k.victimBlinded).length,
    heKills: kills.filter(k => k.weapon === 'hegrenade').length,
    molotovKills: kills.filter(k => isMolotov(k.weapon)).length,
    provenance: 'direct'
  };
}

function executionFacet(kills) {
  const sweep = kills.map(k => k.execution?.sweepDeg).filter(Number.isFinite);
  const reactions = kills.map(k => k.execution?.reactionMs).filter(Number.isFinite);
  const bullets = kills.map(k => k.execution?.bulletIndex).filter(Number.isFinite);
  const penetrations = kills.map(k => k.execution?.penetrations).filter(Number.isFinite);
  const inaccuracies = kills.map(k => k.execution?.inaccuracy?.total).filter(Number.isFinite);
  const distances = kills.map(k => k.distance).filter(Number.isFinite);
  const shotMembers = kills.map(k => k.execution?.shot).filter(Boolean);
  const shotsToFirstDamage = shotMembers.map(s => s.shotsBeforeFirstDamage).filter(Number.isFinite);
  const timesToFirstDamage = shotMembers.map(s => s.timeToFirstDamageMs).filter(Number.isFinite);
  const timesToKill = shotMembers.map(s => s.timeToKillMs).filter(Number.isFinite);
  const shotFacts = shotMembers.length
    ? {
        available: true,
        firstShotHits: shotMembers.filter(s => s.firstShotHit).length,
        firstShotHeadshots: shotMembers.filter(s => s.firstShotHeadshot).length,
        firstShotKills: shotMembers.filter(s => s.firstShotKill).length,
        minShotsBeforeFirstDamage: shotsToFirstDamage.length ? Math.min(...shotsToFirstDamage) : null,
        minTimeToFirstDamageMs: timesToFirstDamage.length ? Math.min(...timesToFirstDamage) : null,
        minTimeToKillMs: timesToKill.length ? Math.min(...timesToKill) : null,
        provenance: 'probable'
      }
    : null;
  const hasMoveFacts = kills.some(k => ['sweepDeg', 'reactionMs', 'bulletIndex', 'crosshair'].some(key => k.execution?.[key] != null));
  const hasDirectFacts = kills.some(k => k.execution?.penetrations != null || k.execution?.inaccuracy != null);
  return {
    killCount: kills.length,
    maxSweepDeg: sweep.length ? Math.max(...sweep) : null,
    minReactionMs: reactions.length ? Math.min(...reactions) : null,
    firstBulletKills: bullets.filter(b => b === 0).length,
    firstBulletHeadshots: kills.filter(k => k.execution?.bulletIndex === 0 && k.headshot).length,
    shotFacts,
    maxPenetrations: penetrations.length ? Math.max(...penetrations) : null,
    maxInaccuracy: inaccuracies.length ? Math.max(...inaccuracies) : null,
    maxDistanceM: distances.length ? r1(Math.max(...distances)) : null,
    provenance: hasMoveFacts ? 'estimated' : hasDirectFacts ? 'direct' : null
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
    bombPlanted: !!clutch.bombPlanted,
    bombActive: !!bomb.active,
    bombRemainingSec: bomb.remainingSec ?? null,
    minBombRemainingSec: clutch.minBombRemainingSec,
    bombDefusing: bomb.defusing ?? null,
    bombEnded: clutch.bombEnded ?? null,
    retake: !!clutch.retake,
    postPlant: !!clutch.postPlant,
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

function buildCandidate({ meta, playerId, rosterEntry, team, kills, clutch, sequenceKills }) {
  const tr = meta.tickrate;
  const round = meta.round;
  const roundContext = meta.roundContext;
  const sequence = sequenceKills && sequenceKills.length >= 2 ? sequenceFacet(sequenceKills, tr) : null;
  const pressure = pressureFacet(kills);
  const impact = impactFacet(kills, team, round);
  const spectacle = spectacleFacet(kills);
  const utility = utilityFacet(kills);
  const execution = executionFacet(kills);
  const facets = { pressure, impact, spectacle, utility, execution };
  if (sequence) facets.sequence = sequence;
  const tags = [];

  const killTagCount = Math.max(sequence?.killCount || 0, clutch?.killsDuring || 0);
  if (killTagCount >= 2) tags.push(killTagCount >= 5 ? 'ace' : `${killTagCount}k`);
  if (spectacle.flags.headshot) tags.push('headshot');
  for (const flag of ['noscope', 'wallbang', 'smoke', 'blind', 'inAir', 'knife', 'zeus', 'he', 'molotov', 'collateral']) {
    if (spectacle.flags[flag]) tags.push(flag === 'inAir' ? 'jumpshot' : flag);
  }
  if (pressure.outnumbered) tags.push('outnumbered');
  if (pressure.lastAlive) tags.push('last_alive');
  if (pressure.bombPlanted) tags.push('bomb_planted');
  if (impact.opening) tags.push('opening_kill');
  if (impact.closing) tags.push('closing_kill');
  if (impact.roundWinningKill) tags.push('round_winning_kill');
  if (impact.roundWon) tags.push('round_won');
  if (utility.flashAssists >= 1) tags.push('flash_assist');
  if (utility.blindedKills >= 1) tags.push('blinded_kill');
  if (utility.heKills >= 1) tags.push('he_kill');
  if (utility.molotovKills >= 1) tags.push('molotov_kill');

  let actionStart = kills[0].tick;
  let actionEnd = kills.at(-1).tick;
  let primary = sequence ? 'sequence' : 'kill';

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
  }

  const padTicks = Math.round((DEFAULTS.clipPadMs * tr) / 1000);
  const clipStartTick = Math.max(round.startTick, actionStart - padTicks);
  const upper = round.nextStartTick ?? round.endTick + 3 * tr;
  const clipEndTick = Math.min(upper, actionEnd + padTicks);
  const clipLimits = { startTick: round.startTick, endTick: upper };

  const first = kills[0];
  const weaponNames = [...new Set(spectacle.weapons.map(w => w.name))];
  const weaponText = weaponNames.join(' + ');
  let summary;
  if (facets.clutch) {
    const c = facets.clutch;
    const context = [c.retake ? 'retake' : null, c.postPlant ? 'post-plant' : null].filter(Boolean).join(', ');
    const hp = c.minHp != null ? ` · ${c.minHp} HP` : '';
    const outcome = c.won ? '' : c.lostWithKills ? ' · lost' : '';
    summary = `1v${c.initialEnemies}${context ? ` ${context}` : ''} clutch · ${c.killsDuring}K in ${sec(
      actionEnd - actionStart,
      tr
    )}s${hp}${outcome}`;
  } else if (sequence) {
    summary = `${sequence.killCount}K in ${(sequence.durationMs / 1000).toFixed(1)}s · ${weaponText} · ${sequence.headshots} HS`;
  } else {
    const extra = [];
    if (spectacle.flags.wallbang) extra.push('wallbang');
    if (spectacle.flags.smoke) extra.push('through smoke');
    if (spectacle.flags.noscope) extra.push('no-scope');
    if (spectacle.flags.blind) extra.push('blind');
    if (spectacle.flags.inAir) extra.push('jumpshot');
    if (spectacle.flags.knife) extra.push('knife');
    if (spectacle.flags.zeus) extra.push('zeus');
    if (pressure.minHp != null && pressure.minHp <= 40) extra.push(`${pressure.minHp} HP`);
    summary = `${weaponText} kill${extra.length ? ` · ${extra.join(', ')}` : ''}`;
  }

  const finalTags = addTags([], tags);
  const allState = kills.every(k => Number.isFinite(k.before?.attacker?.health));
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
      penetrated: k.penetrated || 0,
      assister: k.assister || null,
      assisterName: k.assisterName || meta.playerNames.get(k.assister) || null,
      flashAssist: !!k.flashAssist,
      victimBlinded: k.victimBlinded || null,
      opening: !!k.opening,
      closing: !!k.closing,
      roundWinningKill: !!k.roundWinningKill,
      trade: k.trade || null,
      execution: k.execution || null,
      before: k.before
    })),
    actionWindow: {
      startTick: actionStart,
      endTick: actionEnd,
      startSec: sec(actionStart, tr),
      endSec: sec(actionEnd, tr)
    },
    clipLimits,
    clipWindow: {
      startTick: clipStartTick,
      endTick: clipEndTick,
      startSec: sec(clipStartTick, tr),
      endSec: sec(clipEndTick, tr)
    },
    confidence: allState ? 'high' : 'medium',
    summary,
    evidence: {
      kills: 'direct',
      state: allState ? 'reconstructed' : 'partial',
      bomb: 'reconstructed',
      trade: 'reconstructed',
      clutch: facets.clutch ? 'reconstructed' : null,
      execution: execution.provenance,
      utility: 'direct'
    }
  };
}

// Build all tracked-player moment candidates for one demo.
// rosterByAccount: Map or plain object steamid -> { person, name }.
// moves/reactions are optional per-core.kills arrays produced by killMoves.js/aim.js.
function buildCandidates({
  demoId,
  demoFile = null,
  core,
  events,
  snapshots,
  rosterByAccount,
  tickrate = core.tickrate || 64,
  moves = null,
  reactions = null,
  options = {}
}) {
  const opts = { ...DEFAULTS, ...options };
  const roster = rosterByAccount instanceof Map ? rosterByAccount : new Map(Object.entries(rosterByAccount || {}));
  const playerNames = new Map((core.players || []).map(p => [p.steamid, p.name]));
  const candidates = [];
  const score = { T: 0, CT: 0 };
  const allKills = (core.kills || []).map((k, index) => ({ ...k, _coreIndex: index }));

  for (const round of core.rounds || []) {
    const roundContext = { scoreBefore: { ...score } };
    const ctx = processRound(round, allKills, snapshots, events, tickrate, opts, { moves, reactions });
    const byPlayer = new Map();
    for (const k of ctx.kills) {
      if (!roster.has(k.attacker)) continue;
      if (!k.enemyKill) continue;
      if (!byPlayer.has(k.attacker)) byPlayer.set(k.attacker, []);
      byPlayer.get(k.attacker).push(k);
    }

    for (const [playerId, playerKills] of byPlayer) {
      const rosterEntry = roster.get(playerId);
      const team = playerKills[0].attackerTeam;
      let chainCandidates = splitChains(playerKills, opts.sequenceGapMs, tickrate).map(kills => ({
        candidate: buildCandidate({
          meta: { demoId, demoFile, map: core.map, tickrate, round, roundContext, playerNames },
          playerId,
          rosterEntry,
          team,
          kills,
          clutch: null,
          sequenceKills: kills.length >= 2 ? kills : null
        }),
        _kills: kills
      }));

      const playerClutches = ctx.clutches.filter(c => c.player === playerId && c.killsDuring > 0);
      for (const clutch of playerClutches) {
        const overlapping = chainCandidates.filter(c => c._kills.some(k => k.tick >= clutch.startTick && k.tick <= clutch.endTick));
        if (!overlapping.length) continue;
        const mergedKills = uniqueKills(overlapping.flatMap(c => c._kills));
        const sequenceKills = bestSequenceChain(mergedKills, opts.sequenceGapMs, tickrate);
        chainCandidates = chainCandidates.filter(c => !overlapping.includes(c));
        candidates.push(
          buildCandidate({
            meta: { demoId, demoFile, map: core.map, tickrate, round, roundContext, playerNames },
            playerId,
            rosterEntry,
            team,
            kills: mergedKills,
            clutch,
            sequenceKills
          })
        );
      }
      for (const c of chainCandidates) candidates.push(c.candidate);
    }
    if (round.winner === 'T' || round.winner === 'CT') score[round.winner]++;
  }

  candidates.sort(
    (a, b) =>
      a.round.num - b.round.num || a.actionWindow.startTick - b.actionWindow.startTick || a.player.steamid.localeCompare(b.player.steamid)
  );
  return candidates;
}

module.exports = {
  VERSION,
  DEFAULTS,
  SNAPSHOT_PROPS,
  snapshotTicks,
  indexSnapshots,
  buildCandidates
};
