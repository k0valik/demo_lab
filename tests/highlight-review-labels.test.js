const test = require('node:test');
const assert = require('node:assert/strict');
const { parseLabels, buildLabelResult } = require('../scripts/highlight-review-labels');

const entries = [
  {
    number: 1,
    candidateId: 'c1',
    score: 90,
    primary: 'clutch',
    summary: 'one',
    demo: { map: 'de_a' },
    round: { num: 1 },
    player: { person: 'P1' }
  },
  {
    number: 2,
    candidateId: 'c2',
    score: 80,
    primary: 'kill',
    summary: 'two',
    demo: { map: 'de_a' },
    round: { num: 2 },
    player: { person: 'P1' }
  },
  {
    number: 3,
    candidateId: 'c3',
    score: 70,
    primary: 'sequence',
    summary: 'three',
    demo: { map: 'de_b' },
    round: { num: 3 },
    player: { person: 'P2' }
  }
];

test('parses category-first, category-last and ranges', () => {
  const { labelsByNumber, errors } = parseLabels(['keep 1,3', '2 maybe', '# comment line', 'skip 4-5', 'bad_detection: 6'].join('\n'), [
    ...entries,
    { number: 4 },
    { number: 5 },
    { number: 6 }
  ]);
  assert.deepEqual(errors, []);
  assert.equal(labelsByNumber.get(1), 'keep');
  assert.equal(labelsByNumber.get(2), 'maybe');
  assert.equal(labelsByNumber.get(3), 'keep');
  assert.equal(labelsByNumber.get(4), 'skip');
  assert.equal(labelsByNumber.get(5), 'skip');
  assert.equal(labelsByNumber.get(6), 'bad_detection');
});

test('supports semicolon clauses and background number assignment', () => {
  const text = '3,1 keep; 2 duplicate';
  const { labelsByNumber, errors } = parseLabels(text, entries);
  assert.deepEqual(errors, []);
  assert.equal(labelsByNumber.get(1), 'keep');
  assert.equal(labelsByNumber.get(3), 'keep');
  assert.equal(labelsByNumber.get(2), 'duplicate');
});

test('rejects unknown clip numbers and conflicting labels', () => {
  const { errors } = parseLabels('keep 1,9\nmaybe 1', entries);
  assert(errors.some(e => e.includes('outside 1..3')));
  assert(errors.some(e => e.includes('already labeled')));
});

test('buildLabelResult maps numbers to candidate IDs and tracks unlabeled entries', () => {
  const result = buildLabelResult({ entries }, 'keep 1\nmaybe 2');
  assert.equal(result.labeled, 2);
  assert.deepEqual(result.unlabeled, [3]);
  assert.deepEqual(result.counts, { keep: 1, maybe: 1, skip: 0, duplicate: 0, bad_detection: 0 });
  assert.equal(result.labels[0].candidateId, 'c1');
  assert.equal(result.labels[0].label, 'keep');
  assert.equal(result.labels[2].label, null);
});
