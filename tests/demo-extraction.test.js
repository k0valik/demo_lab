const test = require('node:test');
const assert = require('node:assert/strict');

const P1 = '76561190000000001';
const V1 = '76561190000000002';

function runExtract(fireBullets, rowsOverride = null) {
  const adapterPath = require.resolve('../src/lib/parserAdapter');
  const demoPath = require.resolve('../src/lib/demo');
  const previousAdapter = require.cache[adapterPath];
  delete require.cache[demoPath];
  let wantedEvents = null;
  const events = [
    { event_name: 'begin_new_match', tick: 0 },
    { event_name: 'round_start', tick: 100 },
    { event_name: 'round_freeze_end', tick: 200 },
    { event_name: 'round_end', tick: 1000, winner: 'CT', reason: 'ct_killed' },
    {
      event_name: 'player_death',
      tick: 400,
      attacker_steamid: P1,
      attacker_name: 'POV',
      attacker_team_num: 3,
      user_steamid: V1,
      user_name: 'Victim',
      user_team_num: 2,
      weapon: 'ak47',
      headshot: true
    },
    { event_name: 'player_hurt', tick: 390, attacker_steamid: P1, user_steamid: V1, dmg_health: 100, hitgroup: 'head' },
    { event_name: 'weapon_fire', tick: 380, user_steamid: P1, weapon: 'weapon_ak47', user_X: 10, user_Y: 20, user_Z: 30 },
    ...fireBullets
  ];
  const rows = rowsOverride || [
    { tick: 200, steamid: P1, name: 'POV', team_num: 3, is_alive: true, user_id: 0 },
    { tick: 200, steamid: V1, name: 'Victim', team_num: 2, is_alive: true, user_id: 6 }
  ];
  require.cache[adapterPath] = {
    id: adapterPath,
    filename: adapterPath,
    loaded: true,
    exports: {
      parseHeader: () => ({ map: 'de_mirage', server: 'test', patchVersion: '14202', gameDirectory: '/csgo', demoVersion: 'valve_demo_2' }),
      parseEvents: (_file, names) => {
        wantedEvents = names;
        return events;
      },
      parseTicks: () => rows,
      parsePlayerInfo: () => [
        { steamid: P1, name: 'POV', team_number: 3 },
        { steamid: V1, name: 'Victim', team_number: 2 }
      ]
    }
  };
  try {
    const { extractDemo, DATA_VERSION } = require('../src/lib/demo');
    const result = extractDemo('fake.dem');
    return { ...result, DATA_VERSION, wantedEvents };
  } finally {
    delete require.cache[demoPath];
    if (previousAdapter) require.cache[adapterPath] = previousAdapter;
    else delete require.cache[adapterPath];
  }
}

test('extractDemo requests and keeps CS2 fire_bullets facts alongside legacy bullet_damage', () => {
  const result = runExtract([
    {
      event_name: 'fire_bullets',
      tick: 380,
      user_steamid: P1,
      weapon_id: 14155934,
      item_def_index: 4,
      mode: 0,
      attack_type: 0,
      num_bullets_remaining: 20,
      angles_x: 3.865,
      angles_y: 92.126,
      angles_z: 0,
      origin_x: -422.71,
      origin_y: -251.69,
      origin_z: 64.47,
      inaccuracy: 0.0056,
      spread: 0.002,
      recoil_index: 2,
      player_inair: false,
      player_scoped: true
    },
    // Outside any round (before round_start 100): ignored.
    { event_name: 'fire_bullets', tick: 50, user_steamid: P1, angles_x: 1, angles_y: 1, angles_z: 1 },
    // Missing attacker: ignored.
    { event_name: 'fire_bullets', tick: 390, user_steamid: null, angles_x: 1, angles_y: 1, angles_z: 1 },
    {
      event_name: 'bullet_damage',
      tick: 390,
      attacker_steamid: P1,
      victim_steamid: V1,
      distance: 12.345,
      shoot_ang_x: 1,
      shoot_ang_y: 2,
      shoot_ang_z: 3,
      num_penetrations: 2,
      no_scope: true,
      in_air: false
    }
  ]);

  assert.equal(result.DATA_VERSION, 5);
  assert.equal(result.core.version, 5);
  assert.equal(result.wantedEvents.includes('fire_bullets'), true);
  assert.equal(result.wantedEvents.includes('bullet_damage'), true);
  assert.equal(result.wantedEvents.includes('player_blind'), true);
  assert.equal(result.health.level, 'ok');
  assert.deepEqual(result.health.issues, []);

  assert.equal(result.events.fireBullets.length, 1);
  assert.deepEqual(result.events.fireBullets[0], {
    tick: 380,
    round: 1,
    attacker: P1,
    weaponId: 14155934,
    itemDefIndex: 4,
    mode: 0,
    attackType: 0,
    numBulletsRemaining: 20,
    shootAng: [3.87, 92.13, 0],
    origin: [-423, -252, 64],
    inaccuracy: 0.01,
    spread: 0,
    recoil: 2,
    inAir: false,
    scoped: true
  });
  // Legacy event still maps when a demo actually carries it; no fields are shared/invented.
  assert.equal(result.events.bulletDamage.length, 1);
  assert.equal(result.events.bulletDamage[0].penetrations, 2);
  assert.equal(result.events.bulletDamage[0].distance, 12.35);
  assert.equal(result.events.blinds.length, 0);
});

test('parseHealth warns when raw fire_bullets events exist but extraction drops them all', () => {
  const result = runExtract([
    { event_name: 'fire_bullets', tick: 390, user_steamid: null, angles_x: 1, angles_y: 1, angles_z: 1 }
  ]);
  assert.equal(result.events.fireBullets.length, 0);
  assert.equal(result.health.level, 'warn');
  assert(result.health.issues.some(issue => issue.code === 'no_fire_bullets'));
});

test('parseHealth reports a roster tick property dropped by the parser', () => {
  const result = runExtract([], [
    { tick: 200, steamid: P1, name: 'POV', team_num: 3, is_alive: true },
    { tick: 200, steamid: V1, name: 'Victim', team_num: 2, is_alive: true }
  ]);
  assert.equal(result.health.level, 'warn');
  assert.deepEqual(result.health.issues.find(issue => issue.code === 'missing_tick_props'), {
    code: 'missing_tick_props',
    fields: ['user_id']
  });
  assert.equal(result.core.rounds[0].roster[P1].userId, null);
});
