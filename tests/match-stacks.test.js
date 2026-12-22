const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { MatchStacks, normalizeStack, effectiveStack } = require('../src/lib/matchStacks');

const P1 = '76561190000000001',
  P2 = '76561190000000002',
  P3 = '76561190000000003';
const participants = [
  { steamid: P1, name: 'One', team: 'T' },
  { steamid: P2, name: 'Two', team: 'T' },
  { steamid: P3, name: 'Three', team: 'CT' }
];

test('normalizeStack filters unknown players, duplicates and preserves selection order', () => {
  assert.deepEqual(normalizeStack([P2, P1, P2, 'unknown'], participants), [P2, P1]);
  assert.deepEqual(normalizeStack(null, participants), []);
});

test('effectiveStack uses a saved selection, then the single default player, then none', () => {
  assert.deepEqual(effectiveStack([P2, P1], participants, P3), { players: [P2, P1], source: 'saved' });
  assert.deepEqual(effectiveStack([], participants, P3), { players: [P3], source: 'default' });
  assert.deepEqual(effectiveStack([P3], participants, P3), { players: [P3], source: 'saved' });
  assert.deepEqual(effectiveStack([], participants, 'missing'), { players: [], source: 'none' });
  assert.deepEqual(effectiveStack(['unknown'], participants, 'missing'), { players: [], source: 'none' });
});

test('MatchStacks persists per-match selections and clears when empty', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-stacks-'));
  try {
    const stacks = new MatchStacks(dir);
    assert.deepEqual(stacks.set('demo-a', [P2, P1, 'unknown'], participants), [P2, P1]);
    assert.equal(fs.existsSync(path.join(dir, 'match-stacks.json')), true);
    const reopened = new MatchStacks(dir);
    assert.deepEqual(reopened.get('demo-a', participants), [P2, P1]);
    assert.deepEqual(reopened.get('demo-b', participants), []);
    reopened.set('demo-a', [], participants);
    assert.deepEqual(reopened.get('demo-a', participants), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
