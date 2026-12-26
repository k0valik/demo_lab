const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const modelSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'dependencies.js'), 'utf8');
const uiSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'dependencies-ui.js'), 'utf8');
const preflightSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'dependencies-preflight.js'), 'utf8');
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
    warnings: [],
    operation: null,
    probe: null,
    license: 'MIT',
    source: `https://github.com/example/${id}`,
    featureGates: ['feature.' + id],
    ...patch
  };
}

function sampleData(overrides = {}) {
  const states = [
    makeState('cs2', { delivery: 'prerequisite', executor: 'external-probe', provenance: 'prerequisite', version: '14160', state: 'ready' }),
    makeState('demoparser2', { delivery: 'bundled', executor: 'bundled-verify', provenance: 'bundled', version: '0.42.0' }),
    makeState('fraglight-engine', { delivery: 'bundled', executor: 'bundled-verify', provenance: 'bundled', version: '0.28.0' }),
    makeState('pov-hook', { delivery: 'bundled', executor: 'bundled-verify', provenance: 'bundled', version: 'hlae-v2.193.2' }),
    makeState('hlae', {
      state: 'missing',
      version: 'v2.193.2',
      action: { type: 'install', reason: 'not-installed' },
      needsAction: true,
      pinned: { version: 'v2.193.2', sha256: 'a'.repeat(64), size: 9137061, url: 'https://github.com/advancedfx/advancedfx/releases/download/v2.193.2/hlae_2_193_2.zip', path: '', source: '', license: 'MIT' },
      source: 'https://github.com/advancedfx/advancedfx/releases/tag/v2.193.2'
    }),
    makeState('ffmpeg', {
      state: 'outdated',
      version: 'N-130505-g065ec55e1d',
      installed: { version: 'N-1', sha256: '', path: '/userdata/ffmpeg/bin/ffmpeg', source: 'managed' },
      probe: { ok: true, version: 'N-1' },
      action: { type: 'update', reason: 'version-mismatch' },
      needsAction: true,
      pinned: { version: 'N-130505-g065ec55e1d', sha256: 'b'.repeat(64), size: 92959975, url: 'https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild/ffmpeg.zip', path: '', source: '', license: 'GPLv3' }
    }),
    makeState('recording-helper', { delivery: 'bundled', executor: 'bundled-verify', provenance: 'bundled', optional: true, version: '22.12.0', state: 'missing', action: { type: 'reinstall-app', reason: 'missing' }, needsAction: false }),
    makeState('replay3d', { delivery: 'bundled', executor: 'bundled-verify', provenance: 'bundled', optional: true, version: '0.1.0', state: 'ready' }),
    makeState('geometry', { optional: true, executor: 'builtin-download', version: '2000955', state: 'missing', provenance: null, action: { type: 'install', reason: 'not-installed' }, needsAction: false }),
    makeState('gegenschlag-engine', { delivery: 'external', executor: 'external-probe', provenance: 'external', optional: true, version: '0.1.0', state: 'missing', action: { type: 'configure-external', reason: 'not-found' }, needsAction: false }),
    makeState('obs', { delivery: 'external', executor: 'external-probe', provenance: 'external', optional: true, version: '33.0.3', state: 'missing', action: { type: 'configure-external', reason: 'not-found' }, needsAction: false }),
    makeState('ocr-small', { delivery: 'external', executor: 'external-probe', optional: true, version: '664a945', state: 'declined', action: { type: 'enable', reason: 'user-declined' }, needsAction: false }),
    makeState('ocr-medium', { delivery: 'external', executor: 'external-probe', optional: true, version: '664a945', state: 'missing', action: { type: 'configure-external', reason: 'not-found' }, needsAction: false }),
    makeState('ocr-mnn', { delivery: 'external', executor: 'external-probe', optional: true, version: '3.6.1', state: 'missing', action: { type: 'configure-external', reason: 'not-found' }, needsAction: false })
  ];
  for (const [id, patch] of Object.entries(overrides)) {
    const found = states.find(item => item.id === id);
    if (found) Object.assign(found, patch);
  }
  const byId = Object.fromEntries(states.map(state => [state.id, state]));
  const summary = {
    overall: 'attention',
    attentionCount: states.filter(item => !item.optional && item.state !== 'ready').length,
    attentionRequired: states.filter(item => !item.optional && item.state !== 'ready').length,
    attentionOptional: 0,
    counts: {},
    byId
  };
  return {
    platformKey: 'win32-x64',
    release: { name: 'CS2 DemoLab', version: '1.0.1' },
    checkedAt: 1700000000000,
    states,
    summary,
    errors: {},
    capabilities: { fraglightAssets: true, builtinDownload: true }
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
    querySelectorAll() {
      return [];
    },
    focus() {},
    scrollIntoView() {}
  };
}

