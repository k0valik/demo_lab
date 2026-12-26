const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const uiKitSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'ui-kit.js'), 'utf8');
const formatSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'format.js'), 'utf8');

class FakeClassList {
  constructor(el) {
    this.el = el;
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
    this.tagName = tag;
    this.nodeType = 1;
    this.doc = doc;
    this.attrs = {};
    this.children = [];
    this.className = '';
    this.style = {
      setProperty: (key, value) => {
        (this.style.vars ||= {})[key] = value;
      }
    };
    this.listeners = new Map();
    this.classList = new FakeClassList(this);
    this._innerHTMLSet = 0;
    this.scrollTop = 0;
    this.scrollLeft = 0;
  }
  setAttribute(key, value) {
    this.attrs[key] = value;
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  append(...nodes) {
    for (const node of nodes) {
      if (node && typeof node === 'object') node.parent = this;
      this.children.push(node);
    }
  }
  prepend(...nodes) {
    this.children.unshift(...nodes);
  }
  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
    this.replaced = (this.replaced || 0) + 1;
  }
  replaceWith(node) {
    this.replacedWith = node;
  }
  set innerHTML(html) {
    this._innerHTMLSet++;
    this.doc.innerHTMLSets = (this.doc.innerHTMLSets || 0) + 1;
    this._html = html;
    const tag = /^<([a-z]+)/i.exec(html)?.[1] || 'div';
    this.firstChild = new FakeElement(tag, this.doc);
    this.firstChild._html = html;
  }
  get innerHTML() {
    return this._html || '';
  }
  cloneNode() {
    const clone = new FakeElement(this.tagName, this.doc);
    clone._html = this._html;
    clone.clonedFrom = this;
    return clone;
  }
  select() {
    this.selected = true;
  }
  remove() {
    this.removed = true;
  }
  focus() {
    this.focused = true;
  }
}

function makeDocument() {
  const registry = new Map();
  const doc = {
    createElement: tag => new FakeElement(tag, doc),
    createTextNode: text => ({ nodeType: 3, text, doc }),
    querySelector: sel => {
      if (!registry.has(sel)) registry.set(sel, new FakeElement('div', doc));
      return registry.get(sel);
    },
    addEventListener: (type, fn) => {
      doc.listeners ||= {};
      (doc.listeners[type] ||= []).push(fn);
    },
    execCommand: cmd => {
      doc.execCommandCalls = (doc.execCommandCalls || 0) + 1;
      doc.lastCommand = cmd;
      return true;
    }
  };
  doc.body = new FakeElement('body', doc);
  registry.set('#toasts', new FakeElement('div', doc));
  registry.set('#overlay', new FakeElement('div', doc));
  return { doc, registry };
}

function loadUiKit() {
  const { doc, registry } = makeDocument();
  const timers = [];
  const context = vm.createContext({
    document: doc,
    navigator: { clipboard: { writeText: async text => (context.__copied = text) } },
    trText: text => (String(text).startsWith('tr:') ? String(text) : `tr:${text}`),
    setTimeout: (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length;
    }
  });
  vm.runInContext(
    `${uiKitSource}\nthis.__kit = { $, h, icon, ICONS, toast, guard, spinner, modal, closeModal, row, num, text, toggle, PICK_ICONS, pickSvg, sideIcon, sideTag, pickMap, pickWeapon, select, copyText, renderContent, rememberScroll, scrollMemory };`,
    context
  );
  return { kit: context.__kit, context, doc, registry, timers };
}

function loadFormat() {
  const h = (tag, attrs = {}, ...children) => ({ tag, attrs, children: children.flat(Infinity).filter(x => x != null) });
  const context = vm.createContext({
    h,
    hL: h,
    HighlightRating: { starsForScore: score => Math.round((score || 0) / 20) },
    trText: text => text
  });
  vm.runInContext(
    `${formatSource}\nthis.__fmt = { fmtDate, fmtShort, fmtDur, fmtSize, fmtNum, pct, clamp, resultOf, tagLabel, tagTitle, starRow, stars, mapName, mapColor, WARN_LABEL, warnMark, worseWarn, warnKey, ago, setFormatLanguage, getUI: () => UI_LOCALE, h };`,
    context
  );
  return context.__fmt;
}

