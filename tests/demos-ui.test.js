const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src', 'renderer', 'demos-ui.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'src', 'renderer', 'index.html'), 'utf8');

function fakeEl() {
  return {
    children: [],
    addEventListener() {},
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    setAttribute() {},
    replaceChildren(...nodes) {
      this.children = nodes;
    },
    textContent: ''
  };
}

function loadDemosUi() {
  const state = {};
  const els = new Map();
  const el = sel => {
    if (!els.has(sel)) els.set(sel, fakeEl());
    return els.get(sel);
  };
  const h = (tag, attrs = {}, ...children) => ({ tag, attrs, children: children.flat(Infinity).filter(c => c != null) });
  const ctx = vm.createContext({
    state,
    $: el,
    h,
    api: { openGithub() {} },
    trText: t => t,
    trKey: (key, vars) => `${key}${vars ? JSON.stringify(vars) : ''}`,
    loc: key => key,
    locFn: fn => fn,
    guard: async fn => fn(),
    mapName: m => ({ de_mirage: 'Mirage', de_dust2: 'Dust II', de_inferno: 'Inferno' })[m] || m,
    mapThumb: () => h('span'),
    fmtShort: () => 'today',
    fmtDate: () => 'today',
    resultOf: (a, b) => (a > b ? 'w' : a < b ? 'l' : 'd'),
    HighlightRating: { starsForScore: score => (score >= 80 ? 5 : score >= 60 ? 4 : score >= 40 ? 3 : score >= 20 ? 2 : 1) },
    PERIODS: [['all', 'All'], ['30d', '30 days'], ['100', 'Last 100']],
    playerMenu: () => h('button', { class: 'cmp-pick' }, 'Player'),
    shownProfile: () => state.profile || { matches: [] },
    renderContent: (target, key, ...nodes) => {
      target.children = nodes;
      target.key = key;
    },
    renderMeCard: () => {},
    renderMaps: () => {},
    renderOverview: () => {},
    renderDetail: () => {},
    renderStatus: () => {},
    applyPageView: () => {},
    rerender: () => {},
    loadOther: () => {},
    resetZoom: () => {},
    select: () => h('div'),
    pickSvg: () => h('span'),
    pickMap: () => {},
    mapColor: () => '',
    mapEmblem: () => h('span'),
    ratingClass: () => '',
    icon: () => h('svg'),
    ICONS: { x: 'x' }
  });
  vm.runInContext(
    `${source}\nthis.__demos = { loadDemos, loadProfile, loadOther, selectPlayer, openPlayer, backgroundAnalyze, demoTitle, editName, isRush, playerDemos, demoFilterOptions, demoFilterCount, filterDemos, renderDemoFilters, clearDemoFilters, renderDemoList, openDemo };`,
    ctx
  );
  return { ctx, state, demos: ctx.__demos, el };
}

test('demos-ui.js loads after app.js and initializes demo/player/filter state', () => {
  assert.ok(html.indexOf('src="demos-ui.js"') > html.indexOf('src="app.js"'));
  const { state, demos } = loadDemosUi();
  for (const name of [
    'loadDemos',
    'loadProfile',
    'loadOther',
    'selectPlayer',
    'openPlayer',
    'backgroundAnalyze',
    'demoTitle',
    'editName',
    'playerDemos',
    'demoFilterOptions',
    'demoFilterCount',
    'filterDemos',
    'renderDemoFilters',
    'clearDemoFilters',
    'renderDemoList',
    'openDemo'
  ])
    assert.equal(typeof demos[name], 'function', `${name} is a global function`);
  assert.equal(state.who, null);
  assert.equal(state.other, null);
  assert.equal(state.mf.open, false);
  assert.equal(state.mf.result, 'all');
  assert.equal(demos.demoFilterCount(), 0);
});

test('demoTitle prefers custom name, then summary map, Rush label and file name', () => {
  const { ctx, demos } = loadDemosUi();
  assert.equal(demos.demoTitle({ customName: 'My match', summary: { map: 'de_mirage' }, name: 'match730_1.dem' }), 'My match');
  assert.equal(demos.demoTitle({ summary: { map: 'de_mirage' }, name: 'match730_1.dem' }), 'Mirage');
  ctx.state.demo = { failure: { map: 'rush_001' }, name: 'x.dem' };
  assert.equal(demos.demoTitle(ctx.state.demo), 'Rush match');
  ctx.state.demo = null;
  assert.equal(demos.demoTitle({ name: 'match730_abc.dem' }), 'Premier / MM match');
  assert.equal(demos.demoTitle({ name: 'scrim.dem' }), 'scrim');
});