function loadPreflight({ language = 'en', data = sampleData() } = {}) {
  const state = {
    env: { capabilities: { recording: true } },
    view: 'overview',
    dependencies: {
      data,
      loaded: true,
      loading: false,
      checking: false,
      busy: false,
      open: false,
      focus: 'all',
      progress: {},
      logs: {},
      lastErrors: {},
      onChange: null
    }
  };
  const elements = new Map([
    ['#status', fakeEl('status')],
    ['#dependencyCenter', fakeEl('dependencyCenter')],
    ['#settingsDependenciesBody', fakeEl('settingsDependenciesBody')]
  ]);
  const apiCalls = [];
  const preferenceCalls = [];
  let modalContent = null;
  let modalOptions = null;
  let copied = '';
  const api = {
    onDependenciesUpdate: () => () => {},
    dependenciesState: async () => state.dependencies.data,
    dependenciesCheck: async () => {
      apiCalls.push({ check: true });
      return state.dependencies.data;
    },
    dependenciesUpdate: async input => {
      apiCalls.push({ update: input });
      return { updated: input.ids || [], failed: [], results: {}, state: state.dependencies.data };
    },
    dependenciesSetPreference: async input => {
      preferenceCalls.push(input);
      return state.dependencies.data;
    }
  };
  const toasts = [];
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
    h: (tag, attrs = {}, ...children) => ({
      tag,
      attrs: attrs || {},
      children: children.flat(Infinity).filter(child => child !== null && child !== undefined && child !== false)
    }),
    icon: d => ({ icon: d }),
    ICONS: { x: 'x' },
    toast: (msg, kind) => toasts.push({ msg, kind }),
    copyText: async text => {
      copied = text;
    },
    renderDetail: () => {},
    modal: (content, opts = {}) => {
      modalContent = content;
      modalOptions = opts;
    },
    closeModal: () => {
      modalContent = null;
      modalOptions = null;
    },
    document: {
      activeElement: null,
      querySelector: sel => elements.get(sel) || null,
      addEventListener: () => {}
    },
    console
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(modelSource, context);
  vm.runInContext(uiSource, context);
  vm.runInContext(`${preflightSource}\nthis.__preflight = DependencyPreflight;`, context);
  const preflight = context.__preflight;
  const ui = context.DependencyUI;
  const actions = context.DependencyActions;
  const model = context.DependencyModel;

  const textOf = node => {
    if (node === null || node === undefined) return '';
    if (typeof node === 'string') return node;
    if (node.__i18nKey) return context.trKey(node.__i18nKey, node.vars);
    if (Array.isArray(node)) return node.map(textOf).join(' ');
    if (node.children) return node.children.map(textOf).join(' ');
    if (node.msg) return node.msg;
    return '';
  };
  const all = (node, pred, out = []) => {
    if (!node || typeof node !== 'object') return out;
    if (pred(node)) out.push(node);
    for (const child of node.children || []) all(child, pred, out);
    return out;
  };
  const setData = next => {
    state.dependencies.data = next;
    state.dependencies.loaded = true;
    actions.applyState(next);
  };
  return {
    context,
    preflight,
    ui,
    actions,
    model,
    state,
    elements,
    apiCalls,
    preferenceCalls,
    toasts,
    textOf,
    all,
    setData,
    getModal: () => modalContent,
    getModalOptions: () => modalOptions,
    getCopied: () => copied,
    fireModalClose: () => {
      const cb = modalOptions?.onClose;
      if (typeof cb === 'function') cb();
    }
  };
}

const findButton = (h, label) => h.all(h.getModal(), node => node.tag === 'button' && h.textOf(node).includes(label))[0];
const findAction = (h, action, id = null) =>
  h.all(
    h.getModal(),
    node =>
      node.tag === 'button' &&
      node.attrs?.['data-dep-action'] === action &&
      (id === null || node.attrs?.['data-dep-id'] === id)
  )[0];

