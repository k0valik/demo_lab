const test = require('node:test');
const assert = require('node:assert/strict');
const { starsForScore } = require('../src/renderer/highlight-rating');

test('highlight star buckets use the full 1–5 range, including 5 stars at the score cap', () => {
  assert.equal(starsForScore(0), 1);
  assert.equal(starsForScore(14.9), 1);
  assert.equal(starsForScore(15), 2);
  assert.equal(starsForScore(29.9), 2);
  assert.equal(starsForScore(30), 3);
  assert.equal(starsForScore(49.9), 3);
  assert.equal(starsForScore(50), 4);
  assert.equal(starsForScore(69.9), 4);
  assert.equal(starsForScore(70), 5);
  assert.equal(starsForScore(100), 5);
  assert.equal(starsForScore(undefined), 1);
  assert.equal(starsForScore(Number.NaN), 1);
});
