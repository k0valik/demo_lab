const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const replaySource = fs.readFileSync(path.join(root, 'src', 'renderer', 'replay.js'), 'utf8');
const drawSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'replay-draw.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'src', 'renderer', 'index.html'), 'utf8');

function loadReplay() {
  const state = {};
  const ctx = vm.createContext({
    state,
    newView: () => ({ k: 1, x: 0, y: 0 }),
    localStorage: { getItem: () => null, setItem() {} },
    document: { addEventListener() {} },
    h: () => ({ classList: { add() {}, remove() {}, toggle() {} } }),
    api: {},
    fmtDur: s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`,
    clamp: (v, a, b) => Math.max(a, Math.min(b, v))
  });
  vm.runInContext(replaySource, ctx);
  vm.runInContext(drawSource, ctx);
  vm.runInContext(
    `this.__replay = { replayData, prepareReplay, setRadarRound, nadePos, bombState, roundClock, clockLabel, radarView, replayModeSwitch, replay3dPanel, selectNade, replayThrow, throwTechnique, viewInCs2Button, renderNadeCard, nadeCard, drawProfile, startRadarLoop, playerAt };`,
    ctx
  );
  vm.runInContext(
    `this.__draw = { TAU, easeOut, easeBack, rgbOf, rgba, TEAM_COLOR, DEATH_TICKS, seeded, fillCircle, drawSmokeCloud, drawFire, drawFlashPop, drawHePop, drawDeath, drawRadar, drawMapOverlay, bombIcon, drawHud };`,
    ctx
  );
  return { ctx, state, replay: ctx.__replay, draw: ctx.__draw };
}

test('replay modules load after app.js and initialize state.radar with the documented shape', () => {
  assert.ok(html.indexOf('<script src="replay.js"></script>') > html.indexOf('<script src="app.js"></script>'));
  assert.ok(html.indexOf('<script src="replay-draw.js"></script>') > html.indexOf('<script src="replay.js"></script>'));
  const { state, replay, draw } = loadReplay();
  for (const key of ['data', 'round', 'playing', 'tick', 'speed', 'view']) assert.ok(key in state.radar, `state.radar.${key}`);
  assert.deepEqual(state.radar.view, { k: 1, x: 0, y: 0 });
  for (const name of ['replayData', 'prepareReplay', 'setRadarRound', 'radarView', 'startRadarLoop', 'playerAt'])
    assert.equal(typeof replay[name], 'function', `${name} is a global function`);
  for (const name of ['drawRadar', 'drawMapOverlay', 'drawHud', 'drawDeath']) assert.equal(typeof draw[name], 'function', `${name} is a global function`);
});

test('replay pure math and grenade/bomb helpers behave deterministically', () => {
  const { replay, draw } = loadReplay();
  assert.deepEqual(Array.from(draw.rgbOf('#ffffff')), [255, 255, 255]);
  assert.equal(draw.rgba('#000000', 0.5), 'rgba(0,0,0,0.5)');
  assert.equal(draw.easeOut(0), 0);
  assert.equal(draw.easeOut(1), 1);
  assert.equal(typeof draw.seeded(5), 'function');
  const data = { tickrate: 64, timers: { roundTime: 115, c4: 40 }, per: new Map([[1, { bomb: [] }]]), pidx: new Map() };
  const rd = { num: 1, startTick: 0, freezeEndTick: 64 * 5, endTick: 64 * 120 };
  assert.equal(replay.clockLabel(data, rd, 64 * 2), 'freeze');
  assert.equal(replay.clockLabel(data, rd, 64 * 10), '1:50');
  assert.equal(replay.clockLabel(data, rd, 64 * 121), 'after');
  data.per.get(1).bomb.push({ tick: 64 * 10, type: 'planted', pos: null });
  const bomb = replay.bombState(data, rd, 64 * 10);
  assert.equal(bomb.planted.type, 'planted');
  assert.equal(bomb.explodeAt, 64 * 10 + 40 * 64);
  assert.equal(replay.clockLabel(data, rd, 64 * 10), '💣 0:40');
});