test('preflight model classifies required/optional dependencies, aliases and stub features', () => {
  const h = loadPreflight();
  const recording = h.preflight.build('recording', sampleData(), {});
  assert.equal(recording.id, 'recording');
  assert.deepEqual(
    Array.from(recording.required, item => item.id),
    ['fraglight-engine', 'pov-hook', 'hlae', 'ffmpeg', 'cs2']
  );
  assert.deepEqual(
    Array.from(recording.optional, item => item.id),
    ['recording-helper']
  );
  assert.equal(recording.ready, false);
  assert.deepEqual(Array.from(recording.blockers, item => item.id), ['hlae', 'ffmpeg']);
  assert.deepEqual(Array.from(recording.actionableIds), ['hlae', 'ffmpeg']);
  assert.equal(recording.totalSize, 9137061 + 92959975);
  assert.equal(recording.optionalWarnings.length, 1);

  const economy = h.preflight.build('economy', sampleData(), {});
  assert.deepEqual(Array.from(economy.required, item => item.id), ['gegenschlag-engine']);
  assert.deepEqual(Array.from(economy.optional, item => item.id), ['obs', 'ocr-small', 'ocr-medium', 'ocr-mnn']);
  assert.equal(economy.actionableIds.length, 0, 'external Gegenschlag has no fake download action');
  const capture = h.preflight.build('capture', sampleData(), {});
  assert.deepEqual(Array.from(capture.required, item => item.id), ['gegenschlag-engine', 'obs']);
  const replay = h.preflight.build('replay3d', sampleData(), {});
  assert.deepEqual(Array.from(replay.required, item => item.id), ['replay3d', 'cs2']);
  assert.deepEqual(Array.from(replay.optional, item => item.id), ['geometry']);
  assert.equal(replay.ready, true, 'geometry is optional for 3D replay');
  const ocr = h.preflight.build('ocr', sampleData(), {});
  assert.equal(ocr.required.length, 0);
  assert.equal(ocr.optional.length, 3);
  assert.equal(ocr.feature.noteKey, 'dependencies.preflight_ocr_note');
  assert.equal(ocr.ready, true, 'OCR/vision is a future optional stub and never blocks');
  const geometry = h.preflight.build('geometry', sampleData(), {});
  assert.deepEqual(Array.from(geometry.required, item => item.id), ['geometry']);
  assert.equal(h.preflight.normalizeFeature('highlight').id, 'recording');
  assert.equal(h.preflight.normalizeFeature('obs-capture').id, 'capture');
  assert.equal(h.preflight.normalizeFeature('nope'), null);
});

test('gate returns true without a modal when ready or when state is unavailable', async () => {
  const h = loadPreflight();
  const readyData = sampleData({ hlae: { state: 'ready', action: null, needsAction: false }, ffmpeg: { state: 'ready', action: null, needsAction: false } });
  h.setData(readyData);
  assert.equal(await h.preflight.gate('recording'), true);
  assert.equal(h.getModal(), null);

  const empty = loadPreflight({ data: null });
  assert.equal(await empty.preflight.gate('recording'), true);
  assert.equal(empty.getModal(), null);
});

