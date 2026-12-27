/* global h, icon, spinner, EconomyShape, trKey */
'use strict';
// Economy live page detailed sections: projections/ledger summary, per-round/player round history,
// session replay frames/events, buy/force/drop suggestions, enemy estimates/priors and unknowns.
const EconomyLiveDetail = (() => {
  const Shape = typeof EconomyShape !== 'undefined' ? EconomyShape : null;
  const L = (key, vars) => (typeof trKey === 'function' ? trKey(key, vars) : key);

  function create(ctx) {
    const { badges, kvRow, displayMap, openReplay, closeReplay, useForSmooth } = ctx;

    function lineBadges(info) {
      if (!info) return null;
      if (info.source === 'unknown' && info.confidence === 'unknown' && !info.assumptions?.length && !info.notes) return null;
      return badges(info);
    }

  function projectionsCard(st) {
    const shaped = st.shaped;
    const projection = shaped?.projection || null;
    const ledger = shaped?.ledger || [];
    if (!projection && !ledger.length) {
      return h(
        'section',
        { class: 'card econ-card econ-projection-card' },
        h('div', { class: 'econ-card-head' }, h('h3', {}, 'Economy projection & ledger')),
        h(
          'div',
          { class: 'econ-empty' },
          st.loading
            ? h('span', {}, spinner(16), ' Loading projection…')
            : `Waiting for the sidecar projection${shaped?.rulesetVersion ? ` (ruleset ${shaped.rulesetVersion})` : ''}. Basic CS2 rules constants (start $800, loss ladder $1,400–$3,400, win $3,250 / bomb $3,500, cap $16,000) are validated but the live projection appears after a snapshot is available.`
        )
      );
    }
    const next = projection?.nextRound;
    const localProj = projection?.local;
    const branchView = (branch, label) =>
      branch
        ? h(
            'div',
            { class: 'econ-projection-branch' },
            h(
              'div',
              { class: 'econ-projection-branch-head' },
              h('b', {}, label),
              h(
                'span',
                {},
                branch.totalMoney !== null ? `Total ${Shape.formatMoney(branch.totalMoney)}` : 'Total Unknown'
              ),
              badges(branch.totalInfo || branch.info)
            ),
            ...branch.lines.map(line =>
              h(
                'div',
                { class: 'econ-ledger-line' },
                h('span', {}, line.label),
                h(
                  'b',
                  {},
                  line.amount !== null ? Shape.formatMoney(line.amount) : line.text || 'Unknown'
                ),
                lineBadges(line.info),
                ...(line.assumptions || []).map(assumption =>
                  h('span', { class: 'hint econ-inline-assumption' }, `Assumption: ${assumption}`)
                )
              )
            ),
            ...(branch.unknowns || []).map(item =>
              h('div', { class: 'econ-unknown-note' }, `Unknown: ${item}`)
            ),
            ...branch.assumptions.map(assumption =>
              h('div', { class: 'econ-assumption' }, `Assumption: ${assumption}`)
            )
          )
        : null;
    return h(
      'section',
      { class: 'card econ-card econ-projection-card' },
      h(
        'div',
        { class: 'econ-card-head' },
        h('h3', {}, 'Economy projection & ledger'),
        projection?.rulesetVersion ? h('span', { class: 'econ-head-meta' }, `Ruleset ${projection.rulesetVersion}`) : null
      ),
      next
        ? h(
            'div',
            { class: 'econ-kv-grid' },
            kvRow('Next round', next.round ?? '', null),
            kvRow('Side', next.side || '', null),
            kvRow('Loss streak', next.lossStreak ?? '', null),
            kvRow('Half start', next.isHalfStart === true ? 'Yes' : next.isHalfStart === false ? 'No' : '', null),
            kvRow('Start money', next.startMoney !== null && next.startMoney !== undefined ? Shape.formatMoney(next.startMoney) : '', next.startInfo),
            next.ifWin || next.ifLoss ? null : kvRow('Win income', next.winIncome !== null && next.winIncome !== undefined ? Shape.formatMoney(next.winIncome) : '', { source: 'rules', confidence: 'medium', sourceLabel: 'Rules', confidenceLabel: 'Medium' }),
            next.ifWin || next.ifLoss ? null : kvRow(
              'Bomb win income',
              next.bombWinIncome !== null && next.bombWinIncome !== undefined ? Shape.formatMoney(next.bombWinIncome) : '',
              { source: 'rules', confidence: 'medium', sourceLabel: 'Rules', confidenceLabel: 'Medium' }
            ),
            next.ifWin || next.ifLoss ? null : kvRow(
              'Loss income',
              next.lossIncome !== null && next.lossIncome !== undefined ? Shape.formatMoney(next.lossIncome) : '',
              { source: 'rules', confidence: 'medium', sourceLabel: 'Rules', confidenceLabel: 'Medium' }
            ),
            kvRow('Money cap', next.cap !== null && next.cap !== undefined ? Shape.formatMoney(next.cap) : '', null)
          )
        : null,
      next?.lossIncomeNote ? h('div', { class: 'hint' }, next.lossIncomeNote) : null,
      next?.ifWin || next?.ifLoss
        ? h(
            'div',
            { class: 'econ-projection-branches' },
            branchView(next.ifWin, 'If round won'),
            branchView(next.ifLoss, 'If round lost'),
            next.expected?.value !== null && next.expected?.value !== undefined
              ? h('div', { class: 'econ-projection-branch-head' }, h('b', {}, 'Expected'), h('span', {}, String(next.expected.value)), badges(next.expected.info))
              : null,
            ...(next.assumptions || []).map(assumption =>
              h('div', { class: 'econ-assumption' }, `Assumption: ${assumption}`)
            )
          )
        : null,
      localProj &&
      (localProj.purchasingPower !== null ||
        localProj.savedEquipmentValue !== null ||
        localProj.nextRoundMoneyIfWin !== null ||
        localProj.nextRoundMoneyIfLoss !== null ||
        localProj.buyGuidance)
        ? h(
            'div',
            { class: 'econ-projection-local' },
            h('h4', {}, 'Local next-round purchasing power'),
            h(
              'div',
              { class: 'econ-kv-grid' },
              kvRow(
                'Purchasing power',
                localProj.purchasingPower !== null ? Shape.formatMoney(localProj.purchasingPower) : '',
                localProj.fields?.purchasingPower || localProj.info
              ),
              kvRow(
                'Saved equipment',
                localProj.savedEquipmentValue !== null ? Shape.formatMoney(localProj.savedEquipmentValue) : '',
                localProj.fields?.savedEquipmentValue || localProj.info
              ),
              kvRow(
                'If win',
                localProj.nextRoundMoneyIfWin !== null ? Shape.formatMoney(localProj.nextRoundMoneyIfWin) : '',
                localProj.fields?.nextRoundMoneyIfWin || localProj.info
              ),
              kvRow(
                'If loss',
                localProj.nextRoundMoneyIfLoss !== null ? Shape.formatMoney(localProj.nextRoundMoneyIfLoss) : '',
                localProj.fields?.nextRoundMoneyIfLoss || localProj.info
              ),
              localProj.buyGuidance
                ? kvRow('Buy guidance', localProj.buyGuidance, { ...localProj.info, source: localProj.info?.source || 'rules' })
                : null
            ),
            localProj.assumptions.length
              ? h(
                  'div',
                  { class: 'hint' },
                  ...localProj.assumptions.map(item => h('div', { class: 'econ-assumption' }, `Assumption: ${item}`))
                )
              : null
          )
        : null,
      ledger.length
        ? h(
            'div',
            { class: 'econ-ledger' },
            h('h4', {}, 'Round ledger / income lines'),
            ...ledger.map(round =>
              h(
                'div',
                { class: 'econ-ledger-round' },
                h('div', { class: 'econ-ledger-round-head' }, round.round !== null ? `Round ${round.round}` : 'Current round'),
                ...round.lines.map(line =>
                  h(
                    'div',
                    { class: 'econ-ledger-line' },
                    h('span', {}, line.label),
                    h(
                      'b',
                      {},
                      line.amount !== null ? Shape.formatMoney(line.amount) : line.text || 'Unknown'
                    ),
                    lineBadges(line.info),
                    line.notes ? h('span', { class: 'hint' }, line.notes) : null
                  )
                )
              )
            )
          )
        : null
    );
  }

  function suggestionsCard(st) {
    const list = st.shaped?.suggestions || [];
    const inputValue = input => {
      if (input === null || input === undefined || input === '') return '—';
      if (typeof input === 'boolean') return input ? 'Yes' : 'No';
      if (input && typeof input === 'object') return JSON.stringify(input);
      return String(input);
    };
    return h(
      'section',
      { class: 'card econ-card econ-suggestions-card' },
      h('div', { class: 'econ-card-head' }, h('h3', {}, 'Buy / drop suggestions')),
      list.length
        ? h(
            'div',
            { class: 'econ-suggestion-list' },
            ...list.map(item =>
              h(
                'div',
                { class: 'econ-suggestion' },
                h(
                  'div',
                  { class: 'econ-suggestion-head' },
                  h('b', {}, item.title),
                  h('span', { class: 'econ-kind' }, item.kind),
                  item.target ? h('span', { class: 'econ-kind' }, item.target) : null,
                  item.side ? h('span', { class: 'econ-round-tag' }, item.side) : null,
                  item.recommendation
                    ? h('span', { class: 'econ-recommendation' }, String(item.recommendation).replace(/_/g, ' '))
                    : null,
                  badges(item.recommendationInfo || item.info),
                  item.feedsInto && item.feedsInto.length
                    ? h('span', { class: 'econ-feed-badge', title: `Feeds: ${item.feedsInto.join(', ')}` }, `Feeds ${item.feedsInto.join('/')}`)
                    : null
                ),
                item.text ? h('div', {}, item.text) : null,
                item.donor || item.recipient
                  ? h(
                      'div',
                      { class: 'econ-suggestion-parties' },
                      item.donor
                        ? h(
                            'span',
                            {},
                            `Donor: ${item.donor.label}${item.donor.money !== null ? ` (${Shape.formatMoney(item.donor.money)})` : ''}${item.donor.buyTag ? ` · ${item.donor.buyTag}` : ''}`
                          )
                        : null,
                      item.recipient
                        ? h(
                            'span',
                            {},
                            `Recipient: ${item.recipient.label}${item.recipient.money !== null ? ` (${Shape.formatMoney(item.recipient.money)})` : ''}${item.recipient.buyTag ? ` · ${item.recipient.buyTag}` : ''}`
                          )
                        : null
                    )
                  : null,
                item.safetyBuffer !== null && item.safetyBuffer !== undefined
                  ? h(
                      'div',
                      { class: 'econ-kv-grid econ-suggestion-meta' },
                      kvRow('Safety buffer', Shape.formatMoney(item.safetyBuffer), item.safetyBufferInfo),
                      item.weaponPriority?.length
                        ? kvRow('Weapon priority', item.weaponPriority.join(' > '), null)
                        : null
                    )
                  : null,
                item.context?.length
                  ? h(
                      'div',
                      { class: 'econ-context-row' },
                      ...item.context.map(entry => h('span', { class: 'econ-context-chip' }, entry))
                    )
                  : null,
                item.inputList?.length
                  ? h(
                      'div',
                      { class: 'econ-inputs' },
                      h('div', { class: 'hint' }, 'Inputs used'),
                      ...item.inputList.map(input =>
                        h(
                          'div',
                          { class: 'econ-input-row' },
                          h('span', {}, input.key.replace(/_/g, ' ')),
                          h('b', {}, inputValue(input.value)),
                          badges(input.info)
                        )
                      )
                    )
                  : null,
                item.assumptions.length
                  ? h(
                      'div',
                      { class: 'hint' },
                      ...item.assumptions.map(assumption => h('div', { class: 'econ-assumption' }, `Assumption: ${assumption}`))
                    )
                  : null
              )
            )
          )
        : h(
            'div',
            { class: 'econ-empty' },
            'No suggestions yet — the sidecar will propose buy/drop guidance once local live state is available. Estimates are heuristic until calibrated and stay manually overridable.'
          )
    );
  }

  function priorsView(priors) {
    if (!priors) return null;
    const probs = (priors.buyProbabilities || [])
      .filter(item => item.value !== null && item.value !== undefined)
      .map(item => `${item.label || item.key} ${Math.round(Number(item.value) * 100)}%`)
      .join(' · ');
    return h(
      'div',
      { class: 'econ-priors' },
      h(
        'div',
        { class: 'econ-suggestion-head' },
        h('b', {}, 'Calibrated prior (inferred)'),
        badges(priors.info),
        h(
          'span',
          { class: 'econ-feed-badge' },
          `Inferred/manual feeds calculations${priors.modelVersion ? ` · ${priors.modelVersion}` : ''}`
        )
      ),
      h(
        'div',
        { class: 'econ-kv-grid' },
        kvRow('Prior buy tag', priors.buyTag || '', priors.buyTagInfo),
        kvRow(
          'Prior money',
          priors.averageMoney !== null ? Shape.formatMoney(priors.averageMoney) : '',
          priors.moneyInfo
        ),
        kvRow(
          'Money range',
          priors.moneyRange && (priors.moneyRange.min !== null || priors.moneyRange.max !== null)
            ? `${priors.moneyRange.min !== null ? Shape.formatMoney(priors.moneyRange.min) : '?'} – ${priors.moneyRange.max !== null ? Shape.formatMoney(priors.moneyRange.max) : '?'}`
            : '',
          priors.moneyRange?.info
        ),
        kvRow(
          'Prior equipment',
          priors.equipmentValue !== null ? Shape.formatMoney(priors.equipmentValue) : '',
          priors.equipmentInfo
        ),
        kvRow(
          'Equipment range',
          priors.equipmentRange && (priors.equipmentRange.min !== null || priors.equipmentRange.max !== null)
            ? `${priors.equipmentRange.min !== null ? Shape.formatMoney(priors.equipmentRange.min) : '?'} – ${priors.equipmentRange.max !== null ? Shape.formatMoney(priors.equipmentRange.max) : '?'}`
            : '',
          priors.equipmentRange?.info
        ),
        probs ? kvRow('Buy probabilities', probs, null) : null
      ),
      priors.context?.length
        ? h(
            'div',
            { class: 'econ-context-row' },
            ...priors.context.map(entry => h('span', { class: 'econ-context-chip' }, entry))
          )
        : null,
      priors.assumptions?.length
        ? h(
            'div',
            { class: 'hint' },
            ...priors.assumptions.map(item => h('div', { class: 'econ-assumption' }, `Assumption: ${item}`))
          )
        : null
    );
  }

  function enemyEstimatesCard(st) {
    const list = st.shaped?.enemyEstimates || [];
    const enemy = st.shaped?.enemy;
    const enemyPriors = enemy?.priors || null;
    return h(
      'section',
      { class: 'card econ-card econ-enemy-card' },
      h('div', { class: 'econ-card-head' }, h('h3', {}, 'Enemy estimates')),
      list.length
        ? h(
            'div',
            { class: 'econ-estimate-list' },
            ...list.map(item => {
              const empty = item.money === null && item.equipmentValue === null && !item.buyTag && !item.range && !item.priors;
              return h(
                'div',
                { class: 'econ-estimate' },
                h(
                  'div',
                  { class: 'econ-suggestion-head' },
                  h('b', {}, item.label),
                  badges(item.info),
                  item.feedsCalculations
                    ? h('span', { class: 'econ-feed-badge' }, 'Inferred/manual feeds calculations')
                    : null,
                  item.feedsInto?.length
                    ? h('span', { class: 'econ-feed-badge' }, `Feeds ${item.feedsInto.join('/')}`)
                    : null
                ),
                empty
                  ? h('div', { class: 'econ-unknown-note' }, 'Unknown — no enemy economy data from live GSI. Use the manual enemy estimate above.')
                  : h(
                      'div',
                      { class: 'econ-kv-grid' },
                      kvRow(
                        'Money',
                        item.money !== null
                          ? Shape.formatMoney(item.money)
                          : item.range
                            ? `${item.range.min !== null ? Shape.formatMoney(item.range.min) : '?'} – ${item.range.max !== null ? Shape.formatMoney(item.range.max) : '?'}`
                            : '',
                        item.fields?.money || item.info
                      ),
                      kvRow(
                        'Equipment',
                        item.equipmentValue !== null ? Shape.formatMoney(item.equipmentValue) : '',
                        item.fields?.equipmentValue || item.info
                      ),
                      kvRow('Buy tag', item.buyTag || '', item.fields?.buyTag || item.info)
                    ),
                priorsView(item.priors || enemyPriors),
                item.assumptions.length
                  ? h(
                      'div',
                      { class: 'hint' },
                      ...item.assumptions.map(assumption => h('div', { class: 'econ-assumption' }, `Assumption: ${assumption}`))
                    )
                  : null
              );
            })
          )
        : enemyPriors
          ? h(
              'div',
              { class: 'econ-estimate-list' },
              h(
                'div',
                { class: 'econ-estimate' },
                h('div', { class: 'econ-suggestion-head' }, h('b', {}, 'Enemy team'), badges(enemyPriors.info)),
                priorsView(enemyPriors)
              )
            )
          : h(
              'div',
              { class: 'econ-empty' },
              enemy && enemy.knownEconomy
                ? 'Enemy estimate is available from the team card above.'
                : 'Enemy economy is unknown — no live player GSI data exists for enemies. Add a manual enemy estimate above; it is shown as Manual/Medium confidence and never mixed silently into GSI facts.'
            )
    );
  }

  function unknownsCard(st) {
    const shaped = st.shaped;
    const statusWarnings = Array.isArray(st.status?.warnings) ? st.status.warnings : [];
    const snapshotWarnings = shaped?.warnings || [];
    const warnings = Shape ? Shape.normalizeWarningList(statusWarnings, snapshotWarnings) : [];
    const unknowns = shaped?.unknowns || [];
    const engineInfo = st.status?.engine || {};
    const retention = engineInfo.retention || null;
    const calibration = engineInfo.calibration || null;
    return h(
      'section',
      { class: 'card econ-card econ-unknowns-card' },
      h('div', { class: 'econ-card-head' }, h('h3', {}, 'Unknowns, warnings & assumptions')),
      h('h4', {}, 'Explicit unknowns'),
      unknowns.length
        ? h('ul', { class: 'econ-list' }, ...unknowns.map(item => h('li', {}, item)))
        : h('div', { class: 'hint' }, 'No explicit unknowns reported by the snapshot.'),
      h('h4', {}, 'Warnings'),
      warnings.length
        ? h('ul', { class: 'econ-list' }, ...warnings.map(item => h('li', {}, item.message)))
        : h('div', { class: 'hint' }, 'No warnings.'),
      h('h4', {}, 'Model, calibration & retention'),
      h(
        'div',
        { class: 'hint' },
        `Ruleset ${shaped?.rulesetVersion || st.status?.hello?.rulesetVersion || '—'} · Calibration ${calibration?.version || shaped?.calibrationVersion || '—'} (${calibration?.source || shaped?.calibrationSource || '—'}) · Retention ${retention?.maxSessions === null || retention?.maxSessions === undefined ? 'keep all local sessions' : `max ${retention.maxSessions} sessions (oldest ended pruned)`}.`
      ),
      h('h4', {}, 'Provenance rules'),
      h(
        'div',
        { class: 'hint' },
        'GSI direct facts > manual > vision > inferred/rules. Missing or estimated values always carry a source and confidence badge; manual overrides are persisted by the sidecar and never written to browser storage.'
      )
    );
  }

  function sessionsCard(st) {
    const shaped = st.shaped;
    if (!st.sessions.length) {
      return h(
        'section',
        { class: 'card econ-card econ-sessions-card' },
        h('div', { class: 'econ-card-head' }, h('h3', {}, 'Recent sessions')),
        h('div', { class: 'econ-empty' }, st.sessionsLoading ? 'Loading sessions…' : st.sessionsLoaded ? 'No persisted sessions yet.' : 'Session list not loaded yet.')
      );
    }
    return h(
      'section',
      { class: 'card econ-card econ-sessions-card' },
      h('div', { class: 'econ-card-head' }, h('h3', {}, 'Recent sessions')),
      h(
        'div',
        { class: 'econ-session-list' },
        ...st.sessions.slice(0, 8).map(session => {
          const active =
            session.active === true ||
            (shaped?.sessionId && session.sessionId === shaped.sessionId) ||
            (st.status?.sessionId && session.sessionId === st.status.sessionId);
          const selected = st.replaySessionId && st.replaySessionId === session.sessionId;
          return h(
            'div',
            { class: `econ-session-row${active ? ' is-active' : ''}${selected ? ' is-selected' : ''}` },
            h('b', {}, session.sessionId || 'session'),
            h('span', {}, session.mapName || session.map ? displayMap(session.mapName || session.map) : 'Unknown map'),
            h('span', {}, session.mode || ''),
            h('span', {}, `Rounds ${session.roundsSeen ?? '—'}`),
            h('span', {}, `Payloads ${session.payloadCount ?? '—'}`),
            h(
              'span',
              {},
              session.lastPayloadAtMs
                ? Shape
                  ? Shape.formatAge(session.lastPayloadAtMs)
                  : '—'
                : session.updatedAtMs
                  ? Shape
                    ? Shape.formatAge(session.updatedAtMs)
                    : '—'
                  : '—'
            ),
            session.endedAtMs ? h('span', { class: 'econ-session-meta' }, 'ended') : null,
            active ? h('span', { class: 'pill ok' }, 'Active') : null,
            h(
              'button',
              {
                class: 'btn sm',
                type: 'button',
                disabled: !session.sessionId || st.replayLoading,
                onclick: () => openReplay(session.sessionId)
              },
              st.replayLoading && selected ? spinner(12) : null,
              'Replay'
            )
          );
        })
      )
    );
  }

    function roundHistoryCard(st) {
      const shaped = st.shaped;
      const rounds = shaped?.roundHistory?.length ? shaped.roundHistory : shaped?.ledger || [];
      const summary = shaped?.projection?.summary || null;
      const visible = rounds.slice(-12).reverse();
      return h(
        'section',
        { class: 'card econ-card econ-history-card' },
        h(
          'div',
          { class: 'econ-card-head' },
          h('h3', {}, 'Round history & player ledger'),
          summary
            ? h(
                'span',
                { class: 'econ-head-meta' },
                `${summary.roundsRecorded ?? 0} rounds · ${summary.wins ?? 0}W/${summary.losses ?? 0}L`
              )
            : null
        ),
        summary
          ? h(
              'div',
              { class: 'econ-kv-grid econ-summary-grid' },
              kvRow('Rounds recorded', summary.roundsRecorded !== null ? String(summary.roundsRecorded) : '', summary.fields?.roundsRecorded),
              kvRow('Wins', summary.wins !== null ? String(summary.wins) : '', summary.fields?.wins),
              kvRow('Losses', summary.losses !== null ? String(summary.losses) : '', summary.fields?.losses),
              kvRow(
                'Estimated income',
                summary.totalEstimatedIncome !== null ? Shape.formatMoney(summary.totalEstimatedIncome) : '',
                summary.fields?.totalEstimatedIncome
              ),
              kvRow(
                'Observed money delta',
                summary.totalObservedMoneyDelta !== null ? Shape.formatMoney(summary.totalObservedMoneyDelta) : '',
                summary.fields?.totalObservedMoneyDelta
              )
            )
          : null,
        visible.length
          ? h(
              'div',
              { class: 'econ-round-list' },
              ...visible.map(round =>
                h(
                  'div',
                  { class: 'econ-round-card' },
                  h(
                    'div',
                    { class: 'econ-round-head' },
                    h('b', {}, round.round !== null && round.round !== undefined ? `Round ${round.round}` : 'Current round'),
                    round.winner ? h('span', { class: 'econ-round-tag' }, `Winner ${round.winner}`) : null,
                    round.localOutcome ? h('span', { class: 'econ-round-tag' }, `Local ${round.localOutcome}`) : null,
                    round.reason ? h('span', { class: 'econ-round-tag' }, `${String(round.reason).replace(/_/g, ' ')}`) : null,
                    round.bombState ? h('span', { class: 'econ-round-tag' }, `Bomb ${round.bombState}`) : null,
                    badges(round.info)
                  ),
                  h(
                    'div',
                    { class: 'econ-kv-grid econ-round-metrics' },
                    round.estimatedIncome !== null && round.estimatedIncome !== undefined
                      ? kvRow('Estimated income', Shape.formatMoney(round.estimatedIncome), round.fields?.estimatedIncome)
                      : null,
                    round.observedMoneyDelta !== null && round.observedMoneyDelta !== undefined
                      ? kvRow('Observed delta', Shape.formatMoney(round.observedMoneyDelta), round.fields?.observedMoneyDelta)
                      : null,
                    round.planted !== null && round.planted !== undefined
                      ? kvRow('Planted', round.planted ? 'Yes' : 'No', round.fields?.planted)
                      : null,
                    round.defused !== null && round.defused !== undefined
                      ? kvRow('Defused', round.defused ? 'Yes' : 'No', round.fields?.defused)
                      : null,
                    round.reconciliation?.difference !== null && round.reconciliation?.difference !== undefined
                      ? kvRow('Reconciliation diff', Shape.formatMoney(round.reconciliation.difference), round.reconciliation.fields?.difference)
                      : null
                  ),
                  round.reconciliation?.note
                    ? h('div', { class: 'hint econ-reconcile-note' }, round.reconciliation.note)
                    : null,
                  ...(round.players || []).map(player =>
                    h(
                      'div',
                      { class: 'econ-ledger-player' },
                      h(
                        'div',
                        { class: 'econ-ledger-player-head' },
                        h('b', {}, player.label),
                        player.side ? h('span', { class: 'econ-round-tag' }, player.side) : null,
                        player.won !== null && player.won !== undefined
                          ? h('span', { class: 'econ-round-tag' }, player.won ? 'Won' : 'Lost')
                          : null,
                        player.roundKills !== null && player.roundKills !== undefined
                          ? h('span', { class: 'econ-round-tag' }, `${player.roundKills} kills`)
                          : null,
                        badges(player.info)
                      ),
                      h(
                        'div',
                        { class: 'econ-kv-grid econ-round-metrics' },
                        kvRow(
                          'Income',
                          player.estimatedIncome !== null ? Shape.formatMoney(player.estimatedIncome) : '',
                          player.fields?.estimatedIncome
                        ),
                        kvRow(
                          'Observed delta',
                          player.observedMoneyDelta !== null ? Shape.formatMoney(player.observedMoneyDelta) : '',
                          player.fields?.observedMoneyDelta
                        ),
                        kvRow(
                          'Next money',
                          player.estimatedNextMoney !== null ? Shape.formatMoney(player.estimatedNextMoney) : '',
                          player.fields?.estimatedNextMoney
                        )
                      ),
                      ...(player.incomeLines || []).map(line =>
                        h(
                          'div',
                          { class: 'econ-ledger-line econ-player-line' },
                          h('span', {}, line.label),
                          h('b', {}, line.amount !== null ? Shape.formatMoney(line.amount) : line.text || 'Unknown'),
                          lineBadges(line.info)
                        )
                      ),
                      player.reconciliation?.note
                        ? h('div', { class: 'hint' }, player.reconciliation.note)
                        : null,
                      ...(player.assumptions || []).map(item =>
                        h('div', { class: 'econ-assumption' }, `Assumption: ${item}`)
                      )
                    )
                  ),
                  ...(round.incomeLines || []).map(line =>
                    h(
                      'div',
                      { class: 'econ-ledger-line econ-round-line' },
                      h('span', {}, line.label),
                      h('b', {}, line.amount !== null ? Shape.formatMoney(line.amount) : line.text || 'Unknown'),
                      lineBadges(line.info)
                    )
                  ),
                  ...(round.assumptions || []).map(item =>
                    h('div', { class: 'econ-assumption' }, `Assumption: ${item}`)
                  ),
                  ...(round.lines || [])
                    .filter(line => ['winner', 'localOutcome', 'observedMoneyDelta', 'estimatedIncome', 'notes'].includes(line.code))
                    .map(line =>
                      h(
                        'div',
                        { class: 'econ-ledger-line' },
                        h('span', {}, line.label),
                        h('b', {}, line.amount !== null ? Shape.formatMoney(line.amount) : line.text || 'Unknown'),
                        lineBadges(line.info)
                      )
                    )
                )
              )
            )
          : h(
              'div',
              { class: 'econ-empty' },
              'No completed round ledger entries yet. Round history appears after a round ends or when replaying a stored session.'
            )
      );
    }

    function replayCard(st) {
      const replay = st.replay;
      const target = st.replaySessionId || replay?.sessionId || '';
      if (!target && !replay && !st.replayLoading && !st.replayError) return null;
      const summary = replay?.summary || null;
      const frames = replay?.frames || [];
      const events = replay?.events || [];
      return h(
        'section',
        { class: 'card econ-card econ-replay-card' },
        h(
          'div',
          { class: 'econ-card-head' },
          h('h3', {}, 'Session replay'),
          target ? h('span', { class: 'econ-head-meta' }, `Session ${target}`) : null,
          replay?.meta?.mapName ? h('span', { class: 'econ-head-meta' }, displayMap(replay.meta.mapName)) : null,
          h('span', { class: 'spacer' }),
          h(
            'button',
            { class: 'btn sm', type: 'button', onclick: () => openReplay(target), disabled: st.replayLoading || !target },
            st.replayLoading ? spinner(12) : null,
            'Reload replay'
          ),
          h('button', { class: 'btn sm', type: 'button', onclick: () => closeReplay() }, 'Close replay')
        ),
        st.replayError ? h('div', { class: 'err-box' }, st.replayError) : null,
        st.replayLoading
          ? h('div', { class: 'econ-empty' }, spinner(14), ' Loading deterministic replay from stored payloads…')
          : null,
        summary
          ? h(
              'div',
              { class: 'econ-kv-grid econ-summary-grid' },
              kvRow('Payloads', String(summary.payloadCount ?? replay?.payloadCount ?? '—'), null),
              kvRow('Frames', String(summary.frames ?? frames.length), null),
              kvRow('Events', String(summary.events ?? events.length), null),
              kvRow('Local side', summary.localSide || '—', null),
              kvRow('Ruleset / calibration', [summary.rulesetVersion, summary.calibrationVersion].filter(Boolean).join(' / ') || '—', null),
              kvRow(
                'Rounds observed',
                summary.rounds?.roundsObserved !== null && summary.rounds?.roundsObserved !== undefined
                  ? String(summary.rounds.roundsObserved)
                  : '—',
                summary.rounds?.fields?.roundsObserved
              ),
              kvRow(
                'W / L',
                `${summary.rounds?.wins ?? '—'} / ${summary.rounds?.losses ?? '—'}`,
                summary.rounds?.fields?.wins
              ),
              kvRow(
                'Estimated income',
                summary.rounds?.totalEstimatedIncome !== null && summary.rounds?.totalEstimatedIncome !== undefined
                  ? Shape.formatMoney(summary.rounds.totalEstimatedIncome)
                  : '',
                summary.rounds?.fields?.totalEstimatedIncome
              ),
              kvRow(
                'Observed delta',
                summary.rounds?.totalObservedMoneyDelta !== null && summary.rounds?.totalObservedMoneyDelta !== undefined
                  ? Shape.formatMoney(summary.rounds.totalObservedMoneyDelta)
                  : '',
                summary.rounds?.fields?.totalObservedMoneyDelta
              )
            )
          : null,
        frames.length
          ? h(
              'div',
              { class: 'econ-replay-section' },
              h('h4', {}, `Payload frames (${frames.length})`),
              h(
                'div',
                { class: 'econ-frame-list' },
                ...frames.slice(-20).map(frame =>
                  h(
                    'div',
                    { class: 'econ-frame-row' },
                    h('b', {}, `#${frame.seq ?? '—'}`),
                    h('span', {}, `R${frame.round ?? '—'} ${frame.roundPhase || frame.mapPhase || ''}`),
                    h('span', {}, frame.localSide || '?'),
                    h('span', {}, frame.localAlive === false ? 'Dead' : frame.localAlive === true ? 'Alive' : '—'),
                    h('span', {}, `$${frame.localMoney ?? '—'}`),
                    h('span', {}, `map ${frame.map || '—'}`),
                    frame.winner ? h('span', { class: 'econ-round-tag' }, `Winner ${frame.winner}`) : null,
                    frame.bomb && frame.bomb !== 'none' ? h('span', { class: 'econ-round-tag' }, `Bomb ${frame.bomb}`) : null,
                    h('span', { class: 'hint' }, (frame.events || []).join(', '))
                  )
                )
              )
            )
          : null,
        events.length
          ? h(
              'div',
              { class: 'econ-replay-section' },
              h('h4', {}, `Derived events (${events.length})`),
              h(
                'div',
                { class: 'econ-event-list' },
                ...events.slice(-16).map(event =>
                  h(
                    'div',
                    { class: 'econ-event-row' },
                    h('b', {}, event.type || 'event'),
                    event.round !== undefined ? h('span', {}, `R${event.round}`) : null,
                    event.winner ? h('span', {}, `Winner ${event.winner}`) : null,
                    event.bomb ? h('span', {}, `Bomb ${event.bomb}`) : null,
                    event.detail ? h('span', {}, String(event.detail)) : null,
                    event.receivedAtMs || event.atMs
                      ? h('span', { class: 'hint' }, Shape ? Shape.formatClock(event.receivedAtMs || event.atMs) : '')
                      : null
                  )
                )
              )
            )
          : null,
        replay?.rounds?.length
          ? h('div', { class: 'hint' }, `${replay.rounds.length} replayed round ledger entr${replay.rounds.length === 1 ? 'y' : 'ies'} available below in Round history.`)
          : null,
        replay?.postMatchSmoothing
          ? h(
              'div',
              { class: 'econ-replay-section econ-replay-smoothing' },
              h(
                'div',
                { class: 'econ-suggestion-head' },
                h('h4', {}, L('economySessionSmooth.replay_summary_title')),
                h('span', { class: 'econ-basis basis-speculative' }, L('economySessionSmooth.result_chip_non_causal')),
                replay.postMatchSmoothing.available
                  ? h('span', { class: 'econ-round-tag' }, L('economySessionSmooth.replay_summary_available'))
                  : h('span', { class: 'econ-round-tag warn' }, L('economySessionSmooth.replay_summary_unavailable')),
                replay.postMatchSmoothing.available && replay.postMatchSmoothing.playerMode
                  ? h('span', { class: 'econ-round-tag' }, L('economySessionSmooth.result_chip_player'))
                  : null,
                replay.postMatchSmoothing.available && replay.postMatchSmoothing.exactPlayerCaps
                  ? h('span', { class: 'econ-round-tag' }, L('economySessionSmooth.result_chip_exact_caps'))
                  : null,
                target && typeof useForSmooth === 'function'
                  ? h(
                      'button',
                      { class: 'btn sm', type: 'button', onclick: () => useForSmooth(target) },
                      L('economySessionSmooth.replay_use_button')
                    )
                  : null
              ),
              !replay.postMatchSmoothing.available
                ? h('div', { class: 'hint' }, replay.postMatchSmoothing.reason || L('economySessionSmooth.replay_summary_none'))
                : h(
                    'div',
                    {},
                    h(
                      'div',
                      { class: 'econ-kv-grid' },
                      kvRow(L('economySessionSmooth.replay_side'), replay.postMatchSmoothing.side || '—', null),
                      kvRow(L('economySessionSmooth.replay_rounds'), String(replay.postMatchSmoothing.roundCount ?? 0), null),
                      kvRow(L('economySessionSmooth.replay_unknowns'), String(replay.postMatchSmoothing.unknownCount ?? 0), null),
                      kvRow(
                        L('economySessionSmooth.replay_method'),
                        [replay.postMatchSmoothing.method, replay.postMatchSmoothing.version].filter(Boolean).join(' · ') || '—',
                        null
                      )
                    ),
                    replay.postMatchSmoothing.latestRound
                      ? h(
                          'div',
                          { class: 'econ-kv-grid' },
                          kvRow(
                            L('economySessionSmooth.metric_pre_buy'),
                            `${Shape.formatMoney(replay.postMatchSmoothing.latestRound.preBuyMoney.point)} (${Shape.formatMoney(replay.postMatchSmoothing.latestRound.preBuyMoney.low)} – ${Shape.formatMoney(replay.postMatchSmoothing.latestRound.preBuyMoney.high)})`,
                            null
                          ),
                          kvRow(
                            L('economySessionSmooth.metric_post_buy'),
                            `${Shape.formatMoney(replay.postMatchSmoothing.latestRound.postBuyMoney.point)} (${Shape.formatMoney(replay.postMatchSmoothing.latestRound.postBuyMoney.low)} – ${Shape.formatMoney(replay.postMatchSmoothing.latestRound.postBuyMoney.high)})`,
                            null
                          ),
                          kvRow(
                            L('economySessionSmooth.metric_spent'),
                            `${Shape.formatMoney(replay.postMatchSmoothing.latestRound.spent.point)} (${Shape.formatMoney(replay.postMatchSmoothing.latestRound.spent.low)} – ${Shape.formatMoney(replay.postMatchSmoothing.latestRound.spent.high)})`,
                            null
                          ),
                          kvRow(
                            L('economySessionSmooth.metric_end_cash'),
                            `${Shape.formatMoney(replay.postMatchSmoothing.latestRound.endCash.point)} (${Shape.formatMoney(replay.postMatchSmoothing.latestRound.endCash.low)} – ${Shape.formatMoney(replay.postMatchSmoothing.latestRound.endCash.high)})`,
                            null
                          )
                        )
                      : null,
                    h('div', { class: 'hint' }, L('economySessionSmooth.replay_summary_note'))
                  )
            )
          : null
      );
    }


    return {
      projectionsCard,
      suggestionsCard,
      enemyEstimatesCard,
      unknownsCard,
      sessionsCard,
      roundHistoryCard,
      replayCard
    };
  }

  return { create };
})();

if (typeof globalThis !== 'undefined') globalThis.EconomyLiveDetail = EconomyLiveDetail;
if (typeof module !== 'undefined' && module.exports) module.exports = EconomyLiveDetail;
