const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src', 'renderer', 'heatmap.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'src', 'renderer', 'index.html'), 'utf8');

function loadHeatmap() {
  const state = {};
  const ctx = vm.createContext({
    state,
    api: { heat: async () => ({}) },
    newView: () => ({ k: 1, x: 0, y: 0 }),
    HEAT_WEAPON_NAMES: new Map([
      ['ak47', 'ak47'],
      ['m4a1', 'm4a1'],
      ['molotov', 'molotov']
    ]),
    radarInfo: () => null,
    radarFrame: () => ({}),
    toPx: (frame, x, y) => [(x - frame.x) / frame.scale, (frame.y - y) / frame.scale],
    h: () => ({})
  });
  vm.runInContext(
    `${source}\nthis.__heat = { HEAT_LAYERS, heatWeaponCodes, prepareHeat, heatmapView };`,
    ctx
  );
  return { ctx, state, heat: ctx.__heat };
}

test('heatmap.js loads after app.js with heat state and helpers', () => {
  assert.ok(html.indexOf('<script src="heatmap.js"></script>') > html.indexOf('<script src="app.js"></script>'));
  const { state, heat } = loadHeatmap();
  assert.deepEqual(Object.keys(state.heat).sort(), ['data', 'display', 'floor', 'layers', 'lines', 'loading', 'room', 'scope', 'view', 'weapon']);
  assert.equal(state.heat.display, 'heat');
  assert.equal(state.heat.scope, 'match');
  assert.deepEqual(Array.from(state.heat.layers), ['kill', 'death']);
  for (const name of ['heatWeaponCodes', 'prepareHeat', 'heatmapView']) assert.equal(typeof heat[name], 'function');
});

test('heat layers and weapon code mapping stay stable', () => {
  const { heat } = loadHeatmap();
  assert.deepEqual(Array.from(heat.HEAT_LAYERS, ([kind, label]) => [kind, label]).slice(0, 2), [
    ['kill', 'Kill locations'],
    ['death', 'Death locations']
  ]);
  assert.deepEqual(Array.from(heat.heatWeaponCodes([0, 0, 'ak47'])), ['ak47']);
  assert.deepEqual(Array.from(heat.heatWeaponCodes([3, 0, 'molotov'])), ['inferno']);
  assert.deepEqual(Array.from(heat.heatWeaponCodes([3, 0, 'm4a1'])), ['m4a1', 'm4a1_silencer']);
  assert.deepEqual(Array.from(heat.heatWeaponCodes([0, 0, 'unknown'])), []);
});

test('prepareHeat maps radar points into per-layer pixel lists', () => {
  const { heat } = loadHeatmap();
  const frame = { x: 0, y: 0, scale: 2 };
  const layers = heat.prepareHeat(
    frame,
    [
      [0, 0, 0, 100, 200],
      [1, 0, 0, 50, 20],
      [0, 0, 0, 10, 20, 0, 30, 40]
    ],
    new Set(['kill'])
  );
  assert.equal(layers.length, 1);
  assert.equal(layers[0].kind, 'kill');
  assert.deepEqual(Array.from(layers[0].px, p => Array.from(p)), [
    [50, -100],
    [5, -10, 15, -20]
  ]);
  assert.equal(layers[0].density, null);
});
