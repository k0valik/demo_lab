const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const modelSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'dependencies.js'), 'utf8');
const uiSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'dependencies-ui.js'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'src', 'locales', 'en-hu.json'), 'utf8'));
const entries = {};
for (const [group, values] of Object.entries(catalog)) {
  if (group.startsWith('_') || !values || typeof values !== 'object' || Array.isArray(values)) continue;
  for (const [key, value] of Object.entries(values)) {
    if (key.startsWith('_') || !value || typeof value !== 'object' || typeof value.en !== 'string') continue;
    entries[`${group}.${key}`] = value;
  }
}
const interpolate = (text, vars) =>
  String(text).replace(/\{([A-Za-z0-9_]+)\}/g, (match, name) => (vars && vars[name] !== undefined ? String(vars[name]) : match));

function makeState(id, patch = {}) {
  return {
    id,
    title: id,
    optional: false,
    delivery: 'download',
    executor: 'fraglight-assets',
    version: '1.0.0',
    pinned: { version: '1.0.0', sha256: 'a'.repeat(64), size: 1024 * 1024, url: `https://example.invalid/${id}.zip`, path: '', source: '', license: 'MIT' },
    installed: null,
    state: 'ready',
    provenance: 'managed',
    action: null,
    needsAction: false,
    blocked: false,
    blockedReason: '',
    reason: '',
    error: '',
    operation: null,
    probe: null,
    license: 'MIT',
    source: `https://github.com/example/${id}`,
    featureGates: ['feature.' + id],
    ...patch
  };
}

function sampleData() {
  const states = [
    makeState('cs2', { delivery: 'prerequisite', executor: 'external-probe', provenance: 'prerequisite', version: '14160', source: 'https://store.steampowered.com/app/730/', pinned: { version: 'installed', sha256: '', size: 0, url: '', path: '', source: '', license: 'Valve' } }),
    makeState('demoparser2', { delivery: 'bundled', executor: 'bundled-verify', provenance: 'bundled', version: '0.42.0' }),
    makeState('fraglight-engine', { delivery: 'bundled', executor: 'bundled-verify', provenance: 'bundled', version: '0.28.0', state: 'incompatible', reason: 'protocol-mismatch', action: { type: 'reinstall-app' }, needsAction: true }),
    makeState('pov-hook', { delivery: 'bundled', executor: 'bundled-verify', provenance: 'bundled', version: 'hlae-v2.193.2' }),
    makeState('hlae', {
      state: 'outdated',
      version: 'v2.193.2',
      installed: { version: 'v2.193.1', path: '/userdata/hlae/HLAE.exe', source: 'managed' },
      probe: { ok: true, version: 'v2.193.1', missingFiles: [] },
      action: { type: 'update', reason: 'version-mismatch' },
      needsAction: true,
      pinned: { version: 'v2.193.2', sha256: 'a'.repeat(64), size: 9137061, url: 'https://github.com/advancedfx/advancedfx/releases/download/v2.193.2/hlae_2_193_2.zip', path: '', source: '', license: 'MIT' },
      source: 'https://github.com/advancedfx/advancedfx/releases/tag/v2.193.2'
    }),
    makeState('ffmpeg', {
      state: 'missing',
      version: 'N-130505-g065ec55e1d',
      action: { type: 'install', reason: 'not-installed' },
      needsAction: true,
      pinned: { version: 'N-130505-g065ec55e1d', sha256: 'b'.repeat(64), size: 92959975, url: 'https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-12-21-12-44/ffmpeg-N-130505-g065ec55e1d-win64-gpl-shared.zip', path: '', source: '', license: 'GPLv3' }
    }),
    makeState('recording-helper', { delivery: 'bundled', executor: 'bundled-verify', provenance: 'bundled', optional: true, version: '22.12.0', state: 'missing', action: { type: 'reinstall-app' }, needsAction: false }),
    makeState('replay3d', { delivery: 'bundled', executor: 'bundled-verify', provenance: 'bundled', optional: true, version: '0.1.0' }),
    makeState('geometry', { optional: true, executor: 'builtin-download', version: '2000955', state: 'missing', provenance: null, action: { type: 'install' }, needsAction: false }),
    makeState('gegenschlag-engine', { delivery: 'external', executor: 'external-probe', provenance: 'external', optional: true, version: '0.1.0', state: 'ready', source: 'https://github.com/k0vaclanker/Gegenschlag' }),
    makeState('obs', { delivery: 'external', executor: 'external-probe', provenance: 'external', optional: true, version: '33.0.3', state: 'missing', action: { type: 'configure-external' }, needsAction: false }),
    makeState('ocr-small', { delivery: 'external', executor: 'external-probe', provenance: 'external', optional: true, version: '664a945', state: 'declined', action: { type: 'enable' }, needsAction: false }),
    makeState('ocr-medium', { delivery: 'external', executor: 'external-probe', provenance: 'external', optional: true, version: '664a945', state: 'missing', action: { type: 'configure-external' }, needsAction: false }),
    makeState('ocr-mnn', { delivery: 'external', executor: 'external-probe', provenance: 'external', optional: true, version: '3.6.1', state: 'missing', action: { type: 'configure-external' }, needsAction: false })
  ];
  const byId = Object.fromEntries(states.map(state => [state.id, state]));
  return {
    platformKey: 'win32-x64',
    release: { name: 'CS2 DemoLab', version: '1.0.1' },
    checkedAt: 1700000000000,
    states,
    summary: { overall: 'attention', attentionCount: 2, attentionRequired: 2, attentionOptional: 0, byId },
    errors: { hlae: 'local check failed once' }
  };
}

