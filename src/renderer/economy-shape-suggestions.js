/* global module, globalThis, EconomyShapeCore */
'use strict';
// Economy suggestions and enemy estimate/prior shaping. Keeps per-suggestion assumptions/inputs
// and enemy estimate confidence/provenance explicit so inferred/manual inputs stay clearly labelled.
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

  function normalizeInputs(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { inputs: null, inputList: [] };
    const inputList = [];
    for (const [key, item] of Object.entries(raw)) {
      if (item && typeof item === 'object' && !Array.isArray(item) && isTrackedValue(item)) {
        const { value } = unwrapValue(item);
        inputList.push({ key, value, info: fieldInfo(raw, key) });
      } else if (item && typeof item === 'object' && !Array.isArray(item) && Object.prototype.hasOwnProperty.call(item, 'value')) {
        const { value } = unwrapValue(item);
        inputList.push({ key, value, info: fieldInfo(raw, key) });
      } else {
        const field = readValue(raw, [key]);
        inputList.push({ key, value: field.value, info: field.info });
      }
    }
    return { inputs: raw, inputList };
  }

  function shapeSuggestionParty(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      if (typeof raw === 'string' && raw.trim()) {
        const label = raw.trim().slice(0, 80);
        return { label, steamid: '', side: '', money: null, buyTag: '', info: buildInfo('', '', [], ''), fields: {} };
      }
      return null;
    }
    const nameField = readValue(raw, ['name', 'label', 'player']);
    const steamField = readValue(raw, ['steamId', 'steamid', 'playerKey']);
    const sideField = readValue(raw, ['side']);
    const moneyField = readValue(raw, ['money', 'averageMoney']);
    const equipField = readValue(raw, ['equipmentValue']);
    const buyField = readValue(raw, ['buyTag', 'actualBuyTag']);
    const label = cleanString(nameField.value, 80) || cleanString(raw.steamId ?? raw.steamid, 32) || 'Player';
    return {
      label,
      steamid: cleanString(steamField.value ?? raw.steamId ?? raw.steamid, 32),
      side: normalizeSide(sideField.value),
      money: pickNumber(moneyField.value),
      equipmentValue: pickNumber(equipField.value),
      buyTag: normalizeBuyTag(buyField.value),
      notes: normalizeNotes(raw.notes),
      info: firstKnownInfo([moneyField.info, equipField.info, buyField.info, nameField.info, entryInfo(raw)]),
      fields: { label: nameField.info, money: moneyField.info, equipmentValue: equipField.info, buyTag: buyField.info }
    };
  }

  function shapeSuggestions(raw) {
    let list = [];
    if (Array.isArray(raw)) list = raw;
    else if (raw && typeof raw === 'object') {
      if (raw.title !== undefined || raw.text !== undefined || raw.message !== undefined || raw.rationale !== undefined) list = [raw];
      else list = Object.values(raw);
    }
    const out = [];
    for (const item of list.slice(0, 10)) {
      if (typeof item === 'string') {
        out.push({
          id: '',
          title: 'Suggestion',
          kind: 'info',
          target: '',
          text: item,
          recommendation: '',
          recommendationInfo: buildInfo('', '', [], ''),
          info: buildInfo('', '', [], ''),
          assumptions: [],
          inputs: null,
          inputList: [],
          context: [],
          weaponPriority: []
        });
        continue;
      }
      if (!item || typeof item !== 'object') continue;
      const src = item;
      const recommendationField = readValue(src, ['recommendation']);
      const info = recommendationField.key
        ? recommendationField.info
        : fieldInfo(src, 'text', { source: typeof src.provenance === 'string' ? src.provenance : src.source });
      const { inputs, inputList } = normalizeInputs(src.inputs);
      const sideField = readValue(src, ['side']);
      const safetyField = readValue(src, ['safetyBuffer']);
      out.push({
        id: cleanString(src.id, 80),
        title: cleanString(src.title ?? src.label ?? src.kind, 80) || 'Suggestion',
        kind: cleanString(src.kind ?? src.type, 40) || 'info',
        target: cleanString(src.target, 40),
        side: normalizeSide(sideField.value) || normalizeSide(src.side),
        sideInfo: sideField.info,
        recommendation: recommendationField.value !== null && recommendationField.value !== undefined ? String(recommendationField.value) : '',
        recommendationInfo: recommendationField.info || info,
        text: cleanString(src.rationale ?? src.text ?? src.message ?? src.description ?? src.detail, 600),
        info,
        assumptions: normalizeAssumptions(src.assumptions),
        inputs,
        inputList,
        context: normalizeAssumptions(src.context),
        weaponPriority: normalizeAssumptions(src.weaponPriority, 12),
        safetyBuffer: pickNumber(safetyField.value),
        safetyBufferInfo: safetyField.info,
        donor: shapeSuggestionParty(src.donor),
        recipient: shapeSuggestionParty(src.recipient),
        feedsInto: normalizeAssumptions(src.feedsInto)
      });
    }
    return out;
  }

  function shapeEnemyPriors(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
    if (!src) return null;
    const buyField = readValue(src, ['buyTag']);
    const moneyField = readValue(src, ['averageMoney']);
    const equipField = readValue(src, ['equipmentValue']);
    const moneyRangeSrc = src.moneyRange && typeof src.moneyRange === 'object' ? src.moneyRange : null;
    const equipRangeSrc = src.equipmentRange && typeof src.equipmentRange === 'object' ? src.equipmentRange : null;
    const shapeRange = rangeSrc => {
      if (!rangeSrc) return null;
      const minField = readValue(rangeSrc, ['min', 'low']);
      const maxField = readValue(rangeSrc, ['max', 'high']);
      return {
        min: pickNumber(minField.value),
        max: pickNumber(maxField.value),
        minInfo: minField.info,
        maxInfo: maxField.info,
        info: firstKnownInfo([minField.info, maxField.info], entryInfo(rangeSrc))
      };
    };
    const probsSrc = src.buyProbabilities && typeof src.buyProbabilities === 'object' ? src.buyProbabilities : null;
    const buyProbabilities = [];
    if (probsSrc) {
      for (const key of ['full', 'half', 'force', 'eco', ...Object.keys(probsSrc).filter(k => !['full', 'half', 'force', 'eco'].includes(k))]) {
        if (!Object.prototype.hasOwnProperty.call(probsSrc, key)) continue;
        const field = readValue(probsSrc, [key]);
        buyProbabilities.push({
          key,
          label: key.replace(/_/g, ' '),
          value: pickNumber(field.value),
          info: field.info
        });
      }
    }
    const context = normalizeAssumptions(src.context, 10);
    const assumptions = normalizeAssumptions(src.assumptions, 10);
    const info = firstKnownInfo([buyField.info, moneyField.info, equipField.info], entryInfo(src));
    const manualOrInferred = info.source === 'manual' || info.source === 'inferred';
    return {
      buyTag: normalizeBuyTag(buyField.value),
      buyTagInfo: buyField.info,
      averageMoney: pickNumber(moneyField.value),
      moneyInfo: moneyField.info,
      equipmentValue: pickNumber(equipField.value),
      equipmentInfo: equipField.info,
      moneyRange: shapeRange(moneyRangeSrc),
      equipmentRange: shapeRange(equipRangeSrc),
      buyProbabilities,
      context,
      assumptions,
      modelVersion: cleanString(src.modelVersion, 80),
      source: info.source,
      confidence: info.confidence,
      feedsCalculations: manualOrInferred,
      info: info
    };
  }

  function shapeEnemyEstimates(raw) {
    const out = [];
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const aggregate =
        Object.prototype.hasOwnProperty.call(raw, 'buyTag') ||
        Object.prototype.hasOwnProperty.call(raw, 'averageMoney') ||
        Object.prototype.hasOwnProperty.call(raw, 'equipmentValue') ||
        Object.prototype.hasOwnProperty.call(raw, 'estimatedAverageMoney') ||
        Object.prototype.hasOwnProperty.call(raw, 'estimatedEquipmentValue') ||
        Object.prototype.hasOwnProperty.call(raw, 'priors');
      const isSingle = raw.label !== undefined || raw.title !== undefined;
      if (aggregate && !isSingle) {
        const moneyField = readValue(raw, ['averageMoney', 'estimatedAverageMoney', 'money']);
        const equipField = readValue(raw, ['equipmentValue', 'estimatedEquipmentValue']);
        const buyField = readValue(raw, ['buyTag']);
        const info = firstKnownInfo([moneyField.info, equipField.info, buyField.info], entryInfo(raw));
        const priors = shapeEnemyPriors(raw.priors);
        const feedsInto = normalizeAssumptions(raw.feedsInto, 10);
        const feedsCalculations =
          info.source === 'manual' ||
          info.source === 'inferred' ||
          !!priors ||
          feedsInto.includes('suggestions') ||
          feedsInto.includes('projection');
        out.push({
          label: 'Enemy team',
          side: 'CT',
          money: pickNumber(moneyField.value),
          equipmentValue: pickNumber(equipField.value),
          buyTag: normalizeBuyTag(buyField.value),
          range: priors?.moneyRange ? { min: priors.moneyRange.min, max: priors.moneyRange.max } : null,
          notes: normalizeNotes(raw.notes),
          info,
          fields: { money: moneyField.info, equipmentValue: equipField.info, buyTag: buyField.info },
          assumptions: normalizeAssumptions(raw.assumptions),
          priors,
          feedsInto,
          feedsCalculations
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
      const priors = shapeEnemyPriors(src.priors);
      const feedsInto = normalizeAssumptions(src.feedsInto, 10);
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
        assumptions: normalizeAssumptions(src.assumptions),
        priors,
        feedsInto,
        feedsCalculations: info.source === 'manual' || info.source === 'inferred' || !!priors || feedsInto.length > 0
      });
    }
    return out;
  }

  return {
    shapeSuggestions,
    shapeEnemyEstimates,
    shapeEnemyPriors
  };
})();

if (typeof globalThis !== 'undefined') globalThis.EconomyShapeSuggestions = EconomyShapeSuggestions;
if (typeof module !== 'undefined' && module.exports) module.exports = EconomyShapeSuggestions;
