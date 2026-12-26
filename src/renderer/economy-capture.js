/* global h, icon, spinner, EconomyShape, trKey */
'use strict';
// OBS display-capture UI + state controller for the top-level Economy companion page.
// The sidecar owns OBS control and persistence; this module only builds the capture card and
// drives explicit user actions through the preload API (no fs/process/network access).
const EconomyCapture = (() => {
  const Shape = typeof EconomyShape !== 'undefined' ? EconomyShape : null;
  const CONFIRM_MESSAGES = {
    start: 'Start OBS display capture? The sidecar will launch or connect to OBS and capture display frames locally.',
    stop: 'Stop OBS display capture? A managed OBS process will be closed by the sidecar.',
    screenshot: 'Capture an OBS screenshot frame now?'
  };

  function defaultState() {
    return {
      supported: null,
      status: null,
      preflight: null,
      preflightLoading: false,
      frames: [],
      framesSessionId: '',
      framesLoading: false,
      framesError: '',
      selectedFrameId: null,
      selectedSessionId: '',
      selectedImage: null,
      selectedImageLoading: false,
      imageError: '',
      thumbs: {},
      loading: false,
      busy: '',
      error: '',
      notice: '',
      pendingConfirm: null,
      form: Shape?.emptyCaptureForm ? Shape.emptyCaptureForm() : {},
      formDirty: false,
      guard: null,
      lastEventAt: 0
    };
  }

  function ensure(st) {
    if (!st.capture) st.capture = defaultState();
    const cap = st.capture;
    if (!cap.form) cap.form = Shape?.emptyCaptureForm ? Shape.emptyCaptureForm() : {};
    if (!cap.thumbs) cap.thumbs = {};
    return cap;
  }

  function errorText(error) {
    if (Shape?.captureErrorMessage) return Shape.captureErrorMessage(error);
    return error?.message || String(error);
  }

  function frameKey(sessionId, frameId) {
    return `${sessionId || ''}:${frameId}`;
  }

  function syncFromStatus(st, status, ctx = null) {
    const cap = ensure(st);
    if (!status || typeof status !== 'object') return;
    if (typeof status.captureSupported === 'boolean') cap.supported = status.captureSupported;
    if (status.captureGuard && typeof status.captureGuard === 'object') cap.guard = status.captureGuard;
    if (status.capture && typeof status.capture === 'object') applyCaptureStatus(st, status.capture, ctx);
  }

  function applyCaptureStatus(st, raw, ctx = null) {
    const cap = ensure(st);
    const status = Shape?.shapeCaptureStatus ? Shape.shapeCaptureStatus(raw) : raw;
    if (!status) return;
    cap.status = status;
    if (!cap.formDirty) cap.form = Shape?.captureFormFromStatus ? Shape.captureFormFromStatus(status, cap.preflight) : cap.form;
    if (status.lastFrame) handleFrame(st, status.lastFrame, ctx);
  }

  function handleFrame(st, rawFrame, ctx = null) {
    const cap = ensure(st);
    const frame = Shape?.shapeCaptureFrame ? Shape.shapeCaptureFrame(rawFrame) : rawFrame;
    if (!frame) return;
    if (frame.imageData && Shape?.isSafeImageDataUri && Shape.isSafeImageDataUri(frame.imageData)) {
      cap.thumbs[frameKey(frame.sessionId, frame.frameId)] = frame.imageData;
    }
    const frames = Array.isArray(cap.frames) ? cap.frames : [];
    const index = frames.findIndex(item => item.frameId === frame.frameId && item.sessionId === frame.sessionId);
    const previousLatest = frames.length ? frames[frames.length - 1].frameId : null;
    const merged = { ...(index >= 0 ? frames[index] : {}), ...frame };
    if (index >= 0) frames[index] = merged;
    else frames.push(merged);
    frames.sort((a, b) => (a.frameId ?? 0) - (b.frameId ?? 0));
    cap.frames = frames;
    cap.lastEventAt = Date.now();
    if (cap.selectedFrameId === null || cap.selectedFrameId === undefined || cap.selectedFrameId === previousLatest) {
      cap.selectedFrameId = frame.frameId;
      cap.selectedSessionId = frame.sessionId || '';
      if (frame.imageData) cap.selectedImage = frame.imageData;
    }
    if (cap.selectedFrameId === frame.frameId && cap.selectedSessionId === (frame.sessionId || '') && !frame.imageData && ctx) {
      loadFrameImage(st, ctx, frame.frameId, false, frame.sessionId);
    }
  }

  function shapeFrameResult(raw) {
    return Shape?.shapeCaptureFrames ? Shape.shapeCaptureFrames(raw) : raw || { frames: [], count: 0, sessionId: '' };
  }

  async function loadFrameImage(st, ctx, frameId, thumb, sessionId) {
    const cap = ensure(st);
    const api = ctx?.api;
    if (!api || typeof api.economyLiveCaptureFrameGet !== 'function') return;
    const key = frameKey(sessionId, frameId);
    if (thumb && cap.thumbs[key]) return;
    if (
      !thumb &&
      ((cap.selectedImage && cap.selectedFrameId === frameId && cap.selectedSessionId === (sessionId || '')) ||
        (cap.selectedImageLoading && cap.selectedFrameId === frameId && cap.selectedSessionId === (sessionId || '')))
    ) {
      return;
    }
    cap.imageError = '';
    if (!thumb) {
      cap.selectedImageLoading = true;
      ctx?.paint?.();
    }
    try {
      const params = { frameId, includeImage: true };
      if (sessionId) params.sessionId = sessionId;
      const result = await api.economyLiveCaptureFrameGet(params);
      const frame = Shape?.shapeCaptureFrame ? Shape.shapeCaptureFrame(result) : result;
      const data = frame?.imageData;
      if (Shape?.isSafeImageDataUri && !Shape.isSafeImageDataUri(data)) {
        throw new Error('Captured frame image data is missing or invalid.');
      }
      cap.thumbs[key] = data;
      if (cap.selectedFrameId === frameId && cap.selectedSessionId === (sessionId || '')) cap.selectedImage = data;
      const keys = Object.keys(cap.thumbs);
      if (keys.length > 12) for (const oldKey of keys.slice(0, keys.length - 12)) delete cap.thumbs[oldKey];
    } catch (error) {
      if (!thumb) cap.imageError = errorText(error);
    } finally {
      if (!thumb) {
        cap.selectedImageLoading = false;
        ctx?.paint?.();
      }
    }
  }

  async function refreshCapture(st, ctx, { quiet = false, withFrames = true } = {}) {
    const cap = ensure(st);
    const api = ctx?.api;
    if (!api || typeof api.economyLiveCaptureStatus !== 'function') return;
    if (!quiet) cap.loading = true;
    if (!quiet) cap.error = '';
    try {
      const status = await api.economyLiveCaptureStatus();
      if (status) applyCaptureStatus(st, status);
      if (typeof api.economyLiveStatus === 'function') {
        const liveStatus = await api.economyLiveStatus();
        if (liveStatus) syncFromStatus(st, liveStatus);
        else if (typeof st.status?.captureSupported === 'boolean') cap.supported = st.status.captureSupported;
      }
      if (withFrames && cap.supported !== false) await refreshFrames(st, ctx, { quiet });
      if (!quiet) ctx.paint?.();
    } catch (error) {
      if (!quiet || !cap.status) cap.error = errorText(error);
      if (!quiet) ctx.paint?.();
    } finally {
      cap.loading = false;
    }
  }

  async function refreshFrames(st, ctx, { quiet = true } = {}) {
    const cap = ensure(st);
    const api = ctx?.api;
    if (!api || typeof api.economyLiveCaptureFrames !== 'function') return;
    cap.framesLoading = true;
    if (!quiet) cap.framesError = '';
    try {
      const raw = await api.economyLiveCaptureFrames({});
      const result = shapeFrameResult(raw);
      cap.frames = result.frames;
      cap.framesSessionId = result.sessionId || cap.framesSessionId;
      cap.framesError = '';
      const frames = result.frames;
      if (!frames.length) {
        cap.selectedFrameId = null;
        cap.selectedSessionId = '';
        cap.selectedImage = null;
        return;
      }
      if (cap.selectedSessionId && result.sessionId && cap.framesSessionId !== result.sessionId) {
        cap.selectedFrameId = null;
        cap.selectedImage = null;
      }
      const stillThere = frames.some(
        frame => frame.frameId === cap.selectedFrameId && (!cap.selectedSessionId || frame.sessionId === cap.selectedSessionId)
      );
      if (!stillThere) {
        const latest = frames[frames.length - 1];
        cap.selectedFrameId = latest.frameId;
        cap.selectedSessionId = latest.sessionId || '';
        cap.selectedImage = cap.thumbs[frameKey(latest.sessionId, latest.frameId)] || null;
      }
      const selected = frames.find(frame => frame.frameId === cap.selectedFrameId);
      if (selected && !cap.thumbs[frameKey(selected.sessionId, selected.frameId)]) {
        await loadFrameImage(st, ctx, selected.frameId, false, selected.sessionId);
      } else if (selected && cap.thumbs[frameKey(selected.sessionId, selected.frameId)]) {
        cap.selectedImage = cap.thumbs[frameKey(selected.sessionId, selected.frameId)];
      }
      const recent = frames.slice(-4);
      await Promise.all(
        recent.map(frame =>
          cap.thumbs[frameKey(frame.sessionId, frame.frameId)]
            ? null
            : loadFrameImage(st, ctx, frame.frameId, true, frame.sessionId)
        )
      );
    } catch (error) {
      cap.framesError = errorText(error);
    } finally {
      cap.framesLoading = false;
      if (!quiet) ctx.paint?.();
    }
  }

  function selectFrame(st, ctx, frameId) {
    const cap = ensure(st);
    const id = Number(frameId);
    if (!Number.isFinite(id)) return;
    const frame = cap.frames.find(item => item.frameId === id);
    if (!frame) return;
    cap.selectedFrameId = id;
    cap.selectedSessionId = frame.sessionId || '';
    cap.imageError = '';
    const key = frameKey(frame.sessionId, id);
    if (cap.thumbs[key]) {
      cap.selectedImage = cap.thumbs[key];
      ctx.paint?.();
    } else {
      cap.selectedImage = null;
      loadFrameImage(st, ctx, id, false, frame.sessionId);
    }
  }

  async function runPreflight(st, ctx) {
    const cap = ensure(st);
    const api = ctx?.api;
    if (!api || typeof api.economyLiveCapturePreflight !== 'function' || cap.preflightLoading || cap.busy) return;
    cap.preflightLoading = true;
    cap.error = '';
    cap.notice = '';
    ctx.paint?.();
    try {
      const raw = await api.economyLiveCapturePreflight();
      cap.preflight = Shape?.shapeCapturePreflight ? Shape.shapeCapturePreflight(raw) : raw;
      cap.notice = cap.preflight?.hlaeDetected
        ? 'Preflight detected HLAE markers; close HLAE and start CS2 cleanly before capture.'
        : cap.preflight?.cleanGame
          ? 'Preflight complete: no known HLAE markers detected (best-effort check only).'
          : 'Preflight complete. Review the guard report before starting capture.';
      ctx.toast?.(cap.notice, cap.preflight?.hlaeDetected ? 'error' : 'ok');
    } catch (error) {
      cap.error = errorText(error);
      ctx.toast?.(cap.error, 'error');
    } finally {
      cap.preflightLoading = false;
      ctx.paint?.();
    }
  }

  async function applyConfig(st, ctx) {
    const cap = ensure(st);
    const api = ctx?.api;
    if (!api || typeof api.economyLiveCaptureConfigure !== 'function' || cap.busy) return;
    const parsed = Shape?.captureFormToInput ? Shape.captureFormToInput(cap.form) : { ok: false, message: 'Invalid capture configuration.' };
    if (!parsed.ok) {
      cap.error = errorText({ code: 'CAPTURE_CONFIG_INVALID', message: parsed.message });
      ctx.paint?.();
      return;
    }
    cap.busy = 'configure';
    cap.error = '';
    cap.notice = '';
    ctx.paint?.();
    try {
      const result = await api.economyLiveCaptureConfigure(parsed.input);
      const changed = result?.changed === true;
      applyCaptureStatus(st, result);
      cap.formDirty = false;
      cap.form = Shape?.captureFormFromStatus ? Shape.captureFormFromStatus(cap.status, cap.preflight) : cap.form;
      cap.notice = changed ? 'OBS capture configuration saved.' : 'OBS capture configuration unchanged.';
      ctx.toast?.(cap.notice, 'ok');
    } catch (error) {
      cap.error = errorText(error);
      ctx.toast?.(cap.error, 'error');
    } finally {
      cap.busy = '';
      ctx.paint?.();
    }
  }

  function guardBlocked(st) {
    const cap = ensure(st);
    return !!(cap.guard?.startBlocked || st.status?.captureGuard?.startBlocked);
  }

  function startBlockedReason(st) {
    const cap = ensure(st);
    const guard = cap.guard || st.status?.captureGuard || null;
    if (!guard?.startBlocked) return '';
    return errorText({ code: guard.reasonCode, message: guard.reason });
  }

  function requestAction(st, ctx, action) {
    const cap = ensure(st);
    if (!CONFIRM_MESSAGES[action]) return;
    if (action === 'start' && guardBlocked(st)) {
      cap.error = startBlockedReason(st);
      ctx.paint?.();
      return;
    }
    if (cap.busy) return;
    cap.pendingConfirm = { action, message: CONFIRM_MESSAGES[action] };
    ctx.paint?.();
  }

  function cancelAction(st, ctx) {
    const cap = ensure(st);
    cap.pendingConfirm = null;
    ctx.paint?.();
  }

  async function performAction(st, ctx, action) {
    const cap = ensure(st);
    const api = ctx?.api;
    if (!api || !action) return;
    const fnName =
      action === 'start'
        ? 'economyLiveCaptureStart'
        : action === 'stop'
          ? 'economyLiveCaptureStop'
          : action === 'screenshot'
            ? 'economyLiveCaptureScreenshot'
            : null;
    if (!fnName || typeof api[fnName] !== 'function') return;
    cap.busy = action;
    cap.error = '';
    cap.notice = '';
    ctx.paint?.();
    try {
      const result = await api[fnName]();
      if (action === 'screenshot') {
        handleFrame(st, result);
        const latest = Shape?.shapeCaptureFrame ? Shape.shapeCaptureFrame(result) : result;
        if (latest?.frameId) {
          cap.selectedFrameId = latest.frameId;
          cap.selectedSessionId = latest.sessionId || '';
          if (latest.imageData) cap.selectedImage = latest.imageData;
          else loadFrameImage(st, ctx, latest.frameId, false, latest.sessionId);
        }
        cap.notice = 'OBS screenshot captured.';
      } else {
        applyCaptureStatus(st, result);
        if (action === 'start') {
          cap.notice = 'OBS display capture started.';
          await refreshFrames(st, ctx, { quiet: true });
        } else {
          cap.notice = 'OBS display capture stopped.';
          await refreshFrames(st, ctx, { quiet: true });
        }
      }
      ctx.toast?.(cap.notice, 'ok');
    } catch (error) {
      cap.error = errorText(error);
      ctx.toast?.(cap.error, 'error');
      try {
        if (typeof api.economyLiveCaptureStatus === 'function') {
          const status = await api.economyLiveCaptureStatus();
          if (status) applyCaptureStatus(st, status);
        }
      } catch {}
    } finally {
      cap.busy = '';
      ctx.paint?.();
    }
  }

  function confirmAction(st, ctx) {
    const cap = ensure(st);
    const pending = cap.pendingConfirm;
    if (!pending) return;
    cap.pendingConfirm = null;
    return performAction(st, ctx, pending.action);
  }

  // ------------- page section builders -------------
  function createUI({ kvRow }) {
    function statusPill(status, loading) {
      if (loading && !status) return h('span', { class: 'pill' }, 'Loading…');
      if (!status) return h('span', { class: 'pill' }, 'Unavailable');
      const state = status.state || 'unknown';
      const cls =
        state === 'running'
          ? 'ok'
          : state === 'error' || state === 'blocked'
            ? 'bad'
            : state === 'starting' || state === 'stopping'
              ? 'warn'
              : '';
      return h('span', { class: `pill ${cls}`.trim() }, Shape?.captureStateLabel ? Shape.captureStateLabel(state) : state);
    }

    function warningList(warnings, title) {
      if (!Array.isArray(warnings) || !warnings.length) return null;
      return h(
        'div',
        { class: 'econ-capture-warnings' },
        title ? h('h4', {}, title) : null,
        ...warnings.map(warning =>
          h(
            'div',
            { class: 'econ-capture-warning', title: warning.message || '' },
            warning.code ? h('b', {}, warning.code) : null,
            h('span', {}, warning.text || warning.message || '')
          )
        )
      );
    }

    function frameMeta(frame) {
      const corr = frame.correlation || {};
      const quality = corr.matchQuality || 'no_payload';
      const qualityLabel =
        quality === 'within_tolerance'
          ? 'Within skew tolerance'
          : quality === 'outside_tolerance'
            ? 'Outside skew tolerance (uncorrelated)'
            : 'No GSI payload (uncorrelated)';
      return h(
        'div',
        { class: `econ-capture-frame-meta ${quality === 'within_tolerance' ? 'is-correlated' : 'is-uncorrelated'}` },
        kvRow('Trigger', Shape?.captureTriggerLabel ? Shape.captureTriggerLabel(frame.trigger) : frame.trigger || '', null),
        kvRow('Captured at', frame.capturedAtMs ? (Shape?.formatClock ? Shape.formatClock(frame.capturedAtMs) : new Date(frame.capturedAtMs).toLocaleTimeString()) : '', null),
        kvRow('Frame age', frame.capturedAtMs && Shape?.formatAge ? Shape.formatAge(frame.capturedAtMs) : '', null),
        kvRow('Frame size', frame.width && frame.height ? `${frame.width}×${frame.height} · ${frame.format || ''}` : '', null),
        kvRow('Request latency', frame.requestLatencyMs !== null && frame.requestLatencyMs !== undefined ? `${frame.requestLatencyMs} ms` : '', null),
        kvRow(
          'GSI correlation',
          qualityLabel,
          null,
          { unknown: 'No GSI payload (uncorrelated)' }
        ),
        kvRow(
          'GSI delta',
          corr.deltaMs !== null && corr.deltaMs !== undefined
            ? `${corr.deltaMs >= 0 ? '+' : ''}${corr.deltaMs} ms (tolerance ${corr.skewToleranceMs ?? '—'} ms)`
            : '',
          null
        ),
        kvRow(
          'GSI payload',
          corr.payloadSeq !== null && corr.payloadSeq !== undefined
            ? `#${corr.payloadSeq}${corr.round !== null && corr.round !== undefined ? ` · R${corr.round}` : ''}${corr.roundPhase ? ` ${corr.roundPhase}` : ''}${corr.map ? ` · ${corr.map}` : ''}`
            : '',
          null
        ),
        kvRow('Storage', frame.filePath ? `${frame.filePath}${frame.bytes ? ` · ${frame.bytes} B` : ''}` : '', null),
        corr.assumptions?.length
          ? h(
              'div',
              { class: 'econ-capture-assumptions' },
              ...corr.assumptions.map(item => h('div', { class: 'hint' }, `Assumption: ${item}`))
            )
          : null
      );
    }

    function captureCard(st, ctx) {
      const cap = ensure(st);
      const status = cap.status;
      const supported = cap.supported !== false && !(st.status?.captureSupported === false);
      const engineRunning = st.status?.phase === 'running';
      const loading = !!cap.loading;
      const online = engineRunning || !!status;
      const busy = !!cap.busy;
      const recordingBlocked = guardBlocked(st);
      const stopEnabled =
        supported &&
        online &&
        !busy &&
        !!status &&
        (status.running || status.connected || status.obsRunning || ['starting', 'running', 'error', 'blocked'].includes(status.state));
      const startEnabled =
        supported &&
        online &&
        !busy &&
        !recordingBlocked &&
        !(status?.running || status?.connected || status?.state === 'starting' || status?.state === 'running');
      const screenshotEnabled = supported && online && !busy && !!status?.running && !!status?.connected;
      const frames = cap.frames || [];
      const selected =
        frames.find(frame => frame.frameId === cap.selectedFrameId && (!cap.selectedSessionId || frame.sessionId === cap.selectedSessionId)) ||
        cap.status?.lastFrame ||
        null;
      const selectedKey = selected ? frameKey(selected.sessionId, selected.frameId) : '';
      const selectedImage = cap.selectedImage || (selectedKey ? cap.thumbs[selectedKey] : null);

      const header = h(
        'div',
        { class: 'econ-card-head' },
        h('h3', {}, 'OBS display capture'),
        statusPill(status, loading),
        h(
          'span',
          { class: 'econ-head-meta' },
          ...(status
            ? [
                h('span', {}, 'Provider ', status.provider || 'obs-websocket-v5'),
                ' · ',
                h('span', {}, 'Method ', status.captureMethod || 'obs-display-capture'),
                ' · ',
                h('span', {}, 'Launch mode ', Shape?.captureLaunchModeLabel ? Shape.captureLaunchModeLabel(status.launchMode) : status.launchMode || '')
              ]
            : [])
        ),
        h('span', { class: 'spacer' }),
        h(
          'button',
          {
            class: 'btn sm',
            type: 'button',
            'data-econ-event': 'capture-dependencies',
            title: 'Check Gegenschlag/OBS dependency status locally',
            onclick: () => {
              if (typeof ctx.openDependencies === 'function') ctx.openDependencies();
              else globalThis.DependencyPreflight?.open?.('capture');
            }
          },
          typeof trKey === 'function' ? trKey('dependencies.preflight_open_button') : 'Dependencies'
        ),
        h(
          'button',
          {
            class: 'btn sm',
            type: 'button',
            disabled: !supported || !online || busy || loading || cap.preflightLoading,
            title: 'Run clean-game HLAE guard and OBS launch-plan preflight without starting OBS.',
            onclick: () => ctx.runPreflight()
          },
          cap.preflightLoading ? spinner(12) : null,
          'Preflight'
        ),
        h(
          'button',
          {
            class: 'btn sm',
            type: 'button',
            disabled: !supported || busy || loading,
            title: 'Refresh OBS capture status and frame list.',
            onclick: () => ctx.refreshCapture()
          },
          loading ? spinner(12) : null,
          'Refresh capture'
        )
      );

      const caveat = h(
        'div',
        { class: 'hint econ-capture-caveat' },
        'Local-only OBS display capture through an external OBS process (no game injection, no HLAE, no Game Capture). Frames are stored locally under the sidecar data folder and never uploaded. VAC/Trusted Mode safety is not formally guaranteed and real Windows/CS2/OBS validation is still pending.'
      );
      const platform = st.status?.platform || '';
      const platformNote =
        platform === 'win32'
          ? h(
              'div',
              { class: 'hint econ-capture-platform-note' },
              'Windows target: use a writable portable OBS 33.0.3 ZIP (obs64.exe) or an existing dedicated OBS WebSocket instance. Real Windows/CS2/VAC capture validation is still pending.'
            )
          : platform === 'linux'
            ? h(
                'div',
                { class: 'hint econ-capture-platform-note' },
                'Linux: managed mode uses an isolated XDG_CONFIG_HOME OBS config. Validated locally on X11/Xvfb with apt OBS 32.1.0 (OBS 33.0.3 target pending); Wayland needs a preconfigured display source.'
              )
            : null;

      if (!supported) {
        return h(
          'section',
          { class: 'card econ-card econ-capture-card' },
          header,
          caveat,
          platformNote,
          h(
            'div',
            { class: 'warn-box econ-banner' },
            'This Gegenschlag sidecar build does not advertise the obs-capture feature. Update the sidecar to enable OBS display capture.'
          )
        );
      }

      const guardBanner = recordingBlocked
        ? h('div', { class: 'warn-box econ-banner' }, startBlockedReason(st))
        : null;
      const errorBox = cap.error ? h('div', { class: 'err-box econ-banner' }, cap.error) : null;
      const noticeBox = cap.notice ? h('div', { class: 'info-box econ-banner' }, cap.notice) : null;

      const guardData = status?.guard || cap.preflight || null;
      const preflight = cap.preflight;
      const preflightNode = preflight
        ? h(
            'div',
            { class: 'econ-capture-preflight' },
            h('h4', {}, 'Preflight / clean-game guard'),
            kvRow('Clean game', preflight.cleanGame === true ? 'Yes' : preflight.cleanGame === false ? 'No' : '', null),
            kvRow('HLAE detected', preflight.hlaeDetected === true ? 'Yes' : preflight.hlaeDetected === false ? 'No' : '', null),
            kvRow('Guard method', `${preflight.method || 'unknown'}${preflight.bestEffort ? ' (best effort)' : ''}`, null),
            kvRow('Launch mode', Shape?.captureLaunchModeLabel ? Shape.captureLaunchModeLabel(preflight.launchMode) : preflight.launchMode || '', null),
            kvRow('OBS executable', preflight.obsExecutable || '', null, { unknown: 'Auto-discover' }),
            kvRow('OBS config root', preflight.obsConfigRoot || '', null, { unknown: 'Not prepared yet' }),
            kvRow('Launch plan error', preflight.launchPlanError || '', null, { unknown: 'None' }),
            kvRow('WebSocket endpoint', preflight.webSocketEndpoint || '', null),
            kvRow(
              'OBS WebSocket password',
              preflight.config?.passwordConfigured === true
                ? 'Configured (write-only)'
                : preflight.config?.passwordConfigured === false
                  ? 'Not configured'
                  : '',
              null,
              { unknown: 'Unknown' }
            ),
            preflight.detected?.length
              ? h(
                  'div',
                  { class: 'econ-capture-detected' },
                  h('b', {}, 'Detected markers'),
                  ...preflight.detected.map(item =>
                    h('div', { class: 'hint' }, `${item.kind || 'marker'}${item.pid ? ` PID ${item.pid}` : ''} · ${item.processName || item.detail || ''}`)
                  )
                )
              : null,
            warningList(preflight.warnings, 'Preflight warnings'),
            preflight.limitations?.length
              ? h(
                  'div',
                  { class: 'econ-capture-limitations' },
                  h('b', {}, 'Guard limitations'),
                  ...preflight.limitations.map(item => h('div', { class: 'hint' }, item))
                )
              : null
          )
        : null;

      const statusNode = status
        ? h(
            'div',
            { class: 'econ-capture-status' },
            h('h4', {}, 'Capture status'),
            h(
              'div',
              { class: 'econ-kv-grid' },
              kvRow('State', Shape?.captureStateLabel ? Shape.captureStateLabel(status.state) : status.state, null),
              kvRow('Running', status.running ? 'Yes' : 'No', null),
              kvRow('OBS connected', status.connected ? 'Yes' : 'No', null),
              kvRow('OBS running', status.obsRunning ? 'Yes' : 'No', null),
              kvRow(
                'OBS version',
                status.obsVersion
                  ? `${status.obsVersion}${status.obsVersionUnexpected ? ' (version warning)' : ''}`
                  : '',
                null,
                { unknown: 'Unknown' }
              ),
              kvRow(
                'obs-websocket version',
                status.obsWebSocketVersion
                  ? `${status.obsWebSocketVersion}${status.obsWebSocketVersionUnexpected ? ' (version warning)' : ''}`
                  : '',
                null,
                { unknown: 'Unknown' }
              ),
              kvRow('Launch mode', Shape?.captureLaunchModeLabel ? Shape.captureLaunchModeLabel(status.launchMode) : status.launchMode || '', null),
              kvRow('WebSocket endpoint', status.obsWebSocketEndpoint || '', null),
              kvRow('OBS executable', status.obsExecutable || '', null, { unknown: 'Auto-discover' }),
              kvRow('Display', `${status.displayIndex ?? 0}${status.displaySelected ? ` · ${status.displaySelected}` : ''}`, null),
              kvRow('Source kind', status.sourceKind || '', null),
              kvRow('Source name', status.sourceName || '', null),
              kvRow('Interval', status.intervalMs !== null && status.intervalMs !== undefined ? `${status.intervalMs} ms` : '', null),
              kvRow('Image format', status.imageFormat || '', null),
              kvRow(
                'Image width',
                status.imageWidth !== null && status.imageWidth !== undefined ? `${status.imageWidth} px` : 'Full source',
                null
              ),
              kvRow(
                'Image quality',
                status.imageCompressionQuality !== null && status.imageCompressionQuality !== undefined
                  ? String(status.imageCompressionQuality)
                  : '',
                null
              ),
              kvRow('Max frames / retention', status.maxFrames !== null && status.maxFrames !== undefined ? `${status.maxFrames} per session` : '', null),
              kvRow('Skew tolerance', status.skewToleranceMs !== null && status.skewToleranceMs !== undefined ? `${status.skewToleranceMs} ms` : '', null),
              kvRow('Capture on transitions', status.captureOnTransitions ? 'Yes' : 'No', null),
              kvRow('Require clean game', status.requireCleanGame ? 'Yes' : 'No', null),
              kvRow('Capture session', status.sessionId || '', null, { unknown: 'No active session' }),
              kvRow(
                'Frames captured / evicted / skipped',
                `${status.framesCaptured ?? 0} / ${status.framesEvicted ?? 0} / ${status.framesSkipped ?? 0}`,
                null
              ),
              kvRow('Last error', status.lastError || '', null, { unknown: 'None' })
            ),
            warningList(status.warnings, 'Capture warnings')
          )
        : h(
            'div',
            { class: 'econ-empty' },
            engineRunning
              ? 'No capture status yet. Run Refresh capture.'
              : 'Connect to the Economy sidecar to inspect OBS display capture status.'
          );

      const guardNode = guardData
        ? h(
            'div',
            { class: 'econ-capture-guard-summary' },
            kvRow('Clean-game guard', guardData.cleanGame === true ? 'Clean' : guardData.cleanGame === false ? 'HLAE detected' : 'Unknown', null),
            kvRow('Display-capture only', status?.safety?.displayCaptureOnly === false ? 'No' : 'Yes', null),
            kvRow('Game injection', status?.safety?.gameInjection ? 'Yes' : 'No', null),
            kvRow('HLAE integration', status?.safety?.hlaeIntegration ? 'Yes' : 'No', null)
          )
        : null;

      const configDisabled = !supported || !online || busy || !!status?.running || !!status?.connected;
      const field = (label, control, hint, wide = false) =>
        h('label', { class: `econ-field${wide ? ' econ-field-wide' : ''}` }, h('span', {}, label), control, hint ? h('span', { class: 'hint' }, hint) : null);
      const form = cap.form || {};
      const updateForm = patch => {
        cap.form = { ...cap.form, ...patch };
        cap.formDirty = true;
      };
      const numInput = (key, min, max, step = 1) =>
        h('input', {
          type: 'number',
          min,
          max,
          step,
          value: form[key] ?? '',
          disabled: configDisabled,
          onchange: e => updateForm({ [key]: e.target.value })
        });
      const configNode = h(
        'div',
        { class: 'econ-capture-config' },
        h('h4', {}, 'Capture settings'),
        h(
          'div',
          { class: 'hint' },
          'Configuration is persisted by the sidecar in capture.json (owner-only on Unix). Changing settings requires capture to be stopped. The OBS WebSocket password is generated/stored by the sidecar and never shown or returned.'
        ),
        h(
          'div',
          { class: 'econ-config-grid econ-capture-config-grid' },
          field(
            'Launch mode',
            h(
              'select',
              { disabled: configDisabled, 'aria-label': 'Launch mode', onchange: e => updateForm({ launchMode: e.target.value }) },
              h('option', { value: 'managed', selected: form.launchMode !== 'existing' }, 'Managed (sidecar launches isolated OBS)'),
              h('option', { value: 'existing', selected: form.launchMode === 'existing' }, 'Existing OBS WebSocket server')
            )
          ),
          field(
            'OBS executable (optional)',
            h('input', {
              type: 'text',
              value: form.obsExecutable ?? '',
              disabled: configDisabled,
              placeholder: 'Auto-discover (portable obs64.exe on Windows)',
              'aria-label': 'OBS executable path',
              onchange: e => updateForm({ obsExecutable: e.target.value })
            }),
            'Empty = auto-discover; managed mode uses isolated portable config on Windows.'
          ),
          field('OBS WebSocket port', numInput('obsWebSocketPort', 1, 65535), 'Loopback endpoint for OBS WebSocket v5 (default 4460).'),
          field(
            'Display index',
            numInput('displayIndex', 0, 15),
            'Monitor index to capture (OBS display properties are enumerated by the sidecar).'
          ),
          field(
            'Interval (ms)',
            numInput('intervalMs', 250, 60000, 50),
            'Timed capture interval, 250–60000 ms (default 1000 ms).'
          ),
          field(
            'Image format',
            h(
              'select',
              { disabled: configDisabled, 'aria-label': 'Image format', onchange: e => updateForm({ imageFormat: e.target.value }) },
              ...['jpg', 'png', 'jpeg', 'bmp'].map(fmt =>
                h('option', { value: fmt, selected: (form.imageFormat || 'jpg') === fmt }, fmt.toUpperCase())
              )
            )
          ),
          field('Image width (px)', numInput('imageWidth', 0, 4096), '8–4096 px or 0 for full source resolution.'),
          field('Image quality', numInput('imageCompressionQuality', -1, 100), 'OBS compression quality -1–100 (default 80).'),
          field('Max frames (retention)', numInput('maxFrames', 1, 10000), 'Per-session retention cap; oldest frames are evicted first.'),
          field('Skew tolerance (ms)', numInput('skewToleranceMs', 0, 60000, 25), 'Maximum |frame time − GSI receipt time| treated as correlated.'),
          field(
            'Source kind (optional)',
            h(
              'select',
              { disabled: configDisabled, 'aria-label': 'Source kind', onchange: e => updateForm({ sourceKind: e.target.value }) },
              h('option', { value: '', selected: !form.sourceKind }, 'Platform default (display capture only)'),
              ...(Shape?.DISPLAY_CAPTURE_KINDS || []).map(kind =>
                h('option', { value: kind, selected: form.sourceKind === kind }, kind)
              )
            ),
            'Only display-capture source kinds are allowed; Game Capture/Window Capture are rejected.'
          ),
          field(
            'Capture on transitions',
            h('input', {
              type: 'checkbox',
              checked: form.captureOnTransitions !== false,
              disabled: configDisabled,
              'aria-label': 'Capture on transitions',
              onchange: e => updateForm({ captureOnTransitions: e.target.checked })
            }),
            'Take an extra frame on GSI round/phase/bomb transitions.'
          ),
          field(
            'Require clean game (HLAE guard)',
            h('input', {
              type: 'checkbox',
              checked: form.requireCleanGame !== false,
              disabled: configDisabled,
              'aria-label': 'Require clean game',
              onchange: e => updateForm({ requireCleanGame: e.target.checked })
            }),
            'Refuse capture start when known HLAE markers are detected. Best-effort heuristic, not an anti-cheat guarantee.'
          )
        ),
        h(
          'div',
          { class: 'econ-card-actions' },
          h(
            'button',
            {
              class: 'btn primary',
              type: 'button',
              disabled: configDisabled,
              title: configDisabled ? 'Stop capture before changing configuration.' : 'Save capture settings to the sidecar.',
              onclick: () => ctx.applyConfig()
            },
            cap.busy === 'configure' ? spinner(14) : null,
            'Apply capture settings'
          ),
          configDisabled
            ? h('span', { class: 'hint' }, status?.running || status?.connected ? 'Stop capture to change settings.' : 'Connect to the sidecar to edit settings.')
            : null
        )
      );

      const actions = h(
        'div',
        { class: 'econ-capture-actions' },
        h(
          'button',
          {
            class: 'btn primary',
            type: 'button',
            disabled: !startEnabled,
            title:
              recordingBlocked
                ? startBlockedReason(st)
                : !supported
                  ? 'OBS capture is unsupported by this sidecar build.'
                  : !online
                    ? 'Connect to the sidecar first.'
                    : status?.running || status?.connected
                      ? 'Capture is already running.'
                      : 'Start OBS display capture (asks for confirmation).',
            onclick: () => ctx.requestAction('start')
          },
          cap.busy === 'start' ? spinner(14) : null,
          'Start capture'
        ),
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            disabled: !stopEnabled,
            title: 'Stop OBS display capture and close managed OBS (asks for confirmation).',
            onclick: () => ctx.requestAction('stop')
          },
          cap.busy === 'stop' ? spinner(14) : null,
          'Stop capture'
        ),
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            disabled: !screenshotEnabled,
            title: screenshotEnabled
              ? 'Capture an on-demand screenshot frame (asks for confirmation).'
              : 'Start capture first, then take a screenshot.',
            onclick: () => ctx.requestAction('screenshot')
          },
          cap.busy === 'screenshot' ? spinner(14) : null,
          'Take screenshot'
        )
      );

      const confirmNode = cap.pendingConfirm
        ? h(
            'div',
            { class: 'econ-confirm-box', role: 'alertdialog', 'aria-label': 'Confirm capture action' },
            h('b', {}, cap.pendingConfirm.action === 'start' ? 'Confirm start capture' : cap.pendingConfirm.action === 'stop' ? 'Confirm stop capture' : 'Confirm screenshot'),
            h('div', { class: 'hint' }, cap.pendingConfirm.message),
            h(
              'div',
              { class: 'econ-card-actions' },
              h('button', { class: 'btn primary', type: 'button', onclick: () => ctx.confirmAction() }, 'Confirm'),
              h('button', { class: 'btn', type: 'button', onclick: () => ctx.cancelAction() }, 'Cancel')
            )
          )
        : null;

      const frameList = frames.length
        ? h(
            'div',
            { class: 'econ-capture-timeline', role: 'listbox', 'aria-label': 'Captured frames timeline' },
            ...frames
              .slice()
              .reverse()
              .slice(0, 40)
              .map(frame => {
                const corr = frame.correlation || {};
                const quality = corr.matchQuality || 'no_payload';
                const thumb = cap.thumbs[frameKey(frame.sessionId, frame.frameId)];
                return h(
                  'button',
                  {
                    type: 'button',
                    class: `econ-capture-frame-chip${frame.frameId === cap.selectedFrameId ? ' is-selected' : ''} ${quality === 'within_tolerance' ? 'is-correlated' : 'is-uncorrelated'}`,
                    'aria-pressed': frame.frameId === cap.selectedFrameId ? 'true' : 'false',
                    title: `Captured frame #${frame.frameId}`,
                    onclick: () => ctx.selectFrame(frame.frameId)
                  },
                  thumb
                    ? h('img', { class: 'econ-capture-thumb', src: thumb, alt: `Captured frame ${frame.frameId} thumbnail` })
                    : h('span', { class: 'econ-capture-thumb-placeholder' }, `#${frame.frameId}`),
                  h(
                    'span',
                    { class: 'econ-capture-chip-meta' },
                    `#${frame.frameId}`,
                    ' · ',
                    Shape?.captureTriggerLabel ? Shape.captureTriggerLabel(frame.trigger) : frame.trigger || 'capture'
                  ),
                  h(
                    'span',
                    { class: 'econ-capture-chip-corr' },
                    quality === 'within_tolerance' ? 'Correlated' : quality === 'outside_tolerance' ? 'Outside tolerance' : 'No GSI payload'
                  )
                );
              })
          )
        : null;

      const framesNode = h(
        'div',
        { class: 'econ-capture-frames' },
        h(
          'div',
          { class: 'econ-capture-frames-head' },
          h('h4', {}, 'Captured frames'),
          h('span', { class: 'econ-head-meta' }, cap.framesSessionId ? `Session ${cap.framesSessionId}` : ''),
          h('span', { class: 'spacer' }),
          h(
            'button',
            { class: 'btn sm', type: 'button', disabled: busy || loading || !supported, onclick: () => ctx.refreshFrames(false) },
            cap.framesLoading ? spinner(12) : null,
            'Reload frames'
          )
        ),
        cap.framesError ? h('div', { class: 'err-box econ-banner' }, cap.framesError) : null,
        selected
          ? h(
              'div',
              { class: 'econ-capture-preview' },
              h(
                'figure',
                { class: 'econ-capture-figure' },
                selectedImage
                  ? h('img', {
                      class: 'econ-capture-preview-img',
                      src: selectedImage,
                      alt: `Captured OBS frame ${selected.frameId}`
                    })
                  : h(
                      'div',
                      { class: 'econ-capture-preview-empty' },
                      cap.selectedImageLoading ? 'Loading captured frame preview…' : 'Preview unavailable.'
                    ),
                h(
                  'figcaption',
                  { class: 'hint' },
                  'Frame ',
                  `#${selected.frameId}`,
                  ' · ',
                  Shape?.captureTriggerLabel ? Shape.captureTriggerLabel(selected.trigger) : selected.trigger || 'capture',
                  ' · ',
                  `${selected.width || '?'}×${selected.height || '?'}`
                )
              ),
              frameMeta(selected),
              cap.imageError ? h('div', { class: 'err-box econ-banner' }, cap.imageError) : null
            )
          : h(
              'div',
              { class: 'econ-empty' },
              cap.framesLoading
                ? 'Loading captured frames…'
                : 'No captured frames yet. Start OBS capture or take a screenshot while a GSI session is active.'
            ),
        frameList
      );

      return h(
        'section',
        { class: 'card econ-card econ-capture-card' },
        header,
        caveat,
        platformNote,
        guardBanner,
        errorBox,
        noticeBox,
        h(
          'div',
          { class: 'econ-capture-actions-row' },
          actions,
          guardNode
        ),
        confirmNode,
        h(
          'div',
          { class: 'econ-capture-columns' },
          h('div', { class: 'econ-capture-col' }, statusNode, preflightNode),
          h('div', { class: 'econ-capture-col' }, framesNode),
          h('div', { class: 'econ-capture-col econ-capture-config-col' }, configNode)
        )
      );
    }

    return { captureCard, statusPill };
  }

  function createController(ctx) {
    // ctx: { getState, api, paint, toast }
    const st = () => ctx.getState();
    const callCtx = extra => ({ api: ctx.api, paint: ctx.paint, toast: ctx.toast, ...extra });
    return {
      defaultState,
      ensure,
      errorText,
      syncFromStatus: (status, state = st()) => syncFromStatus(state, status, callCtx()),
      applyStatus: (raw, state = st()) => applyCaptureStatus(state, raw, callCtx()),
      handleFrame: (raw, state = st()) => handleFrame(state, raw, callCtx()),
      refresh: (opts = {}) => refreshCapture(st(), callCtx(), opts),
      refreshFrames: (quiet = true) => refreshFrames(st(), callCtx(), { quiet }),
      selectFrame: frameId => selectFrame(st(), callCtx(), frameId),
      runPreflight: () => runPreflight(st(), callCtx()),
      applyConfig: () => applyConfig(st(), callCtx()),
      requestAction: action => requestAction(st(), callCtx(), action),
      confirmAction: () => confirmAction(st(), callCtx()),
      cancelAction: () => cancelAction(st(), callCtx()),
      guardBlocked: () => guardBlocked(st()),
      startBlockedReason: () => startBlockedReason(st())
    };
  }

  return { defaultState, ensure, createUI, createController, CONFIRM_MESSAGES };
})();

if (typeof globalThis !== 'undefined') globalThis.EconomyCapture = EconomyCapture;
if (typeof module !== 'undefined' && module.exports) module.exports = EconomyCapture;
