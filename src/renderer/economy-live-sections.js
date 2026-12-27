/* global h, icon, spinner, EconomyShape, EconomyCapture, EconomyFoundation, EconomySessionSmooth */
'use strict';
// Economy live page section/card builders. Pure DOM view code (no fs/process access); state and
// actions live in economy-live.js. Split out to keep the page composition small and testable.
const EconomyLiveSections = (() => {
  const Shape = typeof EconomyShape !== 'undefined' ? EconomyShape : null;
  const POLL_NOTE =
    'Windows exclusive fullscreen CS2 may cover the always-on-top companion; use borderless/windowed fullscreen or a second monitor.';

  function create(ctx) {
    const {
      store,
      paint,
      configureGsi,
      applyManual,
      resetManual,
      togglePopout,
      retryStart,
      refreshLive,
      loadSessions,
      displayMap,
      uninstallGsi,
      openReplay,
      closeReplay,
      openMemberEditor,
      openDependencies,
      capture,
      foundation,
      sessionSmooth
    } = ctx;
    const depLabel = key => (typeof trKey === 'function' ? trKey(key) : 'Dependencies');
    const openDeps = feature => {
      if (typeof openDependencies === 'function') return openDependencies(feature);
      return globalThis.DependencyPreflight?.open?.(feature);
    };
    const CaptureUI = typeof EconomyCapture !== 'undefined' ? EconomyCapture.createUI({ kvRow }) : null;
    const FoundationUI =
      typeof EconomyFoundation !== 'undefined' && foundation
        ? EconomyFoundation.createUI({ controller: foundation, store, paint })
        : null;
    const SessionSmoothUI =
      typeof EconomySessionSmooth !== 'undefined' && sessionSmooth
        ? EconomySessionSmooth.createUI({ controller: sessionSmooth, store, paint })
        : null;

  function badges(info) {
    if (!info) return null;
    const title = [
      `Source: ${info.sourceLabel || 'Unknown'}`,
      `Confidence: ${info.confidenceLabel || 'Unknown'}`,
      ...(info.assumptions || []),
      info.notes || ''
    ]
      .filter(Boolean)
      .join('\n');
    return h(
      'span',
      { class: 'econ-badges', title },
      h('span', { class: `econ-badge src-${info.source || 'unknown'}` }, info.sourceLabel || 'Unknown'),
      h('span', { class: `econ-badge conf-${info.confidence || 'unknown'}` }, info.confidenceLabel || 'Unknown')
    );
  }

  function kvRow(label, value, info, opts = {}) {
    const empty = value === null || value === undefined || value === '';
    const text = empty ? opts.unknown || 'Unknown' : String(value);
    return h(
      'div',
      { class: `econ-kv-row${empty ? ' is-unknown' : ''}` },
      h('span', { class: 'econ-kv-label' }, label),
      h('span', { class: 'econ-kv-value' }, text),
      info ? badges(info) : null
    );
  }

  function statusPill(st) {
    const status = st.status;
    const gsi = status?.gsi || {};
    if (!status) return h('span', { class: 'pill' }, 'Loading…');
    if (status.engineMissing) return h('span', { class: 'pill bad' }, 'Engine missing');
    if (status.phase === 'error') return h('span', { class: 'pill bad' }, 'Error');
    if (status.phase === 'starting') return h('span', { class: 'pill warn' }, 'Starting…');
    if (status.phase === 'restarting') return h('span', { class: 'pill warn' }, 'Restarting…');
    if (status.phase === 'running') {
      if (gsi.connected === true) return h('span', { class: 'pill ok' }, 'Live');
      if (gsi.connected === false) return h('span', { class: 'pill warn' }, 'Waiting for CS2');
      return h('span', { class: 'pill' }, 'Connected');
    }
    if (status.phase === 'stopped') return h('span', { class: 'pill' }, 'Offline');
    return h('span', { class: 'pill' }, 'Idle');
  }

  function pageHead(st) {
    const popoutOpen = !!st.popoutState?.open;
    const alwaysOnTop = st.popoutState?.alwaysOnTop !== false;
    const hello = st.status?.hello || {};
    const ruleset = st.shaped?.rulesetVersion || hello.rulesetVersion || st.status?.engine?.rulesetVersion || '';
    const engineVersion = hello.engineVersion || st.status?.engine?.engineVersion || '';
    const calibration = st.status?.engine?.calibration?.version || st.shaped?.calibrationVersion || '';
    const calibrationSource = st.status?.engine?.calibration?.source || st.shaped?.calibrationSource || '';
    return h(
      'div',
      { class: 'page-head econ-head' },
      h('h2', {}, 'Economy'),
      statusPill(st),
      h(
        'span',
        { class: 'econ-head-meta' },
        ruleset ? `Ruleset ${ruleset}` : '',
        ruleset && engineVersion ? ' · ' : '',
        engineVersion ? `Engine ${engineVersion}` : '',
        calibration ? ` · Calibration ${calibration}${calibrationSource ? ` (${calibrationSource})` : ''}` : ''
      ),
      h('span', { class: 'spacer' }),
      h(
        'button',
        {
          class: `btn${popoutOpen ? '' : ' primary'}`,
          type: 'button',
          title: `${popoutOpen ? 'Focus' : 'Open'} the compact always-on-top Economy companion window. ${POLL_NOTE}`,
          onclick: () => togglePopout()
        },
        icon(
          '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 17v4m-4 0h8"/>',
          'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"'
        ),
        popoutOpen ? 'Focus pop-out' : 'Pop out companion'
      ),
      h(
        'span',
        { class: 'econ-popout-hint', title: POLL_NOTE },
        popoutOpen ? `Always on top: ${alwaysOnTop ? 'on' : 'off'}` : 'Second monitor friendly'
      ),
      h(
        'button',
        {
          class: 'btn',
          type: 'button',
          disabled: !!st.busy || !!st.loading,
          onclick: () => refreshLive().then(() => showToast('Live state refreshed'))
        },
        st.busy === 'refresh' ? spinner(14) : null,
        'Refresh'
      )
    );
  }

  function bannerCards(st) {
    const nodes = [];
    const status = st.status;
    if (status?.engineMissing) {
      nodes.push(
        h(
          'div',
          { class: 'err-box econ-banner' },
          h('b', {}, 'Gegenschlag engine binary not found. '),
          status.error || 'Build/stage gegenschlag-engine or set DEMOLAB_GEGENSCHLAG_ENGINE / settings.gegenschlagEnginePath.',
          h(
            'div',
            { class: 'econ-banner-actions' },
            h('button', { class: 'btn sm', type: 'button', onclick: () => retryStart() }, 'Retry start'),
            h(
              'button',
              {
                class: 'btn sm',
                type: 'button',
                'data-econ-event': 'dependencies',
                title: 'Check engine/version/feature dependencies locally',
                onclick: () => openDeps('economy')
              },
              depLabel('dependencies.preflight_open_button')
            )
          )
        )
      );
    } else if (status?.phase === 'error') {
      nodes.push(
        h(
          'div',
          { class: 'err-box econ-banner' },
          h('b', {}, 'Economy sidecar error. '),
          status.error || 'The sidecar failed to start.',
          h(
            'div',
            { class: 'econ-banner-actions' },
            h('button', { class: 'btn sm', type: 'button', onclick: () => retryStart() }, 'Retry start'),
            h(
              'button',
              {
                class: 'btn sm',
                type: 'button',
                'data-econ-event': 'dependencies',
                title: 'Check engine/version/feature dependencies locally',
                onclick: () => openDeps('economy')
              },
              depLabel('dependencies.preflight_open_button')
            )
          )
        )
      );
    } else if (status?.phase === 'restarting') {
      nodes.push(
        h(
          'div',
          { class: 'warn-box econ-banner' },
          `Gegenschlag engine is restarting${status.restart?.attempt ? ` (attempt ${status.restart.attempt})` : ''}… ${status.error || ''}`
        )
      );
    } else if (!status && st.loading) {
      nodes.push(h('div', { class: 'info-box econ-banner' }, spinner(16), ' Starting Gegenschlag sidecar…'));
    }
    if (st.error) nodes.push(h('div', { class: 'err-box econ-banner' }, st.error));
    if (st.notice) nodes.push(h('div', { class: 'info-box econ-banner' }, st.notice));
    if (st.shaped?.conflicts?.length) {
      nodes.push(
        h(
          'div',
          { class: 'warn-box econ-banner' },
          ...st.shaped.conflicts.map((line, index) => h('div', { key: `c${index}` }, `Conflict: ${line}`))
        )
      );
    }
    return nodes;
  }

  function sessionStrip(st) {
    const shaped = st.shaped;
    const session = shaped?.session || {};
    const gsi = st.status?.gsi || {};
    const sessionId = session.sessionId || shaped?.sessionId || gsi.sessionId || st.status?.sessionId || '';
    const map = session.map || shaped?.match?.map || '';
    const payloadCount = shaped?.gsi?.payloadCount ?? session.payloadCount ?? gsi.payloadCount;
    const lastPayloadAtMs = shaped?.gsi?.lastPayloadAtMs ?? session.lastPayloadAtMs ?? gsi.lastPayloadAtMs;
    const currentSessionId = sessionId || '';
    const activeSessions = st.sessions.filter(
      item => item && (item.active === true || (currentSessionId && item.sessionId === currentSessionId))
    );
    const lastSession = activeSessions[0] || st.sessions[0] || null;
    const shownSession = sessionId ? sessionId : lastSession?.sessionId || '';
    const age = lastPayloadAtMs !== null && lastPayloadAtMs !== undefined && Shape ? Shape.formatAge(lastPayloadAtMs) : '—';
    return h(
      'div',
      { class: 'econ-session-strip card' },
      h(
        'div',
        { class: 'econ-session-main' },
        h('span', { class: 'econ-session-label' }, 'Session'),
        h('b', {}, shownSession || 'No session yet'),
        map ? h('span', { class: 'econ-session-meta' }, `${displayMap(map)}${session.mode ? ` · ${session.mode}` : ''}`) : null,
        h('span', { class: 'econ-session-meta' }, `Payloads ${payloadCount ?? 0}`),
        h('span', { class: 'econ-session-meta' }, `Last payload ${age}`),
        h('span', { class: 'econ-session-meta' }, `Port ${gsi.port ?? (st.config.port || '—')}`)
      ),
      h(
        'button',
        {
          class: 'btn sm',
          type: 'button',
          disabled: st.sessionsLoading,
          onclick: () => {
            const current = store();
            loadSessions().then(() => paint());
          }
        },
        st.sessionsLoading ? spinner(12) : null,
        'Sessions'
      )
    );
  }

  function gsiCard(st) {
    const status = st.status || {};
    const gsi = status.gsi || {};
    const portValue = st.config.port || (gsi.port !== undefined && gsi.port !== null ? String(gsi.port) : '3791');
    const configure = () => configureGsi();
    return h(
      'section',
      { class: 'card econ-card econ-gsi-card' },
      h('div', { class: 'econ-card-head' }, h('h3', {}, 'GSI setup & connection'), statusPill(st)),
      h(
        'div',
        { class: 'desc' },
        'The sidecar owns its own local-only GSI listener and gamestate_integration_Gegenschlag.cfg (default port 3791). DemoLab training GSI on port 3790 is untouched. The GSI token is never shown, logged, or sent to this window.'
      ),
      kvRow('Listener', status.running ? (gsi.running === false ? 'Stopped' : `Running${status.phase === 'running' ? '' : '…'}`) : 'Offline', null),
      kvRow('Port', gsi.port ?? portValue, null),
      kvRow('Bound address', gsi.boundAddr || (gsi.port ? `127.0.0.1:${gsi.port}` : 'Unknown'), null),
      kvRow('Config file', gsi.cfgPath || 'Not written yet', null),
      kvRow('Config installed', typeof gsi.cfgInstalled === 'boolean' ? (gsi.cfgInstalled ? 'Yes' : 'No') : 'Unknown', null),
      kvRow(
        'Matches current settings',
        typeof gsi.cfgMatchesCurrent === 'boolean' ? (gsi.cfgMatchesCurrent ? 'Yes' : 'No') : 'Unknown',
        null
      ),
      kvRow('CS2 restarted needed', gsi.requiresCs2Restart ? 'Yes — restart CS2' : 'No', null),
      kvRow('Connected to CS2', typeof gsi.connected === 'boolean' ? (gsi.connected ? 'Yes' : 'No') : 'Unknown', null),
      kvRow('Last payload', gsi.lastPayloadAtMs ? `${Shape ? Shape.formatAge(gsi.lastPayloadAtMs) : '—'}` : 'None yet', null),
      kvRow('Payloads received', gsi.payloadCount ?? 0, null),
      kvRow('Local player SteamID', gsi.localPlayerSteamId || 'Unknown', null),
      kvRow('Observer mode', gsi.observerMode === true ? 'On (spectator profile)' : 'Off', null),
      kvRow(
        'Calibration',
        status.engine?.calibration?.version
          ? `${status.engine.calibration.version} (${status.engine.calibration.source || 'builtin'})`
          : '',
        null
      ),
      kvRow(
        'Session retention',
        status.engine?.retention
          ? status.engine.retention.maxSessions === null || status.engine.retention.maxSessions === undefined
            ? 'Keep all local sessions'
            : `Max ${status.engine.retention.maxSessions} sessions (oldest ended pruned)`
          : '',
        null
      ),
      gsi.requiresCs2Restart
        ? h(
            'div',
            { class: 'warn-box' },
            'Restart CS2 to load the GSI config. CS2 only reads gamestate_integration_*.cfg files when it starts.'
          )
        : null,
      h(
        'div',
        { class: 'econ-config-grid' },
        h(
          'label',
          { class: 'econ-field' },
          h('span', {}, 'GSI port'),
          h('input', {
            type: 'number',
            min: '1',
            max: '65535',
            step: '1',
            value: portValue,
            disabled: !!st.busy,
            oninput: event => {
              const current = store();
              current.config.port = event.target.value;
              current.configTouched = true;
            }
          })
        ),
        h(
          'label',
          { class: 'econ-check' },
          h('input', {
            type: 'checkbox',
            checked: !!st.config.observerMode,
            disabled: !!st.busy,
            onchange: event => {
              const current = store();
              current.config.observerMode = event.target.checked;
              current.configTouched = true;
            }
          }),
          'Observer mode (spectator profile)'
        )
      ),
      h(
        'div',
        { class: 'hint' },
        'Observer mode enables spectator-oriented sections that can be empty in normal live play. Keep it off unless you are testing with an observer/spectator setup.'
      ),
      h(
        'div',
        { class: 'econ-card-actions' },
        h(
          'button',
          { class: 'btn primary', type: 'button', disabled: !!st.busy || status.phase !== 'running', onclick: configure },
          st.busy === 'configure' ? spinner(14) : null,
          'Install / repair GSI config'
        ),
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            disabled: !!st.busy || status.phase !== 'running',
            onclick: () => configureGsi({ port: undefined, observerMode: false })
          },
          'Repair with defaults'
        ),
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            disabled: !!st.busy || status.phase !== 'running',
            title: 'Remove only gamestate_integration_Gegenschlag.cfg (never the DemoLab training GSI config).',
            onclick: () => uninstallGsi()
          },
          st.busy === 'uninstall' ? spinner(14) : null,
          'Uninstall GSI config'
        )
      ),
      h(
        'div',
        { class: 'hint' },
        `CS2 folder: ${status.csgoDir || status.cs2Dir || 'Not found — set the CS2 folder in Settings.'}`
      )
    );
  }

  function localCard(st) {
    const shaped = st.shaped;
    if (!shaped) {
      return h(
        'section',
        { class: 'card econ-card econ-local-card' },
        h('div', { class: 'econ-card-head' }, h('h3', {}, 'Live local state'), statusPill(st)),
        h(
          'div',
          { class: 'econ-empty' },
          st.loading
            ? h('span', {}, spinner(18), ' Loading live state…')
            : 'No live GSI state yet. Install the GSI config, restart CS2, then join a match — or use manual estimates for team/enemy info.'
        )
      );
    }
    const match = shaped.match;
    const local = shaped.local;
    const scoreText = `${match.score.t ?? '?'} : ${match.score.ct ?? '?'}`;
    const weapons = local.weapons.length ? local.weapons.map(w => Shape.weaponLabel(w)).join(', ') : '';
    const lossText =
      match.sideLossStreak !== null && match.sideLossStreak !== undefined
        ? `${match.sideLossStreak}`
        : match.lossStreak?.sideValue !== null && match.lossStreak?.sideValue !== undefined
          ? `${match.lossStreak.sideValue}`
          : '';
    return h(
      'section',
      { class: 'card econ-card econ-local-card' },
      h(
        'div',
        { class: 'econ-card-head' },
        h('h3', {}, 'Live local state'),
        badges(local.info)
      ),
      local.watching === true
        ? h(
            'div',
            { class: 'warn-box' },
            'Spectating another player — the local player’s live state may be stale. The sidecar tracks the local anchor by provider SteamID.'
          )
        : null,
      local.alive === false
        ? h('div', { class: 'warn-box' }, 'You are dead — showing the last known local state until you respawn or spectate.')
        : local.alive === null
          ? h('div', { class: 'info-box' }, 'Local alive/dead state is unknown.')
          : null,
      h(
        'div',
        { class: 'econ-match-strip' },
        h('div', { class: 'econ-match-item' }, h('span', {}, 'Map'), h('b', {}, match.map ? displayMap(match.map) : 'Unknown')),
        h('div', { class: 'econ-match-item' }, h('span', {}, 'Score (T : CT)'), h('b', {}, scoreText)),
        h('div', { class: 'econ-match-item' }, h('span', {}, 'Side'), h('b', {}, match.side || 'Unknown')),
        h('div', { class: 'econ-match-item' }, h('span', {}, 'Round'), h('b', {}, match.round ?? 'Unknown')),
        h('div', { class: 'econ-match-item' }, h('span', {}, 'Phase'), h('b', {}, match.phase || 'unknown')),
        h(
          'div',
          { class: 'econ-match-item' },
          h('span', {}, 'Loss streak'),
          h('b', {}, lossText || 'Unknown')
        )
      ),
      h(
        'div',
        { class: 'econ-kv-grid' },
        kvRow('Local money', local.money !== null ? Shape.formatMoney(local.money) : '', local.fields.money),
        kvRow(
          'Equipment value',
          local.equipmentValue !== null ? Shape.formatMoney(local.equipmentValue) : '',
          local.fields.equipmentValue
        ),
        kvRow('Buy tag', local.buyTag || '', local.fields.buyTag),
        kvRow('Weapons', weapons, local.fields.weapons),
        kvRow('Health', local.health !== null ? String(local.health) : '', local.fields.health),
        kvRow('Armor', local.armor !== null ? String(local.armor) : '', local.fields.armor),
        kvRow('Helmet', local.helmet === null ? '' : local.helmet ? 'Yes' : 'No', local.fields.helmet),
        kvRow('Defuse kit', local.kit === null ? '' : local.kit ? 'Yes' : 'No', local.fields.kit),
        kvRow('Alive', local.alive === null ? '' : local.alive ? 'Yes' : 'No', local.fields.alive),
        local.roundKills !== null && local.roundKills !== undefined
          ? kvRow('Round kills', String(local.roundKills), null)
          : null,
        local.matchStats
          ? kvRow(
              'Match K/A/D',
              `${local.matchStats.kills ?? '—'} / ${local.matchStats.assists ?? '—'} / ${local.matchStats.deaths ?? '—'}`,
              null
            )
          : null
      ),
      local.loadout
        ? h(
            'div',
            { class: 'econ-loadout' },
            h('h4', {}, 'Observed loadout vs affordability'),
            h(
              'div',
              { class: 'econ-kv-grid' },
              local.loadout.actual
                ? kvRow('Actual loadout tag', local.loadout.actual.tag, local.loadout.actual.tagInfo)
                : null,
              local.loadout.actual
                ? kvRow('Actual primaries / utility', `${local.loadout.actual.primaryCount ?? '—'} / ${local.loadout.actual.utilityCount ?? '—'}`, null)
                : null,
              local.loadout.affordability
                ? kvRow('Affordability tag', local.loadout.affordability.tag, local.loadout.affordability.tagInfo)
                : null,
              local.loadout.affordability
                ? kvRow(
                    'Remaining full buy',
                    local.loadout.affordability.remainingFullCost !== null
                      ? Shape.formatMoney(local.loadout.affordability.remainingFullCost)
                      : '',
                    local.loadout.affordability.remainingFullInfo
                  )
                : null,
              local.loadout.affordability
                ? kvRow(
                    'Remaining force cost',
                    local.loadout.affordability.remainingForceCost !== null
                      ? Shape.formatMoney(local.loadout.affordability.remainingForceCost)
                      : '',
                    local.loadout.affordability.remainingForceInfo
                  )
                : null,
              local.loadout.affordability
                ? kvRow(
                    'Owned items',
                    local.loadout.affordability.ownedItems.length ? local.loadout.affordability.ownedItems.join(', ') : '',
                    null
                  )
                : null
            ),
            local.loadout.actual?.assumptions?.length
              ? h(
                  'div',
                  { class: 'hint' },
                  ...local.loadout.actual.assumptions.map(item => h('div', { class: 'econ-assumption' }, `Assumption: ${item}`))
                )
              : null,
            local.loadout.affordability?.assumptions?.length
              ? h(
                  'div',
                  { class: 'hint' },
                  ...local.loadout.affordability.assumptions.map(item =>
                    h('div', { class: 'econ-assumption' }, `Assumption: ${item}`)
                  )
                )
              : null
          )
        : null,
      local.notes ? h('div', { class: 'econ-notes' }, h('b', {}, 'Notes: '), local.notes) : null,
      shaped.gsi.connected === false
        ? h('div', { class: 'hint' }, 'GSI payload is stale or disconnected — the values above are the last known local state.')
        : null
    );
  }

  function teamCard(team) {
    if (!team) return null;
    const isEnemy = team.isEnemy === true;
    const title = `${team.label}${team.side ? ` (${team.side})` : ''}`;
    const source = team.knownEconomy
      ? team.info
      : { ...team.info, source: 'unknown', confidence: 'unknown', sourceLabel: 'Unknown', confidenceLabel: 'Unknown' };
    return h(
      'div',
      { class: `econ-team-card${isEnemy ? ' is-enemy' : ''}` },
      h(
        'div',
        { class: 'econ-team-head' },
        h('b', {}, title),
        team.score !== null && team.score !== undefined ? h('span', { class: 'econ-team-score' }, `Score ${team.score}`) : null,
        badges(source)
      ),
      team.knownEconomy
        ? h(
            'div',
            { class: 'econ-kv-grid' },
            kvRow('Money', team.money !== null ? Shape.formatMoney(team.money) : '', team.fields.money),
            kvRow(
              'Equipment',
              team.equipmentValue !== null ? Shape.formatMoney(team.equipmentValue) : '',
              team.fields.equipmentValue
            ),
            kvRow('Buy tag', team.buyTag || '', team.fields.buyTag),
            kvRow('Weapons', team.weapons.length ? team.weapons.map(w => Shape.weaponLabel(w)).join(', ') : '', team.fields.weapons),
            kvRow('Armor', team.armor !== null ? String(team.armor) : '', team.fields.armor),
            kvRow('Helmet', team.helmet === null ? '' : team.helmet ? 'Yes' : 'No', team.fields.helmet),
            kvRow('Kit', team.kit === null ? '' : team.kit ? 'Yes' : 'No', team.fields.kit),
            kvRow('Alive', team.alive === null ? '' : team.alive ? 'Yes' : 'No', team.fields.alive),
            kvRow('Alive count', team.aliveCount !== null ? String(team.aliveCount) : '', team.fields.aliveCount)
          )
        : h(
            'div',
            { class: 'econ-unknown-note' },
            'Unknown — live player GSI does not expose this team’s economy. Add a manual estimate below; it will be labelled Manual and kept separate from GSI facts.'
          ),
      team.assumptions.length
        ? h(
            'div',
            { class: 'hint' },
            ...team.assumptions.map(item => h('div', { class: 'econ-assumption' }, `Assumption: ${item}`))
          )
        : null,
      team.actualBuyTag || team.affordabilityBuyTag || team.buyMetrics
        ? h(
            'div',
            { class: 'econ-team-metrics econ-kv-grid' },
            team.actualBuyTag
              ? kvRow('Actual loadout tag', team.actualBuyTag, team.fields?.actualBuyTag)
              : null,
            team.affordabilityBuyTag
              ? kvRow('Affordability tag', team.affordabilityBuyTag, team.fields?.affordabilityBuyTag)
              : null,
            team.buyMetrics
              ? kvRow(
                  'Team buy metrics',
                  `${team.buyMetrics.knownPlayers ?? '—'} known · actual ${team.buyMetrics.actualTeamTag || '—'} · afford ${team.buyMetrics.affordabilityTeamTag || '—'}`,
                  null
                )
              : null
          )
        : null,
      team.buyMetrics?.assumptions?.length
        ? h(
            'div',
            { class: 'hint' },
            ...team.buyMetrics.assumptions.map(item => h('div', { class: 'econ-assumption' }, `Assumption: ${item}`))
          )
        : null,
      team.notes ? h('div', { class: 'econ-notes' }, h('b', {}, 'Notes: '), team.notes) : null,
      team.members?.length
        ? h(
            'div',
            { class: 'econ-members' },
            ...team.members.slice(0, 5).map(member => {
              const key = member.steamid || member.name || member.label || '';
              return h(
                'div',
                { class: 'econ-member' },
                h('span', {}, member.label),
                h(
                  'span',
                  { class: 'econ-member-vals' },
                  member.money !== null ? Shape.formatMoney(member.money) : 'money unknown',
                  ' · ',
                  member.equipmentValue !== null ? Shape.formatMoney(member.equipmentValue) : 'equip unknown',
                  member.buyTag ? ` · ${member.buyTag}` : '',
                  member.actualBuyTag ? ` · actual ${member.actualBuyTag}` : '',
                  member.affordabilityBuyTag ? ` · afford ${member.affordabilityBuyTag}` : '',
                  member.notes ? ` · Notes: ${member.notes}` : ''
                ),
                badges(member.info),
                key && typeof openMemberEditor === 'function'
                  ? h(
                      'button',
                      {
                        class: 'btn sm',
                        type: 'button',
                        onclick: () => openMemberEditor(isEnemy ? 'enemyPlayer' : 'teammate', key)
                      },
                      'Edit'
                    )
                  : null
              );
            })
          )
        : null
    );
  }

  function manualForm(st) {
    const form = st.form || {};
    const set = (field, value) => {
      const current = store();
      current.form = { ...current.form, [field]: value };
      current.formDirty = true;
    };
    const target = form.target || 'local';
    const input = (field, attrs = {}) =>
      h('input', {
        type: attrs.type || 'text',
        value: form[field] ?? '',
        placeholder: attrs.placeholder || '',
        min: attrs.min,
        max: attrs.max,
        step: attrs.step,
        list: attrs.list,
        disabled: !!st.busy,
        oninput: event => set(field, event.target.value)
      });
    const choice = (field, options) =>
      h(
        'select',
        {
          disabled: !!st.busy,
          onchange: event => set(field, event.target.value)
        },
        ...options.map(([value, label]) =>
          h('option', { value, selected: (form[field] ?? '') === value }, label)
        )
      );
    return h(
      'div',
      { class: 'econ-manual' },
      h('h4', {}, 'Manual estimate / override'),
      h(
        'div',
        { class: 'hint' },
        'Use when team/enemy data is unavailable. GSI direct facts stay authoritative for the local player; differing manual input is shown as a conflict warning, never silently replacing GSI. Overrides are persisted by the sidecar, not in browser storage.'
      ),
      !st.shaped?.sessionId && !st.status?.sessionId
        ? h(
            'div',
            { class: 'info-box' },
            'No active session yet — manual overrides need an active session after the first GSI payload. Start CS2 with the GSI config installed and send a payload first.'
          )
        : null,
      h(
        'div',
        { class: 'econ-form-grid' },
        h(
          'label',
          { class: 'econ-field' },
          h('span', {}, 'Target'),
          h(
            'select',
            {
              disabled: !!st.busy,
              onchange: event => {
                const current = store();
                const nextTarget = event.target.value;
                const overrides = Shape?.shapeOverrides(current.overrides) || {};
                current.form = Shape?.overridesToDraft(overrides, nextTarget) || { ...current.form, target: nextTarget };
                current.formDirty = false;
                paint();
              }
            },
            ...[
              ['local', 'Local player'],
              ['enemy', 'Enemy team estimate'],
              ['team', 'Teammate / team estimate'],
              ['teammate', 'Team member override'],
              ['enemyPlayer', 'Enemy player override']
            ].map(([value, label]) => h('option', { value, selected: target === value }, label))
          )
        ),
        target === 'teammate' || target === 'enemyPlayer'
          ? h(
              'label',
              { class: 'econ-field' },
              h('span', {}, 'Player key (SteamID or label)'),
              input('playerKey', { placeholder: 'e.g. 76561198000000002 or bob' })
            )
          : null,
        h('label', { class: 'econ-field' }, h('span', {}, 'Player / team label'), input('label', { placeholder: 'e.g. Enemy team' })),
        h('label', { class: 'econ-field' }, h('span', {}, 'Side'), choice('side', [['', 'Auto / unknown'], ['T', 'T'], ['CT', 'CT']])),
        h('label', { class: 'econ-field' }, h('span', {}, 'Money ($)'), input('money', { type: 'number', min: '0', step: '50', placeholder: 'e.g. 3200' })),
        h('label', { class: 'econ-field' }, h('span', {}, 'Equipment ($)'), input('equipmentValue', { type: 'number', min: '0', step: '50', placeholder: 'e.g. 2500' })),
        h(
          'label',
          { class: 'econ-field' },
          h('span', {}, 'Buy tag (lowercase, custom allowed)'),
          input('buyTag', { placeholder: 'e.g. force, customtag', list: 'econ-buy-tags' }),
          h(
            'datalist',
            { id: 'econ-buy-tags' },
            ...['eco', 'half', 'force', 'full', 'pistol'].map(value => h('option', { value }, value))
          )
        ),
        h('label', { class: 'econ-field' }, h('span', {}, 'Weapons (comma separated)'), input('weapons', { placeholder: 'ak47, flashbang' })),
        h('label', { class: 'econ-field' }, h('span', {}, 'Armor (0–100)'), input('armor', { type: 'number', min: '0', max: '100', step: '1', placeholder: 'e.g. 100' })),
        h('label', { class: 'econ-field' }, h('span', {}, 'Health (0–100)'), input('health', { type: 'number', min: '0', max: '100', step: '1', placeholder: 'e.g. 100' })),
        h('label', { class: 'econ-field' }, h('span', {}, 'Helmet'), choice('helmet', [['', 'Unknown'], ['yes', 'Yes'], ['no', 'No']])),
        h('label', { class: 'econ-field' }, h('span', {}, 'Defuse kit'), choice('kit', [['', 'Unknown'], ['yes', 'Yes'], ['no', 'No']])),
        h('label', { class: 'econ-field' }, h('span', {}, 'Alive'), choice('alive', [['', 'Unknown'], ['yes', 'Yes'], ['no', 'No']])),
        h('label', { class: 'econ-field econ-field-wide' }, h('span', {}, 'Notes / assumptions'), input('notes', { placeholder: 'Why this estimate? e.g. enemy eco after lost pistol' })),
        h(
          'label',
          { class: 'econ-field econ-field-wide' },
          h('span', {}, 'Assumptions (one per line)'),
          h('input', {
            type: 'text',
            value: form.assumptions ?? '',
            placeholder: 'e.g. enemy saved last round',
            disabled: !!st.busy,
            oninput: event => set('assumptions', event.target.value)
          })
        )
      ),
      st.shaped?.conflicts?.length
        ? h(
            'div',
            { class: 'warn-box' },
            ...st.shaped.conflicts.map((line, index) => h('div', { key: `mconf${index}` }, `Conflict: ${line}`))
          )
        : null,
      h(
        'div',
        { class: 'econ-card-actions' },
        h(
          'button',
          { class: 'btn primary', type: 'button', disabled: !!st.busy, onclick: () => applyManual() },
          st.busy === 'manual' ? spinner(14) : null,
          'Apply override'
        ),
        h(
          'button',
          { class: 'btn', type: 'button', disabled: !!st.busy, onclick: () => resetManual() },
          'Reset overrides'
        ),
        Shape?.shapeOverrides(st.overrides).count
          ? h(
              'span',
              { class: 'econ-active-overrides' },
              `Active override targets: ${Shape.shapeOverrides(st.overrides).active.join(', ')}`
            )
          : null
      )
    );
  }

  function view() {
    const st = store();
    const shaped = st.shaped;
    const teams = shaped?.teams || [];
    const friendly = shaped?.friendly || null;
    const enemy = shaped?.enemy || null;
    return h(
      'div',
      { class: 'page econ-page' },
      pageHead(st),
      ...bannerCards(st),
      sessionStrip(st),
      st.loading && !shaped && !st.status?.engineMissing
        ? h('div', { class: 'info-box econ-loading' }, spinner(16), ' Connecting to the Economy sidecar…')
        : null,
      h(
        'div',
        { class: 'econ-grid' },
        CaptureUI
          ? CaptureUI.captureCard(st, {
              runPreflight: () => capture?.runPreflight(),
              refreshCapture: () => capture?.refresh({ quiet: false }),
              refreshFrames: quiet => capture?.refreshFrames(quiet),
              selectFrame: frameId => capture?.selectFrame(frameId),
              applyConfig: () => capture?.applyConfig(),
              requestAction: action => capture?.requestAction(action),
              confirmAction: () => capture?.confirmAction(),
              cancelAction: () => capture?.cancelAction(),
              openDependencies: () => openDeps('capture')
            })
          : null,
        gsiCard(st),
        localCard(st),
        h(
          'section',
          { class: 'card econ-card econ-teams-card' },
          h('div', { class: 'econ-card-head' }, h('h3', {}, 'Team & enemy state')),
          h(
            'div',
            { class: 'hint' },
            'Live player GSI does not expose complete team/enemy economy. Unknown fields are shown explicitly; manual estimates stay marked Manual and conflicts with GSI are surfaced.'
          ),
          h('div', { class: 'econ-team-grid' }, teamCard(friendly || teams[0]), teamCard(enemy || teams[1])),
          manualForm(st)
        ),
        FoundationUI ? FoundationUI.foundationCard(st) : null,
        Detail.projectionsCard(st),
        Detail.roundHistoryCard(st),
        Detail.replayCard(st),
        SessionSmoothUI ? SessionSmoothUI.card(st) : null,
        Detail.suggestionsCard(st),
        Detail.enemyEstimatesCard(st),
        FoundationUI ? FoundationUI.adaptiveCard(st) : null,
        Detail.unknownsCard(st),
        Detail.sessionsCard(st)
      ),
      h(
        'div',
        { class: 'hint econ-footnote' },
        POLL_NOTE,
        ' No click-through overlay, input simulation, or hidden network calls; the sidecar is local-only and owns the GSI listener/cfg.'
      )
    );
  }

    const Detail = EconomyLiveDetail.create({
      badges,
      kvRow,
      statusPill,
      store,
      paint,
      displayMap,
      openReplay,
      closeReplay,
      openMemberEditor,
      useForSmooth: sessionId => sessionSmooth?.setSession?.(sessionId)
    });

    return {
      badges,
      kvRow,
      statusPill,
      pageHead,
      bannerCards,
      sessionStrip,
      gsiCard,
      localCard,
      teamCard,
      manualForm,
      view,
      detail: Detail
    };
  }

  return { create, POLL_NOTE };
})();

if (typeof globalThis !== 'undefined') globalThis.EconomyLiveSections = EconomyLiveSections;
if (typeof module !== 'undefined' && module.exports) module.exports = EconomyLiveSections;