const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const audit = require('../scripts/audit-parser-contract');

const root = path.join(__dirname, '..');
const fixturePath = path.join(root, 'tests', 'fixtures', 'parser-contract', 'demoparser-contract.json');
const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));

test('parser contract fixture is pinned to the vendored parser commit and contains no demo secrets', () => {
  const pinned = fs.readFileSync(path.join(root, 'vendor', 'demoparser2', 'BASE_COMMIT'), 'utf8').trim();
  assert.equal(fixture.schema, 'demolab.parser-contract');
  assert.equal(fixture.schemaVersion, 1);
  assert.equal(fixture.parser.pinnedCommit, pinned);
  assert.equal(fixture.parser.npmPackage, '@laihoe/demoparser2@0.42.0');
  assert.ok(fixture.parser.sourceReferences.length >= 5);
  const raw = fs.readFileSync(fixturePath, 'utf8');
  assert.doesNotMatch(raw, /7656119\d{10}/, 'no SteamID64 values');
  assert.doesNotMatch(raw, /\/home\/|\/tmp\//, 'no local paths');
  assert.doesNotMatch(raw, /\.dem\b/i, 'no demo filenames');
  assert.equal(fixture.localCorpus.demos, 12);
  assert.deepEqual(fixture.localCorpus.maps, ['de_ancient', 'de_anubis', 'de_cache', 'de_dust2', 'de_inferno', 'de_mirage', 'de_nuke']);
  assert.equal(fixture.localCorpus.tickPropRows, 360);
});

test('parser contract covers all requested events, consumed fields and tick properties with a diagnosis', () => {
  const eventByName = new Map(fixture.events.map(event => [event.name, event]));
  const propByName = new Map(fixture.tickProperties.map(prop => [prop.name, prop]));
  const statuses = new Set(Object.keys(fixture.statusLegend));
  for (const event of fixture.events) {
    assert.ok(event.consumers.length > 0, event.name);
    assert.ok(event.source, event.name);
    assert.ok(statuses.has(event.status), `${event.name}: ${event.status}`);
    assert.ok(Array.isArray(event.fields) && event.fields.length > 0, event.name);
    for (const field of event.fields) {
      assert.ok(field.status, `${event.name}.${field.name}`);
      assert.ok(typeof field.localNonnull === 'number' && typeof field.localRows === 'number');
    }
  }
  for (const name of [
    'player_death',
    'player_hurt',
    'weapon_fire',
    'fire_bullets',
    'bullet_damage',
    'player_blind',
    'round_start',
    'round_freeze_end',
    'round_end',
    'begin_new_match',
    'bomb_planted',
    'bomb_defused',
    'bomb_exploded',
    'bomb_begindefuse',
    'bomb_abortdefuse',
    'bomb_beginplant',
    'bomb_dropped',
    'bomb_pickup',
    'player_footstep',
    'player_jump',
    'weapon_reload',
    'server_cvar',
    'smokegrenade_detonate',
    'flashbang_detonate',
    'hegrenade_detonate',
    'inferno_startburn',
    'decoy_started',
    'smokegrenade_expired',
    'inferno_expire'
  ])
    assert.ok(eventByName.has(name), `fixture event ${name}`);
  for (const name of [
    'X',
    'Y',
    'Z',
    'velocity_X',
    'velocity_Y',
    'pitch',
    'yaw',
    'is_alive',
    'team_num',
    'duck_amount',
    'user_id',
    'active_weapon_name',
    'approximate_spotted_by',
    'game_time',
    'last_place_name',
    'inventory',
    'rank',
    'crosshair_code',
    'FIRE',
    'JUMP',
    'is_walking'
  ])
    assert.ok(propByName.has(name), `fixture tick property ${name}`);
  assert.equal(fixture.tickProperties.length, 44);
  assert.deepEqual(fixture.playerInfo.fields, ['name', 'steamid', 'team_number']);

  // Absent-local events stay explicitly marked; present events carry real local rows.
  for (const name of ['player_blind', 'bullet_damage', 'bomb_beginplant', 'bomb_begindefuse', 'bomb_abortdefuse', 'player_footstep', 'player_jump', 'weapon_reload']) {
    const event = eventByName.get(name);
    assert.equal(event.status, 'absent-local-source-confirmed', name);
    assert.deepEqual(event.local, { demos: 0, rows: 0 }, name);
    for (const field of event.fields) assert.match(field.status, /absent-local/, `${name}.${field.name}`);
  }
  assert.equal(eventByName.get('player_death').local.demos, 12);
  assert.equal(eventByName.get('player_death').local.rows, 1661);
  assert.equal(eventByName.get('fire_bullets').local.rows, 30736);
  const fireNull = eventByName.get('fire_bullets').fields.filter(f => f.status === 'always-null-local').map(f => f.name);
  assert.deepEqual(fireNull, ['player_inair', 'player_scoped']);
  assert.equal(propByName.get('game_time').status, 'confirmed');
  assert.equal(propByName.get('approximate_spotted_by').local.types.includes('array'), true);
  const discrepancyIds = new Set(fixture.discrepancies.map(d => d.id));
  for (const id of [
    'parse-ticks-unknown-prop-silent',
    'gotv-events-absent-local',
    'legacy-bullet-damage',
    'fire-bullets-null-fields',
    'list-game-events-custom-gaps',
    'game-time-semantics',
    'bomb-event-merge-duplicates'
  ])
    assert.ok(discrepancyIds.has(id), id);
});

test('static parser contract audit validates the fixture and skips absent upstream source cleanly', t => {
  const report = audit.auditParserContract({ fixturePath, upstream: path.join(root, '__missing_upstream__') });
  assert.equal(report.ok, true, JSON.stringify(report.errors));
  assert.equal(report.static.pin, true);
  assert.equal(report.static.upstream, false);
  assert.ok(report.warnings.some(w => w.code === 'upstream_missing'));
  assert.equal(report.fixtureCounts.events, 29);
  assert.equal(report.fixtureCounts.tickProperties, 44);
});

test('static parser contract audit checks upstream source/test names when a clone is available', t => {
  const upstream = path.join(root, 'upstream', 'demoparser');
  if (!fs.existsSync(upstream)) {
    t.skip('gitignored upstream/demoparser clone not present');
    return;
  }
  const report = audit.auditParserContract({ fixturePath, upstream });
  assert.equal(report.ok, true, JSON.stringify(report.errors));
  assert.equal(report.static.upstream, true);
  assert.equal(report.static.propertiesFound, 44);
  assert.ok(report.static.customEventFieldsFound > 0);
  assert.ok(report.static.e2eEventsFound >= 5);
});

test('local probe validates fixture classifications with a fake demo parser', () => {
  const fake = {
    parseEvents(_file, names) {
      const out = [];
      if (names.includes('round_start')) out.push({ event_name: 'round_start', tick: 100, round: 1 });
      if (names.includes('round_end')) out.push({ event_name: 'round_end', tick: 1000, winner: 'CT', reason: 'ct_killed', round: 1 });
      if (names.includes('player_death')) {
        out.push({
          event_name: 'player_death',
          tick: 400,
          attacker_steamid: '1',
          attacker_name: 'A',
          attacker_team_num: 3,
          user_steamid: '2',
          user_name: 'B',
          user_team_num: 2,
          assister_steamid: null,
          assister_name: null,
          assister_team_num: null,
          assistedflash: false,
          weapon: 'ak47',
          headshot: true,
          noscope: false,
          penetrated: 0,
          thrusmoke: false,
          attackerblind: false,
          attackerinair: false,
          distance: 10,
          attacker_X: 1,
          attacker_Y: 2,
          attacker_Z: 3,
          user_X: 4,
          user_Y: 5,
          user_Z: 6
        });
      }
      if (names.includes('player_hurt')) {
        out.push({
          event_name: 'player_hurt',
          tick: 390,
          user_steamid: '2',
          attacker_steamid: '1',
          attacker_team_num: 3,
          user_team_num: 2,
          dmg_health: 100,
          dmg_armor: 0,
          weapon: 'ak47',
          hitgroup: 'head',
          health: 0,
          attacker_X: 1,
          attacker_Y: 2,
          attacker_Z: 3,
          user_X: 4,
          user_Y: 5,
          user_Z: 6
        });
      }
      if (names.includes('weapon_fire')) {
        out.push({
          event_name: 'weapon_fire',
          tick: 380,
          user_steamid: '1',
          weapon: 'weapon_ak47',
          user_X: 1,
          user_Y: 2,
          user_Z: 3,
          user_pitch: 0,
          user_yaw: 90
        });
      }
      return out;
    },
    parseTicks(_file, props) {
      if (props.includes('definitely_not_a_prop')) return [{ name: 'A', steamid: '1', tick: 1000 }];
      const row = { tick: 1000, steamid: '1', name: 'A' };
      for (const prop of props) {
        if (prop === 'approximate_spotted_by') row[prop] = [];
        else if (['is_alive', 'is_scoped', 'is_airborne', 'has_helmet', 'has_defuser', 'is_walking', 'FIRE', 'RIGHTCLICK', 'FORWARD', 'BACK', 'LEFT', 'RIGHT', 'JUMP'].includes(prop)) row[prop] = false;
        else if (prop === 'inventory') row[prop] = [];
        else if (['last_place_name', 'active_weapon_name', 'crosshair_code'].includes(prop)) row[prop] = prop === 'active_weapon_name' ? null : 'x';
        else if (prop === 'game_time') row[prop] = 1000 / 64;
        else row[prop] = 0;
      }
      return [row];
    },
    parsePlayerInfo() {
      return [{ name: 'A', steamid: '1', team_number: 3 }];
    }
  };
  const report = audit.auditParserContract({ fixturePath, upstream: path.join(root, '__missing_upstream__'), files: ['fake.dem'], parser: fake });
  // The fake parser only returns a few events; present-event classes lacking rows are expected errors.
  assert.equal(report.local.demos, 1);
  assert.ok(report.errors.some(e => e.code === 'fixture_event_missing_locally'));
  assert.equal(report.local.unknownPropColumns.length, 3);
});

test('audit CLI prints help and writes JSON', () => {
  const script = path.join(root, 'scripts', 'audit-parser-contract.js');
  const { spawnSync } = require('node:child_process');
  const help = spawnSync(process.execPath, [script, '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Usage:/);
  const cli = spawnSync(process.execPath, [script, '--upstream', path.join(root, '__missing_upstream__'), '--json'], { encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr);
  const parsed = JSON.parse(cli.stdout);
  assert.equal(parsed.audit, 'parser-contract');
  assert.equal(parsed.ok, true);
  const bad = spawnSync(process.execPath, [script, '--nope'], { encoding: 'utf8' });
  assert.equal(bad.status, 2);
});
