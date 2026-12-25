const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const i18next = require('i18next');
const { loadCatalog, createTranslator } = require('../src/lib/i18n');
const { createPerfLog } = require('../src/lib/perfLog');

const root = path.join(__dirname, '..');
const appSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'app.js'), 'utf8');
const catalog = loadCatalog();

test('i18n template index and cached lookups stay correct across languages', () => {
  const tr = createTranslator({ catalog, language: 'en' });
  assert.equal(tr.tr('12 weapons'), '12 weapons');
  assert.equal(tr.tr('2 pp lower'), '2 pp lower');
  assert.equal(tr.tr('median of 60 player-matches'), 'median of 60 player-matches');
  assert.equal(tr.tr('Unknown dynamic text'), 'Unknown dynamic text');
  assert.equal(tr.tr('  Cancel  '), '  Cancel  ');
  tr.setLanguage('hu');
  // Cache must be invalidated when the language changes, including template matches.
  assert.equal(tr.tr('12 weapons'), '12 fegyver');
  assert.equal(tr.tr('2 pp lower'), '2 pp alacsonyabb');
  assert.equal(tr.tr('median of 60 player-matches'), '60 játékos-meccs mediánja');
  assert.equal(tr.tr('  Overview  '), '  Áttekintés  ');
  assert.equal(tr.tr('hello {name}', { name: 'Roy' }), 'hello Roy');
  assert.equal(tr.tr('{n} weapons', { n: 3 }), '3 fegyver');
  tr.setLanguage('en');
  assert.equal(tr.tr('12 weapons'), '12 weapons');
  tr.setLanguage('hu');
  assert.equal(tr.tr('12 weapons'), '12 fegyver');
});

test('renderer i18n uses the same fast template lookup and cache invalidation', () => {
  const context = vm.createContext({ i18next, document: { documentElement: {}, querySelectorAll: () => [] } });
  vm.runInContext(
    `${fs.readFileSync(path.join(root, 'src', 'renderer', 'i18n.js'), 'utf8')}\nthis.__i18n = { I18n, trText, trKey };`,
    context
  );
  const { trText } = context.__i18n;
  context.__i18n.I18n.init(catalog, { language: 'en', locale: 'en-US' });
  assert.equal(trText('12 weapons'), '12 weapons');
  assert.equal(trText('Unknown dynamic text'), 'Unknown dynamic text');
  context.__i18n.I18n.setLanguage('hu');
  assert.equal(trText('12 weapons'), '12 fegyver');
  assert.equal(trText('2 pp lower'), '2 pp alacsonyabb');
  context.__i18n.I18n.setLanguage('en');
  assert.equal(trText('12 weapons'), '12 weapons');
});

test('radar animation loop stops off the visible replay tab and throttles paused frames', () => {
  const start = appSource.indexOf('function startRadarLoop() {');
  const end = appSource.indexOf('// One player\'s state at a (fractional) tick', start);
  assert.ok(start >= 0 && end > start, 'startRadarLoop is present');
  const frames = [];
  let draws = 0;
  let rafId = 0;
  const state = {
    view: 'matches',
    tab: 'radar',
    demo: { id: 'demo-1' },
    radar: {
      raf: 0,
      playing: true,
      tick: 0,
      speed: 1,
      els: { canvas: { isConnected: true } },
      data: { id: 'demo-1', tickrate: 64, rounds: [{ num: 1, startTick: 0, freezeEndTick: 0, endTick: 1000, nextStartTick: null }] }
    }
  };
  const context = vm.createContext({
    state,
    radarRound: () => state.radar.data.rounds[0],
    roundStop: () => 1000,
    drawRadar: () => {
      draws++;
    },
    performance: { now: () => 0 },
    requestAnimationFrame: cb => {
      frames.push(cb);
      return ++rafId;
    }
  });
  const body = appSource.slice(start, end);
  vm.runInContext(`${body}\nthis.startRadarLoop = startRadarLoop;`, context);
  const step = now => {
    const cb = frames.shift();
    assert.ok(cb, 'a frame was scheduled');
    cb(now);
  };
  context.startRadarLoop();
  assert.equal(frames.length, 1);
  step(100); // playing: draws
  assert.equal(draws, 1);
  state.radar.playing = false;
  step(116); // paused, <41 ms since last draw: skip
  step(132);
  assert.equal(draws, 1);
  step(142); // paused, >=41 ms since last draw: redraw ambience
  assert.equal(draws, 2);
  step(158);
  assert.equal(draws, 2);
  // Navigating to another top-level page must stop the loop even though the tab/canvas stay in the DOM.
  state.view = 'overview';
  step(174);
  assert.equal(state.radar.raf, 0);
  assert.equal(state.radar.playing, false);
  assert.equal(draws, 2);
  assert.equal(frames.length, 0);
});

test('perf log is silent when disabled and records marks/IPC/file when enabled', () => {
  const disabled = createPerfLog({ enabled: false });
  assert.equal(disabled.enabled, false);
  assert.doesNotThrow(() => {
    disabled.mark('x');
    disabled.ipc('a', 1);
    disabled.count('b', 2);
    disabled.flush();
  });
  assert.equal(disabled.snapshot(), null);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-perf-log-'));
  try {
    const file = path.join(dir, 'perf-main.json');
    const perf = createPerfLog({ enabled: true, file });
    perf.mark('boot', { step: 1 });
    perf.ipc('demo:list', 12.5, true);
    perf.ipc('demo:list', 2.5, false);
    perf.count('workers', 2);
    perf.flush();
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(data.enabled, true);
    assert.equal(data.marks[0].name, 'boot');
    assert.equal(data.ipc['demo:list'].count, 2);
    assert.equal(data.ipc['demo:list'].errors, 1);
    assert.equal(data.counts.workers, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('renderer perf instrumentation is a no-op without the opt-in query parameter', () => {
  const context = vm.createContext({
    URLSearchParams,
    location: { search: '' },
    performance: { now: () => 0 }
  });
  vm.runInContext(
    `${fs.readFileSync(path.join(root, 'src', 'renderer', 'perf.js'), 'utf8')}\nthis.__perf = Perf;`,
    context
  );
  assert.equal(context.__perf.enabled, false);
  assert.equal(context.__perf.snapshot().enabled, false);
  context.__perf.mark('ignored');
  assert.deepEqual(JSON.parse(JSON.stringify(context.__perf.snapshot())), { enabled: false });
});
