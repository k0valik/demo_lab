/* global i18next */
'use strict';

// Renderer side of the bilingual catalog (src/locales/en-hu.json). The same catalog is read by
// src/lib/i18n.js in the main process; both use i18next for interpolation/fallback.
const I18n = (() => {
  const SUPPORTED = ['en', 'hu'];
  const PLACEHOLDER = /\{([A-Za-z0-9_]+)\}/g;
  let instance = null;
  let entries = {};
  let lookup = { exact: new Map(), templates: [], byPrefix: new Map(), bySuffix: new Map(), any: [] };
  let current = 'en';
  let systemLocale = 'en-US';
  let translations = new Map();
  let activeTranslations = null;
  let cache = new Map();
  // Key-bound localization descriptors. Unlike plain source strings (trText), a descriptor names its
  // catalog key directly so rendering never reverse-translates English text; live nodes registered
  // through the builder helpers are updated in place on a language switch.
  const locCache = new Map();
  // Keyed nodes carry their key/vars metadata directly on the DOM node, so rendering pays no global
  // registry/WeakRef bookkeeping and a language switch can walk the live document once and update the
  // bound text/attributes in place without rebuilding the page tree.
  function isLoc(value) {
    return !!value && typeof value === 'object' && typeof value.__i18nKey === 'string';
  }
  function isComputed(value) {
    return !!value && typeof value === 'object' && typeof value.__i18nDyn === 'function';
  }
  const translationFor = lang => {
    let map = translations.get(lang);
    if (!map) {
      map = new Map();
      for (const [key, entry] of Object.entries(entries)) map.set(key, (lang === 'hu' ? entry.hu : entry.en) || entry.en);
      translations.set(lang, map);
    }
    return map;
  };

  const interpolate = (text, vars) => {
    if (!vars) return text;
    return String(text).replace(PLACEHOLDER, (m, name) => {
      const value = vars[name];
      if (value === undefined || value === null) return m;
      return String(isLoc(value) ? translateKey(value.__i18nKey, value.vars) : value);
    });
  };

  function compileTemplate(text) {
    const names = [];
    let source = '^';
    let last = 0;
    for (const match of text.matchAll(PLACEHOLDER)) {
      source += text.slice(last, match.index).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      source += '(.+?)';
      names.push(match[1]);
      last = match.index + match[0].length;
    }
    source += text.slice(last).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$';
    return { regex: new RegExp(source), names, text };
  }

  function flatten(catalog) {
    const out = {};
    for (const [group, values] of Object.entries(catalog || {})) {
      if (group.startsWith('_') || !values || typeof values !== 'object' || Array.isArray(values)) continue;
      for (const [key, value] of Object.entries(values)) {
        if (key.startsWith('_') || !value || typeof value !== 'object' || typeof value.en !== 'string') continue;
        out[`${group}.${key}`] = value;
      }
    }
    return out;
  }

  function buildResources(all) {
    const resources = { en: { translation: {} }, hu: { translation: {} } };
    for (const [key, entry] of Object.entries(all)) {
      resources.en.translation[key] = entry.en;
      resources.hu.translation[key] = typeof entry.hu === 'string' ? entry.hu : '';
    }
    return resources;
  }

  function buildLookup(all) {
    const exact = new Map();
    const templates = [];
    for (const [key, entry] of Object.entries(all)) {
      if (!exact.has(entry.en)) exact.set(entry.en, key);
      if (/\{[A-Za-z0-9_]+\}/.test(entry.en)) {
        const tpl = { key, ...compileTemplate(entry.en) };
        const first = entry.en.indexOf('{');
        const last = entry.en.lastIndexOf('}');
        tpl.prefix = entry.en.slice(0, first);
        tpl.suffix = entry.en.slice(last + 1);
        let literals = entry.en.length;
        for (const m of entry.en.matchAll(PLACEHOLDER)) literals -= m[0].length;
        tpl.minLen = literals + tpl.names.length;
        templates.push(tpl);
      }
    }
    templates.sort((a, b) => a.names.length - b.names.length || b.text.length - a.text.length);
    const byPrefix = new Map();
    const bySuffix = new Map();
    const any = [];
    templates.forEach((tpl, order) => {
      tpl.order = order;
      let bucket = null;
      if (tpl.prefix) bucket = byPrefix;
      else if (tpl.suffix) bucket = bySuffix;
      if (bucket) {
        const ch = tpl.prefix ? tpl.prefix[0] : tpl.suffix[tpl.suffix.length - 1];
        const list = bucket.get(ch);
        if (list) list.push(tpl);
        else bucket.set(ch, [tpl]);
      } else any.push(tpl);
    });
    return { exact, templates, byPrefix, bySuffix, any };
  }

  function matchTemplate(look, text) {
    const candidates = [];
    for (const tpl of look.byPrefix.get(text[0]) || []) candidates.push(tpl);
    for (const tpl of look.bySuffix.get(text[text.length - 1]) || []) candidates.push(tpl);
    for (const tpl of look.any) candidates.push(tpl);
    if (candidates.length > 1) candidates.sort((a, b) => a.order - b.order);
    for (const tpl of candidates) {
      if (text.length < tpl.minLen) continue;
      if (tpl.suffix && !text.endsWith(tpl.suffix)) continue;
      const match = tpl.regex.exec(text);
      if (match) return { tpl, match };
    }
    return null;
  }

  function resolveLanguage(setting, locale) {
    if (SUPPORTED.includes(setting)) return setting;
    const l = String(locale || '')
      .toLowerCase()
      .replace(/_/g, '-');
    return l === 'hu' || l.startsWith('hu-') ? 'hu' : 'en';
  }

  function init(catalog, { language = 'en', locale = 'en-US' } = {}) {
    entries = flatten(catalog);
    lookup = buildLookup(entries);
    translations = new Map();
    activeTranslations = null;
    cache = new Map();
    locCache.clear();
    systemLocale = locale || 'en-US';
    current = SUPPORTED.includes(language) ? language : 'en';
    activeTranslations = translationFor(current);
    instance = i18next.createInstance();
    instance.init({
      lng: current,
      fallbackLng: 'en',
      supportedLngs: SUPPORTED,
      resources: buildResources(entries),
      defaultNS: 'translation',
      ns: ['translation'],
      keySeparator: false,
      nsSeparator: false,
      initImmediate: false,
      returnEmptyString: false,
      interpolation: { prefix: '{', suffix: '}', escapeValue: false }
    });
    applyStatic();
    return current;
  }

  function setLanguage(lang) {
    current = SUPPORTED.includes(lang) ? lang : 'en';
    activeTranslations = translationFor(current);
    cache = new Map();
    instance?.changeLanguage(current);
    applyStatic();
    refreshLocalized();
    return current;
  }

  const translateKey = (key, vars) => {
    const text = (activeTranslations || (activeTranslations = translationFor(current))).get(key) ?? key;
    return vars ? interpolate(text, vars) : text;
  };

  function loc(key, vars) {
    if (typeof key !== 'string') return key;
    if (!vars) {
      let cached = locCache.get(key);
      if (!cached) {
        cached = { __i18nKey: key };
        locCache.set(key, cached);
      }
      return cached;
    }
    return { __i18nKey: key, vars };
  }
  function computed(fn) {
    return typeof fn === 'function' ? { __i18nDyn: fn } : '';
  }
  function resolve(value) {
    if (isLoc(value)) return translateKey(value.__i18nKey, value.vars);
    if (isComputed(value)) return String(value.__i18nDyn());
    return value;
  }
  function nodeText(node) {
    if (node.__i18nDyn) return String(node.__i18nDyn());
    return translateKey(node.__i18nKey, node.__i18nVars);
  }
  function refreshNode(node) {
    if (!node) return;
    if (node.__i18nKey !== undefined || node.__i18nDyn !== undefined) {
      const text = nodeText(node);
      if (node.textContent !== text) node.textContent = text;
    }
    if (node.nodeType === 1 && node.__i18nAttrs) {
      const attrs = node.__i18nAttrs;
      for (let i = 0; i < attrs.length; i += 4) {
        const attr = attrs[i];
        const value = attrs[i + 3] ? String(attrs[i + 3]()) : translateKey(attrs[i + 1], attrs[i + 2]);
        if (typeof node.getAttribute !== 'function' || node.getAttribute(attr) !== value) node.setAttribute(attr, value);
      }
    }
    const kids = node.childNodes || node.children;
    if (kids) for (let i = 0; i < kids.length; i++) refreshNode(kids[i]);
  }
  function refreshLocalized(root) {
    const start = root || (typeof document !== 'undefined' && document.body) || null;
    if (start) refreshNode(start);
  }
  function textNode(value) {
    if (value && typeof value === 'object') {
      if (typeof value.__i18nKey === 'string') {
        const node = document.createTextNode(translateKey(value.__i18nKey, value.vars));
        node.__i18nKey = value.__i18nKey;
        if (value.vars !== undefined) node.__i18nVars = value.vars;
        return node;
      }
      if (typeof value.__i18nDyn === 'function') {
        const node = document.createTextNode(String(value.__i18nDyn()));
        node.__i18nDyn = value.__i18nDyn;
        return node;
      }
    }
    return document.createTextNode(String(value));
  }
  function setText(el, key, vars) {
    if (!el) return el;
    const text = translateKey(key, vars);
    el.__i18nKey = key;
    el.__i18nVars = vars;
    el.textContent = text;
    return el;
  }
  function setAttr(el, attr, key, vars) {
    if (!el) return el;
    setBoundAttr(el, attr, key, vars, null);
    return el;
  }
  function bindText(node, key, vars) {
    if (!node) return node;
    const text = translateKey(key, vars);
    node.__i18nKey = key;
    node.__i18nVars = vars;
    node.textContent = text;
    return node;
  }
  // Flat [attr, key, vars, dynOrNull, ...] triples/quadruples? Keep 4 fields per attr for clarity.
  function setBoundAttr(el, attr, key, vars, dyn) {
    if (!el.__i18nAttrs) el.__i18nAttrs = [];
    const attrs = el.__i18nAttrs;
    for (let i = 0; i < attrs.length; i += 4) {
      if (attrs[i] === attr) {
        attrs[i + 1] = key;
        attrs[i + 2] = vars;
        attrs[i + 3] = dyn;
        el.setAttribute(attr, dyn ? String(dyn()) : translateKey(key, vars));
        return el;
      }
    }
    attrs.push(attr, key, vars, dyn);
    el.setAttribute(attr, dyn ? String(dyn()) : translateKey(key, vars));
    return el;
  }
  function bindAttrValue(el, attr, value) {
    if (!el) return el;
    if (value && typeof value === 'object') {
      if (typeof value.__i18nKey === 'string') return setBoundAttr(el, attr, value.__i18nKey, value.vars, null);
      if (typeof value.__i18nDyn === 'function') return setBoundAttr(el, attr, null, undefined, value.__i18nDyn);
    }
    el.setAttribute(attr, value === true ? '' : String(value));
    return el;
  }

  function t(key, vars) {
    if (typeof key !== 'string') return key;
    return translateKey(key, vars);
  }

  function tr(text, vars) {
    if (typeof text !== 'string' || !text) return text;
    if (!instance) return interpolate(text, vars);
    const key = lookup.exact.get(text);
    if (key) return translateKey(key, vars);
    const firstCode = text.charCodeAt(0),
      lastCode = text.charCodeAt(text.length - 1);
    if (firstCode <= 32 || lastCode <= 32) {
      const trimmed = text.trim();
      if (trimmed && trimmed !== text) {
        const trimmedKey = lookup.exact.get(trimmed);
        if (trimmedKey) {
          const lead = text.slice(0, text.length - text.trimStart().length);
          return lead + translateKey(trimmedKey, vars) + text.slice(lead.length + trimmed.length);
        }
      }
    }
    if (!vars) {
      const hit = cache.get(text);
      if (hit !== undefined) return hit;
      const found = matchTemplate(lookup, text);
      const out = found
        ? interpolate(
            translationFor(current).get(found.tpl.key) ?? found.tpl.text,
            Object.fromEntries(found.tpl.names.map((name, i) => [name, found.match[i + 1]]))
          )
        : text;
      cache.set(text, out);
      return out;
    }
    const found = matchTemplate(lookup, text);
    if (!found) return interpolate(text, vars);
    const values = { ...vars };
    found.tpl.names.forEach((name, i) => {
      if (values[name] === undefined) values[name] = found.match[i + 1];
    });
    return translateKey(found.tpl.key, values);
  }

  const known = key => !!entries[key];
  function applyStatic(root = document) {
    if (!root?.querySelectorAll) return;
    root.querySelectorAll('[data-i18n]').forEach(el => {
      if (known(el.dataset.i18n)) el.textContent = t(el.dataset.i18n);
    });
    root.querySelectorAll('[data-i18n-title]').forEach(el => {
      if (known(el.dataset.i18nTitle)) el.setAttribute('title', t(el.dataset.i18nTitle));
    });
    root.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
      if (known(el.dataset.i18nPlaceholder)) el.setAttribute('placeholder', t(el.dataset.i18nPlaceholder));
    });
    root.querySelectorAll('[data-i18n-aria-label]').forEach(el => {
      if (known(el.dataset.i18nAriaLabel)) el.setAttribute('aria-label', t(el.dataset.i18nAriaLabel));
    });
    document.documentElement.lang = current === 'hu' ? 'hu' : 'en';
  }

  return {
    init,
    setLanguage,
    resolveLanguage,
    t,
    tr,
    loc,
    computed,
    isLoc,
    isComputed,
    resolve,
    textNode,
    setText,
    setAttr,
    bindText,
    bindAttrValue,
    refreshLocalized,
    applyStatic,
    get language() {
      return current;
    },
    get systemLocale() {
      return systemLocale;
    },
    get entries() {
      return entries;
    }
  };
})();

function trText(text, vars) {
  return I18n.tr(text, vars);
}
function trKey(key, vars) {
  return I18n.t(key, vars);
}
// Explicit key-bound localization helpers for modules migrated away from source-string lookup.
// `loc(key, vars)` is a descriptor accepted by h()/hL() children and attributes; the DOM node is
// bound to the key and refreshes in place when the language changes.
function loc(key, vars) {
  return I18n.loc(key, vars);
}
function locFn(fn) {
  return I18n.computed(fn);
}
function locText(key, vars) {
  return I18n.textNode(loc(key, vars));
}
