const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { Settings } = require('../src/lib/settings');
const ClipTiming = require('../src/lib/clipTiming');

const root = path.join(__dirname, '..');
const settingsUiSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'settings-ui.js'), 'utf8');

function renderSettingsFor(capabilities) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-settings-render-'));
  const settings = new Settings(dir).get();
  let page;
  const h = (tag, attrs = {}, ...children) => ({
    tag,
    attrs: attrs || {},
    children: children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false)
  });
  const context = {
    ClipTiming,
    state: {
      settings,
      env: {
        capabilities,
        assetPins: { hlae: { version: 'v2.193.2' }, ffmpeg: { version: 'N-130505-g065ec55e1d' } },
        assetOverrideWarning: '',
        hlae: { dir: 'C:\\Program Files\\DemoLab\\hlae', installed: true, version: '2.193.2' },
        ffmpeg: 'C:\\Program Files\\DemoLab\\ffmpeg\\ffmpeg.exe',
        encoder: 'h264_nvenc',
        outputDir: 'C:\\Users\\Friend\\Videos\\CS2 Clips',
        cs2Dir: 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Counter-Strike Global Offensive',
        csgoDir: 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Counter-Strike Global Offensive',
        steamUser: { steamid: '76561198000000000', name: 'Friend' }
      },
      update: { current: '1.0.0', installed: true, status: 'current', latest: '1.0.0' },
      hlaeUpdate: null,
      i18n: null
    },
    h,
    renderContent: (_el, _key, ...nodes) => {
      page = nodes[0];
    },
    $: () => ({}),
    row: (label, ctl, hint) => h('row', {}, label, ctl, hint),
    num: (value, onchange, opts = {}) => h('input', { type: 'number', value, ...opts }),
    text: (value, onchange, attrs = {}) => h('input', { type: 'text', value, ...attrs }),
    toggle: (label, on) => h('button', { class: `chip-toggle${on ? ' on' : ''}` }, label),
    select: (value, options, onchange, opts = {}) =>
      h('select', { value, ...opts }, ...(options || []).map(option => h('option', { value: String(option[0]) }, String(option[1])))),
    icon: d => h('span', { icon: d }),
    ICONS: { x: 'x', folder: 'folder' },
    pickSvg: d => h('svg', { icon: d }),
    PICK_ICONS: { monitor: 'monitor', film: 'film', chip: 'chip', users: 'users' },
    trKey: key => key,
    trText: text => text,
    I18n: { resolveLanguage: () => 'en' },
    api: { pickFolder: async () => null, pickFile: async () => null },
    save: async () => {},
    refreshEnv: async () => {},
    loadDemos: async () => {},
    renderSettings: () => {},
    renderDependenciesSettingsCard: () => h('div', { id: 'settings-dependencies-body' }, h('div', { class: 'dep-empty' }, 'Dependencies loaded')),
    DependencyActions: { load: () => {} },
    appUpdateCard: () => h('card', { id: 'updates' }),
    autoProcessCard: () => h('card', { id: 'auto-process' }),
    console
  };
  try {
    const start = settingsUiSource.indexOf('function renderSettings() {');
    assert.ok(start >= 0, 'renderSettings is present');
    vm.createContext(context);
    vm.runInContext(settingsUiSource.slice(start), context);
    context.renderSettings();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return page;
}

const texts = node => {
  if (typeof node === 'string') return [node];
  if (!node?.children) return [];
  return node.children.flatMap(texts);
};

test('Settings renders all Windows-only recording and update cards', () => {
  const page = renderSettingsFor({ platform: 'win32', windows: true, recording: true, updater: true });
  assert.ok(page, 'settings page was rendered');
  const copy = texts(page);
  for (const heading of [
    'Settings',
    'Language',
    'Counter-Strike 2',
    'Demo folders',
    'Output',
    'Performance',
    'Advanced timing & commands',
    'CS2 startup wait'
  ]) {
    assert.ok(copy.includes(heading), `renders "${heading}"`);
  }
  assert.match(JSON.stringify(page), /"value":35/, 'startup wait reads the saved timing value');
  assert.ok(copy.includes('Clip timing'), 'renders Clip timing');
  assert.ok(copy.includes('Before') && copy.includes('After'), 'renders both clip timing fields');
  assert.match(JSON.stringify(page), /"min":1\.5/);
  assert.match(JSON.stringify(page), /"id":"settingsDependenciesCard"/, 'renders the shared Dependencies card');
  assert.match(JSON.stringify(page), /"id":"settings-dependencies-body"/, 'renders the shared dependency list body');
  assert.ok(copy.includes('dependencies.settings_title'), 'localized Dependencies heading');
  assert.ok(copy.includes('dependencies.settings_desc'), 'localized Dependencies description');
  assert.ok(copy.includes('dependencies.settings_recording_note'), 'redirects recording components to the shared view');
  assert.doesNotMatch(JSON.stringify(page), /"id":"recording-components"/, 'no duplicated recording-components control');
  assert.doesNotMatch(JSON.stringify(page), /"id":"hlae-updates"/, 'no duplicated HLAE update row');
  assert.doesNotMatch(JSON.stringify(page), /"id":"pov-hook"/, 'no duplicated POV hook row');
  assert.doesNotMatch(JSON.stringify(page), /"id":"ffmpeg-assets"/, 'no duplicated FFmpeg asset row');
});

test('Settings still renders on Linux capability gating', () => {
  const page = renderSettingsFor({ platform: 'linux', windows: false, recording: false, updater: false });
  const copy = texts(page);
  assert.ok(copy.includes('Settings'));
  assert.ok(copy.includes('Language'));
  assert.equal(copy.includes('Advanced timing & commands'), false);
});

test('packaged Electron includes Hungarian and prefers OS preferred languages', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.deepEqual(pkg.build.electronLanguages.slice().sort(), ['en-US', 'hu']);
  const main = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');
  assert.match(main, /getPreferredSystemLanguages/);
  assert.match(main, /pickSystemLocale\(/);
});
