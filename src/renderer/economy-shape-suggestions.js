/* global module, globalThis, EconomyShapeCore */
'use strict';
// Economy suggestions and enemy estimate shaping. Keeps per-suggestion assumptions/inputs and
// enemy estimate confidence/provenance explicit so inferred/manual inputs stay clearly labelled.
const EconomyShapeSuggestions = (() => {
  const Core =
    typeof EconomyShapeCore !== 'undefined'
      ? EconomyShapeCore
      : typeof require === 'function'
        ? require('./economy-shape-core')
        : {};
  const {
    cleanString,
    unwrapValue,
    isTrackedValue,
    fieldInfo,
    buildInfo,
    normalizeAssumptions,
    normalizeNotes,
    normalizeBuyTag,
    normalizeSide,
    pickNumber,
    firstKnownInfo,
    entryInfo,
    readValue
  } = Core;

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

  return {
    shapeSuggestions,
    shapeEnemyEstimates
  };
})();

if (typeof globalThis !== 'undefined') globalThis.EconomyShapeSuggestions = EconomyShapeSuggestions;
if (typeof module !== 'undefined' && module.exports) module.exports = EconomyShapeSuggestions;