function fakeEl(id) {
  const classes = new Set();
  return {
    id,
    children: [],
    attrs: {},
    classList: {
      toggle(name, on) {
        if (on === undefined) classes.has(name) ? classes.delete(name) : classes.add(name);
        else if (on) classes.add(name);
        else classes.delete(name);
      },
      contains: name => classes.has(name)
    },
    setAttribute(name, value) {
      this.attrs[name] = String(value);
    },
    replaceChildren(...nodes) {
      this.children = nodes.flat(Infinity).filter(node => node !== null && node !== undefined && node !== false);
    },
    querySelector() {
      return null;
    },
    focus() {},
    scrollIntoView() {}
  };
}

function loadUi({ language = 'en' } = {}) {
  const state = { env: {}, view: 'overview', dependencies: { data: sampleData(), loaded: true, loading: false, open: true, focus: 'all', busy: false, checking: false, progress: {}, logs: {}, lastErrors: {} } };
  const elements = new Map([
    ['#status', fakeEl('status')],
    ['#dependencyCenter', fakeEl('dependencyCenter')],
    ['#settingsDependenciesBody', fakeEl('settingsDependenciesBody')]
  ]);
  const listeners = new Map();
  const apiCalls = [];
  const api = {
    onDependenciesUpdate: () => () => {},
    dependenciesState: async () => sampleData(),
    dependenciesCheck: async () => sampleData(),
    dependenciesUpdate: async input => {
      apiCalls.push(input);
      return { updated: input.ids || [], failed: [], results: {}, state: sampleData() };
    }
  };
  const toasts = [];
  let modalContent = null;
  const context = {
    state,
    api,
    trKey: (key, vars) => {
      const entry = entries[key];
      assert.ok(entry, `catalog key ${key} exists`);
      return interpolate(language === 'hu' ? entry.hu : entry.en, vars);
    },
    loc: key => ({ __i18nKey: key }),
    hL: (tag, attrs = {}, ...children) => ({
      tag,
      attrs: attrs || {},
      children: children.flat(Infinity).filter(child => child !== null && child !== undefined && child !== false)
    }),
    icon: d => ({ icon: d }),
    ICONS: { x: 'x' },
    toast: (msg, kind) => toasts.push({ msg, kind }),
    modal: content => {
      modalContent = content;
    },
    closeModal: () => {
      modalContent = null;
    },
    document: {
      querySelector: sel => elements.get(sel) || null,
      addEventListener: (name, fn) => listeners.set(name, fn)
    },
    console
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(modelSource, context);
  vm.runInContext(`${uiSource}\nthis.__ui = DependencyUI; this.__renderCard = renderDependenciesSettingsCard;`, context);
  const ui = context.__ui;
  const model = context.DependencyModel;
  const actions = context.DependencyActions;
  const textOf = node => {
    if (node === null || node === undefined) return '';
    if (typeof node === 'string') return node;
    if (node.__i18nKey) return context.trKey(node.__i18nKey, node.vars);
    if (Array.isArray(node)) return node.map(textOf).join(' ');
    return (node.children || []).map(textOf).join(' ');
  };
  const all = (node, pred, out = []) => {
    if (!node || typeof node !== 'object') return out;
    if (pred(node)) out.push(node);
    for (const child of node.children || []) all(child, pred, out);
    return out;
  };
  return { context, ui, model, actions, state, elements, listeners, apiCalls, toasts, textOf, all, getModal: () => modalContent };
}

test('Dependency Center renders chips, popover groups, provenance, actions and progress/log/error states', () => {
  const h = loadUi();
  const status = h.elements.get('#status');
  h.ui.renderTopbar(status, h.state);
  assert.equal(status.children.length, 7);
  assert.equal(status.attrs['aria-label'], 'Dependencies');
  const rec = status.children.find(chip => chip.attrs['data-chip'] === 'rec');
  assert.equal(rec.attrs['aria-haspopup'], 'dialog');
  assert.match(h.textOf(rec), /Rec/);
  assert.equal(rec.attrs['aria-label'], rec.attrs.title);
  assert.match(rec.attrs.title, /incompatible|missing|attention|feature|Rec:/i);
  const deps = status.children.find(chip => chip.attrs['data-chip'] === 'deps');
  assert.equal(deps.children.some(child => child.attrs?.class?.includes('dep-chip-count')), true);
  assert.equal(h.textOf(deps).includes('2'), true);

  h.state.dependencies.focus = 'recording';
  h.ui.renderPopover();
  const center = h.elements.get('#dependencyCenter');
  assert.equal(center.classList.contains('hidden'), false);
  const popText = h.textOf(center.children);
  assert.match(popText, /Dependencies/);
  assert.match(popText, /Pinned by DemoLab 1\.0\.1/);
  assert.match(popText, /Check again \(local\)/);
  assert.match(popText, /Update components/);
  assert.match(popText, /Update to v2\.193\.2/);
  assert.match(popText, /Install N-130505-g065ec55e1d/);
  assert.match(popText, /Included with DemoLab/);
  assert.match(popText, /Automatic download is not available yet/);
  assert.match(popText, /Nothing is downloaded automatically/);
  const rows = h.all(center, node => node.tag === 'div' && typeof node.attrs?.class === 'string' && node.attrs.class.split(' ').includes('dep-row'));
  assert.equal(rows.length, 14);
  const hlaeRow = rows.find(row => row.attrs['data-dep-id'] === 'hlae');
  assert.match(h.textOf(hlaeRow), /HLAE \(Windows recording injector\)/);
  assert.match(h.textOf(hlaeRow), /Installed v2\.193\.1/);
  assert.match(h.textOf(hlaeRow), /local check failed once/);
  const updateBtn = h.all(hlaeRow, node => node.tag === 'button' && node.attrs['data-dep-action'] === 'update')[0];
  assert.ok(updateBtn);
  assert.equal(updateBtn.attrs.disabled, undefined);
  const geometryRow = rows.find(row => row.attrs['data-dep-id'] === 'geometry');
  const geometryBtn = h.all(geometryRow, node => node.tag === 'button')[0];
  assert.equal(geometryBtn.attrs.disabled, true);
  assert.match(h.textOf(geometryRow), /Optional/);

  h.state.dependencies.progress.hlae = { progress: 0.5, step: 'download' };
  h.state.dependencies.logs.hlae = ['verified bytes'];
  h.state.dependencies.data.states.find(state => state.id === 'hlae').operation = { phase: 'downloading', progress: 0.5, step: 'download' };
  h.state.dependencies.data.states.find(state => state.id === 'hlae').state = 'updating';
  h.ui.renderPopover();
  const updatingText = h.textOf(h.elements.get('#dependencyCenter').children);
  assert.match(updatingText, /Updating… 50%/);
  assert.match(updatingText, /verified bytes/);
  assert.equal(
    h.all(h.elements.get('#dependencyCenter'), node => node.attrs?.class === 'dep-progress-fill').length > 0,
    true
  );
});

test('Dependency Center supports Hungarian copy, Settings card body and consent confirmation modal', async () => {
  const h = loadUi({ language: 'hu' });
  h.ui.renderPopover();
  const popText = h.textOf(h.elements.get('#dependencyCenter').children);
  assert.match(popText, /Függőségek/);
  assert.match(popText, /Utolsó helyi ellenőrzés/);
  assert.match(popText, /Újraellenőrzés \(helyi\)/);
  assert.match(popText, /HLAE \(Windows felvételi injector\)/);
  assert.match(popText, /Külső telepítés/);

  const card = h.context.renderDependenciesSettingsCard();
  assert.equal(card.attrs.id, 'settingsDependenciesBody');
  assert.match(h.textOf(card), /A DemoLab 1\.0\.1 rögzíti/);
  assert.match(h.textOf(card), /Utolsó helyi ellenőrzés/);
  h.elements.get('#settingsDependenciesBody').replaceChildren(...card.children);

  h.ui.confirmUpdate(['hlae', 'ffmpeg', 'geometry']);
  const modal = h.getModal();
  assert.ok(modal, 'confirmation modal built');
  assert.match(h.textOf(modal), /Frissítsük a kijelölt függőségeket/);
  const boxes = h.all(modal, node => node.tag === 'input');
  assert.equal(boxes.length, 2, 'only sidecar-managed download candidates are offered');
  const submit = h.all(modal, node => node.tag === 'button' && node.attrs['data-dep-action'] === 'confirm-update-submit')[0];
  assert.ok(submit);
  await submit.attrs.onclick();
  assert.equal(h.apiCalls.length, 1);
  assert.deepEqual(Array.from(h.apiCalls[0].ids), ['hlae', 'ffmpeg']);
  assert.equal(h.state.dependencies.busy, false);

  h.state.dependencies.data.states.find(state => state.id === 'ffmpeg').state = 'ready';
  h.state.dependencies.data.states.find(state => state.id === 'ffmpeg').action = null;
  h.ui.updateSettingsCard();
  assert.equal(h.elements.get('#settingsDependenciesBody').children.length > 0, true);

  const escape = h.listeners.get('keydown');
  h.state.dependencies.open = true;
  escape({ key: 'Escape' });
  assert.equal(h.state.dependencies.open, false);
  const outside = h.listeners.get('mousedown');
  h.state.dependencies.open = true;
  outside({ target: { closest: () => null } });
  assert.equal(h.state.dependencies.open, false);
});
