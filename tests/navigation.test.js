const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src', 'renderer', 'navigation.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'src', 'renderer', 'index.html'), 'utf8');

function fakeEl() {
  return {
    disabled: false,
    dataset: {},
    classList: { toggle() {}, add() {}, remove() {}, contains: () => true },
    addEventListener() {},
    querySelector: () => fakeEl(),
    focus() {}
  };
}

function loadNavigation() {
  const state = {
    view: 'overview',
    who: null,
    demo: null,
    demos: [],
    analysis: null,
    analyzing: false,
    other: null,
    hl: { q: '', weapons: new Set(), stars: 0, tags: new Set(), maps: new Set(), bannedMaps: new Set(), side: 'all', hsOnly: false, notClipped: false, sort: 'score', demo: null, limit: 60, queueOpen: false, director: false },
    nav: { stack: [], index: -1, applying: false, suppress: 0, pendingScroll: null }
  };
  const applied = [];
  const opened = [];
  const scrollMap = new Map();
  const ctx = vm.createContext({
    state,
    $: () => fakeEl(),
    document: {
      addEventListener() {},
      querySelectorAll: () => [],
      querySelector: () => null,
      activeElement: null
    },
    scrollMemory: scrollMap,
    applyPageView: v => {
      applied.push(v);
      state.view = v;
    },
    showView: v => {
      applied.push(v);
      state.view = v;
    },
    openDemo: async (d, pov, tab) => {
      opened.push([d.id, pov, tab]);
    },
    loadOther() {},
    renderMeCard() {}
  });
  vm.runInContext(
    `${source}\nthis.__nav = { nav, markNav, openHighlightStudio, navHighlightSnapshot, navRestoreHighlight, navRoute, navRouteKey, navBatch, navQueueScroll, navConsumePendingScroll, navRecordCurrent, navBack, navForward, initNavHistory };`,
    ctx
  );
  return { ctx, state, applied, opened, nav: ctx.__nav };
}

test('navigation.js loads after app.js and exposes history helpers', () => {
  assert.ok(html.indexOf('<script src="navigation.js"></script>') > html.indexOf('<script src="app.js"></script>'));
  const { state, nav } = loadNavigation();
  for (const name of ['markNav', 'openHighlightStudio', 'navBatch', 'navBack', 'navForward', 'initNavHistory'])
    assert.equal(typeof nav[name], 'function', `${name} is a global function`);
  assert.equal(nav.nav, state.nav);
});

test('route snapshots and keys capture view/demo/tab/pov and highlight filters', () => {
  const { state, nav } = loadNavigation();
  state.view = 'matches';
  state.who = '76561198000000001';
  state.demo = { id: 'demo-1', path: '/demos/demo-1.dem' };
  state.tab = 'radar';
  state.demoPov = '76561198000000001';
  const route = nav.navRoute();
  assert.deepEqual(JSON.parse(JSON.stringify(route)), {
    view: 'matches',
    who: '76561198000000001',
    demo: '/demos/demo-1.dem',
    tab: 'radar',
    pov: '76561198000000001'
  });
  assert.equal(nav.navRouteKey(route), JSON.stringify(['matches', '/demos/demo-1.dem', 'radar']));
  assert.equal(nav.navRouteKey({ ...route, pov: 'other', tab: 'radar' }), JSON.stringify(['matches', '/demos/demo-1.dem', 'radar']));
  assert.notEqual(nav.navRouteKey({ ...route, tab: 'deaths' }), nav.navRouteKey(route));

  state.view = 'highlights';
  state.hl.q = 'ace';
  state.hl.weapons = new Set(['ak47']);
  const snap = nav.navHighlightSnapshot();
  state.hl.q = '';
  state.hl.weapons = new Set();
  nav.navRestoreHighlight(snap);
  assert.equal(state.hl.q, 'ace');
  assert.deepEqual(Array.from(state.hl.weapons), ['ak47']);
});

test('navBatch records entries, updates same-key routes and back/forward restores them', async () => {
  const { state, nav, applied, opened } = loadNavigation();
  nav.initNavHistory();
  assert.equal(state.nav.stack.length, 1);
  nav.navBatch(() => {
    state.view = 'clips';
  });
  assert.equal(state.nav.stack.length, 2);

  // Same route key updates the current entry instead of pushing.
  nav.navBatch(() => {
    state.view = 'highlights';
    state.hl.q = 'first';
  });
  assert.equal(state.nav.stack.length, 3);
  nav.navBatch(() => {
    state.hl.q = 'second';
  });
  assert.equal(state.nav.stack.length, 3);
  assert.equal(state.nav.stack[2].route.hl.q, 'second');

  // Back restores the previous view via applyPageView.
  nav.navBack();
  assert.equal(state.nav.index, 1);
  await new Promise(r => setTimeout(r, 0));
  assert.equal(state.nav.index, 1);
  assert.ok(applied.includes('clips'));

  // Forward into a match route restores by opening the demo.
  state.demos = [{ id: 'demo-1', path: '/demos/demo-1.dem' }];
  state.nav.stack = [
    { route: { view: 'clips' }, key: JSON.stringify(['clips', null, null]), scroll: {} },
    {
      route: { view: 'matches', demo: '/demos/demo-1.dem', tab: 'deaths', pov: null },
      key: JSON.stringify(['matches', '/demos/demo-1.dem', 'deaths']),
      scroll: {}
    }
  ];
  state.nav.index = 0;
  state.nav.applying = false;
  nav.navForward();
  await new Promise(r => setTimeout(r, 0));
  assert.equal(state.nav.index, 1);
  assert.deepEqual(opened.at(-1), ['demo-1', undefined, 'deaths']);
});

test('openHighlightStudio lands on the studio with a clean filter scope', () => {
  const { state, nav } = loadNavigation();
  state.hl.q = 'old';
  state.hl.weapons = new Set(['awp']);
  nav.openHighlightStudio({ demo: 'demo-1', map: null });
  assert.equal(state.hl.demo, 'demo-1');
  assert.equal(state.hl.q, '');
  assert.equal(state.hl.weapons.size, 0);
  assert.equal(state.hl.limit, 60);
  assert.equal(state.nav.stack.at(-1).route.view, 'highlights');
});