test('h builds DOM nodes with translated attributes, style vars, events and flattened children', () => {
  const { kit } = loadUiKit();
  const clicks = [];
  const node = kit.h(
    'button',
    {
      class: 'btn primary',
      style: { '--c': '#fff', color: 'red' },
      title: 'Save',
      'aria-label': 'Save now',
      disabled: true,
      hidden: false,
      skipped: undefined,
      onclick: e => clicks.push(e)
    },
    'hello',
    [null, false, ['nested', 7]],
    kit.h('span', {}, 'child')
  );
  assert.equal(node.className, 'btn primary');
  assert.equal(node.style.vars['--c'], '#fff');
  assert.equal(node.style.color, 'red');
  assert.deepEqual(node.attrs, { title: 'tr:Save', 'aria-label': 'tr:Save now', disabled: '' });
  assert.equal(node.listeners.get('click').length, 1);
  node.listeners.get('click')[0]('event');
  assert.deepEqual(clicks, ['event']);
  assert.deepEqual(
    node.children.map(c => (c.nodeType === 3 ? c.text : c.tagName)),
    ['tr:hello', 'tr:nested', '7', 'span']
  );
  assert.equal(node.children[3].children[0].text, 'tr:child');

  const htmlNode = kit.h('div', { html: '<b>x</b>' });
  assert.equal(htmlNode.innerHTML, '<b>x</b>');
});

test('icon templates are parsed once and cloned per call', () => {
  const { kit, doc } = loadUiKit();
  const a = kit.icon(kit.ICONS.check);
  const b = kit.icon(kit.ICONS.check);
  assert.notEqual(a, b);
  assert.equal(doc.innerHTMLSets, 1, 'first call parses the SVG once, second call clones it');
  const withExtra = kit.icon(kit.ICONS.check, 'class="ico"');
  assert.equal(doc.innerHTMLSets, 2, 'extra attributes use a separate template');
  assert.match(withExtra._html, /^<svg viewBox="0 0 24 24" class="ico">/);
  assert.equal(withExtra.clonedFrom._html.startsWith('<svg'), true);
});

test('toast appends, translates and removes itself on the expected timeout', () => {
  const { kit, registry, timers } = loadUiKit();
  const toasts = registry.get('#toasts');
  kit.toast('Saved', 'ok');
  kit.toast('Failed', 'error');
  assert.equal(toasts.children.length, 2);
  assert.equal(toasts.children[0].className, 'toast ok');
  assert.equal(toasts.children[0].children[0].text, 'tr:Saved');
  assert.equal(toasts.children[1].className, 'toast error');
  assert.deepEqual(
    timers.map(t => t.ms),
    [3500, 7000]
  );
  timers[0].fn();
  timers[1].fn();
  assert.equal(toasts.children[0].removed, true);
  assert.equal(toasts.children[1].removed, true);
});

test('guard returns values, shows ok toasts and turns errors into error toasts', async () => {
  const { kit, registry, timers } = loadUiKit();
  const toasts = registry.get('#toasts');
  assert.equal(await kit.guard(async () => 42, 'done'), 42);
  assert.equal(await kit.guard(async () => { throw new Error('boom'); }), undefined);
  assert.equal(await kit.guard(async () => { throw new Error('boom'); }, 'ignored'), undefined);
  assert.deepEqual(
    toasts.children.map(n => [n.className, ...n.children.map(c => c.text)]),
    [
      ['toast ok', 'tr:done'],
      ['toast error', 'tr:boom'],
      ['toast error', 'tr:boom']
    ]
  );
  assert.equal(timers.length, 3);
  void toasts;
});

