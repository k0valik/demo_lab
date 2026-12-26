const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../src/renderer/maps-ui.js'), 'utf8');

test('map cards keep a small-sample record instead of showing a misleading win rate', () => {
  const context = vm.createContext({
    state: {},
    newView: () => ({ k: 1, x: 0, y: 0 }),
    pct: (a, b) => (b ? Math.round((100 * a) / b) : 0)
  });
  vm.runInContext(`${source}\nthis.mapRecordSummary = mapRecordSummary;`, context);
  const one = context.mapRecordSummary({ played: 1, won: 0, lost: 1 });
  assert.equal(one.record, '0 W · 1 L');
  assert.equal(one.enough, false);
  assert.equal(one.pct, null);
  const drawn = context.mapRecordSummary({ played: 3, won: 1, lost: 1 });
  assert.equal(drawn.record, '1 W · 1 L · 1 D');
  assert.equal(drawn.enough, true);
  assert.equal(drawn.pct, 33);
  assert.equal(context.mapRecordSummary(undefined), null);
});
