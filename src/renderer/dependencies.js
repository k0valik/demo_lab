/* global state, api, loc, trKey, toast, refreshEnv, renderStatus */
'use strict';

// Renderer-side model/actions for the unified runtime dependencies. Pure model helpers build the
// compact top-bar chip summary and grouped rows from the main-process dependency state; actions only
// call the narrow local-only/update IPC channels (never URLs, paths or targets).
const DependencyModel = (() => {
  const ITEM_TITLE_KEYS = {
    demoparser2: 'dependencies.item_demoparser2',
    'fraglight-engine': 'dependencies.item_fraglight_engine',
    'pov-hook': 'dependencies.item_pov_hook',
    hlae: 'dependencies.item_hlae',
    ffmpeg: 'dependencies.item_ffmpeg',
    'recording-helper': 'dependencies.item_recording_helper',
    replay3d: 'dependencies.item_replay3d',
    geometry: 'dependencies.item_geometry',
    'gegenschlag-engine': 'dependencies.item_gegenschlag_engine',
    obs: 'dependencies.item_obs',
    'ocr-small': 'dependencies.item_ocr_small',
    'ocr-medium': 'dependencies.item_ocr_medium',
    'ocr-mnn': 'dependencies.item_ocr_mnn',
    cs2: 'dependencies.item_cs2'
  };
  const GROUPS = [
    { id: 'core', titleKey: 'dependencies.group_core', ids: ['cs2', 'demoparser2'], chip: 'cs2' },
    {
      id: 'recording',
      titleKey: 'dependencies.group_recording',
      ids: ['fraglight-engine', 'pov-hook', 'hlae', 'ffmpeg', 'recording-helper'],
      chip: 'rec'
    },
    {
      id: 'economy',
      titleKey: 'dependencies.group_economy',
      ids: ['gegenschlag-engine', 'obs', 'ocr-small', 'ocr-medium', 'ocr-mnn'],
      chip: 'eco'
    },
    { id: 'replay', titleKey: 'dependencies.group_replay', ids: ['replay3d', 'geometry'], chip: 'replay' }
  ];
  const CHIPS = [
    { id: 'cs2', labelKey: 'dependencies.chip_cs2', ids: ['cs2'], focus: 'core' },
    { id: 'parser', labelKey: 'dependencies.chip_parser', ids: ['demoparser2'], focus: 'core' },
    {
      id: 'rec',
      labelKey: 'dependencies.chip_rec',
      ids: ['fraglight-engine', 'pov-hook', 'hlae', 'ffmpeg', 'recording-helper'],
      focus: 'recording'
    },
    { id: 'eco', labelKey: 'dependencies.chip_eco', ids: ['gegenschlag-engine'], focus: 'economy' },
    { id: 'obs', labelKey: 'dependencies.chip_obs', ids: ['obs'], focus: 'economy' },
    { id: 'replay', labelKey: 'dependencies.chip_replay', ids: ['replay3d'], focus: 'replay' },
    { id: 'deps', labelKey: 'dependencies.chip_deps', ids: null, focus: 'all' }
  ];
  const REASON_KEYS = {
    'version-mismatch': 'dependencies.reason_version_mismatch',
    'sha256-mismatch': 'dependencies.reason_sha256_mismatch',
    'size-mismatch': 'dependencies.reason_size_mismatch',
    'protocol-mismatch': 'dependencies.reason_protocol_mismatch',
    'incomplete-install': 'dependencies.reason_incomplete_install',
    'not-installed': 'dependencies.reason_not_installed',
    'not-probed': 'dependencies.reason_not_probed',
    'probe-failed': 'dependencies.reason_probe_failed',
    'platform-unsupported': 'dependencies.reason_platform_unsupported',
    'user-declined': 'dependencies.reason_user_declined',
    'version-unknown': 'dependencies.reason_version_unknown',
    'hud-sha256-mismatch': 'dependencies.reason_hud_mismatch',
    'hello-failed': 'dependencies.reason_hello_failed',
    'hello-invalid': 'dependencies.reason_hello_invalid',
    'staged-sha256-mismatch': 'dependencies.reason_staged_mismatch'
  };
  const PROVENANCE_KEYS = {
    bundled: 'dependencies.provenance_bundled',
    managed: 'dependencies.provenance_managed',
    external: 'dependencies.provenance_external',
    prerequisite: 'dependencies.provenance_prerequisite',
    sidecar: 'dependencies.provenance_managed'
  };

  const tr = (key, vars) => (typeof trKey === 'function' ? trKey(key, vars) : key);
  const locValue = key => (typeof loc === 'function' ? loc(key) : key);
  const isObject = value => !!value && typeof value === 'object';

  function titleLoc(id, fallback) {
    const key = ITEM_TITLE_KEYS[id];
    return key ? locValue(key) : fallback || id;
  }
  function titleText(id, fallback) {
    const key = ITEM_TITLE_KEYS[id];
    return key ? tr(key) : fallback || id;
  }
  function reasonText(reason, fallback = '') {
    const raw = String(reason || fallback || '').trim();
    if (!raw) return '';
    if (raw.startsWith('feature-missing:')) {
      return tr('dependencies.reason_feature_missing', { features: raw.slice('feature-missing:'.length).split(',').join(', ') });
    }
    if (REASON_KEYS[raw]) return tr(REASON_KEYS[raw]);
    return raw;
  }
  function provenanceText(state) {
    const key = PROVENANCE_KEYS[state?.provenance || state?.delivery || ''];
    return key ? tr(key) : '';
  }
  function formatSize(bytes) {
    const value = Number(bytes);
    if (!Number.isFinite(value) || value <= 0) return '';
    if (value < 1024 * 1024) return `${Math.max(0.1, Math.round((value / 1024) * 10) / 10)} KB`;
    return `${Math.round((value / (1024 * 1024)) * 10) / 10} MB`;
  }
  function errorFor(state, errors) {
    if (!state) return '';
    return String(state.error || state.operation?.error || errors?.[state.id] || '').trim();
  }
  function pill(state, errors = {}) {
    if (!state || typeof state !== 'object') return { kind: 'muted', text: tr('dependencies.status_unknown') };
    const status = state.state;
    if (status === 'ready') {
      const key =
        state.provenance === 'bundled'
          ? 'dependencies.status_bundled'
          : state.provenance === 'external'
            ? 'dependencies.status_external'
            : state.provenance === 'prerequisite'
              ? 'dependencies.status_prerequisite'
              : state.provenance === 'managed'
                ? 'dependencies.status_managed'
                : 'dependencies.status_ready';
      return { kind: 'ok', text: tr(key) };
    }
    if (status === 'missing') {
      if (state.optional) return { kind: 'muted', text: tr('dependencies.status_optional_missing') };
      return { kind: 'bad', text: tr('dependencies.status_missing') };
    }
    if (status === 'outdated') {
      const current = state.installed?.version || state.probe?.version || state.installed?.version || '';
      return {
        kind: 'warn',
        text: current
          ? tr('dependencies.status_update_available', { current, pinned: state.version || '?' })
          : tr('dependencies.status_install_available', { pinned: state.version || '?' })
      };
    }
    if (status === 'incompatible') {
      return { kind: 'bad', text: tr('dependencies.status_incompatible', { reason: reasonText(state.reason) || '?' }) };
    }
    if (status === 'unsupported') return { kind: 'muted', text: tr('dependencies.status_unsupported') };
    if (status === 'declined') return { kind: 'muted', text: tr('dependencies.status_declined') };
    if (status === 'blocked') {
      return { kind: 'warn', text: tr('dependencies.status_blocked', { reason: reasonText(state.blockedReason || state.reason) || '?' }) };
    }
    if (status === 'updating') {
      const op = state.operation || {};
      const raw = Number(op.progress);
      const text = Number.isFinite(raw)
        ? tr('dependencies.status_updating', { percent: Math.round(Math.max(0, Math.min(1, raw)) * 100) })
        : op.step
          ? tr('dependencies.status_updating_step', { step: String(op.step) })
          : tr('dependencies.status_updating', { percent: 0 });
      return { kind: 'busy', text };
    }
    if (status === 'error') {
      return { kind: 'bad', text: tr('dependencies.status_error', { error: errorFor(state, errors) || '?' }) };
    }
    if (status === 'unknown') {
      const text = state.probe?.ok === true ? tr('dependencies.status_unknown_version') : tr('dependencies.status_unknown');
      return { kind: 'warn', text };
    }
    return { kind: 'muted', text: tr('dependencies.status_unknown') };
  }
  function stateKind(state) {
    if (!state) return 'muted';
    if (state.state === 'updating') return 'busy';
    if (state.state === 'error' || state.state === 'incompatible') return state.optional && !state.needsAction ? 'muted' : 'bad';
    if (state.state === 'missing') return state.optional ? 'muted' : 'bad';
    if (state.state === 'outdated' || state.state === 'blocked' || state.state === 'unknown') return 'warn';
    if (state.state === 'ready') return 'ok';
    return 'muted';
  }
  function aggregateKind(states) {
    const kinds = (states || []).map(stateKind);
    if (kinds.includes('bad')) return 'bad';
    if (kinds.includes('busy')) return 'busy';
    if (kinds.includes('warn')) return 'warn';
    if (kinds.includes('ok')) return 'ok';
    return 'muted';
  }
  function attentionOf(states) {
    return (states || []).filter(state => {
      if (!state) return false;
      if (state.optional && state.state === 'missing') return false;
      return ['missing', 'outdated', 'incompatible', 'blocked', 'error'].includes(state.state);
    }).length;
  }
  function titleForChip(chip, states) {
    const name = tr(chip.labelKey);
    if (!states.length) return `${name}: ${tr('dependencies.status_unknown')}`;
    if (states.length === 1) return `${name}: ${pill(states[0]).text}`;
    const busy = states.find(state => state.state === 'updating');
    if (busy) return tr('dependencies.chip_updating', { name });
    const blocked = states.find(state => state.state === 'blocked');
    if (blocked) {
      return tr('dependencies.chip_blocked', { name, reason: reasonText(blocked.blockedReason || blocked.reason) || '?' });
    }
    const attention = attentionOf(states);
    if (attention > 0) return tr('dependencies.chip_attention', { name, count: attention });
    const kind = aggregateKind(states);
    return kind === 'ok' ? tr('dependencies.chip_ready', { name }) : `${name}: ${tr('dependencies.status_unknown')}`;
  }
  function buildGroups(states) {
    const byId = new Map((states || []).map(state => [state.id, state]));
    const used = new Set();
    const groups = [];
    for (const def of GROUPS) {
      const items = def.ids.map(id => byId.get(id)).filter(Boolean);
      for (const item of items) used.add(item.id);
      if (items.length) groups.push({ id: def.id, titleKey: def.titleKey, states: items });
    }
    const rest = (states || []).filter(state => !used.has(state.id));
    if (rest.length) groups.push({ id: 'other', titleKey: 'dependencies.group_other', states: rest });
    return groups;
  }
  function emptyFromEnv(env = {}) {
    const cap = env?.capabilities || {};
    const fallbackStates = {
      cs2: {
        id: 'cs2',
        title: 'Counter-Strike 2',
        state: env?.cs2Dir ? 'ready' : 'missing',
        optional: false,
        provenance: env?.cs2Dir ? 'prerequisite' : null,
        version: '',
        needsAction: !env?.cs2Dir
      },
      demoparser2: {
        id: 'demoparser2',
        title: 'Demo parser',
        state: cap.parser === 'vendored' ? 'ready' : 'outdated',
        optional: false,
        provenance: cap.parser === 'vendored' ? 'bundled' : 'managed',
        version: '',
        needsAction: cap.parser !== 'vendored'
      },
      hlae: {
        id: 'hlae',
        title: 'HLAE',
        state: env?.hlae?.installed ? 'ready' : 'missing',
        optional: false,
        provenance: env?.hlae?.installed ? 'managed' : null,
        version: env?.hlae?.version || '',
        needsAction: !env?.hlae?.installed
      },
      ffmpeg: {
        id: 'ffmpeg',
        title: 'FFmpeg',
        state: env?.ffmpeg ? 'ready' : 'missing',
        optional: false,
        provenance: env?.ffmpeg ? 'managed' : null,
        version: '',
        needsAction: !env?.ffmpeg
      }
    };
    return new Map(Object.entries(fallbackStates));
  }
  function buildChips(stateMap, summary, releaseUpdate) {
    const chips = [];
    for (const def of CHIPS) {
      const states = def.ids ? def.ids.map(id => stateMap.get(id)).filter(Boolean) : [...stateMap.values()];
      const kind = def.id === 'deps' ? depsKind(stateMap, summary, releaseUpdate) : aggregateKind(states);
      const releasePending = def.id === 'deps' && releaseUpdate?.pending ? 1 : 0;
      const attention = def.id === 'deps' ? Number(summary?.attentionCount || 0) + releasePending : 0;
      const chip = {
        id: def.id,
        labelKey: def.labelKey,
        focus: def.focus,
        kind,
        count: attention,
        title: titleForChip(def, states),
        states
      };
      if (def.id === 'deps') {
        chip.miniDots = CHIPS.filter(item => item.id !== 'deps').map(item => {
          const itemStates = (item.ids || []).map(id => stateMap.get(id)).filter(Boolean);
          return { id: item.id, kind: aggregateKind(itemStates) };
        });
      }
      chips.push(chip);
    }
    return chips;
  }
  function depsKind(stateMap, summary, releaseUpdate) {
    const states = [...stateMap.values()];
    const kinds = new Set(states.map(stateKind));
    if (kinds.has('bad')) return 'bad';
    if (kinds.has('busy') || summary?.overall === 'updating') return 'busy';
    if (kinds.has('warn') || summary?.overall === 'attention' || Number(summary?.attentionCount || 0) > 0 || releaseUpdate?.pending) return 'warn';
    if (kinds.has('ok')) return 'ok';
    return 'muted';
  }
  function model(data, env) {
    const ready = !!data && Array.isArray(data.states);
    if (!ready) {
      const stateMap = emptyFromEnv(env || {});
      const states = [...stateMap.values()];
      return {
        ready: false,
        states,
        groups: buildGroups(states),
        chips: buildChips(stateMap, { attentionCount: 0, overall: 'ready' }),
        summary: null,
        release: null,
        checkedAt: null,
        errors: {}
      };
    }
    const states = data.states.filter(isObject);
    const stateMap = new Map(states.map(state => [state.id, state]));
    const summary = data.summary || {};
    const releaseUpdate = isObject(data.releaseUpdate) ? data.releaseUpdate : null;
    return {
      ready: true,
      states,
      groups: buildGroups(states),
      chips: buildChips(stateMap, summary, releaseUpdate),
      summary,
      release: data.release || null,
      checkedAt: data.checkedAt || null,
      releaseChanged: !!data.releaseChanged,
      preferences: data.preferences || null,
      onboarding: isObject(data.onboarding) ? data.onboarding : null,
      releaseUpdate,
      capabilities: isObject(data.capabilities) ? data.capabilities : null,
      errors: data.errors || {}
    };
  }
  function executorReady(executor, capabilities) {
    if (executor === 'builtin-download') return !capabilities || capabilities.builtinDownload !== false;
    if (executor === 'fraglight-assets') return !capabilities || capabilities.fraglightAssets !== false;
    return false;
  }
  function actionsForState(state, { busy = false, capabilities = null } = {}) {
    if (!state || state.state === 'updating') return { buttons: [], note: '' };
    const action = state.action;
    if (action && action.type === 'enable') {
      return {
        buttons: [
          {
            id: state.id,
            kind: 'enable',
            labelKey: 'dependencies.action_enable',
            labelVars: {},
            disabled: !!busy,
            title: tr('dependencies.action_enable_title'),
            onclick: 'enable'
          }
        ],
        note: ''
      };
    }
    if (!action || action.type === null) {
      if (state.state === 'ready' || state.state === 'unsupported' || state.state === 'declined') return { buttons: [], note: '' };
      return { buttons: [], note: '' };
    }
    if (action.type === 'install' || action.type === 'update') {
      if (state.delivery !== 'download') {
        return { buttons: [], note: state.delivery === 'bundled' ? 'dependencies.action_bundled_note' : 'dependencies.action_external_note' };
      }
      if (state.executor === 'fraglight-assets' || state.executor === 'builtin-download') {
        const available = executorReady(state.executor, capabilities);
        const labelKey = action.type === 'update' ? 'dependencies.action_update' : 'dependencies.action_install';
        const blocked = !!state.blocked;
        const disabled = busy || blocked || !available;
        const title = !available
          ? tr('dependencies.action_unavailable')
          : blocked
            ? tr('dependencies.action_blocked', { reason: reasonText(state.blockedReason || state.reason) })
            : '';
        const buttons = [
          {
            id: state.id,
            kind: 'update',
            labelKey,
            labelVars: { version: state.version || '?' },
            disabled,
            title,
            onclick: available && !disabled ? 'update' : null
          }
        ];
        if (state.optional) {
          buttons.push({
            id: state.id,
            kind: 'decline',
            labelKey: 'dependencies.action_skip',
            labelVars: {},
            disabled: !!busy || state.state === 'updating',
            title: tr('dependencies.action_skip_title'),
            onclick: 'decline'
          });
        }
        return { buttons, note: available ? '' : 'dependencies.action_unavailable' };
      }
      return { buttons: [], note: 'dependencies.action_unavailable' };
    }
    if (action.type === 'verify' || action.type === 'check') {
      return {
        buttons: [{ id: state.id, kind: 'check', labelKey: 'dependencies.action_check', labelVars: {}, disabled: busy, title: '', onclick: 'check' }],
        note: ''
      };
    }
    if (action.type === 'reinstall-app') {
      return { buttons: [], note: 'dependencies.action_bundled_note' };
    }
    if (action.type === 'configure-external' || action.type === 'resolve-prerequisite') {
      return { buttons: [], note: 'dependencies.action_external_note' };
    }
    return { buttons: [], note: '' };
  }
  function updateCandidates(modelData, ids = null, { executor = null, capabilities = null } = {}) {
    if (!modelData?.summary?.byId) return [];
    const wanted = ids ? new Set(ids) : null;
    const out = [];
    for (const [id, state] of Object.entries(modelData.summary.byId)) {
      if (wanted && !wanted.has(id)) continue;
      if (!state || !state.action) continue;
      if (!['install', 'update'].includes(state.action.type)) continue;
      if (state.delivery !== 'download') continue;
      if (state.blocked) continue;
      if (state.state === 'updating') continue;
      if (executor && state.executor !== executor) continue;
      if (!executorReady(state.executor, capabilities || modelData.capabilities)) continue;
      out.push(id);
    }
    return out;
  }
  // Plain-text diagnostics report for the "Copy diagnostics" action (no secrets; safe to share).
  function diagnostics(data, env) {
    const built = model(data, env);
    const lines = [
      'DemoLab runtime dependencies report',
      `Generated: ${new Date().toISOString()}`,
      `DemoLab release: ${built.release?.version || '?'}`,
      `Platform: ${data?.platformKey || env?.capabilities?.platform || '?'}`,
      `Checked: ${built.checkedAt ? new Date(built.checkedAt).toISOString() : 'never'}`,
      `Overall: ${built.summary?.overall || 'unknown'}`,
      `Capabilities: fraglightAssets=${built.capabilities?.fraglightAssets ?? '?'} builtinDownload=${built.capabilities?.builtinDownload ?? '?'}`,
      ''
    ];
    for (const state of built.states) {
      const pinned = state.pinned || {};
      lines.push(`[${state.id}] ${state.title || state.id} — ${state.state}${state.optional ? ' (optional)' : ''}`);
      lines.push(`  delivery: ${state.delivery || '?'} · executor: ${state.executor || '?'} · provenance: ${state.provenance || 'none'}`);
      lines.push(`  pinned: ${state.version || '?'}${pinned.sha256 ? ` · sha256 ${pinned.sha256}` : ''}${pinned.size ? ` · size ${pinned.size}` : ''}`);
      if (state.installed?.version || state.installed?.path) {
        lines.push(`  installed: ${state.installed?.version || '?'}${state.installed?.path ? ` · ${state.installed.path}` : ''}`);
      }
      for (const warning of Array.isArray(state.probe?.warnings) ? state.probe.warnings : state.warnings || []) {
        lines.push(`  warning: ${warning}`);
      }
      if (state.reason) lines.push(`  reason: ${state.reason}`);
      if (state.error) lines.push(`  error: ${state.error}`);
      if (state.operation?.phase) lines.push(`  operation: ${state.operation.phase}${state.operation.error ? ` (${state.operation.error})` : ''}`);
      if (state.source) lines.push(`  source: ${state.source}`);
      if (pinned.url) lines.push(`  url: ${pinned.url}`);
    }
    const effective = env?.effectivePaths && typeof env.effectivePaths === 'object' ? env.effectivePaths : null;
    if (effective) {
      lines.push('', 'Effective runtime paths:');
      for (const [kind, info] of Object.entries(effective)) {
        lines.push(`  ${kind}: ${info?.path || '(not found)'} [${info?.tier || 'missing'}${info?.source ? ` · ${info.source}` : ''}]`);
        for (const warning of info?.warnings || []) lines.push(`    warning: ${warning}`);
      }
    }
    const prefs = built.preferences;
    if (prefs) {
      lines.push('', 'Preferences:');
      lines.push(`  onboarded: ${!!prefs.onboarded} · lastSeenRelease: ${prefs.lastSeenRelease || ''} · dismissedRelease: ${prefs.dismissedRelease || ''}`);
      lines.push(`  declined: ${(prefs.declined || []).join(', ') || '(none)'}`);
    }
    if (built.onboarding?.pending) lines.push(`Onboarding pending: ${built.onboarding.items.length} item(s)`);
    if (built.releaseUpdate?.changed) {
      lines.push(
        `Release update prompt: ${built.releaseUpdate.previousRelease} -> ${built.releaseUpdate.currentRelease} · pending=${!!built.releaseUpdate.pending} · dismissed=${!!built.releaseUpdate.dismissed} · items=${built.releaseUpdate.items.length}`
      );
    }
    return lines.join('\n');
  }
  return {
    ITEM_TITLE_KEYS,
    GROUPS,
    CHIPS,
    titleLoc,
    titleText,
    reasonText,
    provenanceText,
    formatSize,
    errorFor,
    pill,
    stateKind,
    aggregateKind,
    attentionOf,
    model,
    actionsForState,
    updateCandidates,
    executorReady,
    diagnostics
  };
})();

