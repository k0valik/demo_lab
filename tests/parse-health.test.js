const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { checkParseHealth, buildParserHealthState } = require('../src/lib/parseHealth');
const { DemoStore } = require('../src/lib/store');

function healthy() {
  return {
    header: {
      map: 'de_test',
      server: 'Test Server',
      patchVersion: '14202',
      gameDirectory: '/opt/srcds/cs2/csgo_v2000954/csgo',
      demoVersion: 'valve_demo_2'
    },
    rawEvents: [
      { event_name: 'round_start', tick: 100 },
      { event_name: 'round_freeze_end', tick: 200 },
      { event_name: 'round_end', tick: 900, winner: 'CT' },
      { event_name: 'player_death', tick: 500, user_steamid: '2', attacker_steamid: '1', weapon: 'ak47' },
      { event_name: 'player_hurt', tick: 450, user_steamid: '2', dmg_health: 100 },
      { event_name: 'weapon_fire', tick: 440, user_steamid: '1', weapon: 'weapon_ak47' },
      { event_name: 'fire_bullets', tick: 440, user_steamid: '1', weapon_id: 1 }
    ],
    core: {
      players: [{ steamid: '1', name: 'A' }],
      rounds: [
        {
          num: 1,
          startTick: 100,
          freezeEndTick: 200,
          endTick: 900,
          nextStartTick: null,
          winner: 'CT',
          roster: { 1: { team: 'T', alive: true, name: 'A' } }
        }
      ],
      kills: [{ tick: 500, round: 1, attacker: '1', victim: '2', weapon: 'ak47' }]
    },
    events: {
      damage: [{}],
      shots: [[]],
      throws: [],
      blinds: [],
      grenades: [],
      bomb: [],
      bulletDamage: [],
      fireBullets: [{}]
    }
  };
}

test('healthy demo passes the parser health check with its version fingerprint', () => {
  const { header, rawEvents, core, events } = healthy();
  const result = checkParseHealth({ header, rawEvents, core, events });
  assert.equal(result.level, 'ok');
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.header, {
    map: 'de_test',
    patchVersion: '14202',
    gameDirectory: '/opt/srcds/cs2/csgo_v2000954/csgo',
    demoVersion: 'valve_demo_2'
  });
});

test('flags missing core facts and extracted event arrays', () => {
  const { header } = healthy();
  const result = checkParseHealth({ header, rawEvents: [], core: {}, events: {} });
  const codes = result.issues.map(issue => issue.code);
  assert.equal(result.level, 'warn');
  assert(codes.includes('no_players'));
  assert(codes.includes('no_rounds'));
  assert(codes.includes('missing_event_shape'));
  assert.deepEqual(result.issues.find(issue => issue.code === 'missing_event_shape').fields, [
    'damage',
    'shots',
    'throws',
    'blinds',
    'grenades',
    'bomb',
    'fireBullets'
  ]);
});

test('flags missing events and silently renamed event fields', () => {
  const fixture = healthy();
  const rawEvents = fixture.rawEvents
    .filter(event => event.event_name !== 'player_hurt' && event.event_name !== 'weapon_fire')
    .map(event => (event.event_name === 'player_death' ? { ...event, user_steamid: null, weapon: '' } : event));
  const core = {
    ...fixture.core,
    kills: [{ ...fixture.core.kills[0], attacker: null, victim: null, weapon: null }]
  };
  const result = checkParseHealth({ header: fixture.header, rawEvents, core, events: fixture.events });
  const codes = result.issues.map(issue => issue.code);
  assert(codes.includes('missing_events'));
  assert.deepEqual(result.issues.find(issue => issue.code === 'missing_events').events, ['player_hurt', 'weapon_fire']);
  assert.deepEqual(
    result.issues.find(issue => issue.code === 'missing_event_fields'),
    {
      code: 'missing_event_fields',
      event: 'player_death',
      fields: ['user_steamid', 'weapon']
    }
  );
  assert.deepEqual(
    result.issues.find(issue => issue.code === 'missing_kill_fields'),
    {
      code: 'missing_kill_fields',
      fields: ['attacker', 'victim', 'weapon']
    }
  );
});

test('flags extracted damage, shots and fire_bullets when raw combat events exist', () => {
  const fixture = healthy();
  const events = { ...fixture.events, damage: [], shots: [], fireBullets: [] };
  const result = checkParseHealth({ header: fixture.header, rawEvents: fixture.rawEvents, core: fixture.core, events });
  const codes = result.issues.map(issue => issue.code);
  assert(codes.includes('no_damage'));
  assert(codes.includes('no_shots'));
  assert(codes.includes('no_fire_bullets'));
});

