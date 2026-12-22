const test = require('node:test');
const assert = require('node:assert/strict');
const { snapshotTicks, indexSnapshots, buildCandidates, SNAPSHOT_PROPS } = require('../src/lib/highlightCandidates');

const P1 = '76561190000000001';
const P2 = '76561190000000002';
const E1 = '76561190000000003';
const E2 = '76561190000000004';
const E3 = '76561190000000005';

function kill(tick, round, attacker, attackerTeam, victim, victimTeam, extra = {}) {
  return {
    tick,
    round,
    attacker,
    attackerName: attacker,
    attackerTeam,
    victim,
    victimName: victim,
    victimTeam,
    weapon: 'ak47',
    headshot: false,
    noscope: false,
    wallbang: false,
    smoke: false,
    blind: false,
    inAir: false,
    distance: 20,
    ...extra
  };
}

function snapshot(tick, steamid, extra = {}) {
  const row = {
    tick,
    steamid,
    health: 100,
    is_alive: true,
    active_weapon_name: 'AK-47',
    inventory: ['AK-47'],
    has_defuser: false,
    has_helmet: true,
    armor_value: 100,
    balance: 500,
    current_equip_value: 2700,
    team_num: 2
  };
  return { ...row, ...extra };
}

function fixture() {
  const roster = {
    [P1]: { team: 'T', alive: true, name: 'P1' },
    [P2]: { team: 'T', alive: true, name: 'P2' },
    [E1]: { team: 'CT', alive: true, name: 'E1' },
    [E2]: { team: 'CT', alive: true, name: 'E2' },
    [E3]: { team: 'CT', alive: true, name: 'E3' }
  };
  const core = {
    tickrate: 64,
    map: 'de_test',
    players: [
      { steamid: P1, name: 'Player One' },
      { steamid: P2, name: 'Player Two' },
      { steamid: E1, name: 'Enemy One' },
      { steamid: E2, name: 'Enemy Two' },
      { steamid: E3, name: 'Enemy Three' }
    ],
    rounds: [
      {
        num: 1,
        startTick: 100,
        freezeEndTick: 400,
        endTick: 1400,
        nextStartTick: 1450,
        winner: 'CT',
        reason: 'ct_killed',
        roster
      },
      {
        num: 2,
        startTick: 1450,
        freezeEndTick: 1500,
        endTick: 2200,
        nextStartTick: null,
        winner: 'T',
        reason: 'ct_killed',
        roster
      }
    ],
    kills: [
      kill(1000, 1, E1, 'CT', P2, 'T'),
      kill(1064, 1, P1, 'T', E1, 'CT', { headshot: true }),
      kill(1128, 1, P1, 'T', E2, 'CT', { wallbang: true }),
      kill(1200, 1, E3, 'CT', P1, 'T'),
      kill(2000, 2, P1, 'T', E1, 'CT', { headshot: true })
    ]
  };

  const rows = [
    snapshot(399, P1),
    snapshot(999, P1, { health: 100 }),
    snapshot(1063, P1, { health: 25, team_num: 2 }),
    snapshot(1127, P1, { health: 10, team_num: 2 }),
    snapshot(1999, P1, { team_num: 2 })
  ];
  return { core, events: { bomb: [] }, snapshots: indexSnapshots(rows) };
}

test('snapshotTicks uses the tick before every kill and deduplicates', () => {
  assert.deepEqual(snapshotTicks({ kills: [{ tick: 10 }, { tick: 10 }, { tick: 1 }] }), [1, 9]);
  for (const prop of ['health', 'is_alive', 'active_weapon_name', 'has_defuser', 'current_equip_value']) {
    assert(SNAPSHOT_PROPS.includes(prop), prop);
  }
});

test('builds one merged clutch candidate with trade, fast sequence and pressure evidence', () => {
  const { core, events, snapshots } = fixture();
  const candidates = buildCandidates({
    demoId: 'demo-1',
    demoFile: 'demo-1.dem',
    core,
    events,
    snapshots,
    rosterByAccount: new Map([[P1, { person: 'P1', name: 'P1' }]])
  });

  const clutch = candidates.find(c => c.round.num === 1);
  assert.ok(clutch);
  assert.equal(clutch.primary, 'clutch');
  assert.equal(clutch.player.steamid, P1);
  assert.equal(clutch.player.person, 'P1');
  assert.equal(clutch.members.length, 2);
  assert.deepEqual(clutch.actionWindow, {
    startTick: 1000,
    endTick: 1200,
    startSec: 15.63,
    endSec: 18.75
  });
  assert.equal(clutch.facets.clutch.initialEnemies, 3);
  assert.equal(clutch.facets.clutch.killsDuring, 2);
  assert.equal(clutch.facets.clutch.lostWithKills, true);
  assert.equal(clutch.facets.clutch.endReason, 'died');
  assert.equal(clutch.facets.clutch.minHp, 10);
  assert.equal(clutch.facets.sequence.killCount, 2);
  assert.equal(clutch.facets.sequence.fast, true);
  assert.equal(clutch.facets.sequence.durationMs, 1000);
  assert.equal(clutch.facets.pressure.criticalHp, true);
  assert.equal(clutch.facets.impact.trade.tier, 'immediate');
  assert.equal(clutch.facets.impact.trade.gapMs, 1000);
  assert.equal(clutch.facets.spectacle.flags.wallbang, true);
  assert(clutch.tags.includes('clutch_lost'));
  assert(clutch.tags.includes('lost_clutch_with_kills'));
  assert(clutch.tags.includes('trade_immediate'));
  assert(clutch.tags.includes('fast_2k'));
  assert(clutch.clipWindow.startTick <= clutch.actionWindow.startTick);
  assert(clutch.clipWindow.endTick >= clutch.actionWindow.endTick);
});

test('keeps a standalone single kill as one candidate without a sequence facet', () => {
  const { core, events, snapshots } = fixture();
  const candidates = buildCandidates({
    demoId: 'demo-1',
    core,
    events,
    snapshots,
    rosterByAccount: { [P1]: { person: 'P1' } }
  });
  const single = candidates.find(c => c.round.num === 2);
  assert.ok(single);
  assert.equal(single.primary, 'kill');
  assert.equal(single.members.length, 1);
  assert.equal(single.facets.sequence, undefined);
  assert.equal(single.facets.impact.opening, true);
  assert.equal(single.facets.impact.closing, true);
  assert.equal(single.facets.impact.roundWinningKill, true);
  assert.equal(single.tags.includes('headshot'), true);
  assert.equal(single.tags.includes('opening_kill'), true);
  assert.equal(single.tags.includes('round_winning_kill'), true);
});

test('ignores untracked players and non-enemy kills', () => {
  const { core, events, snapshots } = fixture();
  core.kills.push(kill(2050, 2, P1, 'T', P2, 'T'));
  const candidates = buildCandidates({
    demoId: 'demo-1',
    core,
    events,
    snapshots,
    rosterByAccount: new Map([[P1, { person: 'P1' }]])
  });
  assert(candidates.every(c => c.player.steamid === P1));
  assert.equal(candidates.find(c => c.round.num === 2).members.length, 1);
});
