/* global hL, h, loc, trKey, spinner, EconomyShape, document */
'use strict';
// Saved-session post-match smoothing (protocol slice 6: session.smooth + session.replay
// postMatchSmoothing). Deterministic post-match/non-causal refinement over persisted sessions;
// read-only, never mutates live state or feeds causal estimates/suggestions. Pure DOM + local IPC.
const EconomySessionSmooth = (() => {
  const Shape = typeof EconomyShape !== 'undefined' ? EconomyShape : null;
  const el = typeof hL === 'function' ? hL : typeof h === 'function' ? h : null;
  const L = (key, vars) => (typeof loc === 'function' ? loc(key, vars) : key);
  const keyStr = (key, vars) => (typeof trKey === 'function' ? trKey(key, vars) : key);

  const EVIDENCE_KEYS = {
    prior_only: 'economySessionSmooth.evidence_prior_only',
    observed: 'economySessionSmooth.evidence_observed',
    interpolated: 'economySessionSmooth.evidence_interpolated'
  };
  const PLAYER_MODE_KEYS = {
    auto: 'economySessionSmooth.player_mode_auto',
    team: 'economySessionSmooth.player_mode_team',
    player: 'economySessionSmooth.player_mode_player'
  };
  const ATTRIBUTION_KEYS = {
    observed: 'economySessionSmooth.attribution_observed',
    anonymous: 'economySessionSmooth.attribution_anonymous'
  };
  const CAUSAL_PRIOR_KEYS = {
    prefix: 'economySessionSmooth.causal_prior_prefix',
    none: 'economySessionSmooth.causal_prior_none',
    caller: 'economySessionSmooth.causal_prior_caller'
  };
  const ROUNDS_MODES = {
    all: 'economySessionSmooth.rounds_mode_all',
    range: 'economySessionSmooth.rounds_mode_range',
    list: 'economySessionSmooth.rounds_mode_list'
  };
  const CUSTOM_JSON_KEYS = new Set(['priors', 'observations', 'config']);
  const MAX_ROUNDS = 500;
  const SAFE_SESSION_ID = /^[A-Za-z0-9_-]+$/;

  function defaultState() {
    return {
      sessionId: '',
      side: 'auto',
      roundsMode: 'all',
      roundsFrom: '',
      roundsTo: '',
      roundsList: '',
      playerMode: 'auto',
      playerAttribution: 'observed',
      causalPrior: 'prefix',
      useRawSnapshots: true,
      useLedgerObservations: true,
      includeManualObservations: true,
      useCalibration: true,
      teamObservationSigma: '',
      playerObservationSigma: '',
      manualObservationSigma: '',
      callerObservationSigma: '',
      customJson: '',
      loading: false,
      error: '',
      notice: '',
      result: null,
      lastRequest: null
    };
  }

  function ensure(st) {
    if (!st.sessionSmooth || typeof st.sessionSmooth !== 'object') st.sessionSmooth = defaultState();
    const s = st.sessionSmooth;
    const base = defaultState();
    for (const key of Object.keys(base)) {
      if (s[key] === undefined) s[key] = base[key];
    }
    return s;
  }

  function featuresOf(st) {
    const ef = st?.status?.economyFeatures;
    if (ef && typeof ef === 'object' && !Array.isArray(ef) && typeof ef.smoothing === 'boolean') {
      return { smoothing: ef.smoothing };
    }
    const list = Array.isArray(st?.status?.hello?.features) ? st.status.hello.features : [];
    return { smoothing: list.includes('economy-smoothing') };
  }

  function activeSessionId(st) {
    return String(
      st?.status?.sessionId ||
        st?.shaped?.sessionId ||
        st?.replay?.sessionId ||
        st?.snapshot?.sessionId ||
        ''
    ).trim();
  }

  function isHistorical(st, sessionId) {
    const id = String(sessionId || '').trim();
    if (!id) return false;
    const active = activeSessionId(st);
    if (active && id !== active) return true;
    const sessions = Array.isArray(st?.sessions) ? st.sessions : [];
    const meta = sessions.find(item => item && item.sessionId === id);
    if (!meta) return false;
    return (meta.endedAtMs !== null && meta.endedAtMs !== undefined) || meta.active === false;
  }

  function parseRoundList(text) {
    const tokens = String(text ?? '')
      .split(/[\s,;]+/)
      .map(item => item.trim())
      .filter(Boolean);
    if (!tokens.length) return { error: 'error_round_list_empty' };
    const rounds = [];
    for (const token of tokens) {
      if (!/^\d+$/.test(token)) return { error: 'error_round_number' };
      const value = Number(token);
      if (!Number.isInteger(value) || value < 1 || value > 10000) return { error: 'error_round_number' };
      if (!rounds.includes(value)) rounds.push(value);
    }
    rounds.sort((a, b) => a - b);
    if (rounds.length > MAX_ROUNDS) return { error: 'error_too_many_rounds' };
    return { rounds };
  }

  function parseOptionalPositiveNumber(text, key) {
    const raw = String(text ?? '').trim();
    if (!raw) return { value: undefined };
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0 || value > 1000000) return { error: key };
    return { value };
  }

  function parseCustomJson(text) {
    const raw = String(text ?? '').trim();
    if (!raw) return { value: {} };
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { error: 'error_custom_json_invalid' };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { error: 'error_custom_json_object' };
    }
    const keys = Object.keys(parsed);
    if (keys.some(key => !CUSTOM_JSON_KEYS.has(key))) return { error: 'error_custom_json_keys' };
    if (parsed.config !== undefined && (!parsed.config || typeof parsed.config !== 'object' || Array.isArray(parsed.config))) {
      return { error: 'error_custom_json_object' };
    }
    if (parsed.priors !== undefined && !Array.isArray(parsed.priors)) return { error: 'error_custom_json_object' };
    if (parsed.observations !== undefined && !Array.isArray(parsed.observations)) return { error: 'error_custom_json_object' };
    return { value: parsed };
  }

  function redactError(error) {
    const raw = error?.code ? `${error.code}: ${error.message || String(error)}` : error?.message || String(error || '');
    return raw
      .replace(/\b((?:auth[_-]?)?token)\s*[=:]\s*[^\s,;]+/gi, '$1=[redacted]')
      .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [redacted]');
  }

  function buildRequest(st) {
    const s = ensure(st);
    const explicitId = String(s.sessionId ?? '').trim();
    const sessionId = explicitId || activeSessionId(st);
    if (!sessionId) return { error: 'error_no_session' };
    if (!SAFE_SESSION_ID.test(sessionId) || sessionId.length > 100) return { error: 'error_session_id' };
    const payload = { sessionId };
    if (s.side && s.side !== 'auto') {
      if (!['CT', 'T'].includes(s.side)) return { error: 'error_side' };
      payload.side = s.side;
    }
    if (s.roundsMode === 'range') {
      const fromText = String(s.roundsFrom ?? '').trim();
      const toText = String(s.roundsTo ?? '').trim();
      if (!fromText && !toText) return { error: 'error_round_range' };
      const rounds = {};
      if (fromText) {
        if (!/^\d+$/.test(fromText) || Number(fromText) < 1 || Number(fromText) > 10000) return { error: 'error_round_number' };
        rounds.from = Number(fromText);
      }
      if (toText) {
        if (!/^\d+$/.test(toText) || Number(toText) < 1 || Number(toText) > 10000) return { error: 'error_round_number' };
        rounds.to = Number(toText);
      }
      if (rounds.from !== undefined && rounds.to !== undefined && rounds.from > rounds.to) {
        return { error: 'error_round_order' };
      }
      payload.rounds = rounds;
    } else if (s.roundsMode === 'list') {
      const list = parseRoundList(s.roundsList);
      if (list.error) return list;
      payload.rounds = list.rounds;
    } else if (s.roundsMode !== 'all') {
      return { error: 'error_round_number' };
    }
    const options = {
      useLedgerObservations: s.useLedgerObservations !== false,
      useRawSnapshots: s.useRawSnapshots !== false,
      includeManualObservations: s.includeManualObservations !== false,
      playerMode: PLAYER_MODE_KEYS[s.playerMode] ? s.playerMode : 'auto',
      playerAttribution: ATTRIBUTION_KEYS[s.playerAttribution] ? s.playerAttribution : 'observed',
      causalPrior: CAUSAL_PRIOR_KEYS[s.causalPrior] ? s.causalPrior : 'prefix'
    };
    for (const [field, key] of [
      ['teamObservationSigma', 'error_sigma'],
      ['playerObservationSigma', 'error_sigma'],
      ['manualObservationSigma', 'error_sigma'],
      ['callerObservationSigma', 'error_sigma']
    ]) {
      const checked = parseOptionalPositiveNumber(s[field], key);
      if (checked.error) return { error: checked.error };
      if (checked.value !== undefined) options[field] = checked.value;
    }
    payload.options = options;
    const custom = parseCustomJson(s.customJson);
    if (custom.error) return custom;
    if (custom.value.priors !== undefined) payload.priors = custom.value.priors;
    if (custom.value.observations !== undefined) payload.observations = custom.value.observations;
    const config = { useIntervalCalibration: s.useCalibration !== false };
    if (custom.value.config !== undefined) Object.assign(config, custom.value.config);
    payload.config = config;
    return { payload };
  }

  function createController(ctx) {
    const { getState, api, paint, toast } = ctx;
    const callPaint = () => {
      try {
        if (typeof paint === 'function') paint();
      } catch {}
    };
    const notify = typeof toast === 'function' ? toast : () => {};

    async function run() {
      const st = getState();
      const s = ensure(st);
      const features = featuresOf(st);
      if (!features.smoothing) {
        s.error = keyStr('economySessionSmooth.error_feature_missing');
        callPaint();
        return null;
      }
      if (typeof api?.economyLiveSessionSmooth !== 'function') {
        s.error = keyStr('economySessionSmooth.error_unavailable');
        callPaint();
        return null;
      }
      if (s.loading) return null;
      const built = buildRequest(st);
      if (built.error) {
        s.error = keyStr(`economySessionSmooth.${built.error}`);
        callPaint();
        return null;
      }
      s.loading = true;
      s.error = '';
      s.notice = '';
      callPaint();
      try {
        const raw = await api.economyLiveSessionSmooth(built.payload);
        s.result = Shape?.shapeSessionSmoothResult ? Shape.shapeSessionSmoothResult(raw) : raw;
        s.lastRequest = built.payload;
        s.notice = keyStr('economySessionSmooth.notice_done', {
          rounds: s.result?.rounds?.length ?? 0,
          sessionId: s.result?.sessionId || built.payload.sessionId
        });
        notify(s.notice, 'ok');
        return s.result;
      } catch (error) {
        s.error = redactError(error);
        return null;
      } finally {
        s.loading = false;
        callPaint();
      }
    }

    function reset() {
      const st = getState();
      st.sessionSmooth = defaultState();
      callPaint();
    }

    function setSession(sessionId) {
      const st = getState();
      const s = ensure(st);
      s.sessionId = String(sessionId || '').trim();
      callPaint();
    }

    return { run, reset, setSession, buildRequest };
  }

  function createUI({ controller, store, paint }) {
    if (!el) return { card: () => null };
    const rerender = () => {
      try {
        if (typeof paint === 'function') paint();
      } catch {}
    };
    const update = (field, value) => {
      const current = store();
      ensure(current)[field] = value;
      rerender();
    };

    function fmtMoney(value) {
      if (value === null || value === undefined || !Number.isFinite(Number(value))) {
        return keyStr('economySessionSmooth.unknown');
      }
      return Shape?.formatMoney ? Shape.formatMoney(Number(value)) : `$${Math.round(Number(value))}`;
    }

    function formatRounds(list) {
      return Array.isArray(list) && list.length ? list.join(', ') : keyStr('economySessionSmooth.none');
    }

    function bandRow(label, band) {
      const b = band || {};
      return el(
        'div',
        { class: 'econ-kv-row' },
        el('span', { class: 'econ-kv-label' }, label),
        el('span', { class: 'econ-kv-value' }, `${fmtMoney(b.point)} (${fmtMoney(b.low)} – ${fmtMoney(b.high)})`)
      );
    }

    function selectField(labelKey, value, options, onchange, disabled = false) {
      return el(
        'label',
        { class: 'econ-field' },
        el('span', {}, L(labelKey)),
        el(
          'select',
          {
            'aria-label': keyStr(labelKey),
            disabled: disabled ? true : undefined,
            onchange: event => onchange(event.target.value)
          },
          ...options.map(([optionValue, optionKey]) =>
            el('option', { value: optionValue, selected: value === optionValue ? true : undefined }, L(optionKey))
          )
        )
      );
    }

    function checkboxField(labelKey, checked, onchange, disabled = false) {
      return el(
        'label',
        { class: 'econ-field econ-session-smooth-check' },
        el('input', {
          type: 'checkbox',
          checked: checked ? true : undefined,
          disabled: disabled ? true : undefined,
          onchange: event => onchange(event.target.checked)
        }),
        el('span', {}, L(labelKey))
      );
    }

    function textField(labelKey, value, oninput, { placeholder = '', disabled = false, type = 'text', list = null, min = null, step = null } = {}) {
      return el(
        'label',
        { class: 'econ-field' },
        el('span', {}, L(labelKey)),
        el('input', {
          type,
          list: list || undefined,
          min,
          step,
          placeholder: placeholder || undefined,
          'aria-label': keyStr(labelKey),
          value: String(value ?? ''),
          disabled: disabled ? true : undefined,
          oninput: event => oninput(event.target.value)
        })
      );
    }

    function segmentList(result) {
      const segments = result.segments || [];
      if (!segments.length) return null;
      return el(
        'div',
        { class: 'econ-session-smooth-segments' },
        el('h4', {}, L('economySessionSmooth.segments_title')),
        ...segments.map(segment =>
          el(
            'div',
            { class: 'econ-session-smooth-segment' },
            el(
              'b',
              {},
              keyStr('economySessionSmooth.segment_label', {
                index: (segment.index ?? 0) + 1,
                from: segment.fromRound ?? '?',
                to: segment.toRound ?? '?',
                roundCount: segment.roundCount ?? 0
              })
            ),
            el('span', { class: 'econ-round-tag' }, segment.playerMode ? L('economySessionSmooth.result_chip_player') : L('economySessionSmooth.result_chip_team')),
            segment.exactPlayerCaps ? el('span', { class: 'econ-round-tag' }, L('economySessionSmooth.result_chip_exact_caps')) : null,
            segment.unknownSlots > 0
              ? el('span', { class: 'econ-round-tag warn' }, keyStr('economySessionSmooth.result_chip_unknown_slots', { count: segment.unknownSlots }))
              : null,
            el(
              'span',
              { class: 'hint' },
              keyStr('economySessionSmooth.segment_meta', {
                method: segment.method || '—',
                known: segment.knownPlayers ?? 0,
                unknown: segment.unknownSlots ?? 0
              })
            )
          )
        )
      );
    }

    function rosterView(result) {
      const roster = result.roster || [];
      return el(
        'div',
        { class: 'econ-session-smooth-roster' },
        el('h4', {}, L('economySessionSmooth.roster_title')),
        roster.length
          ? el(
              'div',
              { class: 'econ-session-smooth-roster-grid' },
              ...roster.map(entry =>
                el(
                  'div',
                  { class: 'econ-session-smooth-roster-entry' },
                  el('b', {}, entry.label),
                  el('span', { class: 'hint' }, entry.playerId || ''),
                  el(
                    'span',
                    { class: 'hint' },
                    keyStr('economySessionSmooth.roster_entry', {
                      label: entry.label,
                      sources: (entry.sources || []).join(', ') || keyStr('economySessionSmooth.unknown')
                    })
                  )
                )
              )
            )
          : el('div', { class: 'hint' }, L('economySessionSmooth.roster_empty'))
      );
    }

    function roundView(round) {
      const chips = [];
      if (round.evidenceClass && EVIDENCE_KEYS[round.evidenceClass]) {
        chips.push(el('span', { class: 'econ-round-tag' }, L(EVIDENCE_KEYS[round.evidenceClass])));
      }
      if (round.statePrior) chips.push(el('span', { class: 'econ-round-tag' }, L('economySessionSmooth.state_prior_chip')));
      if (round.hasObservation) chips.push(el('span', { class: 'econ-round-tag' }, L('economySessionSmooth.observation_chip')));
      if (round.exactPlayerCaps) chips.push(el('span', { class: 'econ-round-tag' }, L('economySessionSmooth.result_chip_exact_caps')));
      return el(
        'div',
        { class: 'econ-session-smooth-round' },
        el(
          'div',
          { class: 'econ-suggestion-head' },
          el('b', {}, keyStr('economySessionSmooth.round_label', { round: round.round ?? '?' })),
          ...chips
        ),
        el('h4', {}, L('economySessionSmooth.team_channel')),
        el(
          'div',
          { class: 'econ-kv-grid' },
          bandRow(L('economySessionSmooth.metric_pre_buy'), round.preBuyMoney),
          bandRow(L('economySessionSmooth.metric_post_buy'), round.postBuyMoney),
          bandRow(L('economySessionSmooth.metric_spent'), round.spent),
          bandRow(L('economySessionSmooth.metric_end_cash'), round.endCash)
        ),
        (round.players || []).length
          ? el(
              'div',
              { class: 'econ-session-smooth-players' },
              el('h4', {}, L('economySessionSmooth.player_channel')),
              el(
                'div',
                { class: 'econ-session-smooth-player-grid' },
                ...round.players.map(player => {
                  const label = player.unknownSlot
                    ? L('economySessionSmooth.unknown_slot_label')
                    : player.label || keyStr('economySessionSmooth.unknown');
                  const tags = [];
                  if (player.unknownSlot) tags.push(el('span', { class: 'econ-round-tag warn' }, L('economySessionSmooth.unknown_slot_chip')));
                  if (player.hasObservation) tags.push(el('span', { class: 'econ-round-tag' }, L('economySessionSmooth.observation_chip')));
                  return el(
                    'div',
                    { class: `econ-session-smooth-player${player.unknownSlot ? ' is-unknown' : ''}` },
                    el(
                      'div',
                      { class: 'econ-suggestion-head' },
                      el('b', {}, label),
                      ...tags,
                      el(
                        'span',
                        { class: 'hint' },
                        keyStr('economySessionSmooth.player_income', { amount: fmtMoney(player.income) })
                      )
                    ),
                    ...['preBuyMoney', 'postBuyMoney', 'spent', 'endCash'].map(field =>
                      bandRow(
                        L(
                          field === 'preBuyMoney'
                            ? 'economySessionSmooth.metric_pre_buy'
                            : field === 'postBuyMoney'
                              ? 'economySessionSmooth.metric_post_buy'
                              : field === 'spent'
                                ? 'economySessionSmooth.metric_spent'
                                : 'economySessionSmooth.metric_end_cash'
                        ),
                        player[field]
                      )
                    )
                  );
                })
              )
            )
          : null,
        (round.assumptions || []).length
          ? el('div', { class: 'hint' }, ...(round.assumptions || []).map(note => el('div', { class: 'econ-assumption' }, note)))
          : null
      );
    }

    function resultView(result) {
      const evidence = result.evidence || {};
      const versions = result.versions || {};
      const selection = result.selection || {};
      const selectionText =
        selection.mode === 'range'
          ? `${selection.from ?? '…'}–${selection.to ?? '…'} (${formatRounds(selection.rounds)})`
          : `${keyStr(`economySessionSmooth.selection_mode_${selection.mode}`)}: ${formatRounds(selection.rounds)}`;
      return el(
        'div',
        { class: 'econ-session-smooth-result' },
        el(
          'div',
          { class: 'econ-suggestion-head econ-session-smooth-result-head' },
          el('b', {}, L('economySessionSmooth.result_title')),
          el('span', { class: 'econ-basis basis-speculative' }, L('economySessionSmooth.result_chip_non_causal')),
          result.deterministic ? el('span', { class: 'econ-round-tag' }, L('economySessionSmooth.result_chip_deterministic')) : null,
          el(
            'span',
            { class: 'econ-round-tag' },
            result.playerMode ? L('economySessionSmooth.result_chip_player') : L('economySessionSmooth.result_chip_team')
          ),
          result.exactPlayerCaps ? el('span', { class: 'econ-round-tag' }, L('economySessionSmooth.result_chip_exact_caps')) : null,
          result.mixedSegments ? el('span', { class: 'econ-round-tag warn' }, L('economySessionSmooth.result_chip_mixed')) : null,
          result.intervalCalibrationVersion
            ? el(
                'span',
                { class: 'econ-basis basis-calibrated_prior' },
                keyStr('economySessionSmooth.result_chip_calibrated', { version: result.intervalCalibrationVersion })
              )
            : null,
          result.hasUnknownSlots
            ? el(
                'span',
                { class: 'econ-round-tag warn' },
                keyStr('economySessionSmooth.result_chip_unknown_slots', { count: result.unknownSlots })
              )
            : null
        ),
        el(
          'div',
          { class: 'econ-kv-grid econ-session-smooth-meta' },
          el('div', { class: 'econ-kv-row' }, el('span', { class: 'econ-kv-label' }, L('economySessionSmooth.meta_session')), el('span', { class: 'econ-kv-value' }, result.sessionId || keyStr('economySessionSmooth.unknown'))),
          el('div', { class: 'econ-kv-row' }, el('span', { class: 'econ-kv-label' }, L('economySessionSmooth.meta_side')), el('span', { class: 'econ-kv-value' }, result.side || keyStr('economySessionSmooth.unknown'))),
          el('div', { class: 'econ-kv-row' }, el('span', { class: 'econ-kv-label' }, L('economySessionSmooth.meta_selection')), el('span', { class: 'econ-kv-value' }, selectionText)),
          el('div', { class: 'econ-kv-row' }, el('span', { class: 'econ-kv-label' }, L('economySessionSmooth.meta_available')), el('span', { class: 'econ-kv-value' }, formatRounds(result.availableRounds))),
          el(
            'div',
            { class: 'econ-kv-row' },
            el('span', { class: 'econ-kv-label' }, L('economySessionSmooth.meta_roster')),
            el(
              'span',
              { class: 'econ-kv-value' },
              keyStr('economySessionSmooth.meta_roster_value', {
                known: result.knownPlayers ?? 0,
                distinct: result.distinctKnownPlayers ?? 0,
                unknown: result.unknownSlots ?? 0
              })
            )
          ),
          el('div', { class: 'econ-kv-row' }, el('span', { class: 'econ-kv-label' }, L('economySessionSmooth.meta_causal_prior')), el('span', { class: 'econ-kv-value' }, result.causalPriorSource || 'none')),
          el(
            'div',
            { class: 'econ-kv-row' },
            el('span', { class: 'econ-kv-label' }, L('economySessionSmooth.meta_method')),
            el('span', { class: 'econ-kv-value' }, keyStr('economySessionSmooth.meta_method_value', { method: result.method || '—', version: result.version || '—' }))
          ),
          el(
            'div',
            { class: 'econ-kv-row' },
            el('span', { class: 'econ-kv-label' }, L('economySessionSmooth.evidence_sources')),
            el('span', { class: 'econ-kv-value' }, (evidence.sources || []).join(', ') || keyStr('economySessionSmooth.unknown'))
          ),
          el(
            'div',
            { class: 'econ-kv-row' },
            el('span', { class: 'econ-kv-label' }, L('economySessionSmooth.evidence_counts')),
            el(
              'span',
              { class: 'econ-kv-value' },
              keyStr('economySessionSmooth.evidence_counts_value', {
                payloads: evidence.rawPayloadCount ?? 0,
                batches: evidence.ledgerBatchCount ?? 0,
                recorded: evidence.recordedRounds ?? 0,
                selected: evidence.selectedRounds ?? 0,
                prior: evidence.causalPriorRounds ?? 0,
                caller: evidence.callerPriorRounds ?? 0
              })
            )
          ),
          el(
            'div',
            { class: 'econ-kv-row' },
            el('span', { class: 'econ-kv-label' }, L('economySessionSmooth.evidence_manual_label')),
            el(
              'span',
              { class: 'econ-kv-value' },
              evidence.manualOverrideActive ? L('economySessionSmooth.evidence_manual_active') : L('economySessionSmooth.evidence_manual_inactive')
            )
          ),
          el(
            'div',
            { class: 'econ-kv-row' },
            el('span', { class: 'econ-kv-label' }, L('economySessionSmooth.version_label')),
            el(
              'span',
              { class: 'econ-kv-value' },
              keyStr('economySessionSmooth.version_value', {
                ruleset: versions.rulesetVersion || '—',
                calibration: versions.calibrationVersion || '—',
                behavior: versions.behaviorVersion || '—',
                model: versions.modelSource || '—'
              })
            )
          )
        ),
        segmentList(result),
        rosterView(result),
        el('h4', {}, L('economySessionSmooth.rounds_title')),
        ...(result.rounds || []).map(roundView),
        (result.assumptions || []).length
          ? el(
              'div',
              { class: 'econ-session-smooth-notes' },
              el('h4', {}, L('economySessionSmooth.assumptions_title')),
              ...(result.assumptions || []).map(note => el('div', { class: 'econ-assumption' }, note))
            )
          : null,
        el(
          'div',
          { class: 'econ-session-smooth-notes' },
          el('h4', {}, L('economySessionSmooth.unknowns_title')),
          (result.unknowns || []).length
            ? el('ul', { class: 'econ-unknown-list' }, ...(result.unknowns || []).map(item => el('li', {}, item)))
            : el('div', { class: 'hint' }, L('economySessionSmooth.unknowns_empty'))
        )
      );
    }

    function card(st) {
      const s = ensure(st);
      const features = featuresOf(st);
      const activeId = activeSessionId(st);
      const selectedId = String(s.sessionId || '').trim() || activeId;
      const historical = isHistorical(st, selectedId);
      const sessions = Array.isArray(st.sessions) ? st.sessions : [];
      const disabled = !!s.loading || !features.smoothing;
      const children = [
        el(
          'div',
          { class: 'econ-card-head' },
          el('h3', {}, L('economySessionSmooth.title')),
          el('span', { class: 'econ-round-tag' }, L('economySessionSmooth.non_causal_tag')),
          !features.smoothing ? el('span', { class: 'pill warn' }, L('economySessionSmooth.feature_missing_pill')) : null
        ),
        el('div', { class: 'warn-box' }, L('economySessionSmooth.non_causal_warning')),
        el('div', { class: 'info-box econ-session-smooth-note' }, L('economySessionSmooth.limits_note')),
        !features.smoothing ? el('div', { class: 'warn-box' }, L('economySessionSmooth.feature_missing')) : null,
        !selectedId ? el('div', { class: 'info-box' }, L('economySessionSmooth.no_session_hint')) : null,
        selectedId ? el('div', { class: 'hint' }, L(historical ? 'economySessionSmooth.read_only_historical' : 'economySessionSmooth.read_only_active')) : null,
        el(
          'div',
          { class: 'econ-session-smooth-controls' },
          textField(
            'economySessionSmooth.session_label',
            s.sessionId,
            value => update('sessionId', value),
            {
              placeholder: keyStr('economySessionSmooth.session_placeholder', { sessionId: activeId || '—' }),
              list: 'econ-session-smooth-sessions',
              disabled: !!s.loading
            }
          ),
          el(
            'datalist',
            { id: 'econ-session-smooth-sessions' },
            ...sessions.map(session => el('option', { value: session.sessionId || '' }, `${session.sessionId || ''} · ${session.mapName || session.map || ''}`))
          ),
          selectField(
            'economySessionSmooth.side_label',
            s.side || 'auto',
            [
              ['auto', 'economySessionSmooth.side_auto'],
              ['CT', 'economySessionSmooth.side_ct'],
              ['T', 'economySessionSmooth.side_t']
            ],
            value => update('side', value),
            disabled
          ),
          selectField(
            'economySessionSmooth.rounds_label',
            ROUNDS_MODES[s.roundsMode] ? s.roundsMode : 'all',
            Object.entries(ROUNDS_MODES),
            value => update('roundsMode', value),
            disabled
          )
        )
      ];
      if (s.roundsMode === 'range') {
        children.push(
          el(
            'div',
            { class: 'econ-session-smooth-controls' },
            textField('economySessionSmooth.rounds_from_label', s.roundsFrom, value => update('roundsFrom', value), {
              type: 'number',
              min: 1,
              step: 1,
              disabled
            }),
            textField('economySessionSmooth.rounds_to_label', s.roundsTo, value => update('roundsTo', value), {
              type: 'number',
              min: 1,
              step: 1,
              disabled
            })
          )
        );
      } else if (s.roundsMode === 'list') {
        children.push(
          el(
            'div',
            { class: 'econ-session-smooth-controls' },
            textField('economySessionSmooth.rounds_list_label', s.roundsList, value => update('roundsList', value), {
              placeholder: keyStr('economySessionSmooth.rounds_list_placeholder'),
              disabled
            })
          )
        );
      }
      children.push(
        el(
          'div',
          { class: 'econ-session-smooth-controls' },
          selectField(
            'economySessionSmooth.player_mode_label',
            PLAYER_MODE_KEYS[s.playerMode] ? s.playerMode : 'auto',
            Object.entries(PLAYER_MODE_KEYS),
            value => update('playerMode', value),
            disabled
          ),
          selectField(
            'economySessionSmooth.attribution_label',
            ATTRIBUTION_KEYS[s.playerAttribution] ? s.playerAttribution : 'observed',
            Object.entries(ATTRIBUTION_KEYS),
            value => update('playerAttribution', value),
            disabled
          ),
          selectField(
            'economySessionSmooth.causal_prior_label',
            CAUSAL_PRIOR_KEYS[s.causalPrior] ? s.causalPrior : 'prefix',
            Object.entries(CAUSAL_PRIOR_KEYS),
            value => update('causalPrior', value),
            disabled
          )
        ),
        el(
          'div',
          { class: 'econ-session-smooth-controls econ-session-smooth-toggles' },
          checkboxField('economySessionSmooth.ev_raw_label', s.useRawSnapshots !== false, value => update('useRawSnapshots', value), disabled),
          checkboxField('economySessionSmooth.ev_ledger_label', s.useLedgerObservations !== false, value => update('useLedgerObservations', value), disabled),
          checkboxField('economySessionSmooth.ev_manual_label', s.includeManualObservations !== false, value => update('includeManualObservations', value), disabled),
          checkboxField('economySessionSmooth.interval_calibration_label', s.useCalibration !== false, value => update('useCalibration', value), disabled)
        ),
        el(
          'details',
          { class: 'econ-session-smooth-advanced' },
          el('summary', {}, L('economySessionSmooth.advanced_title')),
          el(
            'div',
            { class: 'econ-session-smooth-controls' },
            textField('economySessionSmooth.sigma_team_label', s.teamObservationSigma, value => update('teamObservationSigma', value), {
              type: 'number',
              min: 0,
              step: 10,
              placeholder: '450',
              disabled
            }),
            textField('economySessionSmooth.sigma_player_label', s.playerObservationSigma, value => update('playerObservationSigma', value), {
              type: 'number',
              min: 0,
              step: 10,
              placeholder: '250',
              disabled
            }),
            textField('economySessionSmooth.sigma_manual_label', s.manualObservationSigma, value => update('manualObservationSigma', value), {
              type: 'number',
              min: 0,
              step: 50,
              placeholder: '1000',
              disabled
            }),
            textField('economySessionSmooth.sigma_caller_label', s.callerObservationSigma, value => update('callerObservationSigma', value), {
              type: 'number',
              min: 0,
              step: 10,
              placeholder: keyStr('economySessionSmooth.sigma_caller_placeholder'),
              disabled
            })
          ),
          el(
            'label',
            { class: 'econ-field econ-session-smooth-json-field' },
            el('span', {}, L('economySessionSmooth.custom_json_label')),
            el(
              'textarea',
              {
                rows: '3',
                placeholder: keyStr('economySessionSmooth.custom_json_placeholder'),
                'aria-label': keyStr('economySessionSmooth.custom_json_label'),
                disabled: disabled ? true : undefined,
                oninput: event => update('customJson', event.target.value)
              },
              String(s.customJson ?? '')
            )
          )
        ),
        el(
          'div',
          { class: 'econ-card-actions econ-session-smooth-actions' },
          el(
            'button',
            { class: 'btn primary', type: 'button', disabled: disabled ? true : undefined, onclick: () => controller.run() },
            s.loading ? el('span', { class: 'spinner' }) : null,
            L('economySessionSmooth.run_button')
          ),
          el(
            'button',
            { class: 'btn', type: 'button', disabled: s.loading ? true : undefined, onclick: () => controller.reset() },
            L('economySessionSmooth.reset_button')
          )
        ),
        s.error ? el('div', { class: 'err-box' }, s.error) : null,
        s.notice ? el('div', { class: 'hint econ-session-smooth-notice' }, s.notice) : null,
        s.result ? resultView(s.result) : null
      );
      return el('section', { class: 'card econ-card econ-session-smooth-card' }, ...children.filter(Boolean));
    }

    return { card };
  }

  return {
    defaultState,
    ensure,
    featuresOf,
    activeSessionId,
    isHistorical,
    parseRoundList,
    parseCustomJson,
    buildRequest,
    createController,
    createUI
  };
})();

if (typeof globalThis !== 'undefined') globalThis.EconomySessionSmooth = EconomySessionSmooth;
if (typeof module !== 'undefined' && module.exports) module.exports = EconomySessionSmooth;
