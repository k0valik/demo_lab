/* global economyApi, EconomyShape, document, globalThis, module */
'use strict';
// Compact always-on-top Economy companion renderer. Shares EconomyShape with the main Economy page
// and talks only through the restricted economyApi preload. Pin/close actions go through main IPC;
// closing this window never stops the sidecar or the live companion state.
const EconomyPopoutUI = (() => {
  const Shape = typeof EconomyShape !== 'undefined' ? EconomyShape : null;
  const CAVEAT =
    'CS2 exclusive fullscreen on Windows may cover this always-on-top window. Use borderless/windowed fullscreen or a second monitor.';
  let listenersAttached = false;
  let refreshPromise = null;
  const state = {
    status: null,
    snapshot: null,
    shaped: null,
    popoutState: null,
    error: '',
    loading: true,
    busy: ''
  };

  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
      else if (key === 'disabled') node.disabled = !!value;
      else if (key === 'checked') node.checked = !!value;
      else if (key === 'value') node.value = value;
      else node.setAttribute(key, value === true ? '' : String(value));
    }
    for (const child of children.flat(Infinity)) {
      if (child === null || child === undefined || child === false) continue;
      node.append(child && child.nodeType ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  function applyStatus(status) {
    if (!status || typeof status !== 'object') return;
    state.status = status;
    if (state.snapshot) state.shaped = Shape ? Shape.shapeSnapshot(state.snapshot, { warnings: status.warnings }) : null;
  }

  function applySnapshot(snapshot) {
    state.snapshot = snapshot || null;
    state.shaped = Shape && snapshot ? Shape.shapeSnapshot(snapshot, { warnings: state.status?.warnings }) : null;
  }

  function handleUpdate(payload) {
    if (!payload || typeof payload !== 'object') return;
    if (payload.status) applyStatus(payload.status);
    if (Object.prototype.hasOwnProperty.call(payload, 'snapshot')) applySnapshot(payload.snapshot);
    render();
  }

  function attachListeners() {
    if (listenersAttached) return;
    listenersAttached = true;
    try {
      economyApi?.onUpdate?.(handleUpdate);
      economyApi?.onPopoutState?.(next => {
        state.popoutState = next;
        render();
      });
    } catch {}
  }

  function refresh() {
    if (refreshPromise) return refreshPromise;
    state.loading = true;
    state.error = '';
    render();
    refreshPromise = (async () => {
      try {
        if (typeof economyApi?.popoutState === 'function') state.popoutState = await economyApi.popoutState();
        if (typeof economyApi?.status === 'function') applyStatus(await economyApi.status());
        if (typeof economyApi?.start === 'function') {
          const started = await economyApi.start();
          if (started && typeof started === 'object') applyStatus(started);
        }
        if (state.status?.phase === 'running' || state.status?.running) {
          if (typeof economyApi?.getState === 'function') {
            const snapshot = await economyApi.getState({});
            if (snapshot !== undefined) applySnapshot(snapshot);
          }
        }
      } catch (error) {
        state.error = error?.message || String(error);
      } finally {
        state.loading = false;
        refreshPromise = null;
        render();
      }
    })();
    return refreshPromise;
  }

  function togglePin() {
    if (state.busy === 'pin') return;
    state.busy = 'pin';
    const next = !(state.popoutState?.alwaysOnTop !== false);
    Promise.resolve(economyApi?.popout?.({ action: 'setAlwaysOnTop', alwaysOnTop: next }))
      .then(result => {
        if (result && typeof result === 'object') state.popoutState = result;
      })
      .catch(error => {
        state.error = error?.message || String(error);
      })
      .finally(() => {
        state.busy = '';
        render();
      });
  }

  function closePopout() {
    Promise.resolve(economyApi?.popout?.('close')).catch(() => {});
  }

  function badge(info) {
    if (!info) return null;
    return el(
      'span',
      { class: 'pop-badges', title: `${info.sourceLabel || 'Unknown'} · ${info.confidenceLabel || 'Unknown'}` },
      el('span', { class: `pop-badge src-${info.source || 'unknown'}` }, info.sourceLabel || 'Unknown'),
      el('span', { class: `pop-badge conf-${info.confidence || 'unknown'}` }, info.confidenceLabel || 'Unknown')
    );
  }

  function kvRow(label, value, info, unknownText = 'Unknown') {
    const empty = value === null || value === undefined || value === '';
    return el(
      'div',
      { class: 'pop-kv' },
      el('span', { class: 'pop-kv-label' }, label, info ? badge(info) : null),
      el('span', { class: `pop-kv-value${empty ? ' unknown' : ''}` }, empty ? unknownText : String(value))
    );
  }

  function statusPill() {
    const status = state.status;
    const gsi = status?.gsi || {};
    if (!status) return el('span', { class: 'pop-status' }, state.loading ? 'Loading…' : 'Offline');
    if (status.engineMissing) return el('span', { class: 'pop-status bad' }, 'Engine missing');
    if (status.phase === 'error') return el('span', { class: 'pop-status bad' }, 'Error');
    if (status.phase === 'starting') return el('span', { class: 'pop-status warn' }, 'Starting…');
    if (status.phase === 'restarting') return el('span', { class: 'pop-status warn' }, 'Restarting…');
    if (status.phase === 'running') {
      if (gsi.connected === true) return el('span', { class: 'pop-status ok' }, 'Live');
      if (gsi.connected === false) return el('span', { class: 'pop-status warn' }, 'Waiting for CS2');
      return el('span', { class: 'pop-status' }, 'Connected');
    }
    return el('span', { class: 'pop-status' }, 'Offline');
  }

  function renderHeader() {
    const pinned = state.popoutState?.alwaysOnTop !== false;
    return el(
      'header',
      { class: 'pop-head' },
      el('h1', {}, 'Economy'),
      statusPill(),
      el('span', { class: 'spacer' }),
      el(
        'button',
        {
          class: `pop-btn${pinned ? ' pinned' : ''}`,
          type: 'button',
          title: pinned ? 'Always on top: on (click to unpin)' : 'Always on top: off (click to pin)',
          'aria-pressed': String(pinned),
          disabled: state.busy === 'pin',
          onclick: togglePin
        },
        pinned ? 'Pinned' : 'Pin'
      ),
      el('button', { class: 'pop-btn', type: 'button', title: 'Refresh live state', onclick: () => refresh() }, '↻'),
      el('button', { class: 'pop-btn', type: 'button', title: 'Close companion (sidecar keeps running)', onclick: closePopout }, '✕')
    );
  }

  function renderLocalCard() {
    const shaped = state.shaped;
    if (!shaped) {
      return el(
        'section',
        { class: 'pop-card' },
        el('h2', {}, 'Live local state'),
        el('div', { class: 'pop-empty' }, state.loading ? 'Connecting to the sidecar…' : 'No live GSI state yet.')
      );
    }
    const match = shaped.match;
    const local = shaped.local;
    const weapons = local.weapons.length ? local.weapons.map(w => Shape.weaponLabel(w)).join(', ') : '';
    return el(
      'section',
      { class: 'pop-card' },
      el('h2', {}, 'Live local state', local.alive === false ? el('span', { class: 'pop-status bad' }, 'Dead') : local.watching ? el('span', { class: 'pop-status warn' }, 'Watching') : null),
      local.watching === true
        ? el('div', { class: 'pop-warn' }, 'Spectating another player — local state may be stale.')
        : null,
      local.alive === false ? el('div', { class: 'pop-warn' }, 'You are dead — showing last known local state.') : null,
      el(
        'div',
        { class: 'pop-match' },
        el('div', { class: 'pop-match-item' }, el('span', {}, 'Map'), el('b', {}, match.map ? mapDisplay(match.map) : 'Unknown')),
        el(
          'div',
          { class: 'pop-match-item' },
          el('span', {}, 'Score T:CT'),
          el('b', {}, `${match.score.t ?? '?'}:${match.score.ct ?? '?'}`)
        ),
        el('div', { class: 'pop-match-item' }, el('span', {}, 'Side'), el('b', {}, match.side || 'Unknown')),
        el('div', { class: 'pop-match-item' }, el('span', {}, 'Round'), el('b', {}, match.round ?? 'Unknown')),
        el('div', { class: 'pop-match-item' }, el('span', {}, 'Phase'), el('b', {}, match.phase || 'unknown')),
        el(
          'div',
          { class: 'pop-match-item' },
          el('span', {}, 'Loss streak'),
          el('b', {}, match.sideLossStreak ?? match.lossStreak?.sideValue ?? 'Unknown')
        )
      ),
      el(
        'div',
        { class: 'pop-kv' },
        kvRow('Money', local.money !== null ? Shape.formatMoney(local.money) : '', local.fields.money),
        kvRow('Equipment', local.equipmentValue !== null ? Shape.formatMoney(local.equipmentValue) : '', local.fields.equipmentValue),
        kvRow('Buy tag', local.buyTag || '', local.fields.buyTag, 'Unknown'),
        kvRow('Weapons', weapons, local.fields.weapons, 'Unknown'),
        kvRow('Health', local.health !== null ? String(local.health) : '', local.fields.health),
        kvRow('Armor', local.armor !== null ? String(local.armor) : '', local.fields.armor),
        kvRow('Helmet', local.helmet === null ? '' : local.helmet ? 'Yes' : 'No', local.fields.helmet),
        kvRow('Kit', local.kit === null ? '' : local.kit ? 'Yes' : 'No', local.fields.kit),
        kvRow('Alive', local.alive === null ? '' : local.alive ? 'Yes' : 'No', local.fields.alive),
        local.roundKills !== null && local.roundKills !== undefined ? kvRow('Round kills', String(local.roundKills), null) : null,
        local.loadout?.actual ? kvRow('Actual loadout', local.loadout.actual.tag || '', local.loadout.actual.tagInfo) : null,
        local.loadout?.affordability
          ? kvRow(
              'Affordability',
              local.loadout.affordability.remainingFullCost !== null
                ? `${local.loadout.affordability.tag || ''} · full ${Shape.formatMoney(local.loadout.affordability.remainingFullCost)}`
                : local.loadout.affordability.tag || '',
              local.loadout.affordability.tagInfo
            )
          : null
      ),
      local.notes ? el('div', { class: 'pop-note' }, `Notes: ${local.notes}`) : null
    );
  }

  function renderTeamsCard() {
    const shaped = state.shaped;
    if (!shaped) return null;
    const teams = [...(shaped.teams || [])].sort((a, b) => Number(!!b.isEnemy) - Number(!!a.isEnemy));
    return el(
      'section',
      { class: 'pop-card' },
      el('h2', {}, 'Teams'),
      ...teams.map(team =>
        el(
          'div',
          { class: 'pop-team' },
          el(
            'div',
            { class: 'pop-team-head' },
            el('b', {}, team.label),
            el('span', { class: `pop-team-side ${team.side}` }, team.side || '?'),
            el('span', { class: 'pop-note' }, `Score ${team.score ?? '—'}`),
            badge(team.knownEconomy ? team.fields.money : { source: 'unknown', confidence: 'unknown', sourceLabel: 'Unknown', confidenceLabel: 'Unknown' })
          ),
          team.knownEconomy
            ? el(
                'div',
                { class: 'pop-kv' },
                kvRow('Money', team.money !== null ? Shape.formatMoney(team.money) : '', team.fields.money),
                kvRow('Equip', team.equipmentValue !== null ? Shape.formatMoney(team.equipmentValue) : '', team.fields.equipmentValue),
                kvRow('Buy tag', team.buyTag || '', team.fields.buyTag)
              )
            : el('div', { class: 'pop-note' }, 'Economy unknown from live GSI — add manual estimates in the main Economy tab.'),
          team.actualBuyTag || team.affordabilityBuyTag
            ? el(
                'div',
                { class: 'pop-kv' },
                team.actualBuyTag ? kvRow('Actual', team.actualBuyTag, team.fields?.actualBuyTag) : null,
                team.affordabilityBuyTag ? kvRow('Afford', team.affordabilityBuyTag, team.fields?.affordabilityBuyTag) : null
              )
            : null,
          team.priors
            ? el(
                'div',
                { class: 'pop-kv' },
                kvRow('Prior buy', team.priors.buyTag || '', team.priors.buyTagInfo),
                kvRow(
                  'Prior money',
                  team.priors.averageMoney !== null ? Shape.formatMoney(team.priors.averageMoney) : '',
                  team.priors.moneyInfo
                ),
                el('span', { class: 'pop-feed' }, `Inferred/manual feeds calculations${team.priors.modelVersion ? ` · ${team.priors.modelVersion}` : ''}`)
              )
            : null,
          team.notes ? el('div', { class: 'pop-note' }, `Notes: ${team.notes}`) : null
        )
      )
    );
  }

  function renderProjectionCard() {
    const shaped = state.shaped;
    if (!shaped) return null;
    const projection = shaped.projection;
    const suggestions = shaped.suggestions || [];
    const enemyEstimates = shaped.enemyEstimates || [];
    if (!projection && !suggestions.length && !enemyEstimates.length) return null;
    const next = projection?.nextRound;
    const local = projection?.local;
    const summary = projection?.summary;
    const children = [el('h2', {}, 'Economy & estimates')];
    if (summary)
      children.push(
        el(
          'div',
          { class: 'pop-kv' },
          kvRow('Rounds W/L', `${summary.wins ?? '—'}/${summary.losses ?? '—'}`, summary.fields?.wins),
          kvRow(
            'Est. income',
            summary.totalEstimatedIncome !== null ? Shape.formatMoney(summary.totalEstimatedIncome) : '',
            summary.fields?.totalEstimatedIncome
          )
        )
      );
    if (local)
      children.push(
        el(
          'div',
          { class: 'pop-kv' },
          kvRow('Purchasing power', local.purchasingPower !== null ? Shape.formatMoney(local.purchasingPower) : '', local.fields?.purchasingPower || local.info),
          kvRow('If win', local.nextRoundMoneyIfWin !== null ? Shape.formatMoney(local.nextRoundMoneyIfWin) : '', local.fields?.nextRoundMoneyIfWin || local.info),
          kvRow('If loss', local.nextRoundMoneyIfLoss !== null ? Shape.formatMoney(local.nextRoundMoneyIfLoss) : '', local.fields?.nextRoundMoneyIfLoss || local.info),
          kvRow('Buy guidance', local.buyGuidance || '', { ...local.info, source: local.info?.source || 'rules' })
        )
      );
    else if (next)
      children.push(
        el(
          'div',
          { class: 'pop-kv' },
          kvRow('Next win', next.winIncome !== null ? Shape.formatMoney(next.winIncome) : '', { source: 'rules', confidence: 'medium', sourceLabel: 'Rules', confidenceLabel: 'Medium' }),
          kvRow('Next loss', next.lossIncome !== null ? Shape.formatMoney(next.lossIncome) : '', { source: 'rules', confidence: 'medium', sourceLabel: 'Rules', confidenceLabel: 'Medium' })
        )
      );
    for (const item of suggestions.slice(0, 3)) {
      children.push(
        el(
          'div',
          { class: 'pop-team' },
          el(
            'div',
            { class: 'pop-team-head' },
            el('b', {}, item.title),
            item.recommendation ? el('span', { class: 'pop-rec' }, String(item.recommendation).replace(/_/g, ' ')) : null,
            badge(item.recommendationInfo || item.info)
          ),
          el('div', { class: 'pop-note' }, item.text || '')
        )
      );
    }
    const estimate = enemyEstimates[0];
    if (estimate) {
      const empty = estimate.money === null && estimate.equipmentValue === null && !estimate.buyTag && !estimate.priors;
      children.push(
        el(
          'div',
          { class: 'pop-team' },
          el(
            'div',
            { class: 'pop-team-head' },
            el('b', {}, estimate.label),
            badge(estimate.info),
            estimate.feedsCalculations
              ? el('span', { class: 'pop-feed' }, 'Inferred/manual feeds calculations')
              : null
          ),
          empty
            ? el('div', { class: 'pop-note' }, 'Enemy economy unknown.')
            : el(
                'div',
                { class: 'pop-kv' },
                estimate.priors
                  ? kvRow(
                      'Prior buy',
                      estimate.priors.buyTag || '',
                      estimate.priors.buyTagInfo
                    )
                  : null,
                estimate.priors
                  ? kvRow(
                      'Prior money',
                      estimate.priors.averageMoney !== null ? Shape.formatMoney(estimate.priors.averageMoney) : '',
                      estimate.priors.moneyInfo
                    )
                  : null,
                estimate.money !== null || !estimate.priors
                  ? kvRow('Enemy money', estimate.money !== null ? Shape.formatMoney(estimate.money) : '', estimate.info)
                  : null,
                estimate.buyTag || !estimate.priors
                  ? kvRow('Enemy buy', estimate.buyTag || '', estimate.info)
                  : null
              )
        )
      );
    }
    return el('section', { class: 'pop-card' }, ...children.filter(Boolean));
  }

  function renderWarningsCard() {
    const shaped = state.shaped;
    const warnings = Shape
      ? Shape.normalizeWarningList(state.status?.warnings, shaped?.warnings)
      : [];
    const unknowns = shaped?.unknowns || [];
    const conflicts = shaped?.conflicts || [];
    const engineInfo = state.status?.engine || {};
    const calibration = engineInfo.calibration?.version || shaped?.calibrationVersion || '';
    const retention = engineInfo.retention || null;
    if (!warnings.length && !unknowns.length && !conflicts.length && !calibration) return null;
    return el(
      'section',
      { class: 'pop-card' },
      el('h2', {}, 'Unknowns & warnings'),
      calibration
        ? el(
            'div',
            { class: 'pop-note' },
            `Ruleset ${shaped?.rulesetVersion || state.status?.hello?.rulesetVersion || '—'} · ${calibration} · retention ${retention?.maxSessions === null || retention?.maxSessions === undefined ? 'all' : retention.maxSessions}`
          )
        : null,
      ...conflicts.map(line => el('div', { class: 'pop-warn' }, `Conflict: ${line}`)),
      warnings.length
        ? el('ul', { class: 'pop-list' }, ...warnings.map(w => el('li', {}, w.message)))
        : null,
      unknowns.length ? el('ul', { class: 'pop-list' }, ...unknowns.slice(0, 5).map(u => el('li', {}, u))) : null
    );
  }

  function renderBody() {
    const status = state.status;
    const children = [];
    if (state.error) children.push(el('div', { class: 'pop-err' }, state.error));
    if (status?.engineMissing) {
      children.push(
        el('div', { class: 'pop-err' }, 'Gegenschlag engine not found. ', status.error || ''),
        el('button', { class: 'pop-btn', type: 'button', onclick: () => refresh() }, 'Retry')
      );
    } else if (status?.phase === 'error') {
      children.push(
        el('div', { class: 'pop-err' }, status.error || 'Sidecar error.'),
        el('button', { class: 'pop-btn', type: 'button', onclick: () => refresh() }, 'Retry')
      );
    } else if (status?.phase === 'restarting') {
      children.push(el('div', { class: 'pop-warn' }, `Sidecar restarting${status.restart?.attempt ? ` (attempt ${status.restart.attempt})` : ''}…`));
    } else if (status?.phase === 'running' && status.gsi?.connected === false) {
      children.push(
        el(
          'div',
          { class: 'pop-warn' },
          status.gsi?.cfgInstalled
            ? 'Waiting for CS2 GSI payloads. If you just changed the config, restart CS2.'
            : 'GSI config is not installed yet. Install it from the main Economy tab, then restart CS2.'
        )
      );
    }
    children.push(renderLocalCard(), renderTeamsCard(), renderProjectionCard(), renderWarningsCard());
    return el('div', { class: 'pop-scroll' }, ...children.filter(Boolean));
  }

  function render() {
    const root = typeof document !== 'undefined' ? document.getElementById?.('popout-root') : null;
    if (!root) return;
    root.replaceChildren(
      renderHeader(),
      renderBody(),
      el('footer', { class: 'pop-foot' }, CAVEAT)
    );
  }

  function mapDisplay(map) {
    return String(map || 'Unknown')
      .replace(/^(de|cs|ar)_/, '')
      .replace(/^\w/, c => c.toUpperCase());
  }

  function init() {
    attachListeners();
    render();
    refresh();
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
    else init();
  }

  return { init, refresh, handleUpdate, applyStatus, applySnapshot, togglePin, closePopout, render, state, CAVEAT };
})();

if (typeof globalThis !== 'undefined') globalThis.EconomyPopoutUI = EconomyPopoutUI;
if (typeof module !== 'undefined' && module.exports) module.exports = EconomyPopoutUI;
