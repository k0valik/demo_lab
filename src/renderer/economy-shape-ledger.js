/* global module, globalThis, EconomyShapeCore */
'use strict';
// Economy ledger/projection shaping: TrackedValue income lines, if-win/if-loss branches, round
// ledger entries, per-player/round history, reconciliation and (slice 2) replay round frames.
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
    normalizeBuyTag,
    readValue,
    firstKnownInfo,
    entryInfo
  } = Core;

  function normalizeLine(raw) {
    if (typeof raw === 'string') {
      return { code: '', label: raw, text: '', amount: null, info: buildInfo('', '', [], ''), notes: '', assumptions: [] };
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
    const lines = Array.isArray(raw.lines) ? raw.lines.slice(0, 16).map(normalizeLine) : [];
    return {
      outcome: cleanString(raw.outcome, 20) || '',
      side: normalizeSide(sideField.value),
      totalMoney: pickNumber(totalField.value),
      totalInfo: totalField.info,
      lines,
      assumptions: normalizeAssumptions(raw.assumptions),
      unknowns: normalizeAssumptions(raw.unknowns),
      info: firstKnownInfo([totalField.info, entryInfo(raw)])
    };
  }

  function normalizeSummaryField(raw, src, key) {
    const field = readValue(src, [key]);
    return { value: pickNumber(field.value), info: field.info };
  }

  function normalizeProjectionSummary(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
    if (!src) return null;
    const fields = {};
    const values = {};
    for (const key of ['roundsRecorded', 'wins', 'losses', 'totalEstimatedIncome', 'totalObservedMoneyDelta']) {
      const field = normalizeSummaryField(raw, src, key);
      fields[key] = field.info;
      values[key] = field.value;
    }
    return {
      ...values,
      fields,
      info: firstKnownInfo(Object.values(fields), entryInfo(src)),
      assumptions: normalizeAssumptions(src.assumptions)
    };
  }

  function normalizeReconciliation(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
    if (!src) return null;
    const out = { note: normalizeNotes(src.note), assumptions: normalizeAssumptions(src.assumptions), fields: {} };
    for (const key of ['expectedIncome', 'observedDelta', 'difference']) {
      const field = readValue(src, [key]);
      out[key] = pickNumber(field.value);
      out.fields[key] = field.info;
    }
    out.info = firstKnownInfo(Object.values(out.fields), entryInfo(src));
    return out;
  }

  function normalizeIncomeLines(rawLines) {
    if (!Array.isArray(rawLines)) return [];
    return rawLines.slice(0, 24).map(normalizeLine);
  }

  function normalizePlayerRoundLedger(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const nameField = readValue(src, ['name', 'label', 'player']);
    const steamField = readValue(src, ['steamId', 'steamid', 'steam_id']);
    const sideField = readValue(src, ['side']);
    const aliveField = readValue(src, ['alive']);
    const wonField = readValue(src, ['won']);
    const killsField = readValue(src, ['roundKills', 'round_kills', 'kills']);
    const incomeField = readValue(src, ['estimatedIncome', 'income', 'estimated_income']);
    const deltaField = readValue(src, ['observedMoneyDelta', 'observed_money_delta', 'moneyDelta']);
    const nextField = readValue(src, ['estimatedNextMoney', 'estimated_next_money', 'nextMoney']);
    const incomeLinesRaw = src.incomeLines ?? src.income_lines ?? src.lines ?? [];
    const incomeLines = normalizeIncomeLines(incomeLinesRaw);
    const reconciliation = normalizeReconciliation(src.reconciliation);
    const fields = {
      label: nameField.info,
      side: sideField.info,
      alive: aliveField.info,
      won: wonField.info,
      roundKills: killsField.info,
      estimatedIncome: incomeField.info,
      observedMoneyDelta: deltaField.info,
      estimatedNextMoney: nextField.info
    };
    const label = cleanString(nameField.value, 80) || cleanString(src.steamId ?? src.steamid, 32) || 'Unknown player';
    return {
      label,
      name: label,
      steamid: cleanString(steamField.value ?? src.steamId ?? src.steamid, 32),
      side: normalizeSide(sideField.value) || normalizeSide(src.side),
      alive: pickBool(aliveField.value),
      source: cleanString(src.source, 20) || entryInfo(src).source,
      won: pickBool(wonField.value),
      roundKills: pickNumber(killsField.value),
      incomeLines,
      estimatedIncome: pickNumber(incomeField.value),
      observedMoneyDelta: pickNumber(deltaField.value),
      estimatedNextMoney: pickNumber(nextField.value),
      reconciliation,
      notes: normalizeNotes(src.notes),
      assumptions: normalizeAssumptions(src.assumptions),
      fields,
      info: firstKnownInfo(
        [incomeField.info, deltaField.info, killsField.info, nameField.info, entryInfo(src)],
        buildInfo('', '', [], '')
      )
    };
  }

  function richLedgerFields(entry) {
    const fields = {};
    const values = {};
    for (const [key, aliases] of [
      ['winner', ['winner']],
      ['localSide', ['localSide', 'local_side']],
      ['localOutcome', ['localOutcome', 'local_outcome']],
      ['observedMoneyDelta', ['observedMoneyDelta', 'observed_money_delta']],
      ['estimatedIncome', ['estimatedIncome', 'estimated_income']],
      ['reason', ['reason', 'endReason', 'end_reason']],
      ['planted', ['planted']],
      ['defused', ['defused']],
      ['bombState', ['bombState', 'bomb_state', 'bomb']]
    ]) {
      if (!Object.prototype.hasOwnProperty.call(entry, aliases[0]) && !aliases.some(alias => Object.prototype.hasOwnProperty.call(entry, alias))) {
        fields[key] = buildInfo('', '', [], '');
        values[key] = null;
        continue;
      }
      const field = readValue(entry, aliases);
      fields[key] = field.info;
      let value = field.value;
      if (key === 'winner' || key === 'reason' || key === 'bombState') {
        if (key === 'winner') value = normalizeSide(value) || (value !== null && value !== undefined ? String(value) : null);
        else value = value !== null && value !== undefined ? String(value) : null;
      } else if (key === 'planted' || key === 'defused') value = pickBool(value);
      else if (key === 'localSide') value = normalizeSide(value) || (value ? String(value) : null);
      else if (key === 'localOutcome') value = value !== null && value !== undefined ? String(value) : null;
      else value = pickNumber(value);
      values[key] = value;
    }
    const incomeLines = normalizeIncomeLines(entry.incomeLines ?? entry.income_lines ?? []);
    const players = Array.isArray(entry.players) ? entry.players.slice(0, 10).map(normalizePlayerRoundLedger) : [];
    return {
      ...values,
      fields,
      incomeLines,
      players,
      reconciliation: normalizeReconciliation(entry.reconciliation),
      assumptions: normalizeAssumptions(entry.assumptions),
      notesList: normalizeAssumptions(entry.notes),
      info: firstKnownInfo(Object.values(fields), entryInfo(entry))
    };
  }

  function normalizeLedger(raw) {
    const source = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? [raw] : [];
    const rounds = [];
    for (const entry of source.slice(0, 60)) {
      if (!entry || typeof entry !== 'object') continue;
      const round = pickNumber(entry.round);
      if (Array.isArray(entry.lines)) {
        rounds.push({
          round,
          info: entryInfo(entry),
          lines: entry.lines.slice(0, 24).map(normalizeLine),
          ...richLedgerFields(entry)
        });
        continue;
      }
      if (entry.label !== undefined || entry.amount !== undefined) {
        const line = normalizeLine(entry);
        const existing = rounds.find(item => item.round === round);
        if (existing) existing.lines.push(line);
        else rounds.push({ round, info: entryInfo(entry), lines: [line], ...richLedgerFields(entry) });
        continue;
      }
      const lines = [];
      const rich = richLedgerFields(entry);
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
      for (const [key, label] of [
        ['reason', 'End reason'],
        ['bombState', 'Bomb state'],
        ['planted', 'Bomb planted'],
        ['defused', 'Bomb defused']
      ]) {
        if (!Object.prototype.hasOwnProperty.call(entry, key)) continue;
        const field = readValue(entry, [key]);
        const val = field.value;
        lines.push({
          code: key,
          label,
          text: val === null || val === undefined ? 'Unknown' : typeof val === 'boolean' ? (val ? 'Yes' : 'No') : String(val),
          amount: null,
          info: field.info,
          notes: '',
          assumptions: []
        });
      }
      const notes = normalizeNotes(entry.notes);
      if (notes) {
        lines.push({
          code: 'notes',
          label: 'Notes',
          text: notes,
          amount: null,
          info: buildInfo('', '', [], ''),
          notes: '',
          assumptions: []
        });
      }
      if (lines.length || rich.players.length || rich.incomeLines.length) {
        rounds.push({ round, info: entryInfo(entry), lines, ...rich });
      }
    }
    return rounds;
  }

  function normalizeRoundHistory(raw) {
    if (!raw) return [];
    if (Array.isArray(raw)) return normalizeLedger(raw);
    if (typeof raw === 'object') {
      if (Array.isArray(raw.rounds)) return normalizeLedger(raw.rounds);
      if (Array.isArray(raw.ledger)) return normalizeLedger(raw.ledger);
      if (Array.isArray(raw.history)) return normalizeLedger(raw.history);
      if (Array.isArray(raw.frames)) {
        // Replay frames are per-payload, not per-round ledger entries; keep them in shapeReplay.
        return [];
      }
      if (raw.round !== undefined) return normalizeLedger([raw]);
    }
    return [];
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
        expected: expectedField.present ? { value: expectedField.value, info: expectedField.info } : null,
        assumptions,
        unknowns: normalizeAssumptions(nextSrc.unknowns ?? src.unknowns),
        info: firstKnownInfo([ifWin?.info, ifLoss?.info, roundField.info])
      };
      const localSrc = src.local && typeof src.local === 'object' && !Array.isArray(src.local) ? src.local : null;
      let local;
      if (localSrc) {
        const pickField = aliases => readValue(localSrc, aliases);
        const pp = pickField(['purchasingPower', 'purchasing_power', 'money']);
        const saved = pickField(['savedEquipmentValue', 'saved_equipment_value']);
        const win = pickField(['nextRoundMoneyIfWin', 'next_round_money_if_win']);
        const loss = pickField(['nextRoundMoneyIfLoss', 'next_round_money_if_loss']);
        const guidance = pickField(['buyGuidance', 'buy_guidance', 'suggestion']);
        local = {
          purchasingPower: pickNumber(pp.value),
          savedEquipmentValue: pickNumber(saved.value),
          nextRoundMoneyIfWin: pickNumber(win.value),
          nextRoundMoneyIfLoss: pickNumber(loss.value),
          buyGuidance: normalizeBuyTag(guidance.value),
          fields: {
            purchasingPower: pp.info,
            savedEquipmentValue: saved.info,
            nextRoundMoneyIfWin: win.info,
            nextRoundMoneyIfLoss: loss.info
          },
          info: firstKnownInfo([pp.info, saved.info, win.info, loss.info], entryInfo(localSrc)),
          assumptions: normalizeAssumptions(localSrc.assumptions)
        };
      } else {
        local = {
          purchasingPower: null,
          savedEquipmentValue: null,
          nextRoundMoneyIfWin: ifWin?.totalMoney ?? null,
          nextRoundMoneyIfLoss: ifLoss?.totalMoney ?? null,
          buyGuidance: '',
          fields: {},
          info: firstKnownInfo([ifWin?.totalInfo, ifLoss?.totalInfo]),
          assumptions
        };
      }
      return {
        rulesetVersion: cleanString(src.rulesetVersion ?? src.ruleset_version, 60),
        calibrationVersion: cleanString(src.calibrationVersion ?? src.calibration_version, 60),
        nextRound,
        local,
        summary: normalizeProjectionSummary(src.summary),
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
          unknowns: normalizeAssumptions(nextSrc.unknowns),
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
          fields: {},
          info: fieldInfo(localSrc, 'purchasingPower', { source: 'rules' }),
          assumptions: normalizeAssumptions(localSrc.assumptions ?? src.assumptions)
        }
      : null;
    if (!nextRound && !local && !src.summary) return null;
    return {
      rulesetVersion: cleanString(src.rulesetVersion ?? src.ruleset_version, 60),
      calibrationVersion: cleanString(src.calibrationVersion ?? src.calibration_version, 60),
      nextRound,
      local,
      summary: normalizeProjectionSummary(src.summary),
      info: entryInfo(src)
    };
  }

  return {
    normalizeLine,
    shapeBranch,
    normalizeProjection,
    normalizeProjectionSummary,
    normalizeLedger,
    normalizeRoundHistory,
    normalizePlayerRoundLedger,
    normalizeReconciliation
  };
})();

if (typeof globalThis !== 'undefined') globalThis.EconomyShapeLedger = EconomyShapeLedger;
if (typeof module !== 'undefined' && module.exports) module.exports = EconomyShapeLedger;
