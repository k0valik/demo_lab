const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createParserAdapter, normalizeHeader, parserBuild } = require('../src/lib/parserAdapter');

test('normalizes parser header fields and keeps parser identity', () => {
  assert.deepEqual(
    normalizeHeader({
      map_name: 'de_overpass',
      server_name: 'Valve Server',
      patch_version: 14202,
      game_directory: '/opt/srcds/cs2/csgo_v2000954/csgo',
      demo_version_name: 'valve_demo_2'
    }),
    {
      map: 'de_overpass',
      server: 'Valve Server',
      patchVersion: '14202',
      gameDirectory: '/opt/srcds/cs2/csgo_v2000954/csgo',
      demoVersion: 'valve_demo_2'
    }
  );
  assert.deepEqual(normalizeHeader({}), {
    map: null,
    server: null,
    patchVersion: null,
    gameDirectory: null,
    demoVersion: null
  });
});

test('adapter forwards core parser calls and returns normalized headers', () => {
  const calls = [];
  const fake = {
    source: 'test',
    parseHeader(file) {
      calls.push(['header', file]);
      return { map_name: 'de_mirage', patch_version: 1 };
    },
    parseEvents(...args) {
      calls.push(['events', ...args]);
      return [{ event_name: 'round_start' }];
    },
    parseTicks(...args) {
      calls.push(['ticks', ...args]);
      return [{ tick: 1 }];
    },
    parsePlayerInfo(...args) {
      calls.push(['players', ...args]);
      return [{ steamid: '1', name: 'p' }];
    }
  };
  const adapter = createParserAdapter(fake, { build: 'abc123' });
  assert.deepEqual(adapter.info(), { source: 'test', build: 'abc123' });
  assert.deepEqual(adapter.parseHeader('x.dem'), {
    map: 'de_mirage',
    server: null,
    patchVersion: '1',
    gameDirectory: null,
    demoVersion: null
  });
  assert.deepEqual(adapter.parseEvents('x.dem', ['player_death'], ['X'], ['is_warmup_period']), [{ event_name: 'round_start' }]);
  assert.deepEqual(adapter.parseTicks('x.dem', ['X'], [1], null, true), [{ tick: 1 }]);
  assert.deepEqual(adapter.parsePlayerInfo('x.dem'), [{ steamid: '1', name: 'p' }]);
  assert.equal(calls.length, 4);
});

test('parser build matches the pinned BASE_COMMIT', () => {
  const expected = fs.readFileSync(path.join(__dirname, '..', 'vendor', 'demoparser2', 'BASE_COMMIT'), 'utf8').trim();
  assert.equal(parserBuild(), expected);
});