test('expected CS2 GOTV event gaps (player_blind, bullet_damage) are not health issues', () => {
  const fixture = healthy();
  const rawEvents = fixture.rawEvents.filter(event => event.event_name !== 'player_blind' && event.event_name !== 'bullet_damage');
  const events = { ...fixture.events, blinds: [], bulletDamage: [] };
  const result = checkParseHealth({ header: fixture.header, rawEvents, core: fixture.core, events });
  assert.equal(result.level, 'ok');
  assert.deepEqual(result.issues, []);
});

test('builds a deduplicated main-process health state from failures and warnings', () => {
  const demos = [
    { id: 'a', path: '/newest/a.dem', name: 'a.dem', customName: 'Friendly' },
    { id: 'a', path: '/copy/a.dem', name: 'a.dem', customName: 'Friendly' },
    { id: 'b', path: '/b.dem', name: 'b.dem', customName: null },
    { id: 'c', path: '/c.dem', name: 'c.dem', customName: null }
  ];
  const failures = { b: { map: 'de_mirage', error: 'boom', patchVersion: '14203', gameDirectory: '/csgo' } };
  const health = {
    a: {
      level: 'warn',
      issues: [{ code: 'no_rounds' }],
      header: { map: 'de_test', patchVersion: '14202', gameDirectory: '/csgo' }
    },
    c: { level: 'ok', issues: [], header: { map: 'de_dust2' } }
  };
  const state = buildParserHealthState({
    demos,
    getFailure: id => failures[id] || null,
    getHealth: id => health[id] || null,
    parser: { source: 'vendored', build: 'abc' }
  });
  assert.deepEqual(state.parser, { source: 'vendored', build: 'abc' });
  assert.deepEqual(
    state.items.map(item => item.key),
    ['warning:a', 'failure:b']
  );
  assert.equal(state.items[0].path, '/newest/a.dem');
  assert.equal(state.items[0].patchVersion, '14202');
  assert.equal(state.items[1].error, 'boom');
  assert.equal(state.items[1].patchVersion, '14203');
});

test('DemoStore persists health warnings per parser build and clears them on rewrite', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-store-'));
  try {
    const store = new DemoStore(dir, 3, 'build-a');
    const core = { version: 3, map: 'de_test', players: [], rounds: [], kills: [] };
    const events = { version: 3, damage: [], shots: [], throws: [], blinds: [], grenades: [], bomb: [], bulletDamage: [], fireBullets: [] };
    store.write('demo-1', {
      core,
      events,
      health: { level: 'warn', issues: [{ code: 'no_rounds' }], header: { map: 'de_test', patchVersion: '14202' } }
    });
    store.flush();
    const saved = store.health('demo-1');
    assert.equal(saved.version, 3);
    assert.equal(saved.parser, 'build-a');
    assert.equal(saved.level, 'warn');
    assert.equal(saved.issues[0].code, 'no_rounds');
    assert.equal(saved.header.patchVersion, '14202');

    const nextBuild = new DemoStore(dir, 3, 'build-b');
    assert.equal(nextBuild.health('demo-1'), null);

    store.write('demo-1', { core, events, health: { level: 'ok', issues: [], header: { map: 'de_test' } } });
    assert.equal(store.health('demo-1').level, 'ok');
    store.forget('demo-1');
    assert.equal(store.health('demo-1'), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('flags roster tick properties missing from parseTicks rows', () => {
  const fixture = healthy();
  const result = checkParseHealth({
    header: fixture.header,
    rawEvents: fixture.rawEvents,
    core: fixture.core,
    events: fixture.events,
    tickProbe: { props: ['team_num', 'is_alive', 'user_id'], observed: ['name', 'steamid', 'tick', 'team_num', 'is_alive'], rows: 10 }
  });
  assert.equal(result.level, 'warn');
  assert.deepEqual(result.issues, [{ code: 'missing_tick_props', fields: ['user_id'] }]);
  const noRows = checkParseHealth({
    header: fixture.header,
    rawEvents: fixture.rawEvents,
    core: fixture.core,
    events: fixture.events,
    tickProbe: { props: ['user_id'], observed: [], rows: 0 }
  });
  assert.equal(noRows.level, 'ok');
  const complete = checkParseHealth({
    header: fixture.header,
    rawEvents: fixture.rawEvents,
    core: fixture.core,
    events: fixture.events,
    tickProbe: { props: ['team_num', 'is_alive', 'user_id'], observed: ['tick', 'steamid', 'name', 'team_num', 'is_alive', 'user_id'], rows: 10 }
  });
  assert.equal(complete.level, 'ok');
});
