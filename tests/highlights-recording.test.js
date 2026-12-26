const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { toHighlightView } = require('../src/lib/highlightAnalysis');
const ClipTiming = require('../src/lib/clipTiming');
const { loadCatalog, createTranslator } = require('../src/lib/i18n');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n');
const app = read('src/renderer/app.js');
const highlightsMatch = read('src/renderer/highlights-match.js');
const recordingUi = read('src/renderer/recording-ui.js');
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
  const translator = createTranslator({ catalog: loadCatalog(), language: 'en' });
  const ctx = vm.createContext({
    state: { settings: { timing: { startupWait: 35 }, clipTiming: { beforeSec: 2, afterSec: 2 } }, env: { outputDir: 'clips' } },
    ClipTiming,
    h,
    hL: h,
    loc: (key, vars) => translator.t(key, vars),
    locFn: fn => fn(),
    trKey: (key, vars) => translator.t(key, vars),
    trText: (text, vars) => translator.tr(text, vars),
    modal: content => {
      dialog = h('div', {}, content);
    },
    sizeDialog: options => {
      size = options;
    },
    clipsOf: () => [],
    ICONS: {}
  });
  vm.runInContext(
    highlightsMatch.slice(highlightsMatch.indexOf('function estimateSeconds('), highlightsMatch.indexOf('function actionBar(')),
    ctx
  );
  vm.runInContext(
    recordingUi.slice(recordingUi.indexOf('function confirmRecord('), recordingUi.indexOf('async function startRecord(')),
    ctx
  );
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
  vm.runInContext(
    highlightsMatch.slice(highlightsMatch.indexOf('function clipsOf('), highlightsMatch.indexOf('\nfunction highlightCard(')),
    ctx
  );
  assert.equal(ctx.clipsOf({ id: 'cand-1', round: 1 }).length, 1);
  assert.equal(ctx.clipsOf({ id: 'cand-2', round: 1 }).length, 1);
  assert.equal(ctx.clipsOf({ id: 'cand-3', round: 1 }).length, 0);
});

test('highlight queue record items carry each clip preset and clear assignments on start', () => {
  const RecordingDirector = require('../src/renderer/recording-director');
  const highlights = read('src/renderer/highlights.js');
  const itemA = {
    demo: { id: 'demo-1', path: '/demos/a.dem', customName: null, date: 1 },
    map: 'de_mirage',
    score: null,
    player: { steamid: 'p1', name: 'A' },
    highlight: { id: 'cand-1', round: 1 }
  };
  const itemB = {
    demo: { id: 'demo-2', path: '/demos/b.dem', customName: 'Custom', date: 2 },
    map: 'de_inferno',
    score: { mine: 13, enemy: 10 },
    player: { steamid: 'p2', name: 'B' },
    highlight: { id: 'cand-2', round: 5 }
  };
  const keyA = RecordingDirector.queueKey(itemA);
  const keyB = RecordingDirector.queueKey(itemB);
  const st = {
    recording: null,
    recordStarting: false,
    view: 'highlights',
    hl: {
      queue: new Map([
        [keyA, itemA],
        [keyB, itemB]
      ]),
      presetByKey: new Map([
        [keyA, 'frag-pop'],
        [keyB, 'my-look']
      ]),
      defaultPresetId: 'pov-only',
      presetCatalog: {
        presets: [
          { id: 'pov-only', effects: {} },
          { id: 'frag-pop', effects: { slowmo: true } },
          { id: 'my-look', name: 'My Look', effects: { slowmo: true } }
        ],
        builtinIds: ['pov-only', 'frag-pop'],
        defaultPresetId: 'pov-only',
        effectFields: {}
      }
    }
  };
  let captured;
  const context = vm.createContext({
    state: st,
    RecordingDirector,
    hlPresetFor: item => RecordingDirector.presetIdFor(st.hl, item),
    hlQueueKey: item => RecordingDirector.queueKey(item),
    hlClipKeys: () => new Set(),
    hlIsClipped: () => false,
    confirmRecord: (hls, ctx) => {
      captured = { hls, context: ctx };
    },
    renderHighlights: () => {}
  });
  const start = highlights.indexOf('function hlRecordQueue() {');
  const end = highlights.indexOf('function hlQueueBar() {');
  assert.ok(start >= 0 && end > start, 'hlRecordQueue is present');
  vm.runInContext(highlights.slice(start, end), context);
  context.hlRecordQueue();
  assert.ok(captured, 'confirmRecord receives the queue');
  assert.deepEqual(
    Array.from(captured.hls, hl => hl.id),
    ['cand-1', 'cand-2']
  );
  const items = captured.context.itemsFor(captured.hls);
  assert.deepEqual(
    Array.from(items, item => [item.demoPath, item.candidateId, item.steamid, item.presetId]),
    [
      ['/demos/a.dem', 'cand-1', 'p1', 'frag-pop'],
      ['/demos/b.dem', 'cand-2', 'p2', 'my-look']
    ]
  );
  captured.context.onStarted(captured.hls);
  assert.equal(st.hl.queue.size, 0);
  assert.equal(st.hl.presetByKey.size, 0);

  // The queued items are forwarded unchanged to api.record by startRecord.
  assert.match(highlights, /presetId: hlPresetFor\(item\)/);
  const startRecordSource = recordingUi.slice(
    recordingUi.indexOf('async function startRecord('),
    recordingUi.indexOf('function renderRecording(')
  );
  assert.match(startRecordSource, /const items = context\.itemsFor \? context\.itemsFor\(hls\)/);
  assert.match(startRecordSource, /api\.record\(items, steamid, \{ mb, clipTiming \}\)/);
});

test('recording-ui.js loads as a classic page module after app.js and wires the record stream', () => {
  const html = read('src/renderer/index.html');
  assert.ok(html.indexOf('<script src="recording-ui.js"></script>') > html.indexOf('<script src="app.js"></script>'));
  let handler = null;
  const ctx = vm.createContext({ api: { onRecord: fn => (handler = fn) } });
  vm.runInContext(
    `${recordingUi}\nthis.__rec = { sizeDialog, confirmRecord, pickRecordSize, startRecord, renderRecording };`,
    ctx
  );
  for (const name of ['sizeDialog', 'confirmRecord', 'pickRecordSize', 'startRecord', 'renderRecording']) {
    assert.equal(typeof ctx.__rec[name], 'function', `${name} is a global function`);
  }
  assert.equal(typeof handler, 'function', 'api.onRecord is subscribed at module load');
});
