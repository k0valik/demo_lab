/* global module, globalThis, EconomyShapeCore */
'use strict';
// Manual override document shaping and draft edit helpers (local/team/enemy/teammates/players,
// notes, assumptions, reset/conflict handling).
const EconomyShapeOverrides = (() => {
  const Core =
    typeof EconomyShapeCore !== 'undefined'
      ? EconomyShapeCore
      : typeof require === 'function'
        ? require('./economy-shape-core')
        : {};
  const {
    TARGET_KEYS,
    cleanString,
    normalizeSide,
    normalizeAssumptions,
    normalizeNotes,
    normalizeBuyTag,
    normalizeWeaponList,
    pickNumber
  } = Core;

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
    cleanOverrideTarget,
    targetLabelsFromDoc,
    shapeOverrides,
    emptyManualDraft,
    boolToChoice,
    choiceToBool,
    targetSource,
    overridesToDraft,
    draftToOverrides
  };
})();

if (typeof globalThis !== 'undefined') globalThis.EconomyShapeOverrides = EconomyShapeOverrides;
if (typeof module !== 'undefined' && module.exports) module.exports = EconomyShapeOverrides;
