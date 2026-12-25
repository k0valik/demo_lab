/* global module, globalThis, EconomyShapeCore */
'use strict';
// Economy ledger/projection shaping: TrackedValue income lines, if-win/if-loss branches, round
// ledger entries and (slice 2) replay/history round frames.
const EconomyShapeLedger = (() => {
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
    infoFromTracked,
    fieldInfo,
    pickNumber,
    pickBool,
    buildInfo,
    normalizeNotes,
    normalizeAssumptions,
    normalizeSide,
    readValue,
    firstKnownInfo,
    entryInfo
  } = Core;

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

  return {
    normalizeLine,
    shapeBranch,
    normalizeProjection,
    normalizeLedger
  };
})();

if (typeof globalThis !== 'undefined') globalThis.EconomyShapeLedger = EconomyShapeLedger;
if (typeof module !== 'undefined' && module.exports) module.exports = EconomyShapeLedger;