test('gate opens a focus-trapped preflight modal listing required/optional provenance and actions without auto-download', async () => {
  const h = loadPreflight({ language: 'hu' });
  let resolved = null;
  const pending = h.preflight.gate('recording').then(value => {
    resolved = value;
    return value;
  });
  await new Promise(r => setImmediate(r));
  assert.equal(resolved, null, 'gate waits for user action');
  const modal = h.getModal();
  assert.ok(modal, 'preflight modal opened');
  assert.equal(modal.attrs['data-dep-dialog'] + '', 'preflight-recording');
  assert.equal(modal.attrs['data-dep-feature'], 'recording');
  const text = h.textOf(modal);
  assert.match(text, /A felvétel beállítása figyelmet igényel/);
  assert.match(text, /Ehhez a funkcióhoz kötelező/);
  assert.match(text, /Opcionális komponensek/);
  assert.match(text, /HLAE \(Windows felvételi injector\)/);
  assert.match(text, /FFmpeg \(FFmpeg-Builds\)/);
  assert.match(text, /Rögzített: v2\.193\.2/);
  assert.match(text, /8\.7 MB/);
  assert.match(text, /Licenc: MIT/);
  assert.match(text, /Funkciók:/);
  assert.match(text, /github\.com\/advancedfx\/advancedfx/);
  assert.match(text, /Semmi sem töltődik le automatikusan/);
  assert.match(text, /2 kötelező komponens igényel műveletet/);
  assert.equal(h.apiCalls.length, 0, 'opening the modal never starts downloads/checks');
  assert.equal(typeof h.getModalOptions().onClose, 'function');
  const install = findAction(h, 'preflight-install');
  assert.ok(install);
  assert.match(h.textOf(install), /Kötelező telepítése\/frissítése \(2 · 97\.4 MB\)/);
  const openCenter = findAction(h, 'preflight-open-center');
  assert.ok(openCenter);
  const close = findAction(h, 'preflight-close');
  assert.ok(close);
  // Escape/backdrop (shared modal onClose) resolves the gate as cancelled.
  h.fireModalClose();
  assert.equal(await pending, false);
  assert.equal(h.preflight.activeFeature(), null);
});

test('install/update required only targets required actionable downloads, shows progress errors and resolves after ready', async () => {
  const h = loadPreflight();
  let resolveGate;
  const pending = h.preflight.gate('recording').then(value => {
    resolveGate = value;
    return value;
  });
  await new Promise(r => setImmediate(r));
  const install = findAction(h, 'preflight-install');
  await install.attrs.onclick();
  assert.equal(h.apiCalls.filter(call => call.update).length, 1);
  assert.deepEqual(Array.from(h.apiCalls.find(call => call.update).update.ids), ['hlae', 'ffmpeg']);
  assert.equal(resolveGate, undefined, 'still waiting until state becomes ready');

  // A failed row shows a retryable error inside the modal (no download happened silently).
  const failed = sampleData({ hlae: { state: 'error', reason: 'operation-failed', error: 'checksum mismatch', action: { type: 'install', reason: 'retry' }, needsAction: true } });
  h.state.dependencies.lastErrors = { hlae: 'checksum mismatch' };
  h.actions.applyState(failed);
  assert.ok(h.getModal(), 'error keeps modal open');
  assert.match(h.textOf(h.getModal()), /checksum mismatch/);
  const retry = findAction(h, 'update', 'hlae');
  assert.ok(retry && retry.attrs.disabled === undefined);
  assert.ok(findAction(h, 'preflight-check'));
  assert.equal(typeof findAction(h, 'preflight-check').attrs.onclick, 'function');

  // Per-row install button targets only that row.
  h.apiCalls.length = 0;
  await findAction(h, 'update', 'hlae').attrs.onclick();
  assert.deepEqual(Array.from(h.apiCalls[0].update.ids), ['hlae']);

  // Once all required deps are ready the gate resolves true and the modal closes.
  const ready = sampleData({ hlae: { state: 'ready', action: null, needsAction: false }, ffmpeg: { state: 'ready', action: null, needsAction: false } });
  h.setData(ready);
  await new Promise(r => setImmediate(r));
  assert.equal(await pending, true);
  assert.equal(h.getModal(), null);
  assert.equal(h.preflight.activeFeature(), null);
});

test('preflight exposes enable, use-existing, check/open center and optional actions', async () => {
  const h = loadPreflight();
  await h.preflight.open('economy');
  let text = h.textOf(h.getModal());
  assert.match(text, /Live Economy setup needs attention/);
  assert.match(text, /Gegenschlag live economy engine/);
  assert.match(text, /OBS Studio \(display capture\)/);
  assert.match(text, /PP-OCRv6 small OCR models/);
  const useExisting = findAction(h, 'use-existing', 'gegenschlag-engine');
  assert.ok(useExisting);
  await useExisting.attrs.onclick();
  assert.equal(h.apiCalls.filter(call => call.check).length, 1, 'Use existing performs a local re-check only');

  // Optional declined item exposes Enable via the narrow preference API.
  h.actions.applyState(sampleData());
  await h.preflight.open('ocr');
  text = h.textOf(h.getModal());
  assert.match(text, /OCR \/ vision dependencies \(future\)/);
  assert.match(text, /Interfaces and stubs only today/);
  const enable = findAction(h, 'enable', 'ocr-small');
  assert.ok(enable);
  await enable.attrs.onclick();
  assert.deepEqual(JSON.parse(JSON.stringify(h.preferenceCalls.at(-1))), { id: 'ocr-small', declined: false });

  // Open Dependency Center closes the modal and focuses the matching feature group.
  await findAction(h, 'preflight-open-center').attrs.onclick();
  assert.equal(h.getModal(), null);
  assert.equal(h.state.dependencies.open, true);
  assert.equal(h.state.dependencies.focus, 'economy');
});

