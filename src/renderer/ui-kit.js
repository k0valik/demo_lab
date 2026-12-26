/* global trText, cmpMenu, mapEmblem, weaponIcon */
'use strict';

// Shared renderer UI kit (loaded before app.js and every page module): DOM construction, icon
// templates, scroll-preserving page content, toasts/modals, clipboard and the small form/picker
// controls reused across pages. Pure presentation; no app state, settings or IPC lives here.

const $ = sel => document.querySelector(sel);
const renderKeys = new WeakMap();
// Last observed scroll offsets per page container, updated by the passive scroll listener below.
// Reading scrollTop/scrollLeft during a render flushes layout of the previous page synchronously;
// writing them back after replaceChildren forces layout of the new page even for an unchanged 0.
const scrollMemory = new WeakMap();
function rememberScroll(el, top, left) {
  if (el?.nodeType !== 1) return;
  scrollMemory.set(el, { top: top ?? el.scrollTop, left: left ?? el.scrollLeft });
}
document.addEventListener('scroll', e => rememberScroll(e.target), { capture: true, passive: true });
// Replaces a scrolling page's content and keeps its scroll position while the page stays on the
// same logical view (key). A different key means a new subpage and starts at the top.
function renderContent(el, key, ...nodes) {
  if (!el) return;
  const prevKey = renderKeys.get(el);
  const pos = scrollMemory.get(el),
    top = pos?.top || 0,
    left = pos?.left || 0;
  el.replaceChildren(...nodes.filter(node => node !== null && node !== undefined && node !== false));
  if (prevKey === key) {
    if (top) el.scrollTop = top;
    if (left) el.scrollLeft = left;
  } else if (top || left) {
    el.scrollTop = 0;
    el.scrollLeft = 0;
  }
  scrollMemory.set(el, prevKey === key ? { top, left } : { top: 0, left: 0 });
  renderKeys.set(el, key);
  el.__i18nKeyed = false;
}
// Renders a page whose tree was built entirely with hL()/loc(). A language switch then refreshes the
// bound key nodes in place instead of rebuilding the page DOM.
function renderKeyedContent(el, key, ...nodes) {
  renderContent(el, key, ...nodes);
  if (el) el.__i18nKeyed = true;
  return el;
}
const isBoundValue = v =>
  !!v && typeof v === 'object' && (typeof v.__i18nKey === 'string' || typeof v.__i18nDyn === 'function');
function bindTextChild(el, value, translatePlain) {
  if (value && typeof value === 'object') {
    if (typeof value.__i18nKey === 'string' || typeof value.__i18nDyn === 'function') {
      el.append(I18n.textNode(value));
      return;
    }
    if (value.nodeType) {
      el.append(value);
      return;
    }
  }
  const text = typeof value === 'string' && translatePlain && value ? trText(value) : String(value);
  el.append(document.createTextNode(text));
}
function buildElement(tag, attrs, children, translatePlain) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object')
      for (const [p, val] of Object.entries(v)) p.startsWith('--') ? el.style.setProperty(p, val) : (el.style[p] = val);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'html') el.innerHTML = v;
    else if (isBoundValue(v)) I18n.bindAttrValue(el, k, v);
    else if (k === 'title' || k === 'placeholder' || k === 'aria-label' || k === 'alt')
      el.setAttribute(k, typeof v === 'string' && translatePlain && v ? trText(v) : v === true ? '' : v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity))
    if (c !== null && c !== undefined && c !== false) bindTextChild(el, c, translatePlain);
  return el;
}
function h(tag, attrs = {}, ...children) {
  return buildElement(tag, attrs, children, true);
}
// Keyed/raw builder for migrated modules: descriptors (loc()/locFn()) are resolved and bound,
// while plain strings are user/data text and are never reverse-translated through the catalog.
function hL(tag, attrs = {}, ...children) {
  return buildElement(tag, attrs, children, false);
}
// Icons are built hundreds of times per page; parse each SVG once and clone the node instead.
const iconTemplates = new Map();
const icon = (d, extra = '') => {
  const key = extra + '|' + d;
  let tpl = iconTemplates.get(key);
  if (!tpl) {
    const s = document.createElement('span');
    s.innerHTML = `<svg viewBox="0 0 24 24" ${extra}>${d}</svg>`;
    tpl = s.firstChild;
    iconTemplates.set(key, tpl);
  }
  return tpl.cloneNode(true);
};
const ICONS = {
  check:
    '<path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>',
  rec: '<circle cx="12" cy="12" r="6" fill="currentColor"/>',
  folder:
    '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" fill="none" stroke="currentColor" stroke-width="1.8"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
  play: '<path d="M7 4.5v15l12.5-7.5z" fill="currentColor"/>',
  film: '<rect x="3" y="4" width="18" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4" stroke="currentColor" stroke-width="1.8"/>',
  demo: '<path d="M4 5h16v14H4zM4 9h16M9 5v14" fill="none" stroke="currentColor" stroke-width="1.5"/>',
  x: '<path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  screen:
    '<rect x="3" y="4" width="18" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 20h8M12 16v4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  stats: '<path d="M5 20V11M12 20V4M19 20v-6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>'
};

