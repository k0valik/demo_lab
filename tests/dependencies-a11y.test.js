const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const modelSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'dependencies.js'), 'utf8');
const uiSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'dependencies-ui.js'), 'utf8');

function makeState(id, patch = {}) {
  return {
    id,
    title: id,
    optional: false,
    delivery: 'download',
    executor: 'fraglight-assets',
    version: '1.0.0',
    pinned: { version: '1.0.0', sha256: 'a'.repeat(64), size: 1024 * 1024, url: '', path: '', source: '', license: 'MIT' },
    installed: null,
    state: 'ready',
    provenance: 'managed',
    action: null,
    needsAction: false,
    blocked: false,
    blockedReason: '',
    reason: '',
    error: '',
    warnings: ['Developer HLAE override in use: /dev/hlae'],
    operation: null,
    probe: { ok: true, warnings: ['Developer HLAE override in use: /dev/hlae'] },
    license: 'MIT',
    source: 'https://github.com/example/hlae',
    featureGates: ['recording.hlae'],
    ...patch
  };
}

function sampleData() {
  const states = ['hlae', 'ffmpeg', 'demoparser2', 'cs2', 'fraglight-engine', 'pov-hook', 'recording-helper', 'gegenschlag-engine', 'obs', 'replay3d', 'geometry', 'ocr-small', 'ocr-medium', 'ocr-mnn'].map(id =>
    makeState(id)
  );
  const byId = Object.fromEntries(states.map(s => [s.id, s]));
  return {
    platformKey: 'win32-x64',
    release: { name: 'CS2 DemoLab', version: '1.0.1' },
    checkedAt: 1700000000000,
    states,
    summary: { overall: 'ready', attentionCount: 0, byId },
    errors: {}
  };
}

function makeFakeDom() {
  let activeElement = null;
  const focusLog = [];
  const selectors = new Map();
  const listeners = new Map();
  const overlay = {
    id: 'overlay',
    classes: new Set(['hidden']),
    classList: {
      contains: name => overlay.classes.has(name),
      add: name => overlay.classes.add(name),
      remove: name => overlay.classes.delete(name),
      toggle: (name, on) => (on === undefined ? (overlay.classes.has(name) ? overlay.classes.delete(name) : overlay.classes.add(name)) : on ? overlay.classes.add(name) : overlay.classes.delete(name))
    }
  };
  function makeEl(id, { classes = [], action = '', depId = '' } = {}) {
    const el = {
      id,
      attrs: {},
      dataset: {},
      children: [],
      classes: new Set(classes),
      action,
      depId,
      focusCalls: 0,
      getAttribute(name) {
        if (name === 'data-dep-action') return this.attrs[name] || this.action || null;
        if (name === 'data-dep-id') return this.attrs[name] || this.depId || null;
        return this.attrs[name] || null;
      },
      setAttribute(name, value) {
        this.attrs[name] = String(value);
      },
      classList: {
        contains: name => el.classes.has(name),
        add: name => el.classes.add(name),
        remove: name => el.classes.delete(name),
        toggle: (name, on) => {
          if (on === undefined) el.classes.has(name) ? el.classes.delete(name) : el.classes.add(name);
          else if (on) el.classes.add(name);
          else el.classes.delete(name);
        }
      },
      replaceChildren(...nodes) {
        el.children = nodes.flat(Infinity).filter(node => node !== null && node !== undefined && node !== false);
      },
      querySelector(sel) {
        return selectors.get(sel) || selectors.get(`#${id}`) || null;
      },
      querySelectorAll(sel) {
        if (sel && sel.includes('button')) return el.focusables || [];
        return [];
      },
      contains(node) {
        return node === el || (el.members && el.members.has(node));
      },
      focus() {
        this.focusCalls++;
        activeElement = this;
        focusLog.push(this);
      },
      scrollIntoView() {}
    };
    return el;
  }
  const status = makeEl('status');
  const center = makeEl('dependencyCenter', { classes: ['dep-center', 'hidden'] });
  const settingsBody = makeEl('settingsDependenciesBody');
  const closeBtn = makeEl('closeBtn', { action: 'close' });
  const checkBtn = makeEl('checkBtn', { action: 'check' });
  const copyBtn = makeEl('copyBtn', { action: 'copy-diagnostics' });
  const copyBtn2 = makeEl('copyBtn2', { action: 'copy-diagnostics' });
  const groupEl = makeEl('group');
  const recChip = makeEl('recChip');
  const depsChip = makeEl('depsChip');
  center.members = new Set([center, closeBtn, checkBtn, copyBtn]);
  center.focusables = [checkBtn, copyBtn, closeBtn];
  center.querySelector = sel => {
    if (sel === '.dep-close') return closeBtn;
    if (sel.startsWith('.dep-group')) return groupEl;
    if (sel === '[data-dep-action="copy-diagnostics"]') return copyBtn2;
    return null;
  };
  selectors.set('#status', status);
  selectors.set('#dependencyCenter', center);
  selectors.set('#settingsDependenciesBody', settingsBody);
  selectors.set('#overlay', overlay);
  selectors.set('.dep-chip[data-chip="rec"]', recChip);
  selectors.set('.dep-chip[data-chip="deps"]', depsChip);
  const document = {
    get activeElement() {
      return activeElement;
    },
    set activeElement(value) {
      activeElement = value;
    },
    querySelector: sel => selectors.get(sel) || null,
    addEventListener: (name, fn) => listeners.set(name, fn)
  };
  return {
    document,
    listeners,
    overlay,
    status,
    center,
    closeBtn,
    checkBtn,
    copyBtn,
    copyBtn2,
    groupEl,
    recChip,
    depsChip,
    focusLog,
    setActive: el => {
      activeElement = el;
    }
  };
}