test('openForError maps feature errors to preflight modals and ignores unrelated errors', async () => {
  const h = loadPreflight();
  assert.equal(h.preflight.openForError(new Error('HLAE_MISSING: HLAE is not installed'), { feature: 'recording' }), true);
  await new Promise(r => setImmediate(r));
  assert.ok(h.getModal());
  assert.match(h.textOf(h.getModal()), /HLAE is not installed/);
  h.context.DependencyPreflight.closeActive(false);
  assert.equal(h.getModal(), null);

  assert.equal(h.preflight.openForError(new Error('FFMPEG_MISSING: FFmpeg is not installed')), true);
  await new Promise(r => setImmediate(r));
  assert.ok(h.getModal());
  h.context.DependencyPreflight.closeActive(false);

  assert.equal(h.preflight.openForError(new Error('GEGENSCHLAG_ENGINE_MISSING: engine not found')), true);
  await new Promise(r => setImmediate(r));
  assert.equal(h.getModal().attrs['data-dep-feature'], 'economy');
  h.context.DependencyPreflight.closeActive(false);

  assert.equal(h.preflight.openForError(new Error('OBS_VERSION_UNEXPECTED: OBS 32.1.0')), true);
  await new Promise(r => setImmediate(r));
  assert.equal(h.getModal().attrs['data-dep-feature'], 'capture');
  h.context.DependencyPreflight.closeActive(false);

  assert.equal(h.preflight.openForError(new Error('Something unrelated failed')), false);

  // Localized error messages keep their stable code; map by code as well as text.
  const coded = Object.assign(new Error('A felvételi motor nem támogatja a kamerát'), { code: 'CAMERA_V2_UNSUPPORTED' });
  assert.equal(h.preflight.openForError(coded, { feature: 'recording' }), true);
  await new Promise(r => setImmediate(r));
  assert.equal(h.getModal().attrs['data-dep-feature'], 'recording');
  h.context.DependencyPreflight.closeActive(false);
});

test('open() shows ready state without blocking and close button closes it', async () => {
  const h = loadPreflight();
  const ready = sampleData({ hlae: { state: 'ready', action: null, needsAction: false }, ffmpeg: { state: 'ready', action: null, needsAction: false } });
  h.setData(ready);
  const built = await h.preflight.open('recording');
  assert.equal(built.ready, true);
  assert.match(h.textOf(h.getModal()), /All required dependencies are ready/);
  await findAction(h, 'preflight-close').attrs.onclick();
  assert.equal(h.getModal(), null);
  assert.equal(h.preflight.activeFeature(), null);
});

test('preflight catalog keys exist with EN/HU parity', () => {
  for (const key of [
    'preflight_recording_title',
    'preflight_recording_desc',
    'preflight_economy_title',
    'preflight_economy_desc',
    'preflight_capture_title',
    'preflight_capture_desc',
    'preflight_geometry_title',
    'preflight_geometry_desc',
    'preflight_replay3d_title',
    'preflight_replay3d_desc',
    'preflight_ocr_title',
    'preflight_ocr_desc',
    'preflight_ocr_note',
    'preflight_required_title',
    'preflight_optional_title',
    'preflight_ready',
    'preflight_blocked_summary',
    'preflight_install_required',
    'preflight_install_required_title',
    'preflight_updating',
    'preflight_waiting',
    'preflight_open_center',
    'preflight_close',
    'preflight_use_existing',
    'preflight_use_existing_title',
    'preflight_open_button',
    'preflight_error_prefix',
    'preflight_optional_note'
  ]) {
    assert.ok(entries[`dependencies.${key}`], `dependencies.${key} exists`);
    assert.ok(entries[`dependencies.${key}`].hu.trim().length > 0);
  }
});
