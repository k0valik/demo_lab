const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { toHighlightView } = require('../src/lib/highlightAnalysis');
const ClipTiming = require('../src/lib/clipTiming');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n');
const app = read('src/renderer/app.js');
const h = (tag, attrs = {}, ...children) => ({ tag, attrs, children: children.flat().filter(x => x != null) });
const nodes = el => [el, ...(el.children || []).filter(x => typeof x === 'object').flatMap(nodes)];

function setup() {
  const full = toHighlightView({
    id: 'candidate-1',
    summary: '3K in 1.2s',
    primary: 'sequence',
    tags: ['3k', 'headshot'],
    round: { num: 1, side: 'T' },
    score: 80,
    scoreBreakdown: { total: 80, reasons: ['sequence: 3K'] },
    actionWindow: { startTick: 640, endTick: 1280, startSec: 10, endSec: 20 },
    clipWindow: { startTick: 640, endTick: 1920, startSec: 10, endSec: 30 },
    members: [
      { tick: 700, victimName: 'Victim', weapon: 'ak47', weaponName: 'AK-47', headshot: true, execution: {} },
      { tick: 1000, victimName: 'Victim 2', weapon: 'ak47', weaponName: 'AK-47', headshot: true, execution: {} },
      { tick: 1200, victimName: 'Victim 3', weapon: 'ak47', weaponName: 'AK-47', headshot: true, execution: {} }
    ]
  });
  let dialog;
  let size;
  const ctx = vm.createContext({
    state: { settings: { timing: { startupWait: 35 }, clipTiming: { beforeSec: 2, afterSec: 2 } }, env: { outputDir: 'clips' } },
    ClipTiming,
    h,
    modal: content => {
      dialog = h('div', {}, content);
    },
    sizeDialog: options => {
      size = options;
    },
    clipsOf: () => [],
    ICONS: {}
  });
  vm.runInContext(app.slice(app.indexOf('function estimateSeconds('), app.indexOf('function actionBar(')), ctx);
  vm.runInContext(app.slice(app.indexOf('function confirmRecord('), app.indexOf('async function startRecord(')), ctx);
  return {
    ctx,
    full,
    dialog: () => dialog,
    size: () => size
  };
}

test('recording confirmation accepts a candidate-derived highlight', () => {
  const { ctx, full, dialog, size } = setup();
  assert.equal(full.segments.length, 1);
  assert.equal(full.segmentCount, 1);
  assert(Number.isFinite(ctx.estimateSeconds([full])));
  ctx.confirmRecord([full]);
  const next = nodes(dialog()).find(n => n.tag === 'button' && n.children.includes('Next'));
  assert(next, 'Record queue must open the confirmation dialog');
  next.attrs.onclick();
  assert.equal(size().clips.length, 1);
  assert.equal(size().goLabel, 'Start recording');
});

test('recording estimates work for both full views and compact queue views', () => {
  const { ctx, full } = setup();
  assert.equal(ctx.estimateSeconds([full]), ctx.estimateSeconds([{ ...full, segments: undefined, segmentCount: 1 }]));
});

function timedView(id, tick, demoId = 'demo-1') {
  return toHighlightView(
    {
      id,
      summary: 'kill',
      round: { num: 1, side: 'T' },
      score: 50,
      demo: { id: demoId },
      actionWindow: { startTick: tick, endTick: tick, startSec: tick / 64, endSec: tick / 64 },
      clipWindow: { startTick: tick - 128, endTick: tick + 128, startSec: (tick - 128) / 64, endSec: (tick + 128) / 64 },
      clipLimits: { startTick: 0, endTick: 100000 },
      members: [{ tick, victimName: 'Victim', weapon: 'ak47', weaponName: 'AK-47' }]
    },
    { tickrate: 64 }
  );
}

test('recording confirmation exposes separate bounded clip timing and updates clip durations', () => {
  const { ctx, dialog, size } = setup();
  const view = timedView('timed', 1000);
  ctx.confirmRecord([view], {}, { beforeSec: 1.5, afterSec: 5 });
  const inputs = nodes(dialog()).filter(n => n.tag === 'input' && n.attrs.type === 'number');
  assert.equal(inputs.length, 2);
  assert.deepEqual(
    inputs.map(i => [i.attrs.value, i.attrs.min, i.attrs.max, i.attrs.step]),
    [
      [1.5, ClipTiming.MIN_SEC, ClipTiming.MAX_SEC, ClipTiming.STEP_SEC],
      [5, ClipTiming.MIN_SEC, ClipTiming.MAX_SEC, ClipTiming.STEP_SEC]
    ]
  );
  const next = nodes(dialog()).find(n => n.tag === 'button' && n.children.includes('Next'));
  next.attrs.onclick();
  assert.equal(size().clips[0].seconds, (1000 + 320 - (1000 - 96)) / 64);
});

test('recording confirmation warns about overlapping / too-close clips in the same match', () => {
  const { ctx, dialog } = setup();
  const first = timedView('first', 1000, 'same-demo');
  const second = timedView('second', 1500, 'same-demo');
  ctx.confirmRecord([first, second], {}, { beforeSec: 1.5, afterSec: 1.5 });
  assert.equal(
    nodes(dialog()).some(n => n.children.includes('Clip overlap risk')),
    false
  );
  ctx.confirmRecord([first, second], {}, { beforeSec: 5, afterSec: 5 });
  assert.equal(
    nodes(dialog()).some(n => n.children.includes('Clip overlap risk')),
    true
  );
});

test('a list summary without segments still opens recording confirmation', () => {
  const { ctx, full, dialog } = setup();
  const summary = { ...full, segments: undefined };
  ctx.confirmRecord([summary]);
  assert(Number.isFinite(ctx.estimateSeconds([summary])));
  assert(nodes(dialog()).some(n => n.tag === 'button' && n.children.includes('Next')));
});

test('clipsOf matches candidate ids so multiple moments in one round stay distinct', () => {
  const ctx = vm.createContext({
    state: {
      demo: { id: 'demo1' },
      analysis: { player: { steamid: 'p1', name: 'Player' } },
      clips: [
        { kind: 'clip', candidateId: 'cand-1', demoId: 'demo1', round: 1, steamid: 'p1' },
        { kind: 'clip', candidateId: 'cand-2', demoId: 'demo1', round: 1, steamid: 'p1' },
        { kind: 'clip', candidateId: 'cand-1', demoId: 'other', round: 1, steamid: 'p1' }
      ]
    }
  });
  vm.runInContext(app.slice(app.indexOf('function clipsOf('), app.indexOf('\nfunction highlightCard(')), ctx);
  assert.equal(ctx.clipsOf({ id: 'cand-1', round: 1 }).length, 1);
  assert.equal(ctx.clipsOf({ id: 'cand-2', round: 1 }).length, 1);
  assert.equal(ctx.clipsOf({ id: 'cand-3', round: 1 }).length, 0);
});
