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
  let cache = new Map();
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
    return String(text).replace(PLACEHOLDER, (m, name) => (vars[name] === undefined || vars[name] === null ? m : String(vars[name])));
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
        let literals = 0;
        for (const m of entry.en.matchAll(PLACEHOLDER)) literals += entry.en.length - m[0].length;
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
    cache = new Map();
    systemLocale = locale || 'en-US';
    current = SUPPORTED.includes(language) ? language : 'en';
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
    cache = new Map();
    instance?.changeLanguage(current);
    applyStatic();
    return current;
  }

  const translateKey = (key, vars) => {
    const text = translationFor(current).get(key) ?? key;
    return vars ? interpolate(text, vars) : text;
  };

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