test('match list filters apply result, map, mode, rating, highlights, period and source', () => {
  const { ctx, demos } = loadDemosUi();
  const now = Date.now();
  const d1 = { id: 'a', name: 'match730_1.dem', date: now - 1000, summary: { map: 'de_mirage', score: { mine: 13, enemy: 9 }, highlights: 2, best: 85 } };
  const d2 = { id: 'b', name: 'scrim.dem', date: now - 90 * 86400000, summary: { map: 'de_dust2', score: { mine: 8, enemy: 13 }, highlights: 1, best: 45 } };
  const d3 = { id: 'c', name: 'match730_2.dem', date: now - 2000, summary: null };
  const mine = new Map([
    ['a', { id: 'a', map: 'de_mirage', mode: 'Competitive', rating: 1.25 }],
    ['b', { id: 'b', map: 'de_dust2', mode: 'Wingman', rating: 0.9 }],
    ['c', { id: 'c', map: 'de_inferno', mode: 'Competitive', rating: 1.05 }]
  ]);
  const st = ctx.state;
  const reset = () => {
    st.mf = { open: false, result: 'all', map: 'all', mode: 'all', period: 'all', rating: 'all', highlights: 'all', source: 'all' };
  };
  reset();
  assert.deepEqual(Array.from(demos.filterDemos([d1, d2, d3], mine), d => d.id), ['a', 'b', 'c']);

  st.mf.result = 'w';
  assert.deepEqual(Array.from(demos.filterDemos([d1, d2, d3], mine), d => d.id), ['a']);
  reset();
  st.mf.map = 'de_mirage';
  assert.deepEqual(Array.from(demos.filterDemos([d1, d2, d3], mine), d => d.id), ['a']);
  reset();
  st.mf.mode = 'Competitive';
  assert.deepEqual(Array.from(demos.filterDemos([d1, d2, d3], mine), d => d.id), ['a', 'c']);
  reset();
  st.mf.rating = '1.2';
  assert.deepEqual(Array.from(demos.filterDemos([d1, d2, d3], mine), d => d.id), ['a']);
  reset();
  st.mf.rating = 'low';
  assert.deepEqual(Array.from(demos.filterDemos([d1, d2, d3], mine), d => d.id), ['b']);
  reset();
  st.mf.source = 'valve';
  assert.deepEqual(Array.from(demos.filterDemos([d1, d2, d3], mine), d => d.id), ['a', 'c']);
  reset();
  st.mf.highlights = '4';
  assert.deepEqual(Array.from(demos.filterDemos([d1, d2, d3], mine), d => d.id), ['a']);
  reset();
  st.mf.period = '30d';
  assert.deepEqual(Array.from(demos.filterDemos([d1, d2, d3], mine), d => d.id), ['a', 'c']);
  reset();
  st.mf.period = '1';
  assert.deepEqual(Array.from(demos.filterDemos([d1, d2, d3], mine), d => d.id), ['a']);
});

test('demoFilterOptions hides single-choice filters and resets stale selections', () => {
  const { ctx, demos } = loadDemosUi();
  const demosList = [
    { id: 'a', name: 'match730_1.dem', summary: { map: 'de_mirage' } },
    { id: 'b', name: 'scrim.dem', summary: { map: 'de_dust2' } }
  ];
  const mine = new Map([
    ['a', { id: 'a', map: 'de_mirage', mode: 'Competitive' }],
    ['b', { id: 'b', map: 'de_dust2', mode: 'Competitive' }]
  ]);
  ctx.state.mf = { open: false, result: 'all', map: 'gone', mode: 'Wingman', period: 'all', rating: 'all', highlights: '3', source: 'all' };
  const opts = demos.demoFilterOptions(demosList, mine);
  assert.deepEqual(Array.from(opts.maps), ['de_dust2', 'de_mirage']);
  assert.deepEqual(Array.from(opts.modes), []);
  assert.equal(opts.sources, true);
  assert.equal(opts.highlights, true);
  assert.equal(ctx.state.mf.map, 'all');
  assert.equal(ctx.state.mf.mode, 'all');

  ctx.state.mf.highlights = '3';
  ctx.state.who = '76561198000000001';
  const other = demos.demoFilterOptions(demosList, mine);
  assert.equal(other.highlights, false);
  assert.equal(ctx.state.mf.highlights, 'all');
  assert.equal(demos.demoFilterCount(), 0);
});

test('renderDemoList never passes null children to replaceChildren (no literal "null" text)', () => {
  const { state, demos, el } = loadDemosUi();
  state.demos = [{ id: 'a', name: 'match730_1.dem', date: Date.now(), path: '/a.dem', summary: null, failed: false }];
  state.profile = { matches: [] };
  state.demo = null;
  state.search = '';
  state.who = null;
  state.mf = { open: false, result: 'all', map: 'all', mode: 'all', period: 'all', rating: 'all', highlights: 'all', source: 'all' };
  demos.renderDemoList();
  const sub = el('#demoListSub');
  assert.ok(sub.children.length >= 2);
  assert.ok(sub.children.every(node => node !== null && node !== undefined && node !== false));
  assert.ok(!sub.children.includes('null'));
  assert.ok(sub.children.some(node => node.tag === 'button'));
});
