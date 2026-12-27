const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src', 'renderer', 'topbar.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'src', 'renderer', 'index.html'), 'utf8');

function fakeEl() {
  return {
    children: [],
    hidden: false,
    dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    addEventListener() {},
    replaceChildren(...nodes) {
      this.children = nodes;
    },
    setAttribute(key, value) {
      (this.attrs ||= {})[key] = String(value);
    }
  };
}

function loadTopbar(state) {
  const els = new Map();
  const el = id => {
    if (!els.has(id)) els.set(id, fakeEl());
    return els.get(id);
  };
  const h = (tag, attrs = {}, ...children) => ({ tag, attrs, children: children.flat(Infinity).filter(c => c != null) });
  const ctx = vm.createContext({
    state,
    I18n: { language: 'en' },
    $: sel => el(sel),
    h,
    icon: d => ({ icon: d }),
    avatar: (name, id) => ({ avatar: name, id }),
    api: { env: async () => ({}) },
    document: {
      hidden: false,
      addEventListener() {},
      querySelector: () => fakeEl()
    },
    window: { addEventListener() {} },
    selectPlayer() {},
    showView() {},
    customizeOverview() {}
  });
  vm.runInContext(
    `${source}\nthis.__topbar = { renderStatus, renderMeCard, openMeMenu, closeMeMenu, refreshEnv, startEnvWatch };`,
    ctx
  );
  return { ctx, el, topbar: ctx.__topbar };
}

test('topbar.js loads after app.js and exposes status/menu entrypoints', () => {
  assert.ok(html.indexOf('src="topbar.js"') > html.indexOf('src="app.js"'));
  const { topbar } = loadTopbar({ env: null });
  for (const name of ['renderStatus', 'renderMeCard', 'openMeMenu', 'closeMeMenu', 'refreshEnv', 'startEnvWatch'])
    assert.equal(typeof topbar[name], 'function', `${name} is a global function`);
});

test('renderStatus paints capability rows and renderMeCard shows the selected player', () => {
  const state = {
    env: {
      capabilities: { recording: true },
      cs2Dir: '/cs2',
      cs2Running: true,
      ffmpeg: '/ffmpeg',
      encoder: 'h264_nvenc',
      hlae: { installed: true, version: '2.193.2' },
      outputDir: '/clips',
      mySteamId: '76561198000000000',
      steamUser: { name: 'Me' }
    },
    profile: { name: 'Me', matches: [1, 2] },
    who: null
  };
  const { el, topbar } = loadTopbar(state);
  topbar.renderStatus();
  const status = el('#status').children;
  assert.equal(status.length, 3);
  assert.match(JSON.stringify(status), /Running/);
  assert.match(JSON.stringify(status), /nvvenc|nvenc/);
  assert.match(JSON.stringify(status), /HLAE 2\.193\.2/);
  const who = el('#whoCard').children;
  assert.match(JSON.stringify(who), /"Me"/);
  assert.match(JSON.stringify(who), /2 matches parsed/);

  state.who = '76561198000000001';
  state.other = { name: 'Friend', matches: [1] };
  topbar.renderMeCard();
  assert.match(JSON.stringify(el('#whoCard').children), /Viewing · 1 match/);
});

test('renderStatus delegates to DependencyUI chips when the dependency module is loaded', () => {
  const state = {
    env: {
      capabilities: { recording: true },
      cs2Dir: '/cs2',
      cs2Running: true,
      ffmpeg: '/ffmpeg',
      encoder: 'h264_nvenc',
      hlae: { installed: true, version: '2.193.2' },
      mySteamId: '76561198000000000',
      steamUser: { name: 'Me' }
    },
    profile: { name: 'Me', matches: [1] },
    who: null
  };
  const { ctx, el, topbar } = loadTopbar(state);
  const calls = [];
  ctx.DependencyUI = {
    renderTopbar(statusEl, currentState) {
      assert.equal(currentState, state);
      calls.push(currentState);
      statusEl.replaceChildren({ chip: 'deps' });
    }
  };
  topbar.renderStatus();
  assert.equal(calls.length, 1);
  assert.deepEqual(el('#status').children, [{ chip: 'deps' }]);
  assert.match(JSON.stringify(el('#whoCard').children), /"Me"/);
});
test('gear menu exposes menu semantics, aria-expanded and focus target', () => {
  const state = {
    env: { mySteamId: '76561198000000000' },
    profile: { name: 'Me', matches: [] },
    who: null
  };
  const { el, topbar } = loadTopbar(state);
  topbar.openMeMenu();
  assert.equal(el('#gearBtn').attrs['aria-expanded'], 'true');
  const items = el('#meMenu').children.filter(n => n && n.tag === 'button');
  assert.ok(items.length >= 2);
  for (const item of items) assert.equal(item.attrs.role, 'menuitem');
  assert.ok(items.some(item => item.children.includes('Theme')));
  assert.ok(items.some(item => item.children.includes('Settings')));
  topbar.closeMeMenu();
  assert.equal(el('#gearBtn').attrs['aria-expanded'], 'false');
});
test('refreshEnv accepts a prefetched env snapshot without a second IPC call', async () => {
  const state = { env: null };
  const { ctx, topbar } = loadTopbar(state);
  let calls = 0;
  ctx.api.env = async () => {
    calls++;
    return { cs2Dir: null };
  };
  const preloaded = { cs2Dir: '/cs2', capabilities: { recording: true } };
  await topbar.refreshEnv(preloaded);
  assert.equal(calls, 0);
  assert.equal(state.env.cs2Dir, '/cs2');
  assert.deepEqual(state.env.capabilities, { recording: true });
});

test('gear menu omits the SteamID row without injecting a null text node', () => {
  const state = { env: {}, profile: { name: 'Me', matches: [] }, who: null };
  const { el, topbar } = loadTopbar(state);
  topbar.openMeMenu();
  const nodes = el('#meMenu').children;
  assert.ok(nodes.length >= 2);
  assert.ok(nodes.every(node => node && node.tag === 'button'));
});
