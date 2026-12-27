const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const uiKitSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'ui-kit.js'), 'utf8');

class FakeClassList {
  constructor() {
    this.set = new Set();
  }
  add(...names) {
    names.forEach(n => this.set.add(n));
  }
  remove(...names) {
    names.forEach(n => this.set.delete(n));
  }
  toggle(name, force) {
    const on = force === undefined ? !this.set.has(name) : !!force;
    if (on) this.set.add(name);
    else this.set.delete(name);
    return on;
  }
  contains(name) {
    return this.set.has(name);
  }
}

class FakeElement {
  constructor(tag, doc) {
    this.tagName = String(tag).toUpperCase();
    this.nodeType = 1;
    this.doc = doc;
    this.attrs = {};
    this.children = [];
    this.parent = null;
    this.className = '';
    this.id = '';
    this.disabled = false;
    this.style = { setProperty: (k, v) => ((this.style.vars ||= {})[k] = v) };
    this.listeners = new Map();
    this.classList = new FakeClassList();
  }
  setAttribute(key, value) {
    this.attrs[key] = String(value);
    if (key === 'id') this.id = String(value);
    if (key === 'disabled') this.disabled = true;
  }
  getAttribute(key) {
    return key in this.attrs ? this.attrs[key] : null;
  }
  removeAttribute(key) {
    delete this.attrs[key];
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  append(...nodes) {
    for (const node of nodes) {
      if (node && typeof node === 'object') {
        node.parent = this;
        this.children.push(node);
      }
    }
  }
  replaceChildren(...nodes) {
    for (const c of this.children) c.parent = null;
    this.children = [];
    this.append(...nodes);
  }
  remove() {
    if (!this.parent) return;
    this.parent.children = this.parent.children.filter(c => c !== this);
    this.parent = null;
  }
  contains(node) {
    if (node === this) return true;
    return this.children.some(c => c && typeof c === 'object' && (c === node || c.contains?.(node)));
  }
  get isConnected() {
    let p = this;
    while (p) {
      if (p === this.doc.body) return true;
      p = p.parent;
    }
    return false;
  }
  focus() {
    this.doc.activeElement = this;
  }
  cloneNode() {
    return new FakeElement(this.tagName, this.doc);
  }
  set innerHTML(value) {
    this._html = value;
    this.children = [];
  }
  get innerHTML() {
    return this._html || '';
  }
  matches(selector) {
    return selector.split(',').some(part => {
      part = part.trim();
      if (!part) return false;
      const tag = /^[a-z][a-z0-9]*/i.exec(part);
      if (tag && this.tagName !== tag[0].toUpperCase()) return false;
      for (const m of part.matchAll(/:not\(\[([a-zA-Z-]+)(?:="([^"]*)")?\]\)/g)) {
        const [, attr, val] = m;
        if (val !== undefined ? this.getAttribute(attr) === val : this.attrs[attr] !== undefined) return false;
      }
      const stripped = part.replace(/:not\([^)]*\)/g, '');
      for (const m of stripped.matchAll(/\[([a-zA-Z-]+)(?:="([^"]*)")?\]/g)) {
        const [, attr, val] = m;
        if (val !== undefined ? this.getAttribute(attr) !== val : this.attrs[attr] === undefined) return false;
      }
      return true;
    });
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = node => {
      for (const c of node.children) {
        if (!c || !c.tagName) continue;
        if (c.matches(selector)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

function loadKit() {
  const registry = new Map();
  const doc = {
    activeElement: null,
    listeners: new Map(),
    createElement: tag => new FakeElement(tag, doc),
    createTextNode: text => ({ nodeType: 3, text: String(text), contains: () => false }),
    querySelector: sel => {
      if (sel.startsWith('#')) {
        if (!registry.has(sel)) registry.set(sel, new FakeElement('div', doc));
        return registry.get(sel);
      }
      return doc.body.querySelector(sel);
    },
    querySelectorAll: () => [],
    addEventListener(type, fn) {
      if (!doc.listeners.has(type)) doc.listeners.set(type, []);
      doc.listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = doc.listeners.get(type) || [];
      doc.listeners.set(
        type,
        list.filter(x => x !== fn)
      );
    },
    dispatch(type, event) {
      for (const fn of [...(doc.listeners.get(type) || [])]) fn(event);
    }
  };
  doc.body = new FakeElement('body', doc);
  registry.set('#overlay', new FakeElement('div', doc));
  registry.get('#overlay').classList.add('hidden');
  registry.set('#toasts', new FakeElement('div', doc));
  const context = vm.createContext({
    document: doc,
    trText: text => text,
    setTimeout: () => 0,
    clearTimeout() {}
  });
  vm.runInContext(
    `${uiKitSource}\nthis.__kit = { h, modal, closeModal };`,
    context
  );
  return { kit: context.__kit, doc, overlay: registry.get('#overlay') };
}

function keyEvent(key, extra = {}) {
  return {
    type: 'keydown',
    key,
    defaultPrevented: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    ...extra
  };
}

test('modal is an accessible dialog that traps Tab, closes on Escape and restores focus', () => {
  const { kit, doc, overlay } = loadKit();
  const opener = kit.h('button', { type: 'button' }, 'Open');
  doc.body.append(opener);
  opener.focus();
  let closed = 0;
  const content = [kit.h('h2', {}, 'Title'), kit.h('button', { type: 'button' }, 'Cancel'), kit.h('input', { type: 'text' })];
  const modal = kit.modal(content, { onClose: () => closed++ });

  assert.equal(modal.attrs.role, 'dialog');
  assert.equal(modal.attrs['aria-modal'], 'true');
  assert.equal(modal.attrs.tabindex, '-1');
  assert.match(modal.attrs['aria-labelledby'], /^dl-modal-title-/);
  assert.equal(modal.querySelector('h2').id, modal.attrs['aria-labelledby']);
  assert.equal(doc.activeElement, modal, 'focus moves into the dialog');
  assert.equal(overlay.classList.contains('hidden'), false);

  const [button, input] = modal.querySelectorAll('button, input');
  doc.activeElement = input;
  let ev = keyEvent('Tab');
  doc.dispatch('keydown', ev);
  assert.equal(ev.defaultPrevented, true);
  assert.equal(doc.activeElement, button, 'Tab wraps from the last control to the first');

  ev = keyEvent('Tab', { shiftKey: true });
  doc.dispatch('keydown', ev);
  assert.equal(ev.defaultPrevented, true);
  assert.equal(doc.activeElement, input, 'Shift+Tab wraps back to the last control');

  ev = keyEvent('Tab');
  doc.dispatch('keydown', ev);
  assert.equal(ev.defaultPrevented, true);
  assert.equal(doc.activeElement, button, 'Tab loops inside the modal it did not leave');

  doc.dispatch('keydown', keyEvent('Escape'));
  assert.equal(closed, 1);
  assert.equal(overlay.classList.contains('hidden'), true);
  assert.equal(overlay.children.length, 0);
  assert.equal(doc.activeElement, opener, 'focus returns to the opener');
  doc.dispatch('keydown', keyEvent('Escape'));
  assert.equal(closed, 1, 'keydown listener is removed after close');
});

test('modal onClose:false ignores Escape/backdrop and replacement modals keep the original opener', () => {
  const { kit, doc, overlay } = loadKit();
  const opener = kit.h('button', { type: 'button' }, 'Open');
  doc.body.append(opener);
  opener.focus();
  const first = kit.modal(kit.h('div', {}, 'Working…'), { onClose: false });
  assert.equal(doc.activeElement, first);
  doc.dispatch('keydown', keyEvent('Escape'));
  overlay.onclick({ target: overlay });
  assert.equal(overlay.classList.contains('hidden'), false, 'onClose:false keeps the progress modal open');

  let closed = 0;
  const second = kit.modal([kit.h('h2', {}, 'Done'), kit.h('button', { type: 'button' }, 'Close')], { onClose: () => closed++ });
  assert.equal(doc.activeElement, second, 'replacement dialog receives focus when the old node is gone');
  doc.dispatch('keydown', keyEvent('Escape'));
  assert.equal(closed, 1);
  assert.equal(overlay.classList.contains('hidden'), true);
  assert.equal(doc.activeElement, opener, 'replacement modal still restores the original opener');
});

test('toast marks status and error roles for screen readers', () => {
  const { doc } = loadKit();
  const context = vm.createContext({
    document: doc,
    trText: text => text,
    setTimeout: () => 0,
    clearTimeout() {}
  });
  vm.runInContext(`${uiKitSource}\nthis.__toast = toast;`, context);
  context.__toast('Saved', 'ok');
  context.__toast('Failed', 'error');
  assert.equal(doc.querySelector('#toasts').children[0].attrs.role, 'status');
  assert.equal(doc.querySelector('#toasts').children[1].attrs.role, 'alert');
});
