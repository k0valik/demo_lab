const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../src/renderer/update-ui.js'), 'utf8');

function mountUpdateUi(initial = { current: '1.0.0', installed: true, status: 'current', latest: '1.0.0' }) {
  const nodes = new Map();
  const listeners = new Map();
  const log = { installs: 0, downloads: 0, toasts: [], closed: 0 };
  let modalRoot = null;
  let onUpdate = null;
  let modalOnClose = null;

  const register = node => {
    if (!node || typeof node !== 'object') return;
    if (node.attrs?.id) nodes.set(node.attrs.id, node);
    if (node.children) node.children.forEach(register);
  };
  const h = (tag, attrs = {}, ...children) => {
    const el = {
      tag,
      attrs: attrs || {},
      children: children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false),
      style: {}
    };
    if (el.attrs.style && typeof el.attrs.style === 'object') Object.assign(el.style, el.attrs.style);
    if (typeof el.attrs.onclick === 'function') el.onclick = el.attrs.onclick;
    el.replaceChildren = (...items) => {
      el.children = items.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false);
      register(el);
    };
    if (el.attrs.id) nodes.set(el.attrs.id, el);
    return el;
  };
  const pill = {
    dataset: {},
    title: '',
    disabled: false,
    attrs: {},
    classes: new Set(['update-pill', 'hidden']),
    classList: {
      toggle(name, on) {
        if (on) pill.classes.add(name);
        else pill.classes.delete(name);
      },
      contains: name => pill.classes.has(name)
    },
    replaceChildren(...items) {
      pill.children = items;
    },
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    setAttribute(name, value) {
      pill.attrs[name] = value;
    }
  };
  nodes.set('updatePill', pill);
  const state = {
    update: null,
    updateDialog: false,
    view: 'overview',
    settings: { updates: { auto: true } }
  };
  const api = {
    onUpdate(fn) {
      onUpdate = fn;
    },
    async updateState() {
      return initial;
    },
    async updateCheck() {
      return initial;
    },
    async updateDownload() {
      log.downloads++;
      return { ...(state.update || initial), status: 'ready', progress: 1 };
    },
    async updateInstall() {
      log.installs++;
    },
    async updatePage() {}
  };
  const closeModal = () => {
    log.closed++;
    nodes.delete('updateDialog');
    nodes.delete('updateDialogStatus');
    nodes.delete('updateDialogBar');
  };
  const modal = (content, opts = {}) => {
    modalRoot = content[0];
    modalOnClose = opts.onClose;
    nodes.set('updateDialog', modalRoot);
    return modalRoot;
  };
  const context = {
    state,
    api,
    h,
    icon: d => h('svg', { d }),
    toast: (msg, kind) => log.toasts.push({ msg, kind }),
    modal,
    closeModal,
    $: sel => nodes.get(String(sel).replace(/^#/, '')) || null,
    row: (...children) => h('div', {}, ...children),
    toggle: label => h('button', {}, label),
    trKey: (key, vars = {}) =>
      `${key}${vars.version !== undefined ? `|${vars.version}` : ''}${vars.percent !== undefined ? `|${vars.percent}` : ''}`,
    save: async () => {},
    console,
    Promise,
    setTimeout
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  const all = node => (node && typeof node === 'object' ? [node, ...(node.children || []).flatMap(all)] : []);
  const text = node => {
    if (typeof node === 'string') return node;
    if (!node || typeof node !== 'object') return '';
    return (node.children || []).map(text).join(' ');
  };
  const button = label => all(modalRoot).find(n => n.tag === 'button' && text(n).includes(label));
  return {
    state,
    pill,
    log,
    nodes,
    text,
    button,
    emit(u) {
      onUpdate(u);
    },
    clickPill() {
      listeners.get('click')();
    },
    closeByOverlay() {
      modalOnClose?.();
    },
    async ready() {
      await Promise.resolve();
      await Promise.resolve();
    }
  };
}

const base = {
  current: '1.0.0',
  installed: true,
  latest: '1.1.0',
  notes: '- Fixed Settings',
  page: 'https://github.com/k0valik/demo_lab/releases/tag/v1.1.0',
  size: 100000,
  progress: 0,
  error: '',
  checked: 1
};

test('update pill shows progress and opens a confirmation dialog; restart is explicit', async () => {
  const ui = mountUpdateUi();
  await ui.ready();
  assert.equal(ui.pill.classes.has('hidden'), true, 'no pill while up to date');

  ui.emit({ ...base, status: 'available' });
  assert.equal(ui.pill.classes.has('hidden'), false);
  assert.match(ui.text(ui.pill), /update_to_version\|1\.1\.0/);

  ui.clickPill();
  assert.equal(ui.state.updateDialog, true);
  assert.ok(ui.button('download_update'), 'offers Download update');
  assert.ok(ui.button('update_later'), 'offers Later');
  assert.ok(ui.button('release_page'), 'links the release page');
  assert.equal(ui.log.installs, 0, 'opening the pill never installs');

  ui.emit({ ...base, status: 'downloading', progress: 0.42 });
  assert.match(ui.text(ui.pill), /update_pill_downloading\|42/);
  assert.match(ui.nodes.get('updateDialogStatus').textContent, /downloading_demolab_var_var\|1\.1\.0\|42/);
  assert.equal(ui.nodes.get('updateDialogBar').style.width, '42%');

  ui.emit({ ...base, status: 'ready', progress: 1 });
  assert.match(ui.text(ui.pill), /restart_to_update/);
  const restart = ui.button('restart_to_update');
  assert.ok(restart, 'ready dialog offers Restart to update');
  await restart.onclick({ currentTarget: { disabled: false } });
  assert.equal(ui.log.installs, 1, 'only the confirmation button installs');
  assert.match(ui.log.toasts.at(-1).msg, /installing_demolab_var/);

  ui.button('update_later').onclick();
  assert.equal(ui.state.updateDialog, false);
});

test('Download update starts a manual download and Later closes without installing', async () => {
  const ui = mountUpdateUi();
  await ui.ready();
  ui.emit({ ...base, status: 'available' });
  ui.clickPill();
  const download = ui.button('download_update');
  await download.onclick({ currentTarget: { disabled: false } });
  assert.equal(ui.log.downloads, 1);
  assert.equal(ui.state.update.status, 'ready');
  assert.ok(ui.button('restart_to_update'), 'dialog refreshes to the ready action');
  ui.button('update_later').onclick();
  assert.equal(ui.state.updateDialog, false);
  assert.equal(ui.log.installs, 0);
});

test('closing the dialog via the overlay resets its state', async () => {
  const ui = mountUpdateUi();
  await ui.ready();
  ui.emit({ ...base, status: 'ready', progress: 1 });
  ui.clickPill();
  ui.closeByOverlay();
  assert.equal(ui.state.updateDialog, false);
});