function toast(msg, kind = '') {
  const t = h('div', { class: `toast ${kind}`, role: kind === 'error' ? 'alert' : 'status' }, msg);
  $('#toasts').append(t);
  setTimeout(() => t.remove(), kind === 'error' ? 7000 : 3500);
}
async function guard(fn, okMsg) {
  try {
    const r = await fn();
    if (okMsg) toast(okMsg, 'ok');
    return r;
  } catch (e) {
    toast(e.message, 'error');
    return undefined;
  }
}

const spinner = (px = 24) => h('span', { class: 'spinner', style: { width: `${px}px`, height: `${px}px` } });

const MODAL_FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])'
].join(', ');
let modalState = null;
let modalTitleSeq = 0;
function modalFocusables(root) {
  if (!root || typeof root.querySelectorAll !== 'function') return [];
  try {
    return [...root.querySelectorAll(MODAL_FOCUSABLE)].filter(el => el && !el.disabled && el.getAttribute?.('aria-hidden') !== 'true');
  } catch {
    return [];
  }
}
function modalKeydown(e) {
  const state = modalState;
  const ov = $('#overlay');
  if (!state || !ov || ov.classList.contains('hidden')) return;
  if (e.key === 'Escape') {
    if (e.defaultPrevented || state.onClose === false) return;
    e.preventDefault?.();
    closeModal(state.onClose);
    return;
  }
  if (e.key !== 'Tab') return;
  const root = state.modal;
  if (!root) return;
  const list = modalFocusables(root);
  if (!list.length) {
    e.preventDefault?.();
    root.focus?.({ preventScroll: true });
    return;
  }
  const active = document.activeElement;
  const first = list[0],
    last = list[list.length - 1];
  const inside = typeof root.contains === 'function' ? root.contains(active) : true;
  if (e.shiftKey) {
    if (active === first || !inside) {
      e.preventDefault?.();
      last.focus?.({ preventScroll: true });
    }
  } else if (active === last || !inside) {
    e.preventDefault?.();
    first.focus?.({ preventScroll: true });
  }
}
function modal(content, { wide = false, onClose } = {}) {
  const ov = $('#overlay');
  const alreadyOpen = !!modalState && !ov.classList.contains('hidden');
  const m = h('div', { class: `modal ${wide ? 'wide' : ''}`, role: 'dialog', 'aria-modal': 'true', tabindex: '-1' }, content);
  const heading = typeof m.querySelector === 'function' ? m.querySelector('h1, h2, h3') : null;
  if (heading) {
    if (!heading.id) heading.id = `dl-modal-title-${++modalTitleSeq}`;
    m.setAttribute('aria-labelledby', heading.id);
  }
  ov.replaceChildren(m);
  ov.classList.remove('hidden');
  ov.onclick = e => {
    if (e.target === ov && onClose !== false) closeModal(onClose);
  };
  if (!alreadyOpen) {
    const opener = document.activeElement || null;
    modalState = { opener, onClose, modal: m };
    document.addEventListener?.('keydown', modalKeydown);
    m.focus?.({ preventScroll: true });
  } else {
    modalState.modal = m;
    modalState.onClose = onClose;
    const active = document.activeElement;
    const inside = typeof m.contains === 'function' ? m.contains(active) : true;
    if (!inside) m.focus?.({ preventScroll: true });
  }
  return m;
}
function closeModal(cb) {
  const ov = $('#overlay');
  ov.classList.add('hidden');
  ov.replaceChildren();
  const state = modalState;
  modalState = null;
  if (state) {
    document.removeEventListener?.('keydown', modalKeydown);
    const opener = state.opener;
    if (opener && opener.isConnected !== false && typeof opener.focus === 'function') {
      try {
        opener.focus({ preventScroll: true });
      } catch {
        try {
          opener.focus();
        } catch {}
      }
    }
  }
  if (typeof cb === 'function') cb();
}

