/* global module, globalThis */
'use strict';
// Live Economy shaping core: constants, provenance/TrackedValue normalization, formatters and
// tolerant value/list normalizers shared by the Economy live page and compact pop-out.
const EconomyShapeCore = (() => {
  const BUY_TAGS = ['eco', 'half', 'force', 'full', 'pistol'];
  const SOURCE_ALIASES = {
    gsi: 'gsi',
    game_state: 'gsi',
    gamestate: 'gsi',
    'game-state': 'gsi',
    manual: 'manual',
    override: 'manual',
    overrides: 'manual',
    inferred: 'inferred',
    estimated: 'inferred',
    estimate: 'inferred',
    computed: 'inferred',
    analytics: 'inferred',
    rules: 'rules',
    rule: 'rules',
    ruleset: 'rules',
    vision: 'vision',
    ocr: 'vision'
  };
  const SOURCE_LABELS = {
    gsi: 'GSI',
    manual: 'Manual',
    inferred: 'Estimated',
    rules: 'Rules',
    vision: 'Vision',
    unknown: 'Unknown'
  };
  const CONFIDENCE_LABELS = {
    high: 'High',
    medium: 'Medium',
    low: 'Low',
    unknown: 'Unknown'
  };
  const WEAPON_NAMES = {
    ak47: 'AK-47',
    m4a1: 'M4A4',
    m4a1_silencer: 'M4A1-S',
    awp: 'AWP',
    ssg08: 'SSG 08',
    glock: 'Glock-18',
    usp_silencer: 'USP-S',
    hkp2000: 'P2000',
    p250: 'P250',
    deagle: 'Desert Eagle',
    mac10: 'MAC-10',
    mp9: 'MP9',
    mp7: 'MP7',
    ump45: 'UMP-45',
    p90: 'P90',
    galilar: 'Galil AR',
    famas: 'FAMAS',
    sg556: 'SG 553',
    aug: 'AUG',
    nova: 'Nova',
    xm1014: 'XM1014',
    m249: 'M249',
    negev: 'Negev',
    knife: 'Knife',
    taser: 'Zeus x27',
    flashbang: 'Flashbang',
    smokegrenade: 'Smoke',
    hegrenade: 'HE',
    molotov: 'Molotov',
    incgrenade: 'Incendiary',
    decoy: 'Decoy',
    c4: 'C4'
  };
  const TARGET_KEYS = {
    local: 'localPlayer',
    enemy: 'enemyTeam',
    team: 'team',
    teammates: 'teammates'
  };

  function pickNumber(...values) {
    for (const value of values) {
      if (value === null || value === undefined || value === '') continue;
      const n = typeof value === 'number' ? value : Number(value);
      if (Number.isFinite(n)) return n;
    }
    return null;
  }

  function pickBool(...values) {
    for (const value of values) {
      if (typeof value === 'boolean') return value;
      if (value === 1 || value === 'true') return true;
      if (value === 0 || value === 'false') return false;
    }
    return null;
  }

  function cleanString(value, max = 200) {
    if (typeof value !== 'string') return '';
    return value.trim().slice(0, max);
  }

  function isTrackedValue(value) {
    return (
      !!value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.prototype.hasOwnProperty.call(value, 'value') &&
      (Object.prototype.hasOwnProperty.call(value, 'source') || Object.prototype.hasOwnProperty.call(value, 'confidence'))
    );
  }

  function unwrapValue(raw) {
    if (isTrackedValue(raw)) return { value: raw.value, tracked: raw };
    return { value: raw, tracked: null };
  }

  function normalizeSource(value) {
    if (typeof value === 'string') {
      const key = value.trim().toLowerCase();
      if (SOURCE_ALIASES[key]) return SOURCE_ALIASES[key];
    }
    return 'unknown';
  }

  function normalizeConfidence(value) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      if (value >= 0.75) return 'high';
      if (value >= 0.45) return 'medium';
      if (value > 0) return 'low';
      return 'unknown';
    }
    if (typeof value === 'string') {
      const key = value.trim().toLowerCase();
      if (key === 'high' || key === 'med' || key === 'medium' || key === 'low' || key === 'unknown') {
        return key === 'med' ? 'medium' : key;
      }
    }
    return 'unknown';
  }

  function sourceLabel(source) {
    return SOURCE_LABELS[normalizeSource(source)] || SOURCE_LABELS.unknown;
  }

  function confidenceLabel(confidence) {
    return CONFIDENCE_LABELS[normalizeConfidence(confidence)] || CONFIDENCE_LABELS.unknown;
  }

  function normalizeAssumptions(value, max = 6) {
    const list = [];
    const push = item => {
      const text = cleanString(item, 500);
      if (text && !list.includes(text) && list.length < max) list.push(text);
    };
    if (typeof value === 'string') push(value);
    else if (Array.isArray(value)) for (const item of value) push(item);
    return list;
  }

  function normalizeNotes(value) {
    if (typeof value === 'string') return value.trim().slice(0, 1000);
    if (Array.isArray(value)) return value.map(item => cleanString(item, 500)).filter(Boolean).join(' ');
    return '';
  }

  function buildInfo(source, confidence, assumptions, notes) {
    const normalizedSource = normalizeSource(source);
    const normalizedConfidence = normalizeConfidence(confidence);
    return {
      source: normalizedSource,
      confidence: normalizedConfidence,
      assumptions: normalizeAssumptions(assumptions),
      notes: normalizeNotes(notes),
      sourceLabel: sourceLabel(normalizedSource),
      confidenceLabel: confidenceLabel(normalizedConfidence)
    };
  }

  function infoFromTracked(tracked) {
    if (!tracked || typeof tracked !== 'object') return null;
    return buildInfo(tracked.source, tracked.confidence, tracked.assumptions, tracked.notes);
  }

  // Provenance for one value/field. Handles protocol v0 TrackedValue fields (entry[field]) as well as
  // older per-entry/base provenance shapes.
  function fieldInfo(entry, field, fallback = null) {
    const src = entry && typeof entry === 'object' ? entry : {};
    const base = fallback && typeof fallback === 'object' ? fallback : {};
    if (field && isTrackedValue(src[field])) {
      const info = infoFromTracked(src[field]);
      if (info) {
        const baseAssumptions = normalizeAssumptions(base.assumptions);
        if (baseAssumptions.length) info.assumptions = normalizeAssumptions([...info.assumptions, ...baseAssumptions]);
        return info;
      }
    }
    let spec = null;
    if (field) {
      if (src.fields && typeof src.fields === 'object' && src.fields[field] !== undefined) spec = src.fields[field];
      else if (src.provenance && typeof src.provenance === 'object' && src.provenance[field] !== undefined)
        spec = src.provenance[field];
      else if (src[`${field}Provenance`] !== undefined) spec = src[`${field}Provenance`];
      else if (src[`${field}Source`] !== undefined)
        spec =
          src[`${field}Confidence`] !== undefined
            ? { source: src[`${field}Source`], confidence: src[`${field}Confidence`] }
            : src[`${field}Source`];
      if (!spec && Array.isArray(src.overridden) && src.overridden.includes(field)) spec = 'manual';
    }
    let source = '';
    let confidence = '';
    let assumptions = [];
    let notes = '';
    if (typeof spec === 'string') {
      source = spec;
    } else if (spec && typeof spec === 'object') {
      source = spec.source ?? spec.provenance ?? '';
      confidence = spec.confidence ?? '';
      assumptions = normalizeAssumptions(spec.assumptions);
      notes = normalizeNotes(spec.notes);
    }
    if (!source) {
      if (typeof src.provenance === 'string') source = src.provenance;
      else if (src.provenance && typeof src.provenance === 'object') source = src.provenance.source || '';
      if (!source && typeof src.source === 'string') source = src.source;
    }
    if (!source && typeof base.source === 'string') source = base.source;
    if (!confidence) {
      if (spec && typeof spec === 'object' && spec.confidence !== undefined) confidence = spec.confidence;
      else if (src.confidence !== undefined && src.confidence !== null && src.confidence !== '') confidence = src.confidence;
      else if (base.confidence !== undefined && base.confidence !== null) confidence = base.confidence;
    }
    const baseAssumptions = normalizeAssumptions(
      (src.provenance && typeof src.provenance === 'object' ? src.provenance.assumptions : undefined) ??
        src.assumptions ??
        base.assumptions
    );
    const mergedAssumptions = normalizeAssumptions([...assumptions, ...baseAssumptions]);
    if (!notes) notes = normalizeNotes(src.notes ?? base.notes ?? '');
    return buildInfo(source, confidence, mergedAssumptions, notes);
  }

  function entryInfo(entry, fallback = null) {
    if (isTrackedValue(entry)) return infoFromTracked(entry) || buildInfo('', '', [], '');
    const src = entry && typeof entry === 'object' ? entry : {};
    let source = '';
    let confidence = '';
    if (typeof src.provenance === 'string') source = src.provenance;
    else if (src.provenance && typeof src.provenance === 'object') {
      source = src.provenance.source || src.provenance.provenance || '';
      confidence = src.provenance.confidence ?? '';
    }
    if (!source && typeof src.source === 'string') source = src.source;
    if (!confidence && src.confidence !== undefined) confidence = src.confidence;
    const base = fallback && typeof fallback === 'object' ? fallback : {};
    if (!source && base.source) source = base.source;
    if (!confidence && base.confidence) confidence = base.confidence;
    const assumptions = normalizeAssumptions(
      (src.provenance && typeof src.provenance === 'object' ? src.provenance.assumptions : undefined) ?? src.assumptions
    );
    const notes = normalizeNotes(src.notes ?? base.notes ?? '');
    return buildInfo(source, confidence, assumptions, notes);
  }

  function firstKnownInfo(infos, fallback = null) {
    for (const info of infos) {
      if (info && info.source && info.source !== 'unknown') return info;
    }
    return fallback || buildInfo('', '', [], '');
  }

  function mergeInfos(infos, fallback = null) {
    const list = (infos || []).filter(Boolean);
    if (!list.length) return fallback || buildInfo('', '', [], '');
    const primary = firstKnownInfo(list, fallback);
    const assumptions = normalizeAssumptions(list.flatMap(info => info.assumptions || []));
    if (assumptions.length && primary.assumptions.length !== assumptions.length) {
      return { ...primary, assumptions: normalizeAssumptions([...primary.assumptions, ...assumptions]) };
    }
    return primary;
  }

  // Read a field that may be a TrackedValue wrapper or a plain value, along with its provenance.
  function readValue(entry, keys, fallbackInfo = null) {
    const aliases = Array.isArray(keys) ? keys : [keys];
    const src = entry && typeof entry === 'object' ? entry : {};
    let found = null;
    for (const key of aliases) {
      if (!src || typeof src !== 'object' || !Object.prototype.hasOwnProperty.call(src, key)) continue;
      const raw = src[key];
      const unwrapped = unwrapValue(raw);
      if (!found || (found.value === null || found.value === undefined) && unwrapped.value !== null && unwrapped.value !== undefined) {
        found = {
          key,
          raw,
          value: unwrapped.value === undefined ? null : unwrapped.value,
          tracked: unwrapped.tracked,
          present: unwrapped.tracked ? true : raw !== undefined && raw !== null
        };
      }
    }
    if (!found) {
      const info = fallbackInfo || buildInfo('', '', [], '');
      return { key: null, raw: null, value: null, tracked: null, present: false, info };
    }
    const info = fieldInfo(src, found.key, fallbackInfo);
    return { ...found, info };
  }

  function formatMoney(value, { unknown = '—' } = {}) {
    const n = pickNumber(value);
    if (n === null) return unknown;
    const rounded = Math.round(n);
    const sign = rounded < 0 ? '-' : '';
    return `${sign}$${String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
  }

  function formatAge(ms, now = Date.now()) {
    const t = pickNumber(ms);
    if (t === null) return '—';
    const diff = Math.max(0, now - t);
    const sec = Math.floor(diff / 1000);
    if (sec < 2) return 'just now';
    if (sec < 60) return `${sec}s ago`;
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}m ago`;
    const hour = Math.floor(min / 60);
    if (hour < 24) return `${hour}h ago`;
    return `${Math.floor(hour / 24)}d ago`;
  }

  function formatClock(ms) {
    const t = pickNumber(ms);
    if (t === null) return '—';
    const date = new Date(t);
    const pad = n => String(n).padStart(2, '0');
    return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }

  function normalizeSide(value) {
    const unwrapped = unwrapValue(value);
    const raw = unwrapped.value;
    if (typeof raw !== 'string' && typeof raw !== 'number') return '';
    const upper = String(raw).trim().toUpperCase();
    if (upper === 'T' || upper === 'TERRORIST' || upper === 'TERRORISTS' || upper === '2') return 'T';
    if (upper === 'CT' || upper === 'COUNTERTERRORIST' || upper === 'CT_SIDE' || upper === '3') return 'CT';
    return '';
  }

  function normalizeBuyTag(value) {
    const raw = unwrapValue(value).value;
    if (typeof raw !== 'string') return '';
    const tag = raw.trim().toLowerCase();
    if (!tag || tag === 'unknown') return '';
    return BUY_TAGS.includes(tag) ? tag : tag.slice(0, 32);
  }

  function weaponLabel(value) {
    const raw = typeof value === 'string' ? value : value?.name || value?.id || value?.weapon || '';
    const clean = String(raw || '')
      .trim()
      .replace(/^weapon_/i, '');
    if (!clean) return '';
    if (WEAPON_NAMES[clean.toLowerCase()]) return WEAPON_NAMES[clean.toLowerCase()];
    return clean.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  }

  function normalizeWeaponList(value, max = 12) {
    const raw = unwrapValue(value).value;
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const item of raw) {
      const name = typeof item === 'string' ? item : item?.name || item?.id || item?.weapon;
      const text = cleanString(name, 64);
      if (text && !out.includes(text) && out.length < max) out.push(text);
    }
    return out;
  }

  function normalizeScore(raw) {
    let t = null;
    let ct = null;
    if (Array.isArray(raw)) {
      t = pickNumber(unwrapValue(raw[0]).value);
      ct = pickNumber(unwrapValue(raw[1]).value);
    } else if (typeof raw === 'string' && /^\d+\s*[:-]\s*\d+$/.test(raw.trim())) {
      const parts = raw.trim().split(/\s*[:-]\s*/);
      t = pickNumber(parts[0]);
      ct = pickNumber(parts[1]);
    } else if (raw && typeof raw === 'object') {
      t = pickNumber(
        unwrapValue(raw.t).value,
        unwrapValue(raw.T).value,
        unwrapValue(raw.terrorist).value,
        unwrapValue(raw.terrorists).value
      );
      ct = pickNumber(
        unwrapValue(raw.ct).value,
        unwrapValue(raw.CT).value,
        unwrapValue(raw.counterTerrorist).value,
        unwrapValue(raw.counterTerrorists).value
      );
    }
    return { t, ct };
  }

  function normalizeLossStreak(raw, side = '') {
    let t = null;
    let ct = null;
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      if (side === 'T') t = raw;
      else if (side === 'CT') ct = raw;
    } else if (raw && typeof raw === 'object') {
      t = pickNumber(unwrapValue(raw.t).value, unwrapValue(raw.T).value, unwrapValue(raw.terrorist).value);
      ct = pickNumber(unwrapValue(raw.ct).value, unwrapValue(raw.CT).value, unwrapValue(raw.counterTerrorist).value);
    }
    const sideValue = side === 'T' ? t : side === 'CT' ? ct : null;
    return { t, ct, sideValue };
  }

  function normalizeWarningList(...lists) {
    const out = [];
    const seen = new Set();
    const push = item => {
      let message = '';
      let code = null;
      if (typeof item === 'string') message = item.trim();
      else if (item && typeof item === 'object') {
        message = cleanString(item.message ?? item.msg ?? item.text ?? '');
        code = typeof item.code === 'string' && item.code ? item.code : null;
      }
      if (!message) return;
      const key = `${code || ''}|${message}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push(code ? { code, message } : { code: null, message });
    };
    for (const list of lists) {
      if (typeof list === 'string') push(list);
      else if (Array.isArray(list)) for (const item of list) push(item);
    }
    return out.slice(0, 30);
  }

  function normalizeUnknowns(value) {
    const out = [];
    const push = item => {
      let text = '';
      if (typeof item === 'string') text = item.trim();
      else if (item && typeof item === 'object') {
        if (item.path || item.reason || item.hint) {
          const path = cleanString(item.path, 200);
          const reason = cleanString(item.reason ?? item.message, 500);
          const hint = cleanString(item.hint, 300);
          text = [path, reason].filter(Boolean).join(': ');
          if (hint) text = text ? `${text} — ${hint}` : hint;
        } else {
          text = cleanString(item.message ?? item.reason ?? item.field ?? item.text ?? '', 500);
        }
      }
      if (text && !out.includes(text)) out.push(text);
    };
    if (Array.isArray(value)) for (const item of value) push(item);
    else if (typeof value === 'string') push(value);
    return out.slice(0, 20);
  }

  function normalizeConflicts(raw, overridesDoc = null, localFields = null) {
    const out = [];
    const push = item => {
      let text = '';
      if (typeof item === 'string') text = item.trim();
      else if (item && typeof item === 'object') {
        const path = cleanString(item.path, 160);
        const message = cleanString(item.message ?? item.reason ?? item.conflict ?? '', 400);
        const gsi = item.gsi !== undefined && item.gsi !== null ? `GSI: ${String(item.gsi)}` : '';
        const manual = item.manual !== undefined && item.manual !== null ? `manual: ${String(item.manual)}` : '';
        const values = [gsi, manual].filter(Boolean).join(', ');
        text = [path, message].filter(Boolean).join(': ');
        if (values) text = text ? `${text} (${values})` : values;
      }
      if (text && !out.includes(text)) out.push(text);
    };
    const rawList = Array.isArray(raw)
      ? raw
      : raw && typeof raw === 'object' && Array.isArray(raw.conflicts)
        ? raw.conflicts
        : [];
    for (const item of rawList) push(item);
    if (out.length) return out;
    // If the engine has not listed conflicts (older/simplified shape), derive local conflicts from
    // an override document so the UI never silently drops a differing manual local claim.
    const doc = overridesDoc && typeof overridesDoc === 'object' ? overridesDoc : null;
    const localOverride = doc?.localPlayer || doc?.local || null;
    if (!localOverride || typeof localOverride !== 'object' || !localFields) return out;
    for (const field of ['money', 'equipmentValue', 'armor']) {
      const manual = pickNumber(localOverride[field]);
      const actual = localFields[field];
      if (manual !== null && actual !== null && manual !== actual) {
        push({
          path: `localPlayer.${field}`,
          message: `${field} differs from GSI; GSI direct value is shown`,
          gsi: actual,
          manual
        });
      }
    }
    for (const field of ['helmet', 'alive']) {
      const manual = pickBool(localOverride[field]);
      const actual = localFields[field];
      if (manual !== null && actual !== null && manual !== actual) {
        push({
          path: `localPlayer.${field}`,
          message: `${field} differs from GSI; GSI direct value is shown`,
          gsi: actual,
          manual
        });
      }
    }
    const manualKit = pickBool(localOverride.defuseKit ?? localOverride.kit);
    if (manualKit !== null && localFields.kit !== null && manualKit !== localFields.kit) {
      push({
        path: 'localPlayer.defuseKit',
        message: 'defuseKit differs from GSI; GSI direct value is shown',
        gsi: localFields.kit,
        manual: manualKit
      });
    }
    if (Array.isArray(localOverride.weapons) && localOverride.weapons.length && localFields.weapons.length) {
      const a = [...localOverride.weapons].map(String).sort().join(',');
      const b = [...localFields.weapons].map(String).sort().join(',');
      if (a !== b) {
        push({
          path: 'localPlayer.weapons',
          message: 'weapons differ from GSI; GSI direct value is shown',
          gsi: b,
          manual: a
        });
      }
    }
    return out;
  }

  function weaponTagList(weapons) {
    return normalizeWeaponList(weapons).map(weaponLabel).filter(Boolean);
  }

  return {
    BUY_TAGS,
    SOURCE_ALIASES,
    SOURCE_LABELS,
    CONFIDENCE_LABELS,
    WEAPON_NAMES,
    TARGET_KEYS,
    pickNumber,
    pickBool,
    cleanString,
    isTrackedValue,
    unwrapValue,
    normalizeSource,
    normalizeConfidence,
    sourceLabel,
    confidenceLabel,
    normalizeAssumptions,
    normalizeNotes,
    buildInfo,
    infoFromTracked,
    fieldInfo,
    entryInfo,
    firstKnownInfo,
    mergeInfos,
    readValue,
    formatMoney,
    formatAge,
    formatClock,
    normalizeSide,
    normalizeBuyTag,
    weaponLabel,
    weaponTagList,
    normalizeWeaponList,
    normalizeScore,
    normalizeLossStreak,
    normalizeWarningList,
    normalizeUnknowns,
    normalizeConflicts
  };
})();

if (typeof globalThis !== 'undefined') globalThis.EconomyShapeCore = EconomyShapeCore;
if (typeof module !== 'undefined' && module.exports) module.exports = EconomyShapeCore;
