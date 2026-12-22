const fs = require('fs');
const path = require('path');
const i18next = require('i18next');

const CATALOG_PATH = path.join(__dirname, '..', 'locales', 'en-hu.json');
const SUPPORTED = ['en', 'hu'];

let cachedCatalog = null;

function loadCatalog() {
  if (!cachedCatalog) cachedCatalog = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
  return cachedCatalog;
}

// The catalog is one bilingual file grouped by page/section:
// { "nav": { "overview": { "en": "Overview", "hu": "Áttekintés", "note": "..." } } }
// Flatten it to "nav.overview" keys for i18next and for the renderer lookup tables.
function flattenCatalog(catalog) {
  const entries = {};
  for (const [group, values] of Object.entries(catalog || {})) {
    if (group.startsWith('_') || !values || typeof values !== 'object' || Array.isArray(values)) continue;
    for (const [key, value] of Object.entries(values)) {
      if (key.startsWith('_') || !value || typeof value !== 'object' || typeof value.en !== 'string') continue;
      entries[`${group}.${key}`] = value;
    }
  }
  return entries;
}

function buildResources(entries) {
  const resources = { en: { translation: {} }, hu: { translation: {} } };
  for (const [key, entry] of Object.entries(entries)) {
    resources.en.translation[key] = entry.en;
    resources.hu.translation[key] = typeof entry.hu === 'string' ? entry.hu : '';
  }
  return resources;
}

// First run follows the OS language: Hungarian systems start in Hungarian, everything else in English.
// An explicit setting ("en" or "hu") always wins.
function resolveLanguage(setting, systemLocale) {
  if (SUPPORTED.includes(setting)) return setting;
  const locale = String(systemLocale || '')
    .toLowerCase()
    .replace(/_/g, '-');
  return locale === 'hu' || locale.startsWith('hu-') ? 'hu' : 'en';
}

// Electron's getPreferredSystemLanguages() returns the OS language list most-preferred first.
// Keep the first non-empty entry and fall back to app.getLocale() when the OS list is unavailable.
function pickSystemLocale(preferred, fallback) {
  const first = Array.isArray(preferred) ? preferred.find(locale => typeof locale === 'string' && locale.trim()) : '';
  return first || fallback || 'en-US';
}

const PLACEHOLDER = /\{([A-Za-z0-9_]+)\}/g;

function interpolate(text, vars) {
  if (!vars) return text;
  return String(text).replace(PLACEHOLDER, (m, name) => (vars[name] === undefined || vars[name] === null ? m : String(vars[name])));
}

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

// Build the English → key lookup used by the source-string convenience helpers (h(), toast(), IPC errors).
// Exact strings win; entries with {placeholders} also match built strings like "4 matches analyzed".
function buildLookup(entries) {
  const exact = new Map();
  const templates = [];
  const duplicates = [];
  for (const [key, entry] of Object.entries(entries)) {
    if (exact.has(entry.en)) duplicates.push([entry.en, exact.get(entry.en), key]);
    else exact.set(entry.en, key);
    if (/\{[A-Za-z0-9_]+\}/.test(entry.en)) templates.push({ key, ...compileTemplate(entry.en) });
  }
  templates.sort((a, b) => a.names.length - b.names.length || b.text.length - a.text.length);
  return { exact, templates, duplicates };
}

function createTranslator({ catalog = loadCatalog(), language = 'en' } = {}) {
  const entries = flattenCatalog(catalog);
  const resources = buildResources(entries);
  const lookup = buildLookup(entries);
  const instance = i18next.createInstance();
  let current = SUPPORTED.includes(language) ? language : 'en';
  instance.init({
    lng: current,
    fallbackLng: 'en',
    supportedLngs: SUPPORTED,
    resources,
    defaultNS: 'translation',
    ns: ['translation'],
    keySeparator: false,
    nsSeparator: false,
    initImmediate: false,
    returnEmptyString: false,
    interpolation: { prefix: '{', suffix: '}', escapeValue: false }
  });

  const t = (key, vars) => {
    if (typeof key !== 'string') return key;
    return instance.t(key, vars || {});
  };

  // Translate a source-language string (or a {placeholder} template) without inventing a key at the callsite.
  const tr = (text, vars) => {
    if (typeof text !== 'string') return text;
    if (!text) return text;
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
  };

  return {
    instance,
    entries,
    lookup,
    get language() {
      return current;
    },
    setLanguage(lang) {
      current = SUPPORTED.includes(lang) ? lang : 'en';
      instance.changeLanguage(current);
      return current;
    },
    t,
    tr
  };
}

module.exports = {
  CATALOG_PATH,
  SUPPORTED,
  loadCatalog,
  flattenCatalog,
  buildResources,
  resolveLanguage,
  pickSystemLocale,
  buildLookup,
  createTranslator,
  interpolate
};
