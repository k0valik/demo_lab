const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const PlayerRank = require('../src/renderer/player-rank');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src', 'renderer', 'player-search.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'src', 'renderer', 'index.html'), 'utf8');

function fakeEl() {
  return {
    value: '',
    listeners: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    addEventListener(type, fn) {
      this.listeners[type] = fn;
    },
    focus() {
      this.focused = true;
    },
    blur() {
      this.blurred = true;
    },
    select() {},
    querySelectorAll: () => [],
    replaceChildren(...nodes) {
      this.children = nodes;
    }
  };
}

function loadPlayerSearch() {
  const elements = new Map();
  const el = sel => {
    if (!elements.has(sel)) elements.set(sel, fakeEl());
    return elements.get(sel);
  };
  const state = {};
  const opened = [];
  const ctx = vm.createContext({
    $: el,
    state,
    h: (tag, attrs = {}, ...children) => ({ tag, attrs, children: children.flat(Infinity).filter(c => c != null) }),
    spinner: () => ({ spinner: true }),
    clamp: (v, lo, hi) => Math.max(lo, Math.min(hi, v)),
    UI_LOCALE: 'en-GB',
    PlayerRank,
    openPlayer: id => opened.push(id),
    document: {
      addEventListener() {},
      activeElement: null
    }
  });
  vm.runInContext(`${source}\nthis.__ps = { searchPlayers, renderPlayerSearch, choosePlayer };`, ctx);
  return { ctx, state, elements, el, opened, ps: ctx.__ps };
}

test('player-search.js loads after app.js and ranks exact/name/steamid matches', () => {
  assert.ok(html.indexOf('<script src="player-search.js"></script>') > html.indexOf('<script src="app.js"></script>'));
  const { state, ps, opened, el } = loadPlayerSearch();
  assert.equal(state.players, null);
  const idx = {
    self: '76561198000000001',
    demos: 10,
    players: [
      { steamid: '76561198000000001', name: 'Me', names: ['Me'], matches: 5, with: 0, against: 0, last: 1700000000000 },
      { steamid: '76561198000000002', name: 'Alice', names: ['Alice', 'Ali'], matches: 3, with: 2, against: 1, last: 1700000001000 },
      { steamid: '76561198000000003', name: 'Bob', names: ['Bob'], matches: 2, with: 0, against: 2, last: 1700000002000 }
    ]
  };
  const byName = ps.searchPlayers('ali', idx);
  assert.deepEqual(Array.from(byName.rows, p => p.steamid), ['76561198000000002']);
  assert.equal(byName.id, null);
  const byId = ps.searchPlayers('https://steamcommunity.com/profiles/76561198000000003/', idx);
  assert.equal(byId.id, '76561198000000003');
  assert.deepEqual(Array.from(byId.rows, p => p.steamid), ['76561198000000003']);
  const empty = ps.searchPlayers('', idx);
  assert.equal(empty.rows[0].steamid, '76561198000000001');

  const input = el('#playerSearchInput');
  input.value = 'alice';
  ps.choosePlayer('76561198000000002');
  assert.equal(input.value, '');
  assert.deepEqual(opened, ['76561198000000002']);
});
