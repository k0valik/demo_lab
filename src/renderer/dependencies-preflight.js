/* global state, DependencyModel, DependencyActions, DependencyUI, hL, loc, trKey, modal, closeModal, toast, document */
'use strict';

// Shared localized feature-preflight modal/API for gated features. Every required/optional
// dependency comes from the unified dependency state (`DependencyModel`/`DependencyActions`), shows
// provenance/version/size/license/feature impact and offers only explicit actions (Install/Update,
// Enable, Use existing re-check, Check again, Open Dependency Center, Retry). Nothing is downloaded
// without a user click; ESC/backdrop/Close resolves a gated feature as cancelled.
const DependencyPreflight = (() => {
  const tr = (key, vars) => (typeof trKey === 'function' ? trKey(key, vars) : key);
  const locValue = key => (typeof loc === 'function' ? loc(key) : key);
  const isObject = value => !!value && typeof value === 'object';

  const FEATURES = Object.freeze({
    recording: {
      id: 'recording',
      titleKey: 'dependencies.preflight_recording_title',
      descKey: 'dependencies.preflight_recording_desc',
      required: ['fraglight-engine', 'pov-hook', 'hlae', 'ffmpeg', 'cs2'],
      optional: ['recording-helper'],
      focus: 'recording'
    },
    economy: {
      id: 'economy',
      titleKey: 'dependencies.preflight_economy_title',
      descKey: 'dependencies.preflight_economy_desc',
      required: ['gegenschlag-engine'],
      optional: ['obs', 'ocr-small', 'ocr-medium', 'ocr-mnn'],
      focus: 'economy'
    },
    capture: {
      id: 'capture',
      titleKey: 'dependencies.preflight_capture_title',
      descKey: 'dependencies.preflight_capture_desc',
      required: ['gegenschlag-engine', 'obs'],
      optional: [],
      focus: 'economy'
    },
    geometry: {
      id: 'geometry',
      titleKey: 'dependencies.preflight_geometry_title',
      descKey: 'dependencies.preflight_geometry_desc',
      required: ['geometry'],
      optional: [],
      focus: 'replay'
    },
    replay3d: {
      id: 'replay3d',
      titleKey: 'dependencies.preflight_replay3d_title',
      descKey: 'dependencies.preflight_replay3d_desc',
      required: ['replay3d', 'cs2'],
      optional: ['geometry'],
      focus: 'replay'
    },
    ocr: {
      id: 'ocr',
      titleKey: 'dependencies.preflight_ocr_title',
      descKey: 'dependencies.preflight_ocr_desc',
      noteKey: 'dependencies.preflight_ocr_note',
      required: [],
      optional: ['ocr-small', 'ocr-medium', 'ocr-mnn'],
      focus: 'economy'
    }
  });

  const ALIASES = Object.freeze({
    highlight: 'recording',
    highlights: 'recording',
    'highlight-recording': 'recording',
    'live-economy': 'economy',
    'gegenschlag': 'economy',
    'obs-capture': 'capture',
    obs: 'capture',
    'replay-3d': 'replay3d',
    '3d': 'replay3d',
    vision: 'ocr'
  });

  const ERROR_FEATURES = [
    [/HLAE_MISSING|FFMPEG_MISSING|EFFECTS_V2_UNSUPPORTED|CAMERA_V2_UNSUPPORTED|HUD_NONE_UNSUPPORTED/i, 'recording'],
    [/GEGENSCHLAG_ENGINE_MISSING|gegenschlag engine/i, 'economy'],
    [/OBS_VERSION_UNEXPECTED|obs studio|obs-capture/i, 'capture'],
    [/3d viewer|replay3d|dust-replay/i, 'replay3d'],
    [/map geometry|geometry is not installed/i, 'geometry']
  ];

  let active = null;

  function normalizeFeature(featureId) {
    const id = ALIASES[featureId] || featureId;
    return Object.prototype.hasOwnProperty.call(FEATURES, id) ? FEATURES[id] : null;
  }

  function mergedErrors() {
    const ui = state.dependencies || {};
    const data = ui.data || {};
    return { ...(data.errors || {}), ...(ui.lastErrors || {}) };
  }

  function syntheticState(id, optional) {
    return {
      id,
      title: id,
      optional: !!optional,
      delivery: 'external',
      executor: 'external-probe',
      version: '',
      pinned: { version: '', sha256: '', size: 0, url: '', path: '', source: '', license: '' },
      download: null,
      bundled: null,
      installed: null,
      state: 'unknown',
      provenance: null,
      action: { type: 'check', reason: 'not-probed' },
      needsAction: true,
      blocked: false,
      blockedReason: '',
      reason: 'not-probed',
      error: '',
      warnings: [],
      underlyingState: null,
      operation: null,
      probe: null
    };
  }

  function isReadyState(item) {
    return !!item && item.state === 'ready';
  }

  function isActionable(item, capabilities) {
    if (!item) return false;
    if (!item.action || !['install', 'update'].includes(item.action.type)) return false;
    if (item.delivery !== 'download') return false;
    if (item.blocked) return false;
    if (item.state === 'updating') return false;
    return DependencyModel.executorReady(item.executor, capabilities);
  }

  function build(featureId, data, env) {
    const feature = normalizeFeature(featureId);
    if (!feature) return null;
    const model = DependencyModel.model(data, env);
    const byId = new Map((model.states || []).map(item => [item.id, item]));
    const mapState = (id, optional) => byId.get(id) || syntheticState(id, optional);
    const required = feature.required.map(id => mapState(id, false));
    const optional = feature.optional.map(id => mapState(id, true));
    const blockers = required.filter(item => !isReadyState(item));
    const optionalWarnings = optional.filter(item => !isReadyState(item));
    const actionableRequired = required.filter(item => isActionable(item, model.capabilities));
    const actionableIds = actionableRequired.filter(item => item.state !== 'updating').map(item => item.id);
    const totalSize = actionableRequired
      .filter(item => item.state !== 'updating')
      .reduce((sum, item) => sum + (Number(item.pinned?.size) || 0), 0);
    const pending = blockers.some(item => item.state === 'updating');
    const ready = blockers.length === 0;
    return {
      id: feature.id,
      feature,
      model,
      errors: mergedErrors(),
      required,
      optional,
      optionalWarnings,
      blockers,
      actionableIds,
      totalSize,
      pending,
      ready
    };
  }

  function stateOf(id) {
    const data = state.dependencies?.data;
    if (data && Array.isArray(data.states)) {
      const found = data.states.find(item => item.id === id);
      if (found) return found;
    }
    return null;
  }

  function captureFocus() {
    if (typeof document === 'undefined' || !document.activeElement) return null;
    const el = document.activeElement;
    const action = el?.getAttribute?.('data-dep-action') || el?.dataset?.depAction || '';
    const id = el?.getAttribute?.('data-dep-id') || el?.dataset?.depId || '';
    if (!action) return null;
    return { action, id };
  }

  function restoreFocus(snapshot) {
    if (!snapshot || typeof document === 'undefined' || typeof document.querySelector !== 'function') return;
    try {
      const selector = snapshot.id
        ? `#overlay [data-dep-action="${snapshot.action}"][data-dep-id="${snapshot.id}"]`
        : `#overlay [data-dep-action="${snapshot.action}"]`;
      const target = document.querySelector(selector);
      target?.focus?.({ preventScroll: true });
    } catch {}
  }

  function rowNode(stateItem, built, { required }) {
    const ui = state.dependencies || {};
    const busy = !!(ui.busy || ui.checking || ui.loading);
    // A globally optional component that is required for this feature is shown as required (no
    // "Optional" badge / Skip action) inside the preflight dialog.
    const viewState = required && stateItem.optional ? { ...stateItem, optional: false } : stateItem;
    const nodes = [DependencyUI.rowNode(viewState, built.model)];
    if (stateItem.delivery === 'external' || stateItem.delivery === 'prerequisite') {
      nodes.push(
        hL(
          'div',
          { class: 'dep-preflight-row-actions' },
          hL(
            'button',
            {
              class: 'btn sm',
              type: 'button',
              'data-dep-action': 'use-existing',
              'data-dep-id': stateItem.id,
              disabled: busy ? true : undefined,
              title: tr('dependencies.preflight_use_existing_title'),
              onclick: ev => {
                ev?.preventDefault?.();
                ev?.stopPropagation?.();
                checkAgain();
              }
            },
            tr('dependencies.preflight_use_existing')
          )
        )
      );
    }
    return hL(
      'div',
      {
        class: 'dep-preflight-row',
        'data-dep-preflight-row': stateItem.id,
        'data-dep-required': required ? 'true' : 'false'
      },
      ...nodes
    );
  }

  function contentNodes(built, opts) {
    const ui = state.dependencies || {};
    const feature = built.feature;
    const busy = !!(ui.busy || ui.checking);
    const nodes = [];
    nodes.push(hL('div', { class: 'desc' }, locValue(feature.descKey)));
    if (feature.noteKey) nodes.push(hL('div', { class: 'info-box dep-preflight-note', 'data-dep-preflight-note': 'true' }, locValue(feature.noteKey)));
    if (opts?.errorMessage) nodes.push(hL('div', { class: 'err-box', 'data-dep-preflight-error': 'true' }, String(opts.errorMessage)));
    if (built.ready) {
      nodes.push(
        hL('div', { class: 'info-box', 'data-dep-preflight-ready': 'true' }, locValue('dependencies.preflight_ready'))
      );
    }
    if (built.required.length) {
      nodes.push(
        hL(
          'section',
          { class: 'dep-onboarding-section', 'data-dep-preflight-section': 'required' },
          hL('h4', {}, locValue('dependencies.preflight_required_title')),
          hL('div', { class: 'dep-confirm-list' }, ...built.required.map(item => rowNode(item, built, { required: true })))
        )
      );
    }
    if (built.optional.length) {
      nodes.push(
        hL(
          'section',
          { class: 'dep-onboarding-section', 'data-dep-preflight-section': 'optional' },
          hL('h4', {}, locValue('dependencies.preflight_optional_title')),
          hL('div', { class: 'hint dep-preflight-optional-note' }, locValue('dependencies.preflight_optional_note')),
          hL('div', { class: 'dep-confirm-list' }, ...built.optional.map(item => rowNode(item, built, { required: false })))
        )
      );
    }
    if (ui.error) nodes.push(hL('div', { class: 'dep-error' }, tr('dependencies.preflight_error_prefix', { error: ui.error })));
    nodes.push(hL('div', { class: 'dep-consent' }, locValue('dependencies.consent_note')));
    return nodes;
  }

  function footerSummary(built) {
    if (built.pending) return locValue('dependencies.preflight_waiting');
    if (built.ready) return locValue('dependencies.preflight_ready');
    return tr('dependencies.preflight_blocked_summary', {
      count: built.blockers.length,
      size: DependencyModel.formatSize(built.totalSize) || '0 KB'
    });
  }

  function actionNodes(built) {
    const ui = state.dependencies || {};
    const busy = !!(ui.busy || ui.checking);
    const buttons = [];
    buttons.push(
      hL(
        'button',
        {
          class: 'btn',
          type: 'button',
          'data-dep-action': 'preflight-close',
          onclick: () => cancel()
        },
        tr('dependencies.preflight_close')
      )
    );
    buttons.push(
      hL(
        'button',
        {
          class: 'btn',
          type: 'button',
          'data-dep-action': 'preflight-check',
          disabled: busy ? true : undefined,
          onclick: () => checkAgain()
        },
        ui.checking ? tr('dependencies.action_checking') : tr('dependencies.action_check')
      )
    );
    buttons.push(
      hL(
        'button',
        {
          class: 'btn',
          type: 'button',
          'data-dep-action': 'preflight-open-center',
          onclick: () => openCenter()
        },
        tr('dependencies.preflight_open_center')
      )
    );
    if (built.pending) {
      buttons.push(
        hL('button', { class: 'btn primary', type: 'button', 'data-dep-action': 'preflight-install', disabled: true }, tr('dependencies.preflight_updating'))
      );
    } else if (built.actionableIds.length) {
      buttons.push(
        hL(
          'button',
          {
            class: 'btn primary',
            type: 'button',
            'data-dep-action': 'preflight-install',
            disabled: busy ? true : undefined,
            title: tr('dependencies.preflight_install_required_title'),
            onclick: () => installRequired()
          },
          tr('dependencies.preflight_install_required', {
            count: built.actionableIds.length,
            size: DependencyModel.formatSize(built.totalSize) || '0 KB'
          })
        )
      );
    }
    return buttons;
  }

  function renderModal(built, opts) {
    if (!built) return;
    if (!active) return;
    const focusSnapshot = captureFocus();
    const content = hL(
      'div',
      {
        class: 'dep-dialog dep-preflight',
        'data-dep-dialog': `preflight-${built.id}`,
        'data-dep-feature': built.id
      },
      hL('h3', {}, locValue(built.feature.titleKey)),
      hL('div', { class: 'dep-dialog-body' }, ...contentNodes(built, opts)),
      hL('div', { class: 'dep-dialog-foot', 'data-dep-preflight-summary': built.ready ? 'ready' : 'blocked' }, footerSummary(built)),
      hL('div', { class: 'dep-confirm-actions' }, ...actionNodes(built))
    );
    active.rendered = true;
    active.lastBuilt = built;
    if (typeof modal === 'function') {
      modal(content, { onClose: () => onModalClose() });
    }
    restoreFocus(focusSnapshot);
  }

  function settle(value) {
    if (!active) return;
    const current = active;
    active = null;
    if (typeof current.resolve === 'function') {
      try {
        current.resolve(value);
      } catch {}
    }
  }

  function cancel(value = false) {
    settle(value);
    if (typeof closeModal === 'function') closeModal?.();
  }

  function onModalClose() {
    const current = active;
    active = null;
    if (current && typeof current.resolve === 'function') {
      try {
        current.resolve(false);
      } catch {}
    }
  }

  function currentBuilt() {
    if (!active) return null;
    return build(active.featureId, state.dependencies?.data, state.env);
  }

  async function installRequired() {
    if (!active) return;
    const built = currentBuilt();
    if (!built || !built.actionableIds.length) return;
    try {
      await DependencyActions.update(built.actionableIds);
    } catch {}
    updateActive();
  }

  async function checkAgain() {
    if (!active) return;
    try {
      await DependencyActions.check();
    } catch {}
    updateActive();
  }

  function openCenter() {
    const feature = active ? normalizeFeature(active.featureId) : null;
    const focus = feature?.focus || 'all';
    cancel(false);
    try {
      DependencyActions.openPopover(focus);
    } catch {}
  }

  function updateActive() {
    if (!active || !active.rendered) return;
    const built = currentBuilt();
    if (!built) return;
    if (active.resolveOnReady && built.ready) {
      const current = active;
      active = null;
      if (typeof closeModal === 'function') closeModal?.();
      if (typeof current.resolve === 'function') {
        try {
          current.resolve(true);
        } catch {}
      }
      return;
    }
    renderModal(built, active.opts);
  }

  function begin(featureId, { opts = {}, resolve = null, resolveOnReady = false } = {}) {
    if (active) {
      const previous = active;
      active = null;
      if (typeof previous.resolve === 'function') {
        try {
          previous.resolve(false);
        } catch {}
      }
    }
    active = { featureId, opts, resolve, resolveOnReady, rendered: false, lastBuilt: null };
    return active;
  }

  async function loadData() {
    try {
      const loaded = await DependencyActions.load();
      if (loaded) return loaded;
    } catch {}
    return state.dependencies?.data || null;
  }

  // Opens the preflight modal for a feature (non-blocking unless gated). Returns the built model.
  async function open(featureId, opts = {}) {
    const feature = normalizeFeature(featureId);
    if (!feature) return null;
    const data = await loadData();
    const built = build(feature.id, data, state.env);
    begin(feature.id, { opts, resolveOnReady: false });
    if (!built) return null;
    renderModal(built, opts);
    return built;
  }

  // Gate a feature action: returns true immediately when required dependencies are ready (or when
  // dependency state is unavailable), otherwise opens the preflight modal and resolves true once
  // updates/checks make the required components ready, false on Close/Escape/Open Center.
  async function gate(featureId, opts = {}) {
    const feature = normalizeFeature(featureId);
    if (!feature) return true;
    const data = await loadData();
    if (!data || !Array.isArray(data.states) || !data.states.length) return true;
    const built = build(feature.id, data, state.env);
    if (!built) return true;
    if (built.ready) return true;
    return new Promise(resolve => {
      begin(feature.id, { opts, resolve, resolveOnReady: true });
      if (built) renderModal(built, opts);
    });
  }

  function openForError(error, opts = {}) {
    const message = String(error?.message || error || '');
    const code = typeof error?.code === 'string' ? error.code : '';
    const codeMap = {
      HLAE_MISSING: 'recording',
      FFMPEG_MISSING: 'recording',
      EFFECTS_V2_UNSUPPORTED: 'recording',
      CAMERA_V2_UNSUPPORTED: 'recording',
      HUD_NONE_UNSUPPORTED: 'recording',
      GEGENSCHLAG_ENGINE_MISSING: 'economy',
      OBS_VERSION_UNEXPECTED: 'capture',
      OBS_WEBSOCKET_VERSION_UNEXPECTED: 'capture'
    };
    if (code && codeMap[code]) {
      const feature = normalizeFeature(opts.feature || codeMap[code]);
      if (!feature) return false;
      open(feature.id, { ...opts, errorMessage: message || code });
      return true;
    }
    if (!message) return false;
    for (const [pattern, featureId] of ERROR_FEATURES) {
      if (!pattern.test(message)) continue;
      const feature = opts.feature ? normalizeFeature(opts.feature) : normalizeFeature(featureId);
      if (!feature) return false;
      open(feature.id, { ...opts, errorMessage: message });
      return true;
    }
    return false;
  }

  function closeActive(value = false) {
    if (!active) return;
    cancel(value);
  }

  function activeFeature() {
    return active ? active.featureId : null;
  }

  return {
    FEATURES,
    normalizeFeature,
    build,
    open,
    gate,
    openForError,
    updateActive,
    closeActive,
    activeFeature,
    stateOf
  };
})();

globalThis.DependencyPreflight = DependencyPreflight;
if (typeof module !== 'undefined' && module.exports) module.exports = { DependencyPreflight };
