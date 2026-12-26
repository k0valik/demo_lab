const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src', 'renderer', 'utility-ui.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'src', 'renderer', 'index.html'), 'utf8');

function loadUtilityUi() {
  const state = {};
  const ctx = vm.createContext({
    state,
    newView: () => ({ k: 1, x: 0, y: 0 }),
    document: { addEventListener() {} },
    api: {},
    $: () => ({})
  });
  vm.runInContext(
    `${source}\nthis.__ut = { UT_TYPES, UT_MOVES, UT_CLICKS, UT_SORTS, utLabel, utMoved, utSameSpot, parseGetpos, loadUtility, renderUtility, utFiltered };`,
    ctx
  );
  return { ctx, state, ut: ctx.__ut };
}

test('utility-ui.js loads after app.js and exposes the lineups page globals', () => {
  assert.ok(html.indexOf('<script src="utility-ui.js"></script>') > html.indexOf('<script src="app.js"></script>'));
  const { state, ut } = loadUtilityUi();
  for (const name of ['loadUtility', 'renderUtility', 'utFiltered', 'utLabel', 'utMoved', 'utSameSpot', 'parseGetpos']) {
    assert.equal(typeof ut[name], 'function', `${name} is a global function`);
  }
  assert.equal(state.ut.map, 'all');
  assert.equal(state.ut.view.k, 1);
});

test('utility pure helpers parse getpos, movement labels and same-spot matches', () => {
  const { ut } = loadUtilityUi();
  assert.equal(ut.utLabel(ut.UT_TYPES, 'smoke'), 'Smoke');
  assert.equal(ut.utLabel(ut.UT_TYPES, 'missing'), '');
  assert.equal(ut.utMoved({ move: 'jump', click: 'left' }), 'Jump-throw · left click');
  assert.equal(ut.utMoved({ move: 'stand' }), 'Standing still');
  const pos = ut.parseGetpos('setpos 10.5 -20 30; setang 45 -90 0');
  assert.deepEqual(Array.from(pos.from), [10.5, -20, 30]);
  assert.deepEqual(Array.from(pos.angle), [45, -90]);
  const exact = ut.parseGetpos('setpos_exact 1 2 3');
  assert.deepEqual(Array.from(exact.from), [1, 2, 3]);
  assert.equal(exact.angle, null);
  const base = { id: 'a', map: 'de_mirage', from: [0, 0, 10] };
  assert.equal(ut.utSameSpot(base, { id: 'b', map: 'de_mirage', from: [10, 10, 20] }), true);
  assert.equal(ut.utSameSpot(base, { id: 'a', map: 'de_mirage', from: [0, 0, 10] }), false);
  assert.equal(ut.utSameSpot(base, { id: 'b', map: 'de_dust2', from: [10, 10, 20] }), false);
  assert.equal(ut.utSameSpot(base, { id: 'b', map: 'de_mirage', from: [200, 200, 10] }), false);
});
