const test = require('node:test');
const assert = require('node:assert/strict');
const PlayerRank = require('../src/renderer/player-rank');

const p = (steamid, name, withN, againstN, matches, last = 0) => ({
  steamid,
  name,
  with: withN,
  against: againstN,
  matches,
  last
});

test('player ordering puts shared matches first, then teammates, total matches, recency and name', () => {
  const rows = [
    p('a', 'One shared', 1, 0, 1, 10),
    p('b', 'Two against', 0, 2, 8, 50),
    p('c', 'Two with', 2, 0, 2, 5),
    p('d', 'Two against again', 0, 2, 9, 20),
    p('e', 'Two with newer', 2, 0, 3, 8),
    p('f', 'Zero', 0, 0, 10, 99),
    p('g', 'Alpha tie', 1, 1, 5, 30)
  ];
  const ordered = [...rows].sort(PlayerRank.compare).map(x => x.name);
  assert.deepEqual(ordered, ['Two with newer', 'Two with', 'Alpha tie', 'Two against again', 'Two against', 'One shared', 'Zero']);
});

test('default lists hide players under two shared matches when multiple demos exist', () => {
  assert.equal(PlayerRank.isRegular(p('a', 'One', 1, 0, 1), { demos: 2 }), false);
  assert.equal(PlayerRank.isRegular(p('a', 'One', 1, 1, 1), { demos: 2 }), true);
  assert.equal(PlayerRank.isRegular(p('a', 'Current', 0, 0, 3), { demos: 2, current: 'a' }), true);
});

test('a single parsed demo keeps every player visible', () => {
  assert.equal(PlayerRank.isRegular(p('a', 'Old friend', 1, 0, 1), { demos: 1 }), true);
  assert.equal(PlayerRank.isRegular(p('b', 'No shared round', 0, 0, 1), { demos: 1 }), true);
  assert.equal(PlayerRank.minShared(0), 0);
});