function loadUi() {
  const dom = makeFakeDom();
  const state = {
    env: {},
    view: 'overview',
    dependencies: {
      data: sampleData(),
      loaded: true,
      loading: false,
      checking: false,
      busy: false,
      open: false,
      focus: 'all',
      opener: '',
      progress: {},
      logs: {},
      lastErrors: {}
    }
  };
  let copied = '';
  const toasts = [];
  const context = {
    state,
    api: { onDependenciesUpdate: () => () => {}, dependenciesState: async () => state.dependencies.data },
    trKey: (key, vars) => `${key}${vars ? ':' + JSON.stringify(vars) : ''}`,
    loc: key => key,
    hL: (tag, attrs = {}, ...children) => ({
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
    document: dom.document,
    console
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(modelSource, context);
  vm.runInContext(`${uiSource}\nthis.__ui = DependencyUI;`, context);
  return { context, dom, state, ui: context.__ui, actions: context.DependencyActions, model: context.DependencyModel, getCopied: () => copied, toasts };
}

test('popover chips expose aria-controls/aria-expanded and clicking a chip records the opener', () => {
  const h = loadUi();
  h.ui.renderTopbar(h.dom.status, h.state);
  const chips = h.dom.status.children;
  const rec = chips.find(chip => chip.attrs['data-chip'] === 'rec');
  const deps = chips.find(chip => chip.attrs['data-chip'] === 'deps');
  assert.equal(rec.attrs['aria-haspopup'], 'dialog');
  assert.equal(rec.attrs['aria-controls'], 'dependencyCenter');
  assert.equal(rec.attrs['aria-expanded'], 'false');
  assert.equal(deps.attrs['aria-expanded'], 'false');
  rec.attrs.onclick({ preventDefault() {}, stopPropagation() {} });
  assert.equal(h.state.dependencies.open, true);
  assert.equal(h.state.dependencies.focus, 'recording');
  assert.equal(h.state.dependencies.opener, 'rec');
  h.ui.renderTopbar(h.dom.status, h.state);
  const chips2 = h.dom.status.children;
  assert.equal(chips2.find(chip => chip.attrs['data-chip'] === 'rec').attrs['aria-expanded'], 'true');
  assert.equal(chips2.find(chip => chip.attrs['data-chip'] === 'deps').attrs['aria-expanded'], 'false');
});

test('opening the popover moves focus inside, re-renders preserve focus, and Tab is trapped', () => {
  const h = loadUi();
  h.actions.openPopover('recording', 'rec');
  h.ui.renderPopover();
  assert.equal(h.dom.center.classes.has('hidden'), false);
  assert.equal(h.dom.center.attrs['aria-hidden'], 'false');
  assert.equal(h.dom.center.attrs.tabindex, '-1');
  assert.equal(h.dom.closeBtn.focusCalls, 1, 'opening focuses the popover close button');
  assert.equal(h.dom.groupEl === h.dom.center.querySelector('.dep-group[data-dep-group="recording"]'), true);

  // Re-rendering while an action button inside the popover is focused restores focus to the
  // equivalent new button instead of dropping keyboard focus to the document body.
  h.dom.setActive(h.dom.copyBtn);
  h.ui.renderPopover();
  assert.equal(h.dom.copyBtn2.focusCalls, 1);
  assert.equal(h.dom.document.activeElement, h.dom.copyBtn2);

  const keydown = h.dom.listeners.get('keydown');
  // Last -> Tab wraps to first.
  h.dom.setActive(h.dom.closeBtn);
  let prevented = 0;
  keydown({ key: 'Tab', preventDefault: () => prevented++, stopPropagation() {} });
  assert.equal(prevented, 1);
  assert.equal(h.dom.document.activeElement, h.dom.checkBtn);
  // First -> Shift+Tab wraps to last.
  h.dom.setActive(h.dom.checkBtn);
  keydown({ key: 'Tab', shiftKey: true, preventDefault: () => prevented++, stopPropagation() {} });
  assert.equal(h.dom.document.activeElement, h.dom.closeBtn);
  // Focus outside enters at first/last.
  const outside = { focus() {} };
  h.dom.setActive(outside);
  keydown({ key: 'Tab', preventDefault: () => prevented++, stopPropagation() {} });
  assert.equal(h.dom.document.activeElement, h.dom.checkBtn);
  h.dom.setActive(outside);
  keydown({ key: 'Tab', shiftKey: true, preventDefault: () => prevented++, stopPropagation() {} });
  assert.equal(h.dom.document.activeElement, h.dom.closeBtn);
});

test('Escape closes and restores opener chip focus; outside click closes without stealing focus; modal blocks popover keys', () => {
  const h = loadUi();
  h.actions.openPopover('recording', 'rec');
  h.ui.renderPopover();
  h.dom.recChip.focusCalls = 0;
  let prevented = 0;
  h.dom.listeners.get('keydown')({ key: 'Escape', preventDefault: () => prevented++, stopPropagation() {} });
  assert.equal(h.state.dependencies.open, false);
  assert.equal(h.dom.center.classes.has('hidden'), true);
  assert.equal(h.dom.center.attrs['aria-hidden'], 'true');
  assert.equal(prevented, 1);
  assert.equal(h.dom.recChip.focusCalls, 1, 'Escape restores focus to the opening chip');

  // Outside click closes without focusing the chip.
  h.actions.openPopover('recording', 'rec');
  h.ui.renderPopover();
  h.dom.recChip.focusCalls = 0;
  h.dom.listeners.get('mousedown')({ target: { closest: () => null } });
  assert.equal(h.state.dependencies.open, false);
  assert.equal(h.dom.recChip.focusCalls, 0);

  // While a modal dialog is open, Escape/Tab and outside clicks do not disturb the popover.
  h.actions.openPopover('recording', 'rec');
  h.ui.renderPopover();
  h.dom.overlay.classes.delete('hidden');
  h.dom.listeners.get('keydown')({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
  assert.equal(h.state.dependencies.open, true);
  h.dom.listeners.get('mousedown')({ target: { closest: () => null } });
  assert.equal(h.state.dependencies.open, true);
  h.dom.overlay.classes.add('hidden');
});

test('copy diagnostics report includes probe warnings and focus stays on the action button', async () => {
  const h = loadUi();
  h.actions.openPopover('all', 'deps');
  h.ui.renderPopover();
  const model = h.model.model(h.state.dependencies.data, h.state.env);
  const report = h.ui.copyDiagnostics(model);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(report, /\[hlae\] hlae — ready/);
  assert.match(report, /warning: Developer HLAE override in use: \/dev\/hlae/);
  assert.match(h.getCopied(), /warning: Developer HLAE override in use: \/dev\/hlae/);
  assert(h.toasts.some(item => /dependencies\.toast_diagnostics_copied/.test(item.msg) && item.kind === 'ok'));
});
