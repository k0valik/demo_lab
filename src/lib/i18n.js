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
// Templates are indexed by their literal prefix first char (or suffix last char when they start with a
// placeholder) so a lookup never scans all ~600 templates for unknown dynamic text.
function buildLookup(entries) {
  const exact = new Map();
  const templates = [];
  const duplicates = [];
  for (const [key, entry] of Object.entries(entries)) {
    if (exact.has(entry.en)) duplicates.push([entry.en, exact.get(entry.en), key]);
    else exact.set(entry.en, key);
    if (/\{[A-Za-z0-9_]+\}/.test(entry.en)) {
      const tpl = { key, ...compileTemplate(entry.en) };
      // Literal text before the first placeholder and after the last one, for cheap prechecks.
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
  return { exact, templates, duplicates, byPrefix, bySuffix, any };
}

// Motivated cached template match: gather only candidates whose literal prefix/suffix can match, then
// test them in the original specificity order.
function matchTemplate(lookup, text) {
  const candidates = [];
  const first = text[0];
  const last = text[text.length - 1];
  for (const tpl of lookup.byPrefix.get(first) || []) candidates.push(tpl);
  for (const tpl of lookup.bySuffix.get(last) || []) candidates.push(tpl);
  for (const tpl of lookup.any) candidates.push(tpl);
  if (candidates.length > 1) candidates.sort((a, b) => a.order - b.order);
  for (const tpl of candidates) {
    if (text.length < tpl.minLen) continue;
    if (tpl.suffix && !text.endsWith(tpl.suffix)) continue;
    const match = tpl.regex.exec(text);
    if (match) return { tpl, match };
  }
  return null;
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
  // Resolved strings per language for the direct path. Catalog completeness is tested, and a missing
  // translation falls back to English like i18next did. Kept independent from i18next for speed: the
  // renderer builds hundreds of text nodes per page and every `tr` call otherwise pays i18next's lookup.
  const translations = new Map();
  const translationFor = lang => {
    let map = translations.get(lang);
    if (!map) {
      map = new Map();
      for (const [key, entry] of Object.entries(entries)) map.set(key, (lang === 'hu' ? entry.hu : entry.en) || entry.en);
      translations.set(lang, map);
    }
    return map;
  };
  let cache = new Map();
  const lookupTranslation = (key, vars) => {
    const text = translationFor(current).get(key) ?? key;
    return vars ? interpolate(text, vars) : text;
  };

  const t = (key, vars) => {
    if (typeof key !== 'string') return key;
    return lookupTranslation(key, vars);
  };

  // Translate a source-language string (or a {placeholder} template) without inventing a key at the callsite.
  const tr = (text, vars) => {
    if (typeof text !== 'string' || !text) return text;
    const key = lookup.exact.get(text);
    if (key) return lookupTranslation(key, vars);
    // Whitespace-wrapped exact strings (" Cancel "). Only trim when the ends actually look like whitespace.
    const firstCode = text.charCodeAt(0),
      lastCode = text.charCodeAt(text.length - 1);
    if (firstCode <= 32 || lastCode <= 32) {
      const trimmed = text.trim();
      if (trimmed && trimmed !== text) {
        const trimmedKey = lookup.exact.get(trimmed);
        if (trimmedKey) {
          const lead = text.slice(0, text.length - text.trimStart().length);
          return lead + lookupTranslation(trimmedKey, vars) + text.slice(lead.length + trimmed.length);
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
    return lookupTranslation(found.tpl.key, values);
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
      cache = new Map();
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
