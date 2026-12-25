/* global module, globalThis */
'use strict';
// Pure shaping/formatting helpers shared by the Economy live page and the compact pop-out window.
// Accepts the Gegenschlag protocol v0 TrackedValue snapshot shape (docs/protocol.md) while staying
// tolerant of missing/additive fields. Missing or estimated values keep explicit source/confidence.
const EconomyShape = (() => {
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

  function shapePlayerEntry(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const nameField = readValue(src, ['name', 'label']);
    const moneyField = readValue(src, ['money', 'cash']);
    const equipField = readValue(src, ['equipmentValue', 'equipValue', 'equip']);
    const buyField = readValue(src, ['buyTag', 'buy_tag', 'buy']);
    const weaponsField = readValue(src, ['weapons']);
    const aliveField = readValue(src, ['alive']);
    const side = normalizeSide(readValue(src, ['side']).value || src.side);
    const money = pickNumber(moneyField.value);
    const equipmentValue = pickNumber(equipField.value);
    const buyTag = normalizeBuyTag(buyField.value);
    const weapons = normalizeWeaponList(weaponsField.value);
    const alive = pickBool(aliveField.value);
    const label = cleanString(nameField.value, 80) || cleanString(src.steamId ?? src.steamid, 32) || 'Unknown player';
    const fields = {
      label: nameField.info,
      money: moneyField.info,
      equipmentValue: equipField.info,
      buyTag: buyField.info,
      weapons: weaponsField.info,
      alive: aliveField.info
    };
    return {
      label,
      name: cleanString(nameField.value, 80),
      steamid: cleanString(src.steamId ?? src.steamid ?? src.steam_id, 32),
      side,
      money,
      equipmentValue,
      buyTag,
      weapons,
      alive,
      notes: normalizeNotes(src.notes),
      info: mergeInfos([moneyField.info, equipField.info, buyField.info, entryInfo(src)]),
      fields,
      knownEconomy: money !== null || equipmentValue !== null || !!buyTag
    };
  }

  function shapeTeamEntry(raw, sideKey, scoreObj, fallbackInfo) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
    const side = normalizeSide(readValue(src || {}, ['side']).value) || sideKey;
    const fallback = fallbackInfo || buildInfo('', '', [], '');
    if (!src) {
      return {
        side,
        label: side === 'T' ? 'Terrorists' : 'Counter-Terrorists',
        score: scoreObj[side === 'T' ? 't' : 'ct'],
        money: null,
        equipmentValue: null,
        buyTag: '',
        weapons: [],
        armor: null,
        helmet: null,
        kit: null,
        alive: null,
        aliveCount: null,
        notes: '',
        assumptions: normalizeAssumptions(fallback.assumptions),
        members: [],
        info: entryInfo({}, fallback),
        fields: {},
        knownEconomy: false
      };
    }
    const labelField = readValue(src, ['label', 'name']);
    const sideField = readValue(src, ['side']);
    const moneyField = readValue(src, ['averageMoney', 'money', 'cash']);
    const equipField = readValue(src, ['equipmentValue', 'equipValue', 'equip']);
    const buyField = readValue(src, ['buyTag', 'buy_tag', 'buy']);
    const weaponsField = readValue(src, ['weapons']);
    const armorField = readValue(src, ['armor']);
    const helmetField = readValue(src, ['helmet']);
    const kitField = readValue(src, ['defuseKit', 'kit']);
    const aliveField = readValue(src, ['alive']);
    const aliveCountField = readValue(src, ['aliveCount', 'alive_count']);
    const scoreField = readValue(src, ['score']);
    const money = pickNumber(moneyField.value);
    const equipmentValue = pickNumber(equipField.value);
    const buyTag = normalizeBuyTag(buyField.value);
    const members = Array.isArray(src.players) ? src.players : Array.isArray(src.members) ? src.members : [];
    const fields = {
      label: labelField.info,
      side: sideField.info,
      score: scoreField.info,
      money: moneyField.info,
      equipmentValue: equipField.info,
      buyTag: buyField.info,
      weapons: weaponsField.info,
      armor: armorField.info,
      helmet: helmetField.info,
      kit: kitField.info,
      alive: aliveField.info,
      aliveCount: aliveCountField.info
    };
    return {
      side,
      label: cleanString(labelField.value, 60) || cleanString(src.label ?? src.name, 60) || (side === 'T' ? 'Terrorists' : 'Counter-Terrorists'),
      score: pickNumber(scoreField.value, scoreObj[side === 'T' ? 't' : 'ct']),
      money,
      equipmentValue,
      buyTag,
      weapons: normalizeWeaponList(weaponsField.value),
      armor: pickNumber(armorField.value),
      helmet: pickBool(helmetField.value),
      kit: pickBool(kitField.value),
      alive: pickBool(aliveField.value),
      aliveCount: pickNumber(aliveCountField.value),
      notes: normalizeNotes(src.notes),
      assumptions: normalizeAssumptions(src.assumptions),
      members: members.map(shapePlayerEntry),
      info: mergeInfos([moneyField.info, equipField.info, buyField.info, entryInfo(src)]),
      fields,
      knownEconomy: money !== null || equipmentValue !== null || !!buyTag
    };
  }

  function shapeProtocolEnemyTeam(rawEnemy, { friendlySide, scoreObj, enemyEstimatesRaw }) {
    const src = rawEnemy && typeof rawEnemy === 'object' && !Array.isArray(rawEnemy) ? rawEnemy : null;
    const estimates = enemyEstimatesRaw && typeof enemyEstimatesRaw === 'object' && !Array.isArray(enemyEstimatesRaw) ? enemyEstimatesRaw : {};
    const sideField = readValue(src || {}, ['side']);
    const side = normalizeSide(sideField.value) || (friendlySide === 'T' ? 'CT' : friendlySide === 'CT' ? 'T' : 'CT');
    const labelField = readValue(src || {}, ['label', 'name']);
    const moneyInTeam = readValue(src || {}, ['estimatedAverageMoney', 'averageMoney', 'money']);
    const equipInTeam = readValue(src || {}, ['estimatedEquipmentValue', 'equipmentValue']);
    const buyInTeam = readValue(src || {}, ['buyTag']);
    const weaponsField = readValue(src || {}, ['weapons']);
    const armorField = readValue(src || {}, ['armor']);
    const helmetField = readValue(src || {}, ['helmet']);
    const kitField = readValue(src || {}, ['defuseKit', 'kit']);
    const aliveField = readValue(src || {}, ['alive']);
    const moneyInEst = readValue(estimates, ['averageMoney', 'estimatedAverageMoney']);
    const equipInEst = readValue(estimates, ['equipmentValue', 'estimatedEquipmentValue']);
    const buyInEst = readValue(estimates, ['buyTag']);
    const chosenMoney =
      moneyInTeam.value !== null && moneyInTeam.value !== undefined
        ? moneyInTeam
        : pickNumber(moneyInEst.value) !== null
          ? moneyInEst
          : moneyInTeam;
    const chosenEquip =
      equipInTeam.value !== null && equipInTeam.value !== undefined
        ? equipInTeam
        : pickNumber(equipInEst.value) !== null
          ? equipInEst
          : equipInTeam;
    const chosenBuy = buyInTeam.value && normalizeBuyTag(buyInTeam.value) ? buyInTeam : buyInEst;
    const knownField = readValue(src || {}, ['known']);
    const playersRaw = src?.players;
    let members = [];
    if (Array.isArray(playersRaw)) members = playersRaw.map(shapePlayerEntry);
    else if (playersRaw && typeof playersRaw === 'object') members = Object.values(playersRaw).map(shapePlayerEntry);
    const money = pickNumber(chosenMoney.value);
    const equipmentValue = pickNumber(chosenEquip.value);
    const buyTag = normalizeBuyTag(chosenBuy.value);
    // Keep top-level assumptions separate from plain notes and from per-field assumptions
    // (per-field provenance badges carry their own assumptions).
    const assumptions = normalizeAssumptions([...(src?.assumptions || []), ...(estimates.assumptions || [])]);
    const info = firstKnownInfo(
      [chosenMoney.info, chosenEquip.info, chosenBuy.info, labelField.info, sideField.info, entryInfo(src), entryInfo(estimates)],
      buildInfo('', '', [], '')
    );
    const fields = {
      label: labelField.info,
      side: sideField.info,
      score: buildInfo('', '', [], ''),
      money: chosenMoney.info,
      equipmentValue: chosenEquip.info,
      buyTag: chosenBuy.info,
      weapons: weaponsField.info,
      armor: armorField.info,
      helmet: helmetField.info,
      kit: kitField.info,
      alive: aliveField.info,
      aliveCount: buildInfo('', '', [], '')
    };
    return {
      side,
      isEnemy: true,
      label: cleanString(labelField.value, 60) || cleanString(src?.label, 60) || (side === 'T' ? 'Terrorists' : 'Counter-Terrorists'),
      score: scoreObj[side === 'T' ? 't' : 'ct'],
      money,
      equipmentValue,
      buyTag,
      weapons: normalizeWeaponList(weaponsField.value),
      armor: pickNumber(armorField.value),
      helmet: pickBool(helmetField.value),
      kit: pickBool(kitField.value),
      alive: pickBool(aliveField.value),
      aliveCount: null,
      notes: normalizeNotes(src?.notes ?? estimates.notes),
      assumptions,
      members,
      info,
      fields,
      knownEconomy: pickBool(knownField.value) === true || money !== null || equipmentValue !== null || !!buyTag
    };
  }

  function normalizeLine(raw) {
    if (typeof raw === 'string') {
      return { label: raw, text: '', amount: null, info: buildInfo('', '', [], ''), notes: '' };
    }
    const src = raw && typeof raw === 'object' ? raw : {};
    const amountRaw = src.amount;
    const amountUnwrapped = unwrapValue(amountRaw);
    const amountInfo = isTrackedValue(amountRaw)
      ? infoFromTracked(amountRaw)
      : fieldInfo(src, 'amount', { source: typeof src.source === 'string' ? src.source : 'unknown' });
    return {
      code: cleanString(src.code, 60),
      label: cleanString(src.label ?? src.name ?? src.kind ?? 'Line', 120) || 'Line',
      text: cleanString(src.text ?? src.valueText ?? '', 300),
      amount: pickNumber(amountUnwrapped.value),
      info: amountInfo || buildInfo('', '', [], ''),
      notes: normalizeNotes(src.notes ?? src.note ?? ''),
      assumptions: normalizeAssumptions(src.assumptions)
    };
  }

  function shapeBranch(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const sideField = readValue(raw, ['side']);
    const totalField = readValue(raw, ['totalMoney', 'total']);
    const lines = Array.isArray(raw.lines) ? raw.lines.slice(0, 12).map(normalizeLine) : [];
    return {
      outcome: cleanString(raw.outcome, 20) || '',
      side: normalizeSide(sideField.value),
      totalMoney: pickNumber(totalField.value),
      totalInfo: totalField.info,
      lines,
      assumptions: normalizeAssumptions(raw.assumptions),
      info: firstKnownInfo([totalField.info, entryInfo(raw)])
    };
  }

  function normalizeProjection(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
    if (!src) return null;
    const nextSrc =
      (src.nextRound && typeof src.nextRound === 'object' && src.nextRound) ||
      (src.next_round && typeof src.next_round === 'object' && src.next_round) ||
      (src.round && typeof src.round === 'object' && src.round) ||
      null;
    if (nextSrc && (nextSrc.ifWin || nextSrc.ifLoss || isTrackedValue(nextSrc.roundNumber) || isTrackedValue(nextSrc.round))) {
      const roundField = readValue(nextSrc, ['roundNumber', 'round']);
      const halfField = readValue(nextSrc, ['isHalfStart']);
      const startField = readValue(nextSrc, ['startMoney']);
      const ifWin = shapeBranch(nextSrc.ifWin);
      const ifLoss = shapeBranch(nextSrc.ifLoss);
      const expectedField = readValue(nextSrc, ['expected']);
      const assumptions = normalizeAssumptions(nextSrc.assumptions ?? src.assumptions);
      const nextRound = {
        round: pickNumber(roundField.value),
        side: ifWin?.side || ifLoss?.side || '',
        isHalfStart: pickBool(halfField.value),
        startMoney: pickNumber(startField.value),
        startInfo: startField.info,
        winIncome: null,
        bombWinIncome: null,
        lossIncome: null,
        lossIncomeNote: '',
        cap: null,
        ifWin,
        ifLoss,
        expected: expectedField.present
          ? { value: expectedField.value, info: expectedField.info }
          : null,
        assumptions,
        info: firstKnownInfo([ifWin?.info, ifLoss?.info, roundField.info])
      };
      const local = {
        purchasingPower: null,
        savedEquipmentValue: null,
        nextRoundMoneyIfWin: ifWin?.totalMoney ?? null,
        nextRoundMoneyIfLoss: ifLoss?.totalMoney ?? null,
        buyGuidance: '',
        info: firstKnownInfo([ifWin?.totalInfo, ifLoss?.totalInfo]),
        assumptions
      };
      return {
        rulesetVersion: cleanString(src.rulesetVersion ?? src.ruleset_version, 60),
        nextRound,
        local,
        info: firstKnownInfo([nextRound.info, entryInfo(src)])
      };
    }
    // Simplified/legacy projection shape.
    const localSrc =
      (src.local && typeof src.local === 'object' && src.local) ||
      (src.localPlayer && typeof src.localPlayer === 'object' && src.localPlayer) ||
      null;
    const nextRound = nextSrc
      ? {
          round: pickNumber(readValue(nextSrc, ['round']).value),
          side: normalizeSide(readValue(nextSrc, ['side']).value),
          lossStreak: pickNumber(readValue(nextSrc, ['lossStreak', 'loss_streak']).value),
          winIncome: pickNumber(readValue(nextSrc, ['winIncome', 'win_income', 'win']).value),
          bombWinIncome: pickNumber(readValue(nextSrc, ['bombWinIncome', 'bomb_win_income', 'objectiveWin']).value),
          lossIncome: pickNumber(readValue(nextSrc, ['lossIncome', 'loss_income', 'loss']).value),
          lossIncomeNote: normalizeNotes(nextSrc.lossIncomeNote ?? nextSrc.loss_income_note),
          cap: pickNumber(readValue(nextSrc, ['cap', 'moneyCap']).value),
          ifWin: null,
          ifLoss: null,
          expected: null,
          assumptions: normalizeAssumptions(nextSrc.assumptions),
          info: entryInfo(nextSrc)
        }
      : null;
    const local = localSrc
      ? {
          purchasingPower: pickNumber(readValue(localSrc, ['purchasingPower', 'purchasing_power', 'money']).value),
          savedEquipmentValue: pickNumber(readValue(localSrc, ['savedEquipmentValue', 'saved_equipment_value']).value),
          nextRoundMoneyIfWin: pickNumber(readValue(localSrc, ['nextRoundMoneyIfWin', 'next_round_money_if_win']).value),
          nextRoundMoneyIfLoss: pickNumber(readValue(localSrc, ['nextRoundMoneyIfLoss', 'next_round_money_if_loss']).value),
          buyGuidance: normalizeBuyTag(readValue(localSrc, ['buyGuidance', 'buy_guidance', 'suggestion']).value),
          info: fieldInfo(localSrc, 'purchasingPower', { source: 'rules' }),
          assumptions: normalizeAssumptions(localSrc.assumptions ?? src.assumptions)
        }
      : null;
    if (!nextRound && !local) return null;
    return {
      rulesetVersion: cleanString(src.rulesetVersion ?? src.ruleset_version, 60),
      nextRound,
      local,
      info: entryInfo(src)
    };
  }

  function normalizeLedger(raw) {
    const source = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? [raw] : [];
    const rounds = [];
    for (const entry of source.slice(0, 12)) {
      if (!entry || typeof entry !== 'object') continue;
      const round = pickNumber(entry.round);
      if (Array.isArray(entry.lines)) {
        rounds.push({ round, info: entryInfo(entry), lines: entry.lines.slice(0, 20).map(normalizeLine) });
        continue;
      }
      if (entry.label !== undefined || entry.amount !== undefined) {
        const line = normalizeLine(entry);
        const existing = rounds.find(item => item.round === round);
        if (existing) existing.lines.push(line);
        else rounds.push({ round, info: entryInfo(entry), lines: [line] });
        continue;
      }
      const lines = [];
      const winnerField = readValue(entry, ['winner']);
      if (Object.prototype.hasOwnProperty.call(entry, 'winner')) {
        lines.push({
          code: 'winner',
          label: 'Winner',
          text: winnerField.value !== null && winnerField.value !== undefined ? String(winnerField.value) : 'Unknown',
          amount: null,
          info: winnerField.info,
          notes: '',
          assumptions: []
        });
      }
      const outcomeField = readValue(entry, ['localOutcome']);
      if (Object.prototype.hasOwnProperty.call(entry, 'localOutcome')) {
        lines.push({
          code: 'localOutcome',
          label: 'Local outcome',
          text: outcomeField.value !== null && outcomeField.value !== undefined ? String(outcomeField.value) : 'Unknown',
          amount: null,
          info: outcomeField.info,
          notes: '',
          assumptions: []
        });
      }
      for (const [key, label] of [
        ['observedMoneyDelta', 'Observed money delta'],
        ['estimatedIncome', 'Estimated income']
      ]) {
        if (!Object.prototype.hasOwnProperty.call(entry, key)) continue;
        const field = readValue(entry, [key]);
        lines.push({
          code: key,
          label,
          text: '',
          amount: pickNumber(field.value),
          info: field.info,
          notes: '',
          assumptions: []
        });
      }
      const notes = normalizeNotes(entry.notes);
      if (notes) lines.push({ code: 'notes', label: 'Notes', text: notes, amount: null, info: buildInfo('', '', [], ''), notes: '', assumptions: [] });
      if (lines.length) rounds.push({ round, info: entryInfo(entry), lines });
    }
    return rounds;
  }

  function shapeSuggestions(raw) {
    let list = [];
    if (Array.isArray(raw)) list = raw;
    else if (raw && typeof raw === 'object') {
      if (raw.title !== undefined || raw.text !== undefined || raw.message !== undefined || raw.rationale !== undefined) list = [raw];
      else list = Object.values(raw);
    }
    const out = [];
    for (const item of list.slice(0, 8)) {
      if (typeof item === 'string') {
        out.push({
          title: 'Suggestion',
          kind: 'info',
          text: item,
          recommendation: '',
          info: buildInfo('', '', [], ''),
          assumptions: []
        });
        continue;
      }
      if (!item || typeof item !== 'object') continue;
      const src = item;
      const recommendationField = readValue(src, ['recommendation']);
      const info = recommendationField.key
        ? recommendationField.info
        : fieldInfo(src, 'text', { source: typeof src.provenance === 'string' ? src.provenance : src.source });
      out.push({
        title: cleanString(src.title ?? src.label ?? src.kind, 80) || 'Suggestion',
        kind: cleanString(src.kind ?? src.type, 40) || 'info',
        recommendation: recommendationField.value !== null && recommendationField.value !== undefined ? String(recommendationField.value) : '',
        text: cleanString(src.rationale ?? src.text ?? src.message ?? src.description ?? src.detail, 600),
        info,
        assumptions: normalizeAssumptions(src.assumptions),
        inputs: src.inputs && typeof src.inputs === 'object' ? src.inputs : null
      });
    }
    return out;
  }

  function shapeEnemyEstimates(raw) {
    const out = [];
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const aggregate =
        Object.prototype.hasOwnProperty.call(raw, 'buyTag') ||
        Object.prototype.hasOwnProperty.call(raw, 'averageMoney') ||
        Object.prototype.hasOwnProperty.call(raw, 'equipmentValue') ||
        Object.prototype.hasOwnProperty.call(raw, 'estimatedAverageMoney') ||
        Object.prototype.hasOwnProperty.call(raw, 'estimatedEquipmentValue');
      const isSingle = raw.label !== undefined || raw.title !== undefined;
      if (aggregate && !isSingle) {
        const moneyField = readValue(raw, ['averageMoney', 'estimatedAverageMoney', 'money']);
        const equipField = readValue(raw, ['equipmentValue', 'estimatedEquipmentValue']);
        const buyField = readValue(raw, ['buyTag']);
        const info = firstKnownInfo([moneyField.info, equipField.info, buyField.info], entryInfo(raw));
        out.push({
          label: 'Enemy team',
          side: 'CT',
          money: pickNumber(moneyField.value),
          equipmentValue: pickNumber(equipField.value),
          buyTag: normalizeBuyTag(buyField.value),
          range: null,
          notes: normalizeNotes(raw.notes),
          info,
          fields: { money: moneyField.info, equipmentValue: equipField.info, buyTag: buyField.info },
          assumptions: normalizeAssumptions(raw.assumptions)
        });
        return out;
      }
    }
    let list = [];
    if (Array.isArray(raw)) list = raw;
    else if (raw && typeof raw === 'object') {
      if (raw.label !== undefined || raw.money !== undefined || raw.buyTag !== undefined || raw.title !== undefined) list = [raw];
      else list = Object.values(raw);
    }
    for (const item of list.slice(0, 8)) {
      if (!item || typeof item !== 'object') continue;
      const src = item;
      let range = null;
      const rangeRaw = unwrapValue(src.range).value;
      if (Array.isArray(rangeRaw) && rangeRaw.length >= 2) {
        const min = pickNumber(unwrapValue(rangeRaw[0]).value);
        const max = pickNumber(unwrapValue(rangeRaw[1]).value);
        if (min !== null || max !== null) range = { min, max };
      } else if (rangeRaw && typeof rangeRaw === 'object') {
        const min = pickNumber(readValue(rangeRaw, ['min', 'low']).value);
        const max = pickNumber(readValue(rangeRaw, ['max', 'high']).value);
        if (min !== null || max !== null) range = { min, max };
      }
      const moneyField = readValue(src, ['money', 'estimatedMoney', 'value', 'averageMoney']);
      const equipField = readValue(src, ['equipmentValue', 'equipValue']);
      const buyField = readValue(src, ['buyTag', 'buy_tag']);
      const info = firstKnownInfo([moneyField.info, equipField.info, buyField.info, fieldInfo(src, 'money', { source: typeof src.provenance === 'string' ? src.provenance : src.source })]);
      out.push({
        label: cleanString(readValue(src, ['label', 'title']).value, 80) || 'Enemy team',
        side: normalizeSide(readValue(src, ['side']).value) || 'CT',
        money: pickNumber(moneyField.value),
        equipmentValue: pickNumber(equipField.value),
        buyTag: normalizeBuyTag(buyField.value),
        range,
        notes: normalizeNotes(src.notes),
        info,
        fields: { money: moneyField.info, equipmentValue: equipField.info, buyTag: buyField.info },
        assumptions: normalizeAssumptions(src.assumptions)
      });
    }
    return out;
  }

  function cleanOverrideTarget(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const out = {};
    for (const [key, value] of Object.entries(raw)) {
      if (key === 'active' || key === 'count') continue;
      if (value === undefined || value === null || value === '') continue;
      if (Array.isArray(value) && !value.length) continue;
      out[key] = value;
    }
    return Object.keys(out).length ? out : null;
  }

  function targetLabelsFromDoc(doc) {
    const active = [];
    if (doc.localPlayer || doc.local) active.push('local');
    if (doc.enemyTeam || doc.enemy) active.push('enemy');
    if (doc.team) active.push('team');
    if (doc.teammates) active.push('teammates');
    return active;
  }

  function shapeOverrides(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const source = src.summary && typeof src.summary === 'object' && !Array.isArray(src.summary) ? src.summary : src;
    const out = {};
    const localKey = cleanOverrideTarget(source.localPlayer ?? source.local);
    if (localKey) out.localPlayer = localKey;
    const enemyKey = cleanOverrideTarget(source.enemyTeam ?? source.enemy);
    if (enemyKey) out.enemyTeam = enemyKey;
    const teamKey = cleanOverrideTarget(source.team);
    if (teamKey) out.team = teamKey;
    const teammates = cleanOverrideTarget(source.teammates);
    if (teammates) out.teammates = teammates;
    if (typeof source.assumptions === 'string' && source.assumptions.trim()) out.assumptions = source.assumptions.trim();
    else if (Array.isArray(source.assumptions) && source.assumptions.length)
      out.assumptions = source.assumptions.map(item => cleanString(item, 300)).filter(Boolean);
    if (typeof source.notes === 'string' && source.notes.trim()) out.notes = source.notes.trim();
    const active = targetLabelsFromDoc(out);
    return { ...out, active, count: active.length };
  }

  function shapeSnapshot(rawInput, options = {}) {
    let raw = rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput) ? rawInput : null;
    if (!raw) return null;
    if (raw.snapshot && typeof raw.snapshot === 'object' && !raw.localPlayer && !raw.match) raw = raw.snapshot;
    const now = pickNumber(options.now) ?? Date.now();
    const matchRaw = raw.match && typeof raw.match === 'object' && !Array.isArray(raw.match) ? raw.match : {};
    const localRaw =
      (raw.localPlayer && typeof raw.localPlayer === 'object' && raw.localPlayer) ||
      (raw.local && typeof raw.local === 'object' && raw.local) ||
      (raw.players?.local && typeof raw.players.local === 'object' && raw.players.local) ||
      {};
    const gsiRaw = raw.gsi && typeof raw.gsi === 'object' ? raw.gsi : {};
    const sessionRaw = raw.session && typeof raw.session === 'object' ? raw.session : {};
    const teamRaw = raw.team && typeof raw.team === 'object' && !Array.isArray(raw.team) ? raw.team : null;
    const enemyRaw = raw.enemyTeam && typeof raw.enemyTeam === 'object' && !Array.isArray(raw.enemyTeam) ? raw.enemyTeam : null;
    const oldTeamsRaw = raw.teams && typeof raw.teams === 'object' && !Array.isArray(raw.teams) ? raw.teams : {};
    const isProtocolV0 = !!(teamRaw || enemyRaw || isTrackedValue(matchRaw.map) || isTrackedValue(localRaw.money));
    const sideField = readValue(matchRaw, ['side']);
    const localSideField = readValue(localRaw, ['side']);
    const teamSideField = readValue(teamRaw || {}, ['side']);
    const side = normalizeSide(sideField.value) || normalizeSide(localSideField.value) || normalizeSide(teamSideField.value) || normalizeSide(raw.side);
    const score = normalizeScore(matchRaw.score ?? raw.score);
    const lossStreakRaw = matchRaw.lossStreak ?? matchRaw.loss_streak ?? raw.lossStreak;
    const lossStreak = normalizeLossStreak(lossStreakRaw, side);
    const sideLossStreak = pickNumber(
      readValue(matchRaw, ['sideLossStreak', 'side_loss_streak']).value,
      readValue(localRaw, ['sideLossStreak', 'consecutiveRoundLosses']).value,
      lossStreak.sideValue
    );
    const mapField = readValue(matchRaw, ['map']);
    const mapValue = mapField.value;
    const map = typeof mapValue === 'string' ? mapValue : cleanString(mapValue?.name ?? mapValue?.map ?? raw.map?.name ?? raw.map ?? '', 60);
    const phaseField = readValue(matchRaw, ['phase', 'roundPhase', 'state']);
    const phase = cleanString(phaseField.value ?? raw.phase ?? '', 40) || 'unknown';
    const round = pickNumber(readValue(matchRaw, ['round']).value, raw.round);
    const modeField = readValue(matchRaw, ['mode']);

    const localNameField = readValue(localRaw, ['name', 'label']);
    const localSteamField = readValue(localRaw, ['steamId', 'steamid', 'steam_id']);
    const localMoneyField = readValue(localRaw, ['money', 'cash']);
    const localEquipField = readValue(localRaw, ['equipmentValue', 'equipValue', 'equip']);
    const localBuyField = readValue(localRaw, ['buyTag', 'buy_tag', 'buy']);
    const localWeaponsField = readValue(localRaw, ['weapons']);
    const localHealthField = readValue(localRaw, ['health', 'state.health']);
    const localArmorField = readValue(localRaw, ['armor', 'state.armor']);
    const localHelmetField = readValue(localRaw, ['helmet', 'state.helmet']);
    const localKitField = readValue(localRaw, ['defuseKit', 'kit', 'defusekit', 'state.defuseKit', 'state.kit']);
    const localAliveField = readValue(localRaw, ['alive', 'state.alive']);
    const localWatchingField = readValue(localRaw, ['watching', 'spectating']);
    const localHealth = pickNumber(localHealthField.value);
    const localAlive = pickBool(localAliveField.value) ?? (localHealth !== null ? localHealth > 0 : null);
    const localWeapons = normalizeWeaponList(localWeaponsField.value);
    const localFields = {
      label: cleanString(localNameField.value, 80) || cleanString(localRaw.label ?? localRaw.name ?? 'Local player', 80) || 'Local player',
      steamid: cleanString(localSteamField.value ?? localRaw.steamid ?? localRaw.steam_id, 32),
      side,
      money: pickNumber(localMoneyField.value),
      equipmentValue: pickNumber(localEquipField.value),
      buyTag: normalizeBuyTag(localBuyField.value),
      weapons: localWeapons,
      health: localHealth,
      armor: pickNumber(localArmorField.value),
      helmet: pickBool(localHelmetField.value),
      kit: pickBool(localKitField.value),
      alive: localAlive,
      watching: pickBool(localWatchingField.value)
    };
    if (localFields.watching === null) {
      const anchor = cleanString(unwrapValue(gsiRaw.localPlayerSteamId ?? gsiRaw.localPlayerSteamID).value, 32);
      if (anchor && localFields.steamid && anchor !== localFields.steamid) localFields.watching = true;
      else if (anchor && localFields.steamid) localFields.watching = false;
    }

    // Teams: protocol v0 `team`/`enemyTeam` or simplified `teams` map/array.
    let t = null;
    let ct = null;
    let friendly = null;
    let enemy = null;
    let protocolTeam = null;
    let protocolEnemy = null;
    if (isProtocolV0) {
      const friendlySide = side || normalizeSide(teamSideField.value) || '';
      protocolTeam = teamRaw ? shapeTeamEntry(teamRaw, friendlySide || 'T', score) : null;
      protocolEnemy = shapeProtocolEnemyTeam(enemyRaw, {
        friendlySide: friendlySide || protocolTeam?.side,
        scoreObj: score,
        enemyEstimatesRaw: raw.enemyEstimates
      });
      if (protocolTeam) {
        protocolTeam.side = protocolTeam.side || friendlySide || 'T';
        protocolTeam.isEnemy = false;
      }
      if (protocolEnemy) {
        if (protocolEnemy.side === protocolTeam?.side) {
          protocolEnemy.side = protocolTeam.side === 'T' ? 'CT' : 'T';
        }
      }
      friendly = protocolTeam;
      enemy = protocolEnemy;
      if (protocolTeam) {
        if (protocolTeam.side === 'T') t = protocolTeam;
        else if (protocolTeam.side === 'CT') ct = protocolTeam;
      }
      if (protocolEnemy) {
        if (protocolEnemy.side === 'T') t = protocolEnemy;
        else ct = protocolEnemy;
      }
      if (!t) t = shapeTeamEntry(null, 'T', score);
      if (!ct) ct = shapeTeamEntry(null, 'CT', score);
      if (!friendly) friendly = side === 'CT' ? ct : t;
      if (!enemy) enemy = friendly === t ? ct : t;
      friendly.isEnemy = false;
      enemy.isEnemy = true;
    } else {
      let tRaw = oldTeamsRaw.t ?? oldTeamsRaw.T ?? oldTeamsRaw.terrorist ?? oldTeamsRaw.terrorists;
      let ctRaw = oldTeamsRaw.ct ?? oldTeamsRaw.CT ?? oldTeamsRaw.counterTerrorist ?? oldTeamsRaw.counterTerrorists;
      if (Array.isArray(raw.teams)) {
        for (const entry of raw.teams) {
          if (!entry || typeof entry !== 'object') continue;
          const entrySide = normalizeSide(entry.side);
          if (entrySide === 'T') tRaw = entry;
          if (entrySide === 'CT') ctRaw = entry;
        }
      }
      t = shapeTeamEntry(tRaw, 'T', score);
      ct = shapeTeamEntry(ctRaw, 'CT', score);
      if (side === 'T') {
        friendly = t;
        enemy = ct;
        friendly.isEnemy = false;
        enemy.isEnemy = true;
      } else if (side === 'CT') {
        friendly = ct;
        enemy = t;
        friendly.isEnemy = false;
        enemy.isEnemy = true;
      }
    }
    const teams = [t, ct];

    // Protocol v0 local buyTag may only live on the observed team player row.
    if (!localFields.buyTag && friendly?.members?.length) {
      const localMember =
        friendly.members.find(member => localFields.steamid && member.steamid && member.steamid === localFields.steamid) || null;
      if (localMember?.buyTag) {
        localFields.buyTag = localMember.buyTag;
        localBuyField.info = localMember.fields?.buyTag || localMember.info;
      }
    }

    const localFieldsInfo = {
      label: localNameField.info,
      money: localMoneyField.info,
      equipmentValue: localEquipField.info,
      buyTag: localBuyField.info,
      weapons: localWeaponsField.info,
      health: localHealthField.info,
      armor: localArmorField.info,
      helmet: localHelmetField.info,
      kit: localKitField.info,
      alive: localAliveField.info,
      side: localSideField.info
    };
    const localOverallInfo = firstKnownInfo(
      [localMoneyField.info, localEquipField.info, localSideField.info, localNameField.info, entryInfo(localRaw)],
      buildInfo('', '', [], '')
    );
    const local = {
      ...localFields,
      notes: normalizeNotes(localRaw.notes),
      info: localOverallInfo,
      fields: localFieldsInfo
    };

    const overridesDocRaw = raw.overrides && typeof raw.overrides === 'object' ? raw.overrides : null;
    const overridesDoc =
      overridesDocRaw && (overridesDocRaw.localPlayer || overridesDocRaw.local || overridesDocRaw.enemyTeam || overridesDocRaw.enemy || overridesDocRaw.team || overridesDocRaw.summary)
        ? overridesDocRaw
        : null;
    const overrides = shapeOverrides(overridesDocRaw || {});
    const conflictsRaw = Array.isArray(raw.conflicts)
      ? raw.conflicts
      : Array.isArray(overridesDocRaw?.conflicts)
        ? overridesDocRaw.conflicts
        : [];
    const conflictDoc =
      overridesDoc && overridesDoc.summary && typeof overridesDoc.summary === 'object' && !overridesDoc.localPlayer
        ? overridesDoc.summary
        : overridesDoc;
    const conflicts = normalizeConflicts(conflictsRaw, conflictDoc, localFields);

    const playersRaw = raw.players && typeof raw.players === 'object' && !Array.isArray(raw.players) ? raw.players : {};
    let teammateEntries = Array.isArray(playersRaw.teammates) ? playersRaw.teammates : [];
    let enemyEntries = Array.isArray(playersRaw.enemies) ? playersRaw.enemies : [];
    if (!teammateEntries.length && friendly?.members?.length) {
      teammateEntries = friendly.members.filter(
        member => !(local.steamid && member.steamid && member.steamid === local.steamid)
      );
    }
    if (!enemyEntries.length && enemy?.members?.length) enemyEntries = enemy.members;

    const unknowns = normalizeUnknowns(raw.unknowns);
    const warnings = normalizeWarningList(raw.warnings, options.warnings);
    const lastPayloadValue = readValue(gsiRaw, ['lastPayloadAtMs', 'last_payload_at_ms']).value;
    const lastPayloadAtMs =
      pickNumber(lastPayloadValue, sessionRaw.lastPayloadAtMs) ??
      (pickNumber(unwrapValue(gsiRaw.payloadAgeMs).value) !== null ? now - pickNumber(unwrapValue(gsiRaw.payloadAgeMs).value) : null);
    const gsi = {
      connected: pickBool(readValue(gsiRaw, ['connected']).value),
      port: pickNumber(readValue(gsiRaw, ['port']).value),
      lastPayloadAtMs,
      payloadCount: pickNumber(readValue(gsiRaw, ['payloadCount', 'payload_count']).value),
      localPlayerSteamId: cleanString(local.steamid || unwrapValue(gsiRaw.localPlayerSteamId).value, 32)
    };
    const session = {
      sessionId: cleanString(raw.sessionId ?? sessionRaw.sessionId, 100),
      map: cleanString(sessionRaw.map ?? sessionRaw.mapName ?? map, 60),
      mode: cleanString(sessionRaw.mode ?? modeField.value ?? raw.mode, 60),
      createdAtMs: pickNumber(sessionRaw.createdAtMs ?? sessionRaw.createdAt),
      updatedAtMs: pickNumber(sessionRaw.updatedAtMs ?? sessionRaw.updatedAt),
      lastPayloadAtMs: pickNumber(sessionRaw.lastPayloadAtMs, lastPayloadAtMs),
      payloadCount: pickNumber(sessionRaw.payloadCount, gsi.payloadCount),
      roundsSeen: pickNumber(sessionRaw.roundsSeen),
      localSteamId: cleanString(sessionRaw.localSteamId, 32),
      side: normalizeSide(sessionRaw.side) || side,
      active: pickBool(sessionRaw.active),
      endedAtMs: pickNumber(sessionRaw.endedAtMs)
    };
    const ageMs = lastPayloadAtMs !== null ? Math.max(0, now - lastPayloadAtMs) : null;

    const projection = normalizeProjection(raw.projection ?? raw.projections);
    if (projection?.local && projection.local.purchasingPower === null)
      projection.local.purchasingPower = local.money;
    if (projection?.local && projection.local.savedEquipmentValue === null)
      projection.local.savedEquipmentValue = local.equipmentValue;
    const ledger = normalizeLedger(raw.projection?.ledger ?? raw.roundLedger ?? raw.ledger);
    const suggestions = shapeSuggestions(raw.suggestions);
    const enemyEstimates = shapeEnemyEstimates(raw.enemyEstimates);

    return {
      rulesetVersion: cleanString(raw.rulesetVersion, 60),
      sessionId: session.sessionId,
      seq: pickNumber(raw.seq),
      atMs: pickNumber(raw.atMs),
      match: {
        map,
        mapInfo: mapField.info,
        mode: cleanString(modeField.value ?? raw.mode, 60),
        phase,
        round,
        side,
        score,
        lossStreak,
        sideLossStreak
      },
      local,
      teams,
      friendly,
      enemy,
      players: {
        local: shapePlayerEntry({
          ...localRaw,
          name: local.label,
          steamId: local.steamid,
          side: local.side,
          money: local.money,
          equipmentValue: local.equipmentValue,
          buyTag: local.buyTag,
          weapons: local.weapons,
          alive: local.alive
        }),
        teammates: teammateEntries.map(shapePlayerEntry),
        enemies: enemyEntries.map(shapePlayerEntry)
      },
      gsi,
      session,
      connection: {
        connected: gsi.connected,
        lastPayloadAtMs,
        ageMs,
        payloadCount: gsi.payloadCount
      },
      projection,
      ledger,
      suggestions,
      enemyEstimates,
      overrides,
      conflicts,
      unknowns,
      warnings
    };
  }

  function weaponTagList(weapons) {
    return normalizeWeaponList(weapons).map(weaponLabel).filter(Boolean);
  }

  function emptyManualDraft(target = 'local') {
    return {
      target: ['local', 'enemy', 'team'].includes(target) ? target : 'local',
      label: '',
      side: '',
      money: '',
      equipmentValue: '',
      buyTag: '',
      weapons: '',
      armor: '',
      helmet: '',
      kit: '',
      alive: '',
      notes: ''
    };
  }

  function boolToChoice(value) {
    if (value === true) return 'yes';
    if (value === false) return 'no';
    return '';
  }

  function choiceToBool(value) {
    if (value === 'yes') return true;
    if (value === 'no') return false;
    return undefined;
  }

  function targetSource(overrides, target) {
    if (!overrides || typeof overrides !== 'object') return null;
    if (target === 'local') return cleanOverrideTarget(overrides.localPlayer ?? overrides.local);
    if (target === 'enemy') return cleanOverrideTarget(overrides.enemyTeam ?? overrides.enemy);
    if (target === 'team') return cleanOverrideTarget(overrides.team);
    return null;
  }

  function overridesToDraft(overrides, target = 'local') {
    const draft = emptyManualDraft(target);
    const src = targetSource(overrides, draft.target);
    if (!src) return draft;
    if (src.name !== undefined) draft.label = String(src.name);
    else if (src.label !== undefined) draft.label = String(src.label);
    if (src.side !== undefined) draft.side = normalizeSide(src.side);
    if (draft.target === 'local') {
      if (src.money !== undefined) draft.money = String(src.money);
    } else if (src.averageMoney !== undefined) draft.money = String(src.averageMoney);
    else if (src.money !== undefined) draft.money = String(src.money);
    if (src.equipmentValue !== undefined) draft.equipmentValue = String(src.equipmentValue);
    if (src.buyTag !== undefined) draft.buyTag = String(src.buyTag);
    if (Array.isArray(src.weapons)) draft.weapons = src.weapons.join(', ');
    if (src.armor !== undefined) draft.armor = String(src.armor);
    if (src.helmet !== undefined) draft.helmet = boolToChoice(src.helmet);
    if (src.defuseKit !== undefined || src.kit !== undefined) draft.kit = boolToChoice(src.defuseKit ?? src.kit);
    if (src.alive !== undefined) draft.alive = boolToChoice(src.alive);
    if (src.notes !== undefined) draft.notes = String(src.notes);
    return draft;
  }

  function draftToOverrides(draft, existing = {}) {
    const target = ['local', 'enemy', 'team'].includes(draft?.target) ? draft.target : 'local';
    const out = {};
    const localKey = cleanOverrideTarget(existing?.localPlayer ?? existing?.local);
    if (localKey) out.localPlayer = { ...localKey };
    const enemyKey = cleanOverrideTarget(existing?.enemyTeam ?? existing?.enemy);
    if (enemyKey) out.enemyTeam = { ...enemyKey };
    const teamKey = cleanOverrideTarget(existing?.team);
    if (teamKey) out.team = { ...teamKey };
    const teammates = cleanOverrideTarget(existing?.teammates);
    if (teammates) out.teammates = { ...teammates };
    if (typeof existing?.assumptions === 'string' && existing.assumptions.trim()) out.assumptions = existing.assumptions.trim();
    else if (Array.isArray(existing?.assumptions) && existing.assumptions.length)
      out.assumptions = existing.assumptions.map(item => cleanString(item, 300)).filter(Boolean);
    if (typeof existing?.notes === 'string' && existing.notes.trim()) out.notes = existing.notes.trim();
    const clean = {};
    const label = cleanString(draft?.label, 80);
    if (label) clean[target === 'local' ? 'name' : 'label'] = label;
    const side = normalizeSide(draft?.side);
    if (side) clean.side = side;
    const money = pickNumber(draft?.money);
    if (draft?.money !== '' && draft?.money !== null && draft?.money !== undefined && money !== null)
      clean[target === 'local' ? 'money' : 'averageMoney'] = Math.max(0, Math.round(money));
    const equipmentValue = pickNumber(draft?.equipmentValue);
    if (
      draft?.equipmentValue !== '' &&
      draft?.equipmentValue !== null &&
      draft?.equipmentValue !== undefined &&
      equipmentValue !== null
    )
      clean.equipmentValue = Math.max(0, Math.round(equipmentValue));
    const buyTag = normalizeBuyTag(draft?.buyTag);
    if (buyTag) clean.buyTag = buyTag;
    const weapons = normalizeWeaponList(
      typeof draft?.weapons === 'string' ? draft.weapons.split(/[,\n]/).map(item => item.trim()) : [],
      16
    );
    if (weapons.length) clean.weapons = weapons;
    const armor = pickNumber(draft?.armor);
    if (draft?.armor !== '' && draft?.armor !== null && draft?.armor !== undefined && armor !== null)
      clean.armor = Math.max(0, Math.min(100, Math.round(armor)));
    for (const [field, actual] of [
      ['helmet', 'helmet'],
      ['kit', 'defuseKit'],
      ['alive', 'alive']
    ]) {
      const flag = choiceToBool(draft?.[field]);
      if (flag !== undefined) clean[actual] = flag;
    }
    const notes = cleanString(draft?.notes, 1000);
    if (notes) {
      clean.notes = notes;
      out.notes = notes;
    }
    const key = TARGET_KEYS[target] || 'localPlayer';
    if (Object.keys(clean).length) out[key] = clean;
    else delete out[key];
    return out;
  }

  return {
    BUY_TAGS,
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
    fieldInfo,
    entryInfo,
    readValue,
    firstKnownInfo,
    mergeInfos,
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
    normalizeConflicts,
    normalizeLedger,
    normalizeProjection,
    shapeSuggestions,
    shapeEnemyEstimates,
    shapeOverrides,
    shapeSnapshot,
    emptyManualDraft,
    overridesToDraft,
    draftToOverrides
  };
})();

if (typeof globalThis !== 'undefined') globalThis.EconomyShape = EconomyShape;
if (typeof module !== 'undefined' && module.exports) module.exports = EconomyShape;
