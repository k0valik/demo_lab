/* global module, globalThis, EconomyShapeCore */
'use strict';
// Manual override document shaping and draft edit helpers (local/team/enemy/teammates/enemy
// players, notes, assumptions, reset/conflict handling).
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
    normalizeBuyTag,
    normalizeWeaponList,
    pickNumber
  } = Core;

  const DRAFT_TARGETS = ['local', 'enemy', 'team', 'teammate', 'enemyPlayer'];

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
      target: DRAFT_TARGETS.includes(target) ? target : 'local',
      playerKey: '',
      label: '',
      side: '',
      money: '',
      equipmentValue: '',
      buyTag: '',
      weapons: '',
      armor: '',
      health: '',
      helmet: '',
      kit: '',
      alive: '',
      notes: '',
      assumptions: ''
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

  function teammateKeyFromDraft(draft) {
    const raw = cleanString(draft?.playerKey, 64);
    if (raw) return raw.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 64) || 'player';
    const label = cleanString(draft?.label, 64);
    if (label) return label.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 64) || 'player';
    return '';
  }

  function pickSource(overrides, target, playerKey = '') {
    if (!overrides || typeof overrides !== 'object') return null;
    if (target === 'local') return cleanOverrideTarget(overrides.localPlayer ?? overrides.local);
    if (target === 'enemy') return cleanOverrideTarget(overrides.enemyTeam ?? overrides.enemy);
    if (target === 'team') return cleanOverrideTarget(overrides.team);
    const key = cleanString(playerKey, 64);
    if (!key) return null;
    if (target === 'teammate') {
      const map = overrides.teammates && typeof overrides.teammates === 'object' ? overrides.teammates : null;
      return map ? cleanOverrideTarget(map[key]) : null;
    }
    if (target === 'enemyPlayer') {
      const map = overrides.enemyTeam?.players && typeof overrides.enemyTeam.players === 'object' ? overrides.enemyTeam.players : null;
      return map ? cleanOverrideTarget(map[key]) : null;
    }
    return null;
  }

  function targetSource(overrides, target) {
    return pickSource(overrides, target, '');
  }

  function overridesToDraft(overrides, target = 'local', playerKey = '') {
    const draft = emptyManualDraft(target);
    draft.playerKey = cleanString(playerKey, 64);
    const src = pickSource(overrides, draft.target, draft.playerKey);
    if (!src) return draft;
    if (src.name !== undefined) draft.label = String(src.name);
    else if (src.label !== undefined) draft.label = String(src.label);
    if (src.side !== undefined) draft.side = normalizeSide(src.side);
    if (draft.target === 'local' || draft.target === 'teammate' || draft.target === 'enemyPlayer') {
      if (src.money !== undefined) draft.money = String(src.money);
    } else if (src.averageMoney !== undefined) draft.money = String(src.averageMoney);
    else if (src.money !== undefined) draft.money = String(src.money);
    if (src.equipmentValue !== undefined) draft.equipmentValue = String(src.equipmentValue);
    if (src.buyTag !== undefined) draft.buyTag = String(src.buyTag);
    if (Array.isArray(src.weapons)) draft.weapons = src.weapons.join(', ');
    if (src.armor !== undefined) draft.armor = String(src.armor);
    if (src.health !== undefined) draft.health = String(src.health);
    if (src.helmet !== undefined) draft.helmet = boolToChoice(src.helmet);
    if (src.defuseKit !== undefined || src.kit !== undefined) draft.kit = boolToChoice(src.defuseKit ?? src.kit);
    if (src.alive !== undefined) draft.alive = boolToChoice(src.alive);
    if (src.notes !== undefined) draft.notes = String(src.notes);
    const assumptions = normalizeAssumptions(overrides?.assumptions, 8);
    if (assumptions.length) draft.assumptions = assumptions.join('\n');
    return draft;
  }

  function cleanPlayerFromDraft(draft, target) {
    const clean = {};
    const label = cleanString(draft?.label, 80);
    if (label) clean[target === 'local' ? 'name' : 'name'] = label;
    const side = normalizeSide(draft?.side);
    if (side) clean.side = side;
    const money = pickNumber(draft?.money);
    if (draft?.money !== '' && draft?.money !== null && draft?.money !== undefined && money !== null)
      clean.money = Math.max(0, Math.round(money));
    const equipmentValue = pickNumber(draft?.equipmentValue);
    if (draft?.equipmentValue !== '' && draft?.equipmentValue !== null && draft?.equipmentValue !== undefined && equipmentValue !== null)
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
    const health = pickNumber(draft?.health);
    if (draft?.health !== '' && draft?.health !== null && draft?.health !== undefined && health !== null)
      clean.health = Math.max(0, Math.min(1000, Math.round(health)));
    for (const [field, actual] of [
      ['helmet', 'helmet'],
      ['kit', 'defuseKit'],
      ['alive', 'alive']
    ]) {
      const flag = choiceToBool(draft?.[field]);
      if (flag !== undefined) clean[actual] = flag;
    }
    const notes = cleanString(draft?.notes, 1000);
    if (notes) clean.notes = notes;
    return clean;
  }

  function cleanTeamFromDraft(draft, target) {
    const clean = {};
    const label = cleanString(draft?.label, 80);
    if (label) clean.label = label;
    const side = normalizeSide(draft?.side);
    if (side) clean.side = side;
    const money = pickNumber(draft?.money);
    if (draft?.money !== '' && draft?.money !== null && draft?.money !== undefined && money !== null)
      clean.averageMoney = Math.max(0, Math.round(money));
    const equipmentValue = pickNumber(draft?.equipmentValue);
    if (draft?.equipmentValue !== '' && draft?.equipmentValue !== null && draft?.equipmentValue !== undefined && equipmentValue !== null)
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
    if (notes) clean.notes = notes;
    return clean;
  }

  function draftToOverrides(draft, existing = {}) {
    const target = DRAFT_TARGETS.includes(draft?.target) ? draft.target : 'local';
    const out = {};
    const localKey = cleanOverrideTarget(existing?.localPlayer ?? existing?.local);
    if (localKey) out.localPlayer = { ...localKey };
    const enemyKey = cleanOverrideTarget(existing?.enemyTeam ?? existing?.enemy);
    if (enemyKey) out.enemyTeam = { ...enemyKey, ...(enemyKey.players ? { players: { ...enemyKey.players } } : {}) };
    const teamKey = cleanOverrideTarget(existing?.team);
    if (teamKey) out.team = { ...teamKey };
    const teammates = cleanOverrideTarget(existing?.teammates);
    if (teammates) out.teammates = { ...teammates };
    if (typeof existing?.assumptions === 'string' && existing.assumptions.trim()) out.assumptions = existing.assumptions.trim();
    else if (Array.isArray(existing?.assumptions) && existing.assumptions.length)
      out.assumptions = existing.assumptions.map(item => cleanString(item, 300)).filter(Boolean);
    if (typeof existing?.notes === 'string' && existing.notes.trim()) out.notes = existing.notes.trim();

    const notes = cleanString(draft?.notes, 1000);
    if (notes) out.notes = notes;
    const rawDraftAssumptions =
      typeof draft?.assumptions === 'string'
        ? draft.assumptions.split(/\r?\n/).map(item => item.trim())
        : draft?.assumptions;
    const draftAssumptions = normalizeAssumptions(rawDraftAssumptions, 8);
    if (draftAssumptions.length) out.assumptions = draftAssumptions;
    else if (Array.isArray(draft?.assumptions) && draft?.assumptions.length === 0) {
      // Explicitly cleared assumptions field in the editor.
      delete out.assumptions;
    }

    const key = TARGET_KEYS[target] || null;
    if (target === 'teammate' || target === 'enemyPlayer') {
      const playerKey = teammateKeyFromDraft(draft);
      const clean = cleanPlayerFromDraft(draft, target);
      if (!playerKey) return out;
      if (target === 'teammate') {
        const map = out.teammates && typeof out.teammates === 'object' ? { ...out.teammates } : {};
        if (Object.keys(clean).length) {
          const prev = map[playerKey] && typeof map[playerKey] === 'object' ? map[playerKey] : {};
          map[playerKey] = { ...prev, ...clean };
          out.teammates = map;
        } else if (map[playerKey]) {
          delete map[playerKey];
          if (Object.keys(map).length) out.teammates = map;
          else delete out.teammates;
        }
      } else {
        const enemy = out.enemyTeam && typeof out.enemyTeam === 'object' ? { ...out.enemyTeam } : {};
        const players = enemy.players && typeof enemy.players === 'object' ? { ...enemy.players } : {};
        if (Object.keys(clean).length) {
          const prev = players[playerKey] && typeof players[playerKey] === 'object' ? players[playerKey] : {};
          players[playerKey] = { ...prev, ...clean };
          enemy.players = players;
          out.enemyTeam = enemy;
        } else if (players[playerKey]) {
          delete players[playerKey];
          if (Object.keys(players).length) enemy.players = players;
          else delete enemy.players;
          if (Object.keys(enemy).length) out.enemyTeam = enemy;
          else delete out.enemyTeam;
        }
      }
      return out;
    }

    const clean = target === 'local' ? cleanPlayerFromDraft(draft, 'local') : cleanTeamFromDraft(draft, target);
    // Preserve nested enemyTeam players map when editing the enemy team aggregate.
    if (target === 'enemy' && out.enemyTeam?.players && Object.keys(out.enemyTeam.players).length) {
      const players = out.enemyTeam.players;
      const merged = { ...out.enemyTeam, ...clean };
      if (!Object.keys(clean).length) {
        // Clearing aggregate fields keeps member players.
        out.enemyTeam = { players };
      } else {
        out.enemyTeam = { ...merged, players };
      }
      return out;
    }
    if (Object.keys(clean).length) out[key || 'localPlayer'] = clean;
    else delete out[key || 'localPlayer'];
    return out;
  }

  return {
    DRAFT_TARGETS,
    cleanOverrideTarget,
    targetLabelsFromDoc,
    shapeOverrides,
    emptyManualDraft,
    boolToChoice,
    choiceToBool,
    teammateKeyFromDraft,
    targetSource,
    overridesToDraft,
    draftToOverrides
  };
})();

if (typeof globalThis !== 'undefined') globalThis.EconomyShapeOverrides = EconomyShapeOverrides;
if (typeof module !== 'undefined' && module.exports) module.exports = EconomyShapeOverrides;
