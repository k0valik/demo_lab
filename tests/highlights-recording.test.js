const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { toHighlightView } = require('../src/lib/highlightAnalysis');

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
    state: { settings: { timing: { startupWait: 35 } }, env: { outputDir: 'clips' } },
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