test('modal/closeModal manage the shared overlay and optional callbacks', () => {
  const { kit, registry } = loadUiKit();
  const overlay = registry.get('#overlay');
  overlay.classList.add('hidden');
  const content = kit.h('div', { class: 'dialog' });
  const first = kit.modal(content, { wide: true });
  assert.equal(first.className, 'modal wide');
  assert.equal(overlay.classList.contains('hidden'), false);
  assert.equal(overlay.children[0], first);
  assert.equal(first.children[0], content);

  let closed = 0;
  overlay.onclick({ target: content });
  assert.equal(overlay.classList.contains('hidden'), false, 'clicks inside the modal do not close it');
  overlay.onclick({ target: overlay });
  assert.equal(overlay.classList.contains('hidden'), true, 'backdrop click closes by default');
  assert.equal(overlay.children.length, 0);

  let keptOpen = 0;
  kit.modal(content, { onClose: false });
  overlay.onclick({ target: overlay });
  assert.equal(overlay.classList.contains('hidden'), false, 'onClose: false keeps the modal open');

  kit.modal(content, { onClose: () => closed++ });
  overlay.onclick({ target: overlay });
  assert.equal(closed, 1);
  assert.equal(keptOpen, 0);

  kit.modal(content);
  kit.closeModal(() => closed++);
  assert.equal(closed, 2);
  assert.equal(overlay.children.length, 0);
});

test('form controls and segmented select emit typed changes and toggle state', () => {
  const { kit } = loadUiKit();
  let value = null;
  const number = kit.num(5, v => (value = v), { min: 1, max: 9, step: 0.5 });
  assert.deepEqual(
    [number.attrs.type, number.attrs.value, number.attrs.min, number.attrs.max, number.attrs.step],
    ['number', 5, 1, 9, 0.5]
  );
  number.listeners.get('change')[0]({ target: { value: '7' } });
  assert.equal(value, 7);

  const input = kit.text(' abc ', v => (value = v), { placeholder: 'Name' });
  assert.equal(input.attrs.value, ' abc ');
  input.listeners.get('change')[0]({ target: { value: '  trimmed  ' } });
  assert.equal(value, 'trimmed');

  let toggled = null;
  const btn = kit.toggle('Low end', false, on => (toggled = on), 'Lenient');
  assert.equal(btn.className, 'chip-toggle ');
  btn.listeners.get('click')[0]({
    currentTarget: { classList: { toggle: () => {} } }
  });
  assert.equal(toggled, true);

  let picked = null;
  const seg = kit.select('T', [['T', 'T'], ['CT', 'CT']], v => (picked = v));
  assert.equal(seg.className.startsWith('tabs pick-seg'), true);
  const buttons = seg.children.filter(n => n.tagName === 'button');
  assert.equal(buttons.length, 2);
  assert.equal(buttons[0].className.trim(), 'on side-T');
  assert.equal(buttons[0].attrs['aria-pressed'], 'true');
  buttons[1].listeners.get('click')[0]();
  assert.equal(picked, 'CT');

  const row = kit.row('Label', number, 'Hint');
  assert.equal(row.className, 'row');
  assert.equal(row.children[0].tagName, 'label');
  assert.equal(row.children[1].children[0], number);
  assert.equal(row.children[1].children[1].className, 'hint');
});

test('copyText uses the clipboard and falls back to a temporary textarea', async () => {
  const { kit, context, doc } = loadUiKit();
  await kit.copyText('hello');
  assert.equal(context.__copied, 'hello');
  context.navigator.clipboard.writeText = async () => {
    throw new Error('denied');
  };
  await kit.copyText('fallback');
  const ta = doc.body.children.find(n => n.tagName === 'textarea');
  assert.ok(ta, 'fallback textarea appended to body');
  assert.equal(ta.selected, true);
  assert.equal(doc.lastCommand, 'copy');
  assert.equal(ta.removed, true);
});

