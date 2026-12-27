const test = require('node:test');
const assert = require('node:assert/strict');
const { buildWeapons } = require('../src/lib/weapons');

test('buildWeapons aggregates shots, hits, kills, base-weapon mapping and halves', () => {
  const core = {
    tickrate: 64,
    map: 'de_dust2',
    players: [
      { steamid: 'p1', name: 'Alpha' },
      { steamid: 'p2', name: 'Bravo' },
      { steamid: 'p3', name: 'Charlie' }
    ],
    rounds: [
      {
        num: 1,
        roster: {
          p1: { name: 'Alpha', team: 'T' },
          p2: { name: 'Bravo', team: 'CT' },
          p3: { name: 'Charlie', team: 'T' }
        }
      },
      {
        num: 2,
        roster: {
          p1: { name: 'Alpha', team: 'CT' },
          p2: { name: 'Bravo', team: 'T' },
          p3: { name: 'Charlie', team: 'CT' }
        }
      }
    ],
    kills: [
      {
        round: 1,
        tick: 300,
        attacker: 'p1',
        attackerTeam: 'T',
        victim: 'p2',
        victimTeam: 'CT',
        weapon: 'ak47',
        headshot: true,
        wallbang: true,
        smoke: false,
        noscope: true,
        blind: false,
        inAir: true,
        attackerPos: [0, 0, 0],
        victimPos: [100, 0, 0]
      },
      {
        round: 1,
        tick: 350,
        attacker: 'p1',
        attackerTeam: 'T',
        victim: 'p3',
        victimTeam: 'T',
        weapon: 'ak47',
        headshot: true,
        attackerPos: [0, 0, 0],
        victimPos: [10, 0, 0]
      }
    ]
  };
  const events = {
    shots: [
      [100, 1, 'p1', 0, 0, 0, 'm4a1_silencer'],
      [100, 1, 'p1', 0, 0, 0, 'm4a1_silencer'],
      [200, 1, 'p1', 0, 0, 0, 'ak47'],
      [400, 2, 'p2', 0, 0, 0, 'glock']
    ],
    damage: [
      {
        round: 1,
        tick: 100,
        attacker: 'p1',
        attackerTeam: 'T',
        victim: 'p2',
        victimTeam: 'CT',
        weapon: 'm4a1',
        dmg: 28,
        hitgroup: 'chest',
        attackerPos: [0, 0, 0],
        victimPos: [100, 0, 0]
      },
      {
        round: 1,
        tick: 100,
        attacker: 'p1',
        attackerTeam: 'T',
        victim: 'p2',
        victimTeam: 'CT',
        weapon: 'm4a1',
        dmg: 20,
        hitgroup: 'head',
        attackerPos: [0, 0, 0],
        victimPos: [100, 0, 0]
      },
      {
        round: 1,
        tick: 300,
        attacker: 'p1',
        attackerTeam: 'T',
        victim: 'p2',
        victimTeam: 'CT',
        weapon: 'hegrenade',
        dmg: 50
      },
      {
        round: 1,
        tick: 320,
        attacker: 'p1',
        attackerTeam: 'T',
        victim: 'p3',
        victimTeam: 'T',
        weapon: 'hegrenade',
        dmg: 12
      }
    ]
  };
  const out = buildWeapons(core, events);
  assert.deepEqual(out.rounds, [
    { num: 1, half: 0 },
    { num: 2, half: 1 }
  ]);
  assert.deepEqual(
    out.players.map(p => [p.steamid, p.name, p.team]),
    [
      ['p1', 'Alpha', 'A'],
      ['p2', 'Bravo', 'B'],
      ['p3', 'Charlie', 'A']
    ]
  );
  assert.deepEqual(out.hits, [
    [1, 'p1', 'T', 'm4a1_silencer', 'chest', 28, 2.5, 1],
    [1, 'p1', 'T', 'm4a1_silencer', 'head', 20, 2.5, 0],
    [1, 'p1', 'T', 'hegrenade', 'generic', 50, null, 1]
  ]);
  assert.deepEqual(out.kills, [[1, 'p1', 'T', 'ak47', 43, 2.5]]);
  assert.deepEqual(out.shots, [
    [1, 'p1', 'T', 'm4a1_silencer', 2],
    [1, 'p1', 'T', 'ak47', 1],
    [2, 'p2', 'T', 'glock', 1]
  ]);
});
