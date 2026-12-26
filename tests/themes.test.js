const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src', 'renderer', 'themes.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'src', 'renderer', 'index.html'), 'utf8');

function loadThemes(extra = {}) {
  const sceneCalls = [];
  const props = new Map();
  const doc = {
    documentElement: {
      style: {
        setProperty: (k, v) => props.set(k, v),
        removeProperty: k => props.delete(k)
      }
    }
  };
  const ctx = vm.createContext({
    state: { settings: { theme: 'demolab' } },
    MAPS: { de_dust2: ['Dust II', '#c9a36b'] },
    Scene: {
      set: (...args) => sceneCalls.push(args),
      patternTile: () => null,
      shotUrl: () => '',
      list: () => Promise.resolve({ maps: {}, teams: [] })
    },
    document: doc,
    localStorage: { getItem: () => null, setItem: () => {} },
    setTimeout: () => 0,
    clearTimeout: () => {},
    ...extra
  });
  vm.runInContext(
    `${source}\nthis.__themes = { THEMES, CUSTOM_THEME, themeById, inkFor, themeColors, applyTheme, pageBackdrop, cssVar, PATTERN_NAMES, themePreview, themeCard, renderThemes };`,
    ctx
  );
  return { ctx, themes: ctx.__themes, sceneCalls, props };
}

test('themes.js loads after app.js and exposes the theme globals', () => {
  assert.ok(html.indexOf('<script src="themes.js"></script>') > html.indexOf('<script src="app.js"></script>'));
  const { themes } = loadThemes();
  for (const name of [
    'THEMES',
    'CUSTOM_THEME',
    'themeById',
    'inkFor',
    'themeColors',
    'applyTheme',
    'pageBackdrop',
    'cssVar',
    'PATTERN_NAMES',
    'themePreview',
    'themeCard',
    'renderThemes'
  ])
    assert.ok(name in themes, `${name} is a global`);
  assert.ok(themes.THEMES.some(t => t.id === 'demolab'));
  assert.ok(themes.THEMES.some(t => t.id === 'dust2' && t.map === 'de_dust2'));
});

test('themeById resolves built-in, map and custom themes into scene descriptors', () => {
  const { ctx, themes } = loadThemes();
  const dust = themes.themeById('dust2');
  assert.equal(dust.map, 'de_dust2');
  assert.equal(dust.scene, 'map');
  assert.equal(dust.shot, 'de_dust2');
  assert.equal(themes.themeById('missing').id, 'demolab');

  ctx.state.settings = { theme: 'custom', themeShots: {}, customTheme: { base: '#111111', accent: '#ff0000', pattern: 'grid' } };
  const custom = themes.themeById('custom');
  assert.equal(custom.id, 'custom');
  assert.equal(custom.name, 'Custom');
  assert.equal(custom.base, '#111111');
  assert.equal(custom.scene, 'pattern');
  assert.equal(themes.themeById('custom', { map: 'de_dust2', shot: 'shot-a.png' }).shot, 'shot-a.png');
});

test('inkFor picks readable accent text colors and themeColors sets/removes CSS variables', () => {
  const { themes, props } = loadThemes();
  assert.equal(themes.inkFor('#ffe500'), '#0a0a0a');
  assert.equal(themes.inkFor('#0b0f13'), '#ffffff');
  themes.themeColors({ base: '#000000', accent: '#ffffff', data: '#123456' });
  assert.equal(props.get('--base'), '#000000');
  assert.equal(props.get('--accent'), '#ffffff');
  assert.equal(props.get('--accent-ink'), '#0a0a0a');
  assert.equal(props.get('--blue'), '#123456');
  themes.themeColors({ base: '#000000', accent: '#000000' });
  assert.equal(props.has('--blue'), false);
});

test('applyTheme updates colors, remembers the theme and marks the backdrop dirty', () => {
  const { themes, sceneCalls } = loadThemes({
    localStorage: { getItem: () => null, setItem: () => {} },
    window: { api: { setWindowIcon: () => Promise.resolve() } }
  });
  const t = themes.themeById('demolab');
  themes.applyTheme(t);
  assert.equal(sceneCalls.length >= 1, true);
  assert.equal(sceneCalls[0][0].id, 'demolab');
});