test('format helpers keep durations, sizes, map labels and stars identical', () => {
  const fmt = loadFormat();
  assert.equal(fmt.fmtDur(65), '1:05');
  assert.equal(fmt.fmtDur(9), '0:09');
  assert.equal(fmt.fmtSize(2 * 1048576), '2 MB');
  assert.equal(fmt.pct(1, 3), 33);
  assert.equal(fmt.pct(1, 0), 0);
  assert.equal(fmt.clamp(5, 0, 3), 3);
  assert.equal(fmt.resultOf(13, 9), 'w');
  assert.equal(fmt.resultOf(9, 13), 'l');
  assert.equal(fmt.resultOf(10, 10), 'd');
  assert.equal(fmt.mapName('de_dust2'), 'Dust II');
  assert.equal(fmt.mapName('de_cache'), 'Cache');
  assert.equal(fmt.mapName('de_unknown'), 'Unknown');
  assert.equal(fmt.mapColor('de_dust2'), '#c9a36b');
  assert.equal(fmt.mapColor('de_unknown'), '#7a8494');
  assert.equal(fmt.tagLabel({ type: 'multikill', label: 'ACE' }, 3), 'ACE 3/3');
  assert.equal(fmt.tagLabel({ type: 'multikill', label: 'ACE' }, 5), 'ACE');
  assert.equal(fmt.tagTitle({ type: 'multikill', label: 'ACE' }, 4), 'Killed the whole enemy team (4)');
  assert.equal(fmt.tagTitle({ type: 'headshot', label: 'HS' }, 1), null);

  const row = fmt.starRow(3);
  assert.deepEqual(Array.from(row, n => (typeof n === 'string' ? n : n.children[0])), ['★★★', '★★']);
  assert.equal(fmt.stars(79).map(n => (typeof n === 'string' ? n : n.children[0]))[0], '★★★★');
  assert.equal(fmt.WARN_LABEL.unusual, 'Unusual');
  assert.equal(fmt.warnMark(null), null);
  const unusual = fmt.warnMark('unusual');
  assert.equal(unusual.tag, 'span');
  assert.equal(unusual.attrs.class, 'warn-mark unusual');
  assert.equal(unusual.children[0], '▲');
  assert.equal(fmt.warnMark('very').children[0], '!');
  assert.equal(fmt.worseWarn('unusual', 'very'), 'very');
  assert.equal(fmt.worseWarn('unusual'), 'unusual');
  assert.equal(fmt.worseWarn(), null);
  const key = fmt.warnKey({ aim: true, behaviour: true });
  assert.equal(key.attrs.class, 'warn-key');
  assert.equal(key.children[0].children[0], 'Key');
});

test('setFormatLanguage owns locale formatters, relative time and cache invalidation', () => {
  const fmt = loadFormat();
  const ms = Date.UTC(2026, 0, 5, 12, 30);
  const opts = { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' };
  assert.equal(fmt.getUI(), 'en-GB');
  const en = fmt.fmtDate(ms);
  assert.equal(en, new Intl.DateTimeFormat('en-GB', opts).format(new Date(ms)));
  assert.equal(fmt.ago(Date.now() - 2 * 3600 * 1000), new Intl.RelativeTimeFormat('en', { numeric: 'auto' }).format(-2, 'hour'));

  fmt.setFormatLanguage('hu');
  assert.equal(fmt.getUI(), 'hu-HU');
  const hu = fmt.fmtDate(ms);
  assert.equal(hu, new Intl.DateTimeFormat('hu-HU', opts).format(new Date(ms)));
  assert.notEqual(hu, en, 'cached date strings are invalidated on language change');
  assert.equal(fmt.ago(Date.now() - 2 * 3600 * 1000), new Intl.RelativeTimeFormat('hu', { numeric: 'auto' }).format(-2, 'hour'));
  assert.equal(fmt.fmtNum(1234), new Intl.NumberFormat('hu-HU').format(1234));

  fmt.setFormatLanguage('en');
  assert.equal(fmt.getUI(), 'en-GB');
  assert.equal(fmt.fmtDate(ms), en);
});