const DependencyActions = (() => {
  state.dependencies = Object.assign(
    {
      data: null,
      loading: false,
      loaded: false,
      checking: false,
      error: '',
      busy: false,
      updatingIds: [],
      progress: {},
      logs: {},
      lastErrors: {},
      open: false,
      focus: 'all',
      opener: '',
      onboardingOpen: false,
      onboardingShown: false,
      releaseOpen: false,
      releaseShown: false,
      geometryPrompted: false
    },
    state.dependencies && typeof state.dependencies === 'object' ? state.dependencies : {}
  );
  const d = state.dependencies;
  let inFlightLoad = null;
  let subscribed = false;

  const tr = (key, vars) => (typeof trKey === 'function' ? trKey(key, vars) : key);
  const notify = () => {
    if (globalThis.DependencyUI && typeof globalThis.DependencyUI.renderAll === 'function') {
      globalThis.DependencyUI.renderAll();
    } else if (typeof renderStatus === 'function') {
      renderStatus();
    }
  };
  const textOf = value => (value === undefined || value === null ? '' : String(value).trim());

  function applyState(next) {
    if (!next || typeof next !== 'object') return d.data;
    const prevErrors = { ...(d.lastErrors || {}) };
    const nextErrors = {};
    for (const [id, message] of Object.entries(next.errors || {})) if (textOf(message)) nextErrors[id] = textOf(message);
    d.lastErrors = { ...prevErrors, ...nextErrors };
    for (const id of Object.keys(next.errors || {})) {
      if (!textOf(next.errors[id])) delete d.lastErrors[id];
    }
    d.data = next;
    d.loaded = true;
    d.loading = false;
    d.error = '';
    notify();
    return d.data;
  }

  function handleEvent(ev) {
    if (!ev || typeof ev !== 'object') return;
    if (ev.type === 'state') {
      if (ev.state) applyState(ev.state);
      return;
    }
    const ids = Array.isArray(ev.ids) ? ev.ids : ev.asset ? (ev.asset === 'all' ? ['hlae', 'ffmpeg'] : [ev.asset]) : [];
    if (ev.type === 'progress') {
      for (const id of ids) {
        d.progress[id] = {
          progress: Number.isFinite(Number(ev.progress)) ? Math.max(0, Math.min(1, Number(ev.progress))) : null,
          step: ev.step || '',
          phase: ev.phase || ''
        };
      }
      notify();
      return;
    }
    if (ev.type === 'log') {
      const message = textOf(ev.message);
      if (!message) return;
      for (const id of ids) {
        const list = Array.isArray(d.logs[id]) ? d.logs[id] : [];
        d.logs[id] = [...list.slice(-3), message];
      }
      notify();
      return;
    }
    if (ev.type === 'error') {
      const message = textOf(ev.message) || tr('dependencies.toast_failed', { error: '?' });
      for (const id of ids) d.lastErrors[id] = message;
      for (const id of ids) delete d.progress[id];
      notify();
      return;
    }
    if (ev.type === 'result') {
      for (const id of ids) delete d.progress[id];
      for (const item of ev.failed || []) if (item?.asset) d.lastErrors[item.asset] = item.error || '';
      notify();
      return;
    }
    if (ev.type === 'complete') {
      d.busy = false;
      d.updatingIds = [];
      notify();
    }
  }

  function ensureSubscribed() {
    if (subscribed) return;
    subscribed = true;
    if (typeof api !== 'undefined' && api && typeof api.onDependenciesUpdate === 'function') {
      api.onDependenciesUpdate(handleEvent);
    }
  }

  async function load({ force = false } = {}) {
    ensureSubscribed();
    if (typeof api === 'undefined' || !api || typeof api.dependenciesState !== 'function') return d.data;
    if (inFlightLoad) return inFlightLoad;
    if (d.loaded && !force) return d.data;
    if (!d.data) d.loading = true;
    notify();
    inFlightLoad = (async () => {
      try {
        const stateData = await api.dependenciesState();
        return applyState(stateData);
      } catch (error) {
        d.error = error?.message || String(error);
        d.loading = false;
        notify();
        return null;
      } finally {
        inFlightLoad = null;
      }
    })();
    return inFlightLoad;
  }

  async function check() {
    ensureSubscribed();
    if (typeof api === 'undefined' || !api || typeof api.dependenciesCheck !== 'function') return null;
    if (d.checking || d.busy) return null;
    d.checking = true;
    d.error = '';
    notify();
    try {
      const next = await api.dependenciesCheck();
      applyState(next);
      return next;
    } catch (error) {
      d.error = error?.message || String(error);
      if (typeof toast === 'function') toast(tr('dependencies.toast_check_failed', { error: d.error }), 'error');
      return null;
    } finally {
      d.checking = false;
      notify();
    }
  }

  async function update(ids, { force = false } = {}) {
    ensureSubscribed();
    if (typeof api === 'undefined' || !api || typeof api.dependenciesUpdate !== 'function') return null;
    const list = [...new Set((Array.isArray(ids) ? ids : [ids]).filter(id => typeof id === 'string' && id))].slice(0, 32);
    if (!list.length) return null;
    if (d.busy) return null;
    d.busy = true;
    d.updatingIds = list;
    for (const id of list) {
      delete d.progress[id];
      delete d.lastErrors[id];
    }
    notify();
    try {
      const result = await api.dependenciesUpdate({ ids: list, force: !!force });
      if (result?.state) applyState(result.state);
      const failed = Array.isArray(result?.failed) ? result.failed : [];
      for (const item of failed) if (item?.id) d.lastErrors[item.id] = item.error || '';
      const updated = Array.isArray(result?.updated) ? result.updated : [];
      if (typeof toast === 'function') {
        if (updated.length) {
          toast(tr('dependencies.toast_updated', { items: updated.join(', ') }), 'ok');
        } else if (failed.length) {
          toast(tr('dependencies.toast_failed', { error: failed[0].error || '?' }), 'error');
        }
      }
      if (updated.includes('geometry')) {
        try {
          state.integ = null;
          state.aimRes = null;
          if (typeof renderDetail === 'function' && state.demo && (state.tab === 'integrity' || state.tab === 'aim')) renderDetail();
        } catch {}
      }
      if (typeof refreshEnv === 'function') {
        try {
          await refreshEnv();
        } catch {}
      }
      return result;
    } catch (error) {
      const message = error?.message || String(error);
      for (const id of list) d.lastErrors[id] = message;
      if (typeof toast === 'function') toast(tr('dependencies.toast_failed', { error: message }), 'error');
      return null;
    } finally {
      d.busy = false;
      d.updatingIds = [];
      for (const id of list) delete d.progress[id];
      notify();
    }
  }

  function restoreOpenerFocus(opener) {
    if (!opener || typeof document === 'undefined' || typeof document.querySelector !== 'function') return;
    try {
      document.querySelector(`.dep-chip[data-chip="${opener}"]`)?.focus?.({ preventScroll: true });
    } catch {}
  }
  function openPopover(focus = 'all', opener = '') {
    d.open = true;
    d.focus = focus || 'all';
    d.opener = opener || '';
    if (!d.data && !d.loading) load();
    notify();
  }
  function closePopover({ restoreFocus = true } = {}) {
    if (!d.open) return;
    const opener = d.opener;
    d.open = false;
    d.focus = 'all';
    d.opener = '';
    notify();
    if (restoreFocus) restoreOpenerFocus(opener);
  }
  function togglePopover(focus = 'all', opener = '') {
    if (d.open && (!focus || d.focus === focus) && (!opener || !d.opener || d.opener === opener)) closePopover();
    else openPopover(focus, opener);
  }
  async function setDeclined(id, declined) {
    ensureSubscribed();
    if (typeof api === 'undefined' || !api || typeof api.dependenciesSetPreference !== 'function') return null;
    try {
      const next = await api.dependenciesSetPreference({ id, declined: !!declined });
      if (next && Array.isArray(next.states)) applyState(next);
      return next;
    } catch (error) {
      const message = error?.message || String(error);
      if (typeof toast === 'function') toast(tr('dependencies.toast_failed', { error: message }), 'error');
      return null;
    }
  }

  async function setPreference(patch) {
    ensureSubscribed();
    if (typeof api === 'undefined' || !api || typeof api.dependenciesSetPreference !== 'function') return null;
    try {
      const next = await api.dependenciesSetPreference(patch || {});
      if (next && Array.isArray(next.states)) applyState(next);
      return next;
    } catch (error) {
      const message = error?.message || String(error);
      if (typeof toast === 'function') toast(tr('dependencies.toast_failed', { error: message }), 'error');
      return null;
    }
  }

  function openOnboarding() {
    d.onboardingOpen = true;
    notify();
  }
  function closeOnboarding() {
    d.onboardingOpen = false;
    notify();
  }
  function openReleaseUpdate() {
    d.releaseOpen = true;
    notify();
  }
  function closeReleaseUpdate() {
    d.releaseOpen = false;
    notify();
  }
  // Explicit first-use geometry consent gate: callers await this before running geometry-dependent
  // analysis. Returns true to continue (consent granted, declined, already ready, or skipped for this
  // session). It never downloads without the user pressing the download action in the dialog.
  async function geometryGate({ reason = 'analysis' } = {}) {
    const data = await load();
    const geo = data?.summary?.byId?.geometry || null;
    d.geometryPrompted = d.geometryPrompted || false;
    if (!data || !geo) return true;
    if (['ready', 'declined', 'updating', 'unsupported'].includes(geo.state)) return true;
    if (!['missing', 'outdated', 'incompatible', 'error', 'blocked', 'unknown'].includes(geo.state)) return true;
    if (d.geometryPrompted) return true;
    if (typeof globalThis.DependencyUI === 'undefined' || typeof globalThis.DependencyUI.showGeometryConsent !== 'function') {
      d.geometryPrompted = true;
      return true;
    }
    d.geometryPrompted = true;
    return new Promise(resolve => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve(true);
      };
      globalThis.DependencyUI.showGeometryConsent({
        reason,
        onDownload: async () => {
          const result = await update(['geometry']);
          const failed = Array.isArray(result?.failed) ? result.failed : [];
          if (failed.length) return { ok: false, error: failed[0]?.error || tr('dependencies.toast_failed', { error: '?' }) };
          done();
          return { ok: true };
        },
        onDecline: async () => {
          await setDeclined('geometry', true);
          done();
        },
        onLater: () => {
          done();
        }
      });
    });
  }
  function errorFor(id) {
    return textOf(d.lastErrors?.[id]) || '';
  }
  function stateById(id) {
    return d.data?.summary?.byId?.[id] || null;
  }

  ensureSubscribed();
  return {
    load,
    check,
    update,
    applyState,
    handleEvent,
    setDeclined,
    setPreference,
    openOnboarding,
    closeOnboarding,
    openReleaseUpdate,
    closeReleaseUpdate,
    geometryGate,
    openPopover,
    closePopover,
    togglePopover,
    errorFor,
    stateById,
    get state() {
      return d;
    }
  };
})();

globalThis.DependencyModel = DependencyModel;
globalThis.DependencyActions = DependencyActions;

if (typeof module !== 'undefined' && module.exports) module.exports = { DependencyModel, DependencyActions };
