const test = require('node:test');
const assert = require('node:assert/strict');
const { reviewDeaths, deathTagCounts } = require('../src/lib/deaths');

function fixture() {
  const core = {
    tickrate: 64,
    map: 'de_dust2',
    players: [
      { steamid: 'p1', name: 'Victim' },
      { steamid: 'p2', name: 'Killer' },
      { steamid: 'p3', name: 'Mate' },
      { steamid: 'p4', name: 'Helper' }
    ],
    rounds: [
      {
        num: 1,
        freezeEndTick: 0,
        endTick: 2000,
        winner: 'CT',
        roster: {
          p1: { name: 'Victim', team: 'T', alive: true },
          p3: { name: 'Mate', team: 'T', alive: true },
          p2: { name: 'Killer', team: 'CT', alive: true },
          p4: { name: 'Helper', team: 'CT', alive: true }
        }
      },
      {
        num: 2,
        freezeEndTick: 3000,
        endTick: 4000,
        winner: 'T',
        roster: {
          p1: { name: 'Victim', team: 'CT', alive: true },
          p3: { name: 'Mate', team: 'CT', alive: true },
          p2: { name: 'Killer', team: 'T', alive: true },
          p4: { name: 'Helper', team: 'T', alive: true }
        }
      }
    ],
    kills: [
      {
        round: 1,
        tick: 1000,
        attacker: 'p2',
        attackerTeam: 'CT',
        attackerName: 'Killer',
        victim: 'p1',
        victimTeam: 'T',
        weapon: 'ak47',
        headshot: false,
        wallbang: false,
        smoke: false
      },
      {
        round: 2,
        tick: 3500,
        attacker: 'p3',
        attackerTeam: 'CT',
        attackerName: 'Mate',
        victim: 'p2',
        victimTeam: 'T',
        weapon: 'm4a1',
        headshot: true,
        wallbang: false,
        smoke: false
      },
      {
        round: 2,
        tick: 4999,
        attacker: 'p4',
        attackerTeam: 'T',
        attackerName: 'Helper',
        victim: 'p3',
        victimTeam: 'CT',
        weapon: 'ak47',
        headshot: false,
        wallbang: false,
        smoke: false
      }
    ]
  };
  const events = {
    damage: [
      { round: 1, tick: 100, attacker: 'p2', attackerTeam: 'CT', victim: 'p1', victimTeam: 'T', dmg: 70, weapon: 'ak47' },
      { round: 1, tick: 900, attacker: 'p2', attackerTeam: 'CT', victim: 'p1', victimTeam: 'T', dmg: 10, weapon: 'ak47' },
      { round: 1, tick: 950, attacker: 'p4', attackerTeam: 'CT', victim: 'p1', victimTeam: 'T', dmg: 5, weapon: 'ak47' }
    ],
    blinds: [{ round: 1, tick: 800, duration: 4, attacker: 'p2', attackerTeam: 'CT', victim: 'p1' }],
    grenades: [],
    throws: []
  };
  const facts = {
    version: 2,
    places: ['Long A'],
    killPlaces: [
      [1, 0],
      [0, -1],
      [0, -1]
    ],
    killState: [
      {
        pos: {
          p1: [0, 0, 0],
          p2: [500, 0, 0],
          p3: [2000, 0, 0],
          p4: [600, 0, 0]
        },
        nades: ['Smoke Grenade']
      },
      { pos: { p2: [0, 0, 0], p3: [100, 0, 0], p1: [0, 500, 0], p4: [100, 100, 0] }, nades: [] },
      {
        pos: { p3: [0, 0, 0], p4: [100, 0, 0], p2: [0, 500, 0], p1: [0, 600, 0] },
        nades: []
      }
    ]
  };
  return { core, events, facts };
}

test('reviewDeaths tags a death with the same facts across every code path', () => {
  const { core, events, facts } = fixture();
  const review = reviewDeaths(core, events, facts, null, 'p1');
  assert.equal(review.rounds, 2);
  assert.equal(review.deaths.length, 1);
  const death = review.deaths[0];
  assert.equal(death.round, 1);
  assert.equal(death.side, 'T');
  assert.equal(death.killer, 'p2');
  assert.equal(death.killerName, 'Killer');
  assert.equal(death.weapon, 'AK-47');
  assert.equal(death.place, 'Long A');
  assert.equal(death.hp, 30);
  assert.equal(death.nearest, 2000);
  assert.equal(death.matesAlive, 1);
  assert.deepEqual(death.nades, ['smoke']);
  assert.equal(death.flashedBy, 'Killer');
  assert.equal(review.measured, false);
  for (const tag of ['opening', 'dry', 'nades', 'alone', 'lowhp', 'crossfire', 'flashed']) {
    assert.ok(death.tags.includes(tag), `expected tag ${tag} in ${death.tags.join(',')}`);
  }
  assert.equal(death.tags.includes('late'), false);

  const late = reviewDeaths(core, events, facts, null, 'p3');
  assert.equal(late.deaths.length, 1);
  assert.ok(late.deaths[0].tags.includes('late'), 'a death after endTick is tagged late');
  assert.equal(reviewDeaths(core, events, facts, null, 'nobody'), null);
});

test('deathTagCounts aggregates every player tags in one pass identical to reviewDeaths', () => {
  const { core, events, facts } = fixture();
  const counts = deathTagCounts(core, events, facts, null);
  for (const p of core.players) {
    const review = reviewDeaths(core, events, facts, null, p.steamid);
    const expected = {};
    let n = 0;
    for (const d of review?.deaths || []) {
      n++;
      for (const tag of d.tags) expected[tag] = (expected[tag] || 0) + 1;
    }
    const got = counts.get(p.steamid) || { count: 0, tags: {} };
    assert.equal(got.count, n, `${p.steamid} death count`);
    assert.deepEqual(got.tags, expected, `${p.steamid} tag counts`);
  }
  // Players with no deaths are absent from the map rather than present with empty rows.
  assert.equal(counts.has('p4') && counts.get('p4').count > 0, false);
  const onlyP1 = deathTagCounts(core, events, facts, null, ['p1']);
  assert.deepEqual([...onlyP1.keys()], ['p1']);
  assert.equal(onlyP1.get('p1').tags.crossfire, 1);
});
