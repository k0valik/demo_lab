/* global i18next */
'use strict';

// Renderer side of the bilingual catalog (src/locales/en-hu.json). The same catalog is read by
// src/lib/i18n.js in the main process; both use i18next for interpolation/fallback.
const I18n = (() => {
  const SUPPORTED = ['en', 'hu'];
  const PLACEHOLDER = /\{([A-Za-z0-9_]+)\}/g;
  let instance = null;
  let entries = {};
  let lookup = { exact: new Map(), templates: [] };
  let current = 'en';
  let systemLocale = 'en-US';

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
      if (/\{[A-Za-z0-9_]+\}/.test(entry.en)) templates.push({ key, ...compileTemplate(entry.en) });
    }
    templates.sort((a, b) => a.names.length - b.names.length || b.text.length - a.text.length);
    return { exact, templates };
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
    instance?.changeLanguage(current);
    applyStatic();
    return current;
  }

  function t(key, vars) {
    if (!instance || typeof key !== 'string') return key;
    return instance.t(key, vars || {});
  }

  function tr(text, vars) {
    if (typeof text !== 'string' || !text) return text;
    if (!instance) return interpolate(text, vars);
    const key = lookup.exact.get(text);
    if (key) return instance.t(key, vars || {});
    const edge = /^(\s*)(.*?)(\s*)$/s.exec(text);
    if (edge && (edge[1] || edge[3])) {
      const trimmedKey = lookup.exact.get(edge[2]);
      if (trimmedKey) return edge[1] + instance.t(trimmedKey, vars || {}) + edge[3];
    }
    for (const template of lookup.templates) {
      const match = template.regex.exec(text);
      if (!match) continue;
      const values = { ...vars };
      template.names.forEach((name, i) => {
        if (values[name] === undefined) values[name] = match[i + 1];
      });
      return instance.t(template.key, values);
    }
    return interpolate(text, vars);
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