function row(label, ctl, hint) {
  return h(
    'div',
    { class: 'row' },
    h('label', {}, label),
    h('div', { class: 'ctl' }, ctl, hint ? h('div', { class: 'hint' }, hint) : null)
  );
}
function num(value, onchange, { min = 0, max = 999, step = 1 } = {}) {
  return h('input', { type: 'number', value, min, max, step, onchange: e => onchange(Number(e.target.value)) });
}
function text(value, onchange, attrs = {}) {
  return h('input', { type: 'text', value: value ?? '', ...attrs, onchange: e => onchange(e.target.value.trim()) });
}
function toggle(label, on, onchange, title) {
  return h(
    'button',
    {
      class: `chip-toggle ${on ? 'on' : ''}`,
      title,
      onclick: e => {
        on = !on;
        e.currentTarget.classList.toggle('on', on);
        onchange(on);
      }
    },
    label
  );
}
// Shared icons and pickers; long lists use the body-portal menu from review.js.
const PICK_ICONS = Object.fromEntries(
  Object.entries({
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    sort: '<path d="M4 6h16M4 12h11M4 18h6m8-8v11m-3-3 3 3 3-3"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 11h18m-14 4h3m4 0h3"/>',
    coin: '<circle cx="12" cy="12" r="9"/><path d="M15 8H10a2 2 0 0 0 0 4h4a2 2 0 0 1 0 4H9m3-10v12"/>',
    sticker: '<path d="M21 12V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h7l9-9Zm-9 9v-7a2 2 0 0 1 2-2h7"/>',
    speed: '<path d="M4 17a9 9 0 1 1 16 0M12 13l5-6M6 13h1m10 0h1M8 7l1 1"/><circle cx="12" cy="13" r="2"/>',
    film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16m10-16v16M3 9h4m-4 6h4m10-6h4m-4 6h4"/>',
    monitor: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 17v4m-4 0h8"/>',
    chip: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 9h6v6H9zM9 2v4m6-4v4M9 18v4m6-4v4M2 9h4m-4 6h4m12-6h4m-4 6h4"/>',
    star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9Z"/>',
    list: '<path d="M9 6h12M9 12h12M9 18h12M3 6h1m-1 6h1m-1 6h1"/>',
    hash: '<path d="M10 3 8 21M16 3l-2 18M4 8h17M3 16h17"/>',
    layers: '<path d="m12 3 10 5-10 5L2 8Zm-10 9 10 5 10-5M2 16l10 5 10-5"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2"/>',
    users: '<circle cx="9" cy="8" r="3"/><path d="M3 21v-3a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v3m1-16a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 4v3"/>',
    swords: '<path d="m4 3 3 1 13 15m-4 1 5-5M3 4l1 3 15 13M20 3l-3 1-5 6M21 4l-1 3-6 5M3 15l6 6m-5-1 5-5"/>',
    flag: '<path d="M5 22V3m0 1c5-4 9 4 14 0v10c-5 4-9-4-14 0"/>',
    timer: '<circle cx="12" cy="14" r="8"/><path d="M9 2h6m-3 0v4m0 4v5m6-9 2-2"/>',
    trophy: '<path d="M7 3h10v6a5 5 0 0 1-10 0Zm0 2H3v3a4 4 0 0 0 5 4m9-7h4v3a4 4 0 0 1-5 4m-4 2v7m-4 0h8"/>',
    repeat: '<path d="m17 2 4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4m14-1v2a3 3 0 0 1-3 3H3"/>',
    map: '<path d="m3 5 6-2 6 2 6-2v16l-6 2-6-2-6 2Zm6-2v16m6-14v16"/>',
    mouse: '<rect x="6" y="2" width="12" height="20" rx="6"/><path d="M12 2v8M6 10h12"/>'
  }).map(([k, svg]) => [
    k,
    `<g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${svg}</g>`
  ])
);
function pickSvg(svg) {
  return h('span', { class: 'pick-ic', 'aria-hidden': 'true' }, icon(svg));
}
function sideIcon(side) {
  if (side === 'both' || side === 'all')
    return hL('span', { class: 'pick-sides', 'aria-hidden': 'true' }, sideIcon('T'), sideIcon('CT'));
  return hL('img', { class: 'pick-side', src: `img/team-${String(side).toLowerCase()}.png`, alt: '', 'aria-hidden': 'true' });
}
// A team side shown as its icon (never as "T"/"CT" text); the name is in the tooltip.
function sideTag(side, ...text) {
  return hL(
    'span',
    { class: `side-tag side-${side}`, title: loc(side === 'T' ? 'common.terrorist_side' : 'common.counter_terrorist_side') },
    ...text,
    sideIcon(side)
  );
}
function pickMap(m) {
  return !m || m === 'all' ? pickSvg(PICK_ICONS.map) : mapEmblem(m, 'pick-emblem');
}
function pickWeapon(code) {
  return code === 'all' ? pickSvg(PICK_ICONS.grid) : h('span', { class: 'pick-wpn', 'aria-hidden': 'true' }, weaponIcon(code));
}
function select(value, options, onchange, opts = {}) {
  const same = (a, b) => String(a) === String(b);
  const labelText = l => (isBoundValue(l) ? String(I18n.resolve(l)) : String(l));
  const seg = opts.seg === true || (opts.seg !== false && options.length <= 4 && options.every(([, l]) => labelText(l).length <= 18));
  // Segments show an icon only when each option has its own; the same glyph on every option says nothing
  const image = ([v, , factory]) =>
    factory ? factory() : opts.icon === false ? null : opts.icon ? opts.icon(v) : seg ? null : pickSvg(PICK_ICONS.grid);
  const prefix = () => (opts.label ? h('span', { class: 'pick-prefix' }, opts.label) : null);
  if (seg) {
    const root = h('div', {
      class: `tabs pick-seg ${opts.cls || ''}`,
      title: opts.title,
      role: 'group',
      'aria-label': opts.label || opts.title
    });
    const buttons = options.map(o =>
      h(
        'button',
        {
          type: 'button',
          class: `${same(o[0], value) ? 'on' : ''} ${['T', 'CT'].includes(o[0]) ? 'side-' + o[0] : ''}`,
          'aria-pressed': String(same(o[0], value)),
          ...(opts.iconOnly ? { title: o[1], 'aria-label': o[1] } : {}),
          onclick: () => {
            buttons.forEach((b, i) => {
              const on = same(options[i][0], o[0]);
              b.classList.toggle('on', on);
              b.setAttribute('aria-pressed', String(on));
            });
            onchange(o[0]);
          }
        },
        image(o),
        opts.iconOnly ? null : h('span', { class: 'pick-label' }, o[1])
      )
    );
    root.append(...[prefix(), ...buttons].filter(Boolean));
    return root;
  }
  const items = options.map(o => ({ value: String(o[0]), label: o[1], icon: () => image(o) }));
  const build = current => {
    const btn = cmpMenu({
      value: String(current),
      items,
      search: opts.search ?? options.length > 10,
      noun: opts.noun || 'options',
      right: opts.right,
      cls: `pick-btn ${opts.cls || ''}`,
      onpick: v => {
        const next = build(v),
          focused = document.activeElement === btn;
        btn.replaceWith(next);
        if (focused) next.focus({ preventScroll: true });
        onchange(options.find(o => same(o[0], v))[0]);
      }
    });
    if (opts.label) btn.prepend(prefix());
    if (opts.title) {
      if (isBoundValue(opts.title)) I18n.bindAttrValue(btn, 'title', opts.title);
      else btn.title = trText(opts.title);
    }
    return btn;
  };
  return build(value);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = h('textarea', {}, text);
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
}
