const test = require('node:test');
const assert = require('node:assert/strict');
const { buildReplayPayload } = require('../src/lib/replayData');

function fixture(eventsBomb, extraBomb) {
  const track = {
    header: { version: 2, step: 8, rec: 10, firstTick: 0, samples: 1, players: ['1'], weapons: [], extra: { bomb: extraBomb } },
    data: Buffer.alloc(10)
  };
  return buildReplayPayload({
    core: { map: 'de_dust2', tickrate: 64, players: [{ steamid: '1', name: 'p' }], rounds: [], kills: [] },
    events: { damage: [], blinds: [], grenades: [], bomb: eventsBomb },
    track
  });
}

test('replay payload merges demo and track bomb facts once per tick/type/player', () => {
  const data = fixture(
    [
      { tick: 200, type: 'dropped', player: '1', pos: [1, 2, 3] },
      { tick: 300, type: 'pickup', player: '1', pos: [4, 5, 6] },
      { tick: 400, type: 'planted', player: '1', pos: [7, 8, 9] }
    ],
    [
      { tick: 200, type: 'dropped', player: '1', pos: [1, 2, 3] },
      { tick: 300, type: 'pickup', player: '1', pos: [4, 5, 6] },
      { tick: 350, type: 'begindefuse', player: '1', pos: [7, 8, 9], kit: true }
    ]
  );
  assert.deepEqual(
    data.bomb.map(b => `${b.tick}:${b.type}:${b.player}`),
    ['200:dropped:1', '300:pickup:1', '350:begindefuse:1', '400:planted:1']
  );
  assert.equal(data.bomb.find(b => b.type === 'begindefuse').kit, true);
});

test('replay payload tolerates missing bomb lists', () => {
  const data = fixture(undefined, undefined);
  assert.deepEqual(data.bomb, []);
});
