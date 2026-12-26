/* global module, globalThis, EconomyShapeCore, EconomyShapeLedger, EconomyShapeSuggestions, EconomyShapeOverrides, EconomyShapeFoundation */
'use strict';
// EconomySnapshot shaping: team/player/enemy cards, loadout/affordability, snapshot aggregation,
// provenance/conflicts and session replay/rond frames.
const EconomyShapeSnapshot = (() => {
  const Core =
    typeof EconomyShapeCore !== 'undefined'
      ? EconomyShapeCore
      : typeof require === 'function'
        ? require('./economy-shape-core')
        : {};
  const Ledger =
    typeof EconomyShapeLedger !== 'undefined'
      ? EconomyShapeLedger
      : typeof require === 'function'
        ? require('./economy-shape-ledger')
        : {};
  const Suggestions =
    typeof EconomyShapeSuggestions !== 'undefined'
      ? EconomyShapeSuggestions
      : typeof require === 'function'
        ? require('./economy-shape-suggestions')
        : {};
  const Overrides =
    typeof EconomyShapeOverrides !== 'undefined'
      ? EconomyShapeOverrides
      : typeof require === 'function'
        ? require('./economy-shape-overrides')
        : {};
  const Foundation =
    typeof EconomyShapeFoundation !== 'undefined'
      ? EconomyShapeFoundation
      : typeof require === 'function'
        ? require('./economy-shape-foundation')
        : {};
  const {
    cleanString,
    pickNumber,
    pickBool,
    isTrackedValue,
    unwrapValue,
    normalizeSide,
    normalizeBuyTag,
    normalizeWeaponList,
    normalizeScore,
    normalizeLossStreak,
    normalizeWarningList,
    normalizeUnknowns,
    normalizeConflicts,
    normalizeNotes,
    normalizeAssumptions,
    buildInfo,
    entryInfo,
    firstKnownInfo,
    mergeInfos,
    readValue
  } = Core;
  const { normalizeProjection, normalizeLedger, normalizeRoundHistory } = Ledger;
  const { shapeSuggestions, shapeEnemyEstimates, shapeEnemyPriors } = Suggestions;
  const { shapeOverrides } = Overrides;

  function shapePlayerEntry(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const nameField = readValue(src, ['name', 'label']);
    const moneyField = readValue(src, ['money', 'cash']);
    const equipField = readValue(src, ['equipmentValue', 'equipValue', 'equip']);
    const buyField = readValue(src, ['buyTag', 'buy_tag', 'buy']);
    const actualBuyField = readValue(src, ['actualBuyTag', 'actual_buy_tag']);
    const affordBuyField = readValue(src, ['affordabilityBuyTag', 'affordability_buy_tag']);
    const weaponsField = readValue(src, ['weapons']);
    const aliveField = readValue(src, ['alive']);
    const side = normalizeSide(readValue(src, ['side']).value || src.side);
    const money = pickNumber(moneyField.value);
    const equipmentValue = pickNumber(equipField.value);
    const buyTag = normalizeBuyTag(buyField.value);
    const actualBuyTag = normalizeBuyTag(actualBuyField.value);
    const affordabilityBuyTag = normalizeBuyTag(affordBuyField.value);
    const weapons = normalizeWeaponList(weaponsField.value);
    const alive = pickBool(aliveField.value);
    const label = cleanString(nameField.value, 80) || cleanString(src.steamId ?? src.steamid, 32) || 'Unknown player';
    const fields = {
      label: nameField.info,
      money: moneyField.info,
      equipmentValue: equipField.info,
      buyTag: buyField.info,
      actualBuyTag: actualBuyField.info,
      affordabilityBuyTag: affordBuyField.info,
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
      actualBuyTag,
      affordabilityBuyTag,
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
        actualBuyTag: '',
        affordabilityBuyTag: '',
        buyMetrics: null,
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
    const actualBuyField = readValue(src, ['actualBuyTag', 'actual_buy_tag']);
    const affordBuyField = readValue(src, ['affordabilityBuyTag', 'affordability_buy_tag']);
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
    const rawMetrics = src.buyMetrics && typeof src.buyMetrics === 'object' && !Array.isArray(src.buyMetrics) ? src.buyMetrics : null;
    const buyMetrics = rawMetrics
      ? {
          knownPlayers: pickNumber(rawMetrics.knownPlayers),
          actualTags: normalizeAssumptions(rawMetrics.actualTags, 12),
          affordabilityTags: normalizeAssumptions(rawMetrics.affordabilityTags, 12),
          actualTeamTag: normalizeBuyTag(rawMetrics.actualTeamTag),
          affordabilityTeamTag: normalizeBuyTag(rawMetrics.affordabilityTeamTag),
          actualDistribution: rawMetrics.actualDistribution && typeof rawMetrics.actualDistribution === 'object' ? rawMetrics.actualDistribution : {},
          affordabilityDistribution:
            rawMetrics.affordabilityDistribution && typeof rawMetrics.affordabilityDistribution === 'object'
              ? rawMetrics.affordabilityDistribution
              : {},
          assumptions: normalizeAssumptions(rawMetrics.assumptions)
        }
      : null;
    const fields = {
      label: labelField.info,
      side: sideField.info,
      score: scoreField.info,
      money: moneyField.info,
      equipmentValue: equipField.info,
      buyTag: buyField.info,
      actualBuyTag: actualBuyField.info,
      affordabilityBuyTag: affordBuyField.info,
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
      actualBuyTag: normalizeBuyTag(actualBuyField.value),
      affordabilityBuyTag: normalizeBuyTag(affordBuyField.value),
      buyMetrics,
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
    const assumptions = normalizeAssumptions([...(src?.assumptions || []), ...(estimates.assumptions || [])]);
    const priors = shapeEnemyPriors(src?.priors ?? estimates.priors);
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
      priors,
      info,
      fields,
      knownEconomy: pickBool(knownField.value) === true || money !== null || equipmentValue !== null || !!buyTag
    };
  }

  function shapeLoadout(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
    if (!src || (!src.actual && !src.affordability)) return null;
    const actualSrc = src.actual && typeof src.actual === 'object' ? src.actual : null;
    const affordSrc = src.affordability && typeof src.affordability === 'object' ? src.affordability : null;
    const shapeActual = rawActual => {
      if (!rawActual) return null;
      const tagField = readValue(rawActual, ['tag']);
      const weaponsField = readValue(rawActual, ['weapons']);
      const equipField = readValue(rawActual, ['equipmentValue']);
      const fallback = buildInfo('inferred', 'low', rawActual.assumptions);
      return {
        tag: normalizeBuyTag(tagField.value),
        tagInfo: tagField.info.source === 'unknown' ? fallback : tagField.info,
        weapons: normalizeWeaponList(weaponsField.value),
        weaponsInfo: weaponsField.info,
        primaryCount: pickNumber(readValue(rawActual, ['primaryCount']).value),
        utilityCount: pickNumber(readValue(rawActual, ['utilityCount']).value),
        hasArmor: pickBool(readValue(rawActual, ['hasArmor']).value),
        hasHelmet: pickBool(readValue(rawActual, ['hasHelmet']).value),
        hasDefuseKit: pickBool(readValue(rawActual, ['hasDefuseKit']).value),
        equipmentValue: pickNumber(equipField.value),
        equipmentInfo: equipField.info.source === 'unknown' ? fallback : equipField.info,
        assumptions: normalizeAssumptions(rawActual.assumptions),
        info: firstKnownInfo([tagField.info, equipField.info], fallback)
      };
    };
    const shapeAfford = rawAfford => {
      if (!rawAfford) return null;
      const tagField = readValue(rawAfford, ['tag']);
      const moneyField = readValue(rawAfford, ['money']);
      const fullField = readValue(rawAfford, ['remainingFullCost']);
      const gunField = readValue(rawAfford, ['remainingGunCost']);
      const forceField = readValue(rawAfford, ['remainingForceCost']);
      const fallback = buildInfo('inferred', 'medium', rawAfford.assumptions);
      const pickInfo = field => (field.info.source === 'unknown' ? fallback : field.info);
      return {
        tag: normalizeBuyTag(tagField.value),
        tagInfo: pickInfo(tagField),
        money: pickNumber(moneyField.value),
        moneyInfo: pickInfo(moneyField),
        remainingFullCost: pickNumber(fullField.value),
        remainingFullInfo: pickInfo(fullField),
        remainingGunCost: pickNumber(gunField.value),
        remainingGunInfo: pickInfo(gunField),
        remainingForceCost: pickNumber(forceField.value),
        remainingForceInfo: pickInfo(forceField),
        ownedItems: normalizeAssumptions(rawAfford.ownedItems, 16),
        assumptions: normalizeAssumptions(rawAfford.assumptions),
        info: firstKnownInfo([tagField.info, moneyField.info, fullField.info], fallback)
      };
    };
    const actual = shapeActual(actualSrc);
    const affordability = shapeAfford(affordSrc);
    return {
      actual,
      affordability,
      info: firstKnownInfo([actual?.info, affordability?.info], entryInfo(src))
    };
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
    const localRoundKillsField = readValue(localRaw, ['roundKills', 'round_kills']);
    const localRoundHeadshotField = readValue(localRaw, ['roundHeadshotKills', 'round_headshot_kills']);
    const localMatchStatsField = readValue(localRaw, ['matchStats', 'match_stats']);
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
      loadout: shapeLoadout(localRaw.loadout),
      roundKills: pickNumber(localRoundKillsField.value),
      roundHeadshotKills: pickNumber(localRoundHeadshotField.value),
      matchStats: localMatchStatsField.value && typeof localMatchStatsField.value === 'object' ? localMatchStatsField.value : null,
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
    const roundHistory = normalizeRoundHistory(
      raw.roundHistory ??
        raw.history ??
        raw.rounds ??
        raw.projection?.roundHistory ??
        raw.projection?.history ??
        raw.projection?.rounds ??
        raw.roundLedger ??
        raw.ledger ??
        raw.projection?.ledger
    );
    const suggestions = shapeSuggestions(raw.suggestions);
    const enemyEstimates = shapeEnemyEstimates(raw.enemyEstimates);
    const economyEstimates = Foundation.shapeEconomicsList ? Foundation.shapeEconomicsList(raw.economyEstimates) : [];
    const economyForecasts = Foundation.shapeForecastsList ? Foundation.shapeForecastsList(raw.economyForecasts) : [];
    const economyObservations = Foundation.shapeObservationSummary ? Foundation.shapeObservationSummary(raw.economyObservations) : null;
    const economyAdaptive = Foundation.shapeAdaptivePolicy ? Foundation.shapeAdaptivePolicy(raw.economyAdaptive) : null;
    const behaviorOverlay = Foundation.shapeBehaviorOverlay ? Foundation.shapeBehaviorOverlay(raw.behaviorOverlay) : null;
    const legacyEnemyEconomy = Foundation.shapeLegacyEnemyEconomy ? Foundation.shapeLegacyEnemyEconomy(raw.enemyEconomy) : null;

    return {
      rulesetVersion: cleanString(raw.rulesetVersion, 60),
      calibrationVersion: cleanString(raw.calibrationVersion, 60),
      calibrationSource: cleanString(raw.calibrationSource, 80),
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
        sideLossStreak,
        winTeam: cleanString(unwrapValue(readValue(matchRaw, ['winTeam']).value).value ?? raw.winTeam, 10),
        bomb: cleanString(unwrapValue(readValue(matchRaw, ['bomb']).value).value ?? raw.bomb, 40)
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
      roundHistory,
      suggestions,
      enemyEstimates,
      enemyEconomy: legacyEnemyEconomy,
      economyEstimates,
      economyForecasts,
      economyObservations,
      economyAdaptive,
      behaviorOverlay,
      overrides,
      conflicts,
      unknowns,
      warnings
    };
  }

  function normalizeReplayMeta(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    return {
      sessionId: cleanString(src.sessionId, 100),
      mapName: cleanString(src.mapName ?? src.map, 60),
      mode: cleanString(src.mode, 60),
      createdAtMs: pickNumber(src.createdAtMs),
      updatedAtMs: pickNumber(src.updatedAtMs),
      lastPayloadAtMs: pickNumber(src.lastPayloadAtMs),
      payloadCount: pickNumber(src.payloadCount),
      roundsSeen: pickNumber(src.roundsSeen),
      localSteamId: cleanString(src.localSteamId, 32),
      side: normalizeSide(src.side),
      endedAtMs: pickNumber(src.endedAtMs),
      rulesetVersion: cleanString(src.rulesetVersion, 60),
      engineVersion: cleanString(src.engineVersion, 60),
      active: pickBool(src.active),
      raw: src
    };
  }

  function normalizeReplayFrame(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    return {
      seq: pickNumber(src.seq),
      receivedAtMs: pickNumber(src.receivedAtMs),
      map: cleanString(src.map, 60),
      mode: cleanString(src.mode, 60),
      mapPhase: cleanString(src.mapPhase, 40),
      round: pickNumber(src.round),
      roundPhase: cleanString(src.roundPhase, 40),
      winner: normalizeSide(src.winner) || cleanString(src.winner, 10),
      bomb: cleanString(src.bomb, 40),
      scoreCt: pickNumber(src.scoreCt),
      scoreT: pickNumber(src.scoreT),
      localSteamId: cleanString(src.localSteamId, 32),
      localSide: normalizeSide(src.localSide) || cleanString(src.localSide, 10),
      localAlive: pickBool(src.localAlive),
      localWatching: pickBool(src.localWatching),
      localMoney: pickNumber(src.localMoney),
      localEquipmentValue: pickNumber(src.localEquipmentValue),
      events: normalizeAssumptions(src.events, 20),
      raw: src
    };
  }

  function normalizeReplayEvent(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const out = { type: cleanString(src.type, 60), raw: src };
    for (const [key, value] of Object.entries(src)) {
      if (key === 'type') continue;
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value === null) out[key] = value;
      else out[key] = value;
    }
    return out;
  }

  function shapeReplaySummary(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const roundsSrc = src.rounds && typeof src.rounds === 'object' && !Array.isArray(src.rounds) ? src.rounds : {};
    const roundFields = {};
    const roundValues = {};
    for (const key of ['roundsObserved', 'wins', 'losses', 'totalEstimatedIncome', 'totalObservedMoneyDelta']) {
      const field = readValue(roundsSrc, [key]);
      roundFields[key] = field.info;
      roundValues[key] = key.startsWith('total') ? pickNumber(field.value) : pickNumber(field.value);
    }
    return {
      sessionId: cleanString(src.sessionId, 100),
      mapName: cleanString(src.mapName, 60),
      mode: cleanString(src.mode, 60),
      payloadCount: pickNumber(src.payloadCount),
      frames: pickNumber(src.frames),
      events: pickNumber(src.events),
      localSide: normalizeSide(src.localSide) || cleanString(src.localSide, 10),
      rulesetVersion: cleanString(src.rulesetVersion, 60),
      calibrationVersion: cleanString(src.calibrationVersion, 60),
      rounds: {
        ...roundValues,
        fields: roundFields,
        info: firstKnownInfo(Object.values(roundFields), entryInfo(roundsSrc)),
        assumptions: normalizeAssumptions(roundsSrc.assumptions)
      },
      raw: src
    };
  }

  function shapeReplay(rawInput, options = {}) {
    let raw = rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput) ? rawInput : null;
    if (!raw) return null;
    if (raw.replay && typeof raw.replay === 'object' && !raw.snapshot) raw = raw.replay;
    const snapshotRaw = raw.snapshot && typeof raw.snapshot === 'object' ? raw.snapshot : null;
    const snapshot = snapshotRaw ? shapeSnapshot(snapshotRaw, options) : null;
    const roundsRaw = raw.rounds ?? snapshotRaw?.projection?.ledger ?? snapshotRaw?.roundHistory ?? [];
    const rounds = normalizeRoundHistory(roundsRaw);
    const postMatchSmoothing =
      raw.postMatchSmoothing && typeof raw.postMatchSmoothing === 'object' && !Array.isArray(raw.postMatchSmoothing)
        ? Foundation.shapeReplayPostMatchSmoothing
          ? Foundation.shapeReplayPostMatchSmoothing(raw.postMatchSmoothing)
          : raw.postMatchSmoothing
        : null;
    return {
      sessionId: cleanString(raw.sessionId ?? raw.meta?.sessionId, 100),
      meta: normalizeReplayMeta(raw.meta),
      payloadCount: pickNumber(raw.payloadCount, raw.meta?.payloadCount),
      summary: shapeReplaySummary(raw.summary),
      frames: Array.isArray(raw.frames) ? raw.frames.slice(0, 5000).map(normalizeReplayFrame) : [],
      events: Array.isArray(raw.events) ? raw.events.slice(0, 10000).map(normalizeReplayEvent) : [],
      rounds,
      postMatchSmoothing,
      snapshot,
      rawSnapshot: snapshotRaw
    };
  }

  return {
    shapePlayerEntry,
    shapeTeamEntry,
    shapeProtocolEnemyTeam,
    shapeLoadout,
    shapeSnapshot,
    shapeReplay,
    shapeReplaySummary
  };
})();

if (typeof globalThis !== 'undefined') globalThis.EconomyShapeSnapshot = EconomyShapeSnapshot;
if (typeof module !== 'undefined' && module.exports) module.exports = EconomyShapeSnapshot;
