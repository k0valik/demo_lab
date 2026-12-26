/* global economyApi, EconomyShape, document, globalThis, module, I18n, trText */
'use strict';
// Compact always-on-top Economy companion renderer. Shares EconomyShape with the main Economy page
// and talks only through the restricted economyApi preload. Pin/close actions go through main IPC;
// closing this window never stops the sidecar or the live companion state.
const EconomyPopoutUI = (() => {
  const Shape = typeof EconomyShape !== 'undefined' ? EconomyShape : null;
  const CAVEAT =
    'CS2 exclusive fullscreen on Windows may cover this always-on-top window. Use borderless/windowed fullscreen or a second monitor.';
  const CAPTURE_CONFIRM = {
    start: 'Start OBS display capture? The sidecar will launch or connect to OBS and capture display frames locally.',
    stop: 'Stop OBS display capture? A managed OBS process will be closed by the sidecar.',
    screenshot: 'Capture an OBS screenshot frame now?'
  };
  const T = text => (typeof trText === 'function' ? trText(text) : text);
  let listenersAttached = false;
  let refreshPromise = null;
  let i18nReady = false;
  const state = {
    status: null,
    snapshot: null,
    shaped: null,
    popoutState: null,
    error: '',
    loading: true,
    busy: '',
    capture: {
      supported: null,
      status: null,
      preflight: null,
      preflightLoading: false,
      frames: [],
      framesSessionId: '',
      selectedFrameId: null,
      selectedSessionId: '',
      selectedImage: null,
      thumbs: {},
      busy: '',
      error: '',
      notice: '',
      framesError: '',
      pendingConfirm: null
    }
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
      else if (key === 'title' || key === 'aria-label' || key === 'alt' || key === 'placeholder') {
        node.setAttribute(key, typeof value === 'string' ? T(value) : value === true ? '' : String(value));
      } else node.setAttribute(key, value === true ? '' : String(value));
    }
    for (const child of children.flat(Infinity)) {
      if (child === null || child === undefined || child === false) continue;
      node.append(child && child.nodeType ? child : document.createTextNode(typeof child === 'string' ? T(child) : String(child)));
    }
    return node;
  }

  async function initI18n() {
    if (i18nReady) return;
    i18nReady = true;
    try {
      if (typeof I18n === 'undefined' || typeof economyApi?.getI18n !== 'function') return;
      const info = await economyApi.getI18n();
      if (!info || !info.catalog) return;
      const lang = I18n.resolveLanguage(info.forcedLanguage || info.language || '', info.systemLocale);
      I18n.init(info.catalog, { language: lang, locale: info.systemLocale });
      render();
    } catch {}
  }

  function applyStatus(status) {
    if (!status || typeof status !== 'object') return;
    state.status = status;
    if (typeof status.captureSupported === 'boolean') state.capture.supported = status.captureSupported;
    if (status.capture && typeof status.capture === 'object' && Shape?.shapeCaptureStatus) {
      applyCaptureStatus(status.capture);
    }
    if (state.snapshot) state.shaped = Shape ? Shape.shapeSnapshot(state.snapshot, { warnings: status.warnings }) : null;
  }

  function applyCaptureStatus(raw) {
    if (!raw || typeof raw !== 'object' || !Shape?.shapeCaptureStatus) return;
    const shaped = Shape.shapeCaptureStatus(raw);
    if (!shaped) return;
    state.capture.status = shaped;
    if (shaped.lastFrame) handleCaptureFrame(shaped.lastFrame);
  }

  function handleCaptureFrame(raw) {
    if (!raw || typeof raw !== 'object' || !Shape?.shapeCaptureFrame) return;
    const frame = Shape.shapeCaptureFrame(raw);
    if (!frame) return;
    if (frame.imageData && Shape.isSafeImageDataUri?.(frame.imageData)) {
      state.capture.thumbs[captureFrameKey(frame.sessionId, frame.frameId)] = frame.imageData;
    }
    const frames = Array.isArray(state.capture.frames) ? state.capture.frames : [];
    const index = frames.findIndex(item => item.frameId === frame.frameId && item.sessionId === frame.sessionId);
    const previousLatest = frames.length ? frames[frames.length - 1].frameId : null;
    const merged = { ...(index >= 0 ? frames[index] : {}), ...frame };
    if (index >= 0) frames[index] = merged;
    else frames.push(merged);
    frames.sort((a, b) => (a.frameId ?? 0) - (b.frameId ?? 0));
    state.capture.frames = frames;
    if (state.capture.selectedFrameId === null || state.capture.selectedFrameId === undefined || state.capture.selectedFrameId === previousLatest) {
      state.capture.selectedFrameId = frame.frameId;
      state.capture.selectedSessionId = frame.sessionId || '';
      if (frame.imageData) state.capture.selectedImage = frame.imageData;
    }
    if (state.capture.selectedFrameId === frame.frameId && state.capture.selectedSessionId === (frame.sessionId || '') && !frame.imageData) {
      loadCaptureImage(frame.frameId, false, frame.sessionId);
    }
  }

  function applySnapshot(snapshot) {
    state.snapshot = snapshot || null;
    state.shaped = Shape && snapshot ? Shape.shapeSnapshot(snapshot, { warnings: state.status?.warnings }) : null;
  }

  function handleUpdate(payload) {
    if (!payload || typeof payload !== 'object') return;
    if (payload.status) applyStatus(payload.status);
    if (Object.prototype.hasOwnProperty.call(payload, 'snapshot')) applySnapshot(payload.snapshot);
    if (payload.type === 'capture.status' && payload.capture) applyCaptureStatus(payload.capture);
    if (payload.type === 'capture.frame' && payload.frame) handleCaptureFrame(payload.frame);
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
      economyApi?.onCaptureStatus?.(status => {
        applyCaptureStatus(status);
        render();
      });
      economyApi?.onCaptureFrame?.(frame => {
        handleCaptureFrame(frame);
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
        await initI18n();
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
          if (typeof economyApi?.captureStatus === 'function' && state.capture.supported !== false) {
            await refreshCapture({ quiet: true });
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

  function captureError(error) {
    if (Shape?.captureErrorMessage) return Shape.captureErrorMessage(error);
    return error?.message || String(error);
  }

  function captureFrameKey(sessionId, frameId) {
    return `${sessionId || ''}:${frameId}`;
  }

  function startBlockedReason() {
    const guard = state.status?.captureGuard || null;
    if (!guard?.startBlocked) return '';
    return captureError({ code: guard.reasonCode, message: guard.reason });
  }

  async function loadCaptureImage(frameId, thumb, sessionId) {
    if (typeof economyApi?.captureFrameGet !== 'function') return;
    const key = captureFrameKey(sessionId, frameId);
    if (thumb && state.capture.thumbs[key]) return;
    if (
      !thumb &&
      state.capture.selectedImage &&
      state.capture.selectedFrameId === frameId &&
      state.capture.selectedSessionId === (sessionId || '')
    ) {
      return;
    }
    try {
      const params = { frameId, includeImage: true };
      if (sessionId) params.sessionId = sessionId;
      const result = await economyApi.captureFrameGet(params);
      const frame = Shape?.shapeCaptureFrame ? Shape.shapeCaptureFrame(result) : result;
      const data = frame?.imageData;
      if (Shape?.isSafeImageDataUri && !Shape.isSafeImageDataUri(data)) throw new Error('Captured frame image is invalid.');
      state.capture.thumbs[key] = data;
      if (state.capture.selectedFrameId === frameId && state.capture.selectedSessionId === (sessionId || '')) state.capture.selectedImage = data;
      const keys = Object.keys(state.capture.thumbs);
      if (keys.length > 8) for (const oldKey of keys.slice(0, keys.length - 8)) delete state.capture.thumbs[oldKey];
      render();
    } catch (error) {
      if (!thumb) {
        state.capture.framesError = captureError(error);
        render();
      }
    }
  }

  async function refreshCaptureFrames({ quiet = true } = {}) {
    if (typeof economyApi?.captureFrames !== 'function') return;
    try {
      const raw = await economyApi.captureFrames({});
      const result = Shape?.shapeCaptureFrames ? Shape.shapeCaptureFrames(raw) : raw || { frames: [] };
      state.capture.frames = result.frames || [];
      state.capture.framesSessionId = result.sessionId || state.capture.framesSessionId;
      state.capture.framesError = '';
      const frames = state.capture.frames;
      if (!frames.length) {
        state.capture.selectedFrameId = null;
        state.capture.selectedSessionId = '';
        state.capture.selectedImage = null;
        return;
      }
      if (!frames.some(frame => frame.frameId === state.capture.selectedFrameId && (!state.capture.selectedSessionId || frame.sessionId === state.capture.selectedSessionId))) {
        const latest = frames[frames.length - 1];
        state.capture.selectedFrameId = latest.frameId;
        state.capture.selectedSessionId = latest.sessionId || '';
        state.capture.selectedImage = state.capture.thumbs[captureFrameKey(latest.sessionId, latest.frameId)] || null;
      }
      const selected = frames.find(frame => frame.frameId === state.capture.selectedFrameId);
      const selectedKey = selected ? captureFrameKey(selected.sessionId, selected.frameId) : '';
      if (selected && !state.capture.thumbs[selectedKey]) await loadCaptureImage(selected.frameId, false, selected.sessionId);
      else if (selected && state.capture.thumbs[selectedKey]) state.capture.selectedImage = state.capture.thumbs[selectedKey];
      const recent = frames.slice(-3);
      for (const frame of recent) {
        if (!state.capture.thumbs[captureFrameKey(frame.sessionId, frame.frameId)]) await loadCaptureImage(frame.frameId, true, frame.sessionId);
      }
    } catch (error) {
      if (!quiet) state.capture.framesError = captureError(error);
    } finally {
      if (!quiet) render();
    }
  }

  async function refreshCapture({ quiet = false } = {}) {
    const cap = state.capture;
    if (typeof economyApi?.captureStatus !== 'function' || cap.supported === false) return;
    try {
      const raw = await economyApi.captureStatus();
      if (raw) applyCaptureStatus(raw);
      if (cap.supported !== false) await refreshCaptureFrames({ quiet: true });
      if (!quiet) render();
    } catch (error) {
      cap.error = captureError(error);
      if (!quiet) render();
    }
  }

  function selectCaptureFrame(frameId) {
    const id = Number(frameId);
    const frame = state.capture.frames.find(item => item.frameId === id);
    if (!frame) return;
    state.capture.selectedFrameId = id;
    state.capture.selectedSessionId = frame.sessionId || '';
    state.capture.framesError = '';
    const key = captureFrameKey(frame.sessionId, id);
    if (state.capture.thumbs[key]) {
      state.capture.selectedImage = state.capture.thumbs[key];
      render();
    } else {
      state.capture.selectedImage = null;
      loadCaptureImage(id, false, frame.sessionId);
    }
  }

  async function runCapturePreflight() {
    if (typeof economyApi?.capturePreflight !== 'function' || state.capture.preflightLoading) return;
    state.capture.preflightLoading = true;
    state.capture.error = '';
    state.capture.notice = '';
    render();
    try {
      const raw = await economyApi.capturePreflight();
      state.capture.preflight = Shape?.shapeCapturePreflight ? Shape.shapeCapturePreflight(raw) : raw;
      state.capture.notice = state.capture.preflight?.hlaeDetected
        ? 'Preflight detected HLAE markers; close HLAE and start CS2 cleanly.'
        : 'Preflight complete (best-effort guard).';
    } catch (error) {
      state.capture.error = captureError(error);
    } finally {
      state.capture.preflightLoading = false;
      render();
    }
  }

  function requestCaptureAction(action) {
    if (!CAPTURE_CONFIRM[action] || state.capture.busy) return;
    if (action === 'start' && state.status?.captureGuard?.startBlocked) {
      state.capture.error = startBlockedReason();
      render();
      return;
    }
    state.capture.pendingConfirm = { action, message: CAPTURE_CONFIRM[action] };
    render();
  }

  function cancelCaptureAction() {
    state.capture.pendingConfirm = null;
    render();
  }

  async function performCaptureAction(action) {
    const fnName =
      action === 'start'
        ? 'captureStart'
        : action === 'stop'
          ? 'captureStop'
          : action === 'screenshot'
            ? 'captureScreenshot'
            : null;
    if (!fnName || typeof economyApi?.[fnName] !== 'function') return;
    state.capture.busy = action;
    state.capture.error = '';
    state.capture.notice = '';
    render();
    try {
      const result = await economyApi[fnName]();
      if (action === 'screenshot') {
        handleCaptureFrame(result);
        const latest = Shape?.shapeCaptureFrame ? Shape.shapeCaptureFrame(result) : result;
        if (latest?.frameId) {
          state.capture.selectedFrameId = latest.frameId;
          state.capture.selectedSessionId = latest.sessionId || '';
          if (latest.imageData) state.capture.selectedImage = latest.imageData;
          else loadCaptureImage(latest.frameId, false, latest.sessionId);
        }
        state.capture.notice = 'Screenshot captured.';
      } else {
        if (result) applyCaptureStatus(result);
        state.capture.notice = action === 'start' ? 'Capture started.' : 'Capture stopped.';
      }
      await refreshCaptureFrames({ quiet: true });
      if (typeof economyApi?.captureStatus === 'function') {
        const raw = await economyApi.captureStatus();
        if (raw) applyCaptureStatus(raw);
      }
    } catch (error) {
      state.capture.error = captureError(error);
    } finally {
      state.capture.busy = '';
      render();
    }
  }

  function confirmCaptureAction() {
    const pending = state.capture.pendingConfirm;
    if (!pending) return;
    state.capture.pendingConfirm = null;
    return performCaptureAction(pending.action);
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

  function renderFoundationCard() {
    const shaped = state.shaped;
    if (!shaped) return null;
    const estimates = shaped.economyEstimates || [];
    const forecasts = shaped.economyForecasts || [];
    const observations = shaped.economyObservations || null;
    const adaptive = shaped.economyAdaptive || null;
    const overlay = shaped.behaviorOverlay || null;
    const legacyEnemy = shaped.enemyEconomy || null;
    if (!estimates.length && !forecasts.length && !observations && !adaptive && !overlay && !legacyEnemy) return null;
    const children = [el('h2', {}, 'Generic estimates & forecast')];
    const subjectLabel = estimate => {
      if (estimate.subjectKind === 'ownTeam') return 'Own team';
      if (estimate.subjectKind === 'enemyTeam') return 'Enemy team';
      if (estimate.subjectKind === 'localPlayer') return 'Local player';
      if (estimate.subjectKind === 'team') return estimate.side ? `Team ${estimate.side}` : 'Team';
      if (estimate.subjectKind === 'player') return estimate.name || estimate.playerId || 'Player';
      return 'Unknown';
    };
    const basisBadge = info =>
      info?.basis
        ? el('span', { class: `pop-basis basis-${info.basis}` }, info.basisLabel || info.basis)
        : null;
    const metricView = metric => {
      const point = metric.point !== null && metric.point !== undefined ? Shape.formatMoney(metric.point) : 'Unknown';
      const interval =
        metric.low !== null && metric.high !== null && (metric.low !== metric.point || metric.high !== metric.point)
          ? ` (${Shape.formatMoney(metric.low)} – ${Shape.formatMoney(metric.high)})`
          : '';
      return kvRow(metric.label || metric.key, `${point}${interval}`, null);
    };
    const estimateView = estimate =>
      el(
        'div',
        { class: 'pop-team' },
        el(
          'div',
          { class: 'pop-team-head' },
          el('b', {}, subjectLabel(estimate)),
          estimate.side ? el('span', { class: `pop-team-side ${estimate.side}` }, estimate.side) : null,
          estimate.round !== null && estimate.round !== undefined ? el('span', { class: 'pop-note' }, `R${estimate.round}`) : null,
          badge(estimate.info),
          basisBadge(estimate.info)
        ),
        el(
          'div',
          { class: 'pop-kv-list' },
          ...(estimate.metrics || []).slice(0, 4).map(metric => metricView(metric))
        ),
        ...(estimate.tags || []).slice(0, 1).map(tag =>
          el(
            'div',
            { class: 'pop-note' },
            `${tag.label}: ${tag.point || 'Unknown'}${tag.distribution?.length ? ` (${tag.distribution.slice(0, 4).map(item => `${item.label} ${Math.round(item.value * 100)}%`).join(' · ')})` : ''}`
          )
        ),
        estimate.isSpeculative ? el('div', { class: 'pop-warn' }, 'Speculative') : null
      );
    for (const estimate of estimates.slice(0, 3)) children.push(estimateView(estimate));
    if (!estimates.length && legacyEnemy) {
      children.push(
        el(
          'div',
          { class: 'pop-team' },
          el(
            'div',
            { class: 'pop-team-head' },
            el('b', {}, 'Enemy team'),
            badge(legacyEnemy.info)
          ),
          el(
            'div',
            { class: 'pop-kv-list' },
            ...(legacyEnemy.metrics || []).slice(0, 3).map(metric =>
              kvRow(
                metric.label,
                `${Shape.formatMoney(metric.point)} (${Shape.formatMoney(metric.low)} – ${Shape.formatMoney(metric.high)})`,
                metric.info
              )
            )
          )
        )
      );
    }
    if (forecasts.length) {
      children.push(el('h4', { class: 'pop-section-title' }, 'Causal forecasts & scenarios'));
      for (const forecast of forecasts.slice(0, 2)) {
        const branches = (forecast.branches || []).slice(0, 5);
        const six = forecast.sixClassOutcome || null;
        const meta = forecast.calibrationMetadata || {};
        children.push(
          el(
            'div',
            { class: 'pop-team' },
            el(
              'div',
              { class: 'pop-team-head' },
              el('b', {}, subjectLabel(forecast)),
              el('span', { class: 'pop-note' }, `R${forecast.fromRound ?? '?'} → R${forecast.targetRound ?? '?'} · H${forecast.horizon ?? 1}`),
              badge(forecast.info),
              basisBadge(forecast.info)
            ),
            forecast.outcomeModelVersion
              ? el('div', { class: 'pop-note' }, 'Outcome model', ` ${forecast.outcomeModelVersion}`)
              : null,
            meta.intervalMode
              ? el(
                  'div',
                  { class: 'pop-note' },
                  'Expected interval',
                  ` ${meta.intervalMode.replace('_', ' ')}`,
                  meta.forecastIntervalCalibrationVersion ? ` · ${meta.forecastIntervalCalibrationVersion}` : ''
                )
              : meta.forecastIntervalCalibrationVersion
                ? el('div', { class: 'pop-note' }, 'Forecast interval calibration', ` ${meta.forecastIntervalCalibrationVersion}`)
                : null,
            six && six.hasProbabilities
              ? el(
                  'div',
                  { class: 'pop-kv-list' },
                  el('div', { class: 'pop-note' }, 'Outcome class probabilities'),
                  ...(six.classes || []).map(item =>
                    kvRow(
                      item.label || item.key,
                      item.probability === null || item.probability === undefined ? '' : `${Math.round(item.probability * 1000) / 10}%`,
                      null
                    )
                  )
                )
              : null,
            forecast.expected
              ? el(
                  'div',
                  { class: 'pop-kv' },
                  el('div', { class: 'pop-note' }, 'Expected (probability-weighted mixture)'),
                  ...(forecast.expected.metrics || []).slice(0, 1).map(metric => metricView(metric))
                )
              : null,
            ...branches.map(branch =>
              el(
                'div',
                { class: 'pop-note' },
                `${branch.scenario?.label || 'scenario'}${branch.scenario?.winner ? ` · ${branch.scenario.winner}` : ''}${
                  branch.scenario?.probability !== null && branch.scenario?.probability !== undefined
                    ? ` · ${Math.round(branch.scenario.probability * 100)}%`
                    : ''
                }${branch.isPlantedElimination ? ' · planted' : branch.isUnplantedElimination ? ' · no plant' : ''} · ${
                  branch.basisLabel || branch.basis || 'unknown'
                }${
                  branch.metrics?.find(metric => metric.key === 'nextRoundPreBuyMoney' || metric.key === 'nextPreBuyMoney')
                    ? ` · ${Shape.formatMoney(
                        (branch.metrics.find(metric => metric.key === 'nextRoundPreBuyMoney' || metric.key === 'nextPreBuyMoney') || {}).point
                      )}`
                    : ''
                }`
              )
            ),
            forecast.isSpeculative
              ? el('div', { class: 'pop-warn' }, 'Default scenario probabilities are speculative, not a learned win-probability model.')
              : forecast.outcomeModelVersion || forecast.isPrior
                ? el(
                    'div',
                    { class: 'pop-note' },
                    'Calibrated outcome model probabilities are causal corpus-calibrated estimates, not match odds or observed future outcomes.'
                  )
                : null
          )
        );
      }
    }
    if (adaptive || observations) {
      children.push(el('h4', { class: 'pop-section-title' }, 'Adaptive policy'));
      if (adaptive) {
        children.push(
          el(
            'div',
            { class: 'pop-kv-list' },
            kvRow('Policy version', adaptive.version || '—', null),
            kvRow('Online updates', String(adaptive.updates ?? 0), null),
            kvRow('Context buckets', String(adaptive.contextCount ?? 0), null)
          )
        );
      }
      if (observations) {
        children.push(
          el(
            'div',
            { class: 'pop-kv-list' },
            kvRow('Rounds', String(observations.rounds ?? 0), null),
            kvRow('Batches', String(observations.batches ?? 0), null),
            kvRow('Conflicts', String(observations.conflicts ?? 0), null),
            kvRow('Rejections', String(observations.rejections ?? 0), null)
          )
        );
      }
      if (overlay) {
        children.push(
          el(
            'div',
            { class: 'pop-note' },
            `Online behavior overlay ${overlay.version || ''} · ${overlay.observations ?? 0} obs`
          )
        );
      } else {
        children.push(el('div', { class: 'pop-note' }, 'Overlay inactive: no trusted pre-buy/spent observations yet.'));
      }
      children.push(el('div', { class: 'pop-note' }, 'Calibrated priors are transparent, not a guarantee.'));
    }
    children.push(
      el(
        'div',
        { class: 'pop-note' },
        'Saved-session post-match smoothing runs from the main Economy page (deterministic, read-only, non-causal).'
      )
    );
    return el('section', { class: 'pop-card pop-foundation-card' }, ...children.filter(Boolean));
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

  function captureStatePill(status) {
    if (!status) return el('span', { class: 'pop-status' }, 'Unavailable');
    const stateName = status.state || 'unknown';
    const cls =
      stateName === 'running'
        ? 'ok'
        : stateName === 'error' || stateName === 'blocked'
          ? 'bad'
          : stateName === 'starting' || stateName === 'stopping'
            ? 'warn'
            : '';
    return el('span', { class: `pop-status ${cls}`.trim() }, Shape?.captureStateLabel ? Shape.captureStateLabel(stateName) : stateName);
  }

  function renderCaptureCard() {
    const cap = state.capture;
    const status = cap.status;
    const supported = cap.supported !== false && state.status?.captureSupported !== false;
    const busy = !!cap.busy;
    const online = state.status?.phase === 'running' || !!state.status;
    const recordingBlocked = !!state.status?.captureGuard?.startBlocked;
    const startEnabled =
      supported &&
      online &&
      !busy &&
      !recordingBlocked &&
      !(status?.running || status?.connected || status?.state === 'starting' || status?.state === 'running');
    const stopEnabled =
      supported &&
      online &&
      !busy &&
      !!status &&
      (status.running || status.connected || status.obsRunning || ['starting', 'running', 'error', 'blocked'].includes(status.state));
    const screenshotEnabled = supported && online && !busy && !!status?.running && !!status?.connected;
    const header = el(
      'h2',
      {},
      'OBS capture',
      captureStatePill(status)
    );
    if (!supported) {
      return el(
        'section',
        { class: 'pop-card pop-capture-card' },
        header,
        el('div', { class: 'pop-note' }, 'Not supported by this sidecar build (obs-capture missing).')
      );
    }
    const children = [header];
    if (cap.error) children.push(el('div', { class: 'pop-err' }, cap.error));
    if (cap.notice) children.push(el('div', { class: 'pop-note' }, cap.notice));
    if (recordingBlocked) children.push(el('div', { class: 'pop-warn' }, startBlockedReason()));
    if (!status) {
      children.push(el('div', { class: 'pop-empty' }, state.loading ? 'Connecting to the sidecar…' : 'No capture status yet.'));
    } else {
      children.push(
        el(
          'div',
          { class: 'pop-kv' },
          kvRow('OBS', status.obsVersion ? `${status.obsVersion}${status.obsVersionUnexpected ? ' ⚠' : ''}` : '', null),
          kvRow(
            'obs-websocket',
            status.obsWebSocketVersion ? `${status.obsWebSocketVersion}${status.obsWebSocketVersionUnexpected ? ' ⚠' : ''}` : '',
            null
          ),
          kvRow('Source', status.sourceKind || '', null),
          kvRow('Display', `${status.displayIndex ?? 0}${status.displaySelected ? ` · ${status.displaySelected}` : ''}`, null),
          kvRow('Interval', status.intervalMs !== null && status.intervalMs !== undefined ? `${status.intervalMs} ms` : '', null),
          kvRow('Format / width', `${status.imageFormat || ''}${status.imageWidth !== null && status.imageWidth !== undefined ? ` · ${status.imageWidth} px` : ''}`, null),
          kvRow('Frames / max', `${status.framesCaptured ?? 0} / ${status.maxFrames ?? '—'}`, null),
          kvRow('Session', status.sessionId || '', null, 'No active session'),
          status.lastError ? kvRow('Last error', status.lastError, null) : null
        )
      );
      if (status.warnings?.length) {
        children.push(
          el(
            'div',
            { class: 'pop-capture-warnings' },
            ...status.warnings.slice(0, 3).map(warning =>
              el('div', { class: 'pop-warn' }, warning.code ? `${warning.code}: ${warning.text}` : warning.text)
            )
          )
        );
      }
    }
    const preflight = cap.preflight;
    if (preflight) {
      children.push(
        el(
          'div',
          { class: 'pop-note' },
          preflight.hlaeDetected
            ? 'Preflight: HLAE markers detected — close HLAE and start CS2 cleanly.'
            : preflight.cleanGame
              ? 'Preflight: clean-game guard OK (best effort).'
              : 'Preflight: review guard report in the Economy tab.'
        )
      );
    }
    const selected =
      cap.frames.find(frame => frame.frameId === cap.selectedFrameId && (!cap.selectedSessionId || frame.sessionId === cap.selectedSessionId)) ||
      status?.lastFrame ||
      null;
    if (selected) {
      const corr = selected.correlation || {};
      const quality = corr.matchQuality || 'no_payload';
      const qualityLabel =
        quality === 'within_tolerance'
          ? 'Within tolerance'
          : quality === 'outside_tolerance'
            ? 'Outside tolerance (uncorrelated)'
            : 'No GSI payload (uncorrelated)';
      const selectedKey = selected ? captureFrameKey(selected.sessionId, selected.frameId) : '';
      const image = cap.selectedImage || (selectedKey ? cap.thumbs[selectedKey] : null) || null;
      children.push(
        el(
          'div',
          { class: 'pop-capture-preview' },
          image
            ? el('img', { class: 'pop-capture-img', src: image, alt: `Captured OBS frame ${selected.frameId}` })
            : el('div', { class: 'pop-capture-noimg' }, 'Preview loading…'),
          el(
            'div',
            { class: 'pop-kv' },
            kvRow('Frame', `#${selected.frameId}`, null),
            kvRow('Trigger', Shape?.captureTriggerLabel ? Shape.captureTriggerLabel(selected.trigger) : selected.trigger || 'capture', null),
            kvRow('GSI corr.', qualityLabel, null),
            kvRow(
              'GSI delta',
              corr.deltaMs !== null && corr.deltaMs !== undefined
                ? `${corr.deltaMs >= 0 ? '+' : ''}${corr.deltaMs} ms / ${corr.skewToleranceMs ?? '—'} ms`
                : '',
              null
            )
          )
        )
      );
      const recent = cap.frames.slice(-4);
      if (recent.length) {
        children.push(
          el(
            'div',
            { class: 'pop-capture-thumbs', role: 'listbox', 'aria-label': 'Captured frames' },
            ...recent.map(frame =>
              el(
                'button',
                {
                  type: 'button',
                  class: `pop-capture-thumb${frame.frameId === cap.selectedFrameId ? ' is-selected' : ''}`,
                  title: `Select captured frame #${frame.frameId}`,
                  'aria-label': `Select captured frame ${frame.frameId}`,
                  'aria-pressed': frame.frameId === cap.selectedFrameId ? 'true' : 'false',
                  onclick: () => selectCaptureFrame(frame.frameId)
                },
                cap.thumbs[captureFrameKey(frame.sessionId, frame.frameId)]
                  ? el('img', { src: cap.thumbs[captureFrameKey(frame.sessionId, frame.frameId)], alt: `Frame ${frame.frameId} thumbnail` })
                  : el('span', {}, `#${frame.frameId}`)
              )
            )
          )
        );
      }
    } else {
      children.push(el('div', { class: 'pop-empty' }, 'No captured frames yet.'));
    }
    if (cap.framesError) children.push(el('div', { class: 'pop-warn' }, cap.framesError));
    children.push(
      el(
        'div',
        { class: 'pop-capture-actions' },
        el(
          'button',
          {
            class: 'pop-btn',
            type: 'button',
            disabled: !supported || !online || busy || cap.preflightLoading,
            title: 'Run clean-game preflight without starting OBS.',
            onclick: () => runCapturePreflight()
          },
          'Preflight'
        ),
        el(
          'button',
          {
            class: 'pop-btn primary',
            type: 'button',
            disabled: !startEnabled,
            title: recordingBlocked ? startBlockedReason() : 'Start OBS display capture (asks for confirmation).',
            onclick: () => requestCaptureAction('start')
          },
          cap.busy === 'start' ? '…' : 'Start'
        ),
        el(
          'button',
          {
            class: 'pop-btn',
            type: 'button',
            disabled: !stopEnabled,
            title: 'Stop OBS display capture (asks for confirmation).',
            onclick: () => requestCaptureAction('stop')
          },
          cap.busy === 'stop' ? '…' : 'Stop'
        ),
        el(
          'button',
          {
            class: 'pop-btn',
            type: 'button',
            disabled: !screenshotEnabled,
            title: 'Capture an on-demand OBS screenshot (asks for confirmation).',
            onclick: () => requestCaptureAction('screenshot')
          },
          cap.busy === 'screenshot' ? '…' : 'Shot'
        )
      )
    );
    if (cap.pendingConfirm) {
      children.push(
        el(
          'div',
          { class: 'pop-confirm', role: 'alertdialog', 'aria-label': 'Confirm capture action' },
          el('div', { class: 'pop-note' }, cap.pendingConfirm.message),
          el(
            'div',
            { class: 'pop-capture-actions' },
            el('button', { class: 'pop-btn primary', type: 'button', onclick: () => confirmCaptureAction() }, 'Confirm'),
            el('button', { class: 'pop-btn', type: 'button', onclick: () => cancelCaptureAction() }, 'Cancel')
          )
        )
      );
    }
    children.push(
      el(
        'div',
        { class: 'pop-note pop-capture-caveat' },
        'Local OBS display capture only (no injection/HLAE/Game Capture). VAC not formally guaranteed; Windows/CS2 validation pending. Settings live in the Economy tab.'
      )
    );
    return el('section', { class: 'pop-card pop-capture-card' }, ...children.filter(Boolean));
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
    children.push(renderCaptureCard(), renderLocalCard(), renderTeamsCard(), renderProjectionCard(), renderFoundationCard(), renderWarningsCard());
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

  return {
    init,
    refresh,
    handleUpdate,
    applyStatus,
    applySnapshot,
    applyCaptureStatus,
    handleCaptureFrame,
    refreshCapture,
    refreshCaptureFrames,
    runCapturePreflight,
    requestCaptureAction,
    confirmCaptureAction,
    cancelCaptureAction,
    selectCaptureFrame,
    togglePin,
    closePopout,
    render,
    state,
    CAVEAT
  };
})();

if (typeof globalThis !== 'undefined') globalThis.EconomyPopoutUI = EconomyPopoutUI;
if (typeof module !== 'undefined' && module.exports) module.exports = EconomyPopoutUI;
