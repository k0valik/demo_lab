const test = require('node:test');
const assert = require('node:assert/strict');
const { buildDemoCandidatePool, rankForStack, participantsOf, matchScore, toHighlightView } = require('../src/lib/highlightAnalysis');

const P1 = '76561190000000001',
  P2 = '76561190000000002',
  E1 = '76561190000000003',
  E2 = '76561190000000004';

function kill(tick, attacker, attackerTeam, victim, victimTeam, extra = {}) {
  return {
    tick,
    round: 1,
    attacker,
    attackerName: attacker === P1 ? 'Player One' : 'Player Two',
    attackerTeam,
    victim,
    victimName: victim === E1 ? 'Enemy One' : 'Enemy Two',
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
  return {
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
    team_num: 2,
    last_place_name: 'Test',
    ...extra
  };
}

function fixture() {
  const roster = {
    [P1]: { team: 'T', alive: true, name: 'Player One' },
    [P2]: { team: 'T', alive: true, name: 'Player Two' },
    [E1]: { team: 'CT', alive: true, name: 'Enemy One' },
    [E2]: { team: 'CT', alive: true, name: 'Enemy Two' }
  };
  const core = {
    version: 3,
    tickrate: 64,
    map: 'de_test',
    players: [
      { steamid: P1, name: 'Player One' },
      { steamid: P2, name: 'Player Two' },
      { steamid: E1, name: 'Enemy One' },
      { steamid: E2, name: 'Enemy Two' }
    ],
    rounds: [
      {
        num: 1,
        startTick: 0,
        freezeEndTick: 64,
        endTick: 2000,
        nextStartTick: 2100,
        winner: 'T',
        reason: 't_killed',
        roster
      }
    ],
    kills: [kill(1000, P1, 'T', E1, 'CT', { wallbang: true }), kill(1200, P2, 'T', E2, 'CT', { headshot: true })]
  };
  const snapshots = [
    snapshot(999, P1),
    snapshot(999, P2),
    snapshot(999, E1, { team_num: 3 }),
    snapshot(999, E2, { team_num: 3 }),
    snapshot(1199, P2, { health: 25 })
  ];
  return { core, events: { bomb: [] }, snapshots };
}

test('builds one raw candidate pool for all participants and filters/ranks by stack', () => {
  const fx = fixture();
  const pool = buildDemoCandidatePool({ demoId: 'demo-1', core: fx.core, events: fx.events, snapshots: fx.snapshots });
  assert.deepEqual(new Set(pool.map(c => c.player.steamid)), new Set([P1, P2]));
  assert.equal(pool.find(c => c.player.steamid === P1).score, undefined);

  const onlyP1 = rankForStack(pool, [P1]);
  assert.equal(onlyP1.length, 1);
  assert.equal(onlyP1[0].player.steamid, P1);
  assert(Number.isFinite(onlyP1[0].score));
  assert.deepEqual(rankForStack(pool, []), []);
  assert.equal(rankForStack(pool, null).length, 2);

  const subset = buildDemoCandidatePool({
    demoId: 'demo-1',
    core: fx.core,
    events: fx.events,
    snapshots: fx.snapshots,
    rosterByAccount: { [P1]: { name: 'Player One' } }
  });
  assert.deepEqual(
    subset.map(c => c.player.steamid),
    [P1]
  );
});

test('candidate view is the presentation/recording bridge and stays derived from the candidate', () => {
  const fx = fixture();
  const pool = buildDemoCandidatePool({ demoId: 'demo-1', core: fx.core, events: fx.events, snapshots: fx.snapshots });
  const ranked = rankForStack(pool, [P1]);
  const view = toHighlightView(ranked[0], { tickrate: 64 });
  assert.equal(view.id, ranked[0].id);
  assert.equal(view.candidateId, ranked[0].id);
  assert.equal(view.round, 1);
  assert.equal(view.side, 'T');
  assert.equal(view.title, ranked[0].summary);
  assert.equal(view.kills.length, 1);
  assert.equal(view.kills[0].victim, 'Enemy One');
  assert.equal(view.kills[0].flags.includes('Wallbang'), true);
  assert.equal(view.segments.length, 1);
  assert.equal(view.segmentCount, 1);
  assert(view.tags.some(t => t.type === 'special' && t.key === 'wallbang'));
  assert(Number.isFinite(view.duration));
});

test('match helpers expose participants, per-player score and scoring summary', () => {
  const fx = fixture();
  assert.deepEqual(
    participantsOf(fx.core)
      .map(p => [p.steamid, p.team])
      .sort(),
    [
      [P1, 'T'],
      [P2, 'T'],
      [E1, 'CT'],
      [E2, 'CT']
    ].sort()
  );
  assert.deepEqual(matchScore(fx.core, P1), { mine: 1, enemy: 0 });
  assert.deepEqual(matchScore(fx.core, E1), { mine: 0, enemy: 1 });
  assert.equal(matchScore(fx.core, 'unknown'), null);
});
