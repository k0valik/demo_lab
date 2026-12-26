/* global api, state, h, trKey, trText, toast, refreshEnv, renderSettings */
'use strict';

// Settings → Recording/Output asset controls for HLAE, FFmpeg and the patched pov hook.
// HLAE/FFmpeg are managed runtime-downloaded components: the FragLight sidecar performs local-only
// checks against the vetted targets from vendor/recording-assets/PIN.json and explicit verified
// installs/updates into <userData>/hlae and <userData>/ffmpeg. The UI shows installed vs pinned
// versions, explicit per-asset actions, and a combined Install/Update components action.
const RecordingAssets = (() => {
  state.assets = state.assets || null;
  state.assetCheck = state.assetCheck || null;
  state.assetBusy = state.assetBusy || {};
  state.assetProgress = state.assetProgress || null;
  state.assetLog = state.assetLog || [];
  state.assetStatusError = state.assetStatusError || '';
  state.assetCheckError = state.assetCheckError || '';
  state.assetUpdateError = state.assetUpdateError || '';
  state.assetUpdateErrorAsset = state.assetUpdateErrorAsset || '';
  state.assetStatusTried = state.assetStatusTried || false;
  state.assetCheckTried = state.assetCheckTried || false;

  const ASSET_LABEL_KEYS = { hlae: 'recordingAssets.label_hlae', ffmpeg: 'recordingAssets.label_ffmpeg' };
  const SOURCE_KEYS = {
    managed: 'recordingAssets.source_managed',
    sidecar: 'recordingAssets.source_managed',
    system: 'recordingAssets.source_system',
    path: 'recordingAssets.source_system',
    custom: 'recordingAssets.source_custom'
  };
  const STEP_KEYS = {
    check: 'recordingAssets.step_check',
    download: 'recordingAssets.step_download',
    verify: 'recordingAssets.step_verify',
    extract: 'recordingAssets.step_extract',
    verify_executable: 'recordingAssets.step_verify_executable',
    install: 'recordingAssets.step_install',
    complete: 'recordingAssets.step_complete',
    error: 'recordingAssets.step_error'
  };

  const tr = (key, vars) => (typeof trKey === 'function' ? trKey(key, vars) : key);
  const rerender = () => {
    if (state.view === 'settings' && typeof renderSettings === 'function') renderSettings();
  };

  function assetStatus(asset) {
    const status = state.assets && state.assets[asset];
    return status && typeof status === 'object' ? status : null;
  }

  function fallbackStatus(asset) {
    if (asset === 'hlae' && state.env?.hlae) {
      const hinfo = state.env.hlae;
      return {
        dir: hinfo.dir || '',
        path: hinfo.dir || '',
        installed: !!hinfo.installed,
        version: hinfo.version || '',
        source: 'managed',
        usable: !!hinfo.installed
      };
    }
    if (asset === 'ffmpeg' && state.env?.ffmpeg) {
      return {
        path: state.env.ffmpeg,
        installed: true,
        source: 'managed',
        usable: true
      };
    }
    return null;
  }

  function statusInfo(asset) {
    const fromSidecar = assetStatus(asset);
    if (fromSidecar) return { info: fromSidecar, sidecar: true };
    const local = fallbackStatus(asset);
    if (local) return { info: local, sidecar: false };
    return null;
  }

  function pinnedVersion(asset) {
    return state.env?.assetPins?.[asset]?.version || (state.assetCheck && state.assetCheck[asset]?.latest) || '';
  }

  function busyFor(asset) {
    const busy = state.assetBusy || {};
    return !!(busy[asset] || busy.all);
  }

  function statusPillText(asset, info) {
    const label = asset === 'hlae' ? 'HLAE' : 'FFmpeg';
    if (!info) return tr('recordingAssets.not_found');
    if (info.installed && info.usable !== false) {
      return info.version ? `${label} ${info.version}` : label;
    }
    if (info.installed && info.usable === false) return tr('recordingAssets.not_usable');
    return tr('recordingAssets.not_found');
  }

  function statusLine(asset) {
    const resolved = statusInfo(asset);
    if (!resolved) {
      if (state.assetBusy.status) return h('span', { class: 'hint' }, tr('recordingAssets.status_loading'));
      return h('span', { class: 'hint' }, tr('recordingAssets.status_unavailable_plain'));
    }
    const { info } = resolved;
    const ok = !!info.installed && info.usable !== false;
    const pill = h('span', { class: `pill ${ok ? 'ok' : 'bad'}` }, statusPillText(asset, info));
    const sourceKey = SOURCE_KEYS[String(info.source || '').toLowerCase()];
    const pathText = info.path || info.dir || '';
    const pinned = pinnedVersion(asset);
    return h(
      'div',
      { class: 'ctl' },
      pill,
      sourceKey ? h('span', { class: 'hint' }, tr(sourceKey)) : null,
      pinned ? h('span', { class: 'hint' }, tr('recordingAssets.pinned_target_var', { version: pinned })) : null,
      pathText
        ? h(
            'span',
            { class: 'mono', style: { flex: '1 1 100%', minWidth: '0', overflowWrap: 'anywhere' } },
            String(pathText)
          )
        : null
    );
  }

  function checkNode(asset) {
    if (state.assetCheckError) {
      return h('div', { class: 'hint' }, tr('recordingAssets.check_failed_var', { error: state.assetCheckError }));
    }
    const check = state.assetCheck && state.assetCheck[asset];
    if (!check) return h('div', { class: 'hint' }, tr('recordingAssets.update_state_unchecked'));
    if (check.error) {
      return h('div', { class: 'hint' }, tr('recordingAssets.check_failed_var', { error: check.error }));
    }
    if (check.updateAvailable) {
      const info = assetStatus(asset) || fallbackStatus(asset) || {};
      const current = check.current || info.version || '';
      return h(
        'div',
        { class: 'hint' },
        current
          ? tr('recordingAssets.update_available_from_var', { current, latest: check.latest || '?' })
          : tr('recordingAssets.install_required_var', { latest: check.latest || '?' })
      );
    }
    const info = assetStatus(asset) || fallbackStatus(asset) || {};
    const current = check.current || info.version || check.latest || '?';
    return h('div', { class: 'hint' }, tr('recordingAssets.up_to_date_var', { current }));
  }

  function updateErrorNode(asset) {
    if (!state.assetUpdateError) return null;
    if (asset !== 'all' && state.assetUpdateErrorAsset && state.assetUpdateErrorAsset !== asset) return null;
    return h('div', { class: 'hint' }, tr('recordingAssets.update_failed_var', { error: state.assetUpdateError }));
  }

  function statusErrorNode() {
    if (!state.assetStatusError) return null;
    return h(
      'div',
      { class: 'hint' },
      tr('recordingAssets.status_unavailable', { message: state.assetStatusError }),
      ' ',
      tr('recordingAssets.fallback_note')
    );
  }

  function overrideWarningNode() {
    const warning = String(state.env?.assetOverrideWarning || '').trim();
    if (!warning) return null;
    return h('div', { class: 'hint' }, tr('recordingAssets.override_warning_var', { warning }));
  }

  function localizedStep(step, vars) {
    if (!step) return '';
    const raw = String(step);
    const key = STEP_KEYS[raw.trim().toLowerCase()];
    if (key) return tr(key, vars);
    return trText(raw, vars);
  }

  function localizedLog(message) {
    const raw = String(message);
    let match = /^updating asset\(s\): (.+?) \(assetsDir=(.*)\)$/.exec(raw);
    if (match) return tr('recordingAssets.log_updating_assets', { asset: match[1], dir: match[2] });
    match = /^update failed: (.*)$/.exec(raw);
    if (match) return tr('recordingAssets.log_update_failed', { error: match[1] });
    return tr('recordingAssets.log_line', { message: raw });
  }

  function progressNode(asset) {
    const progress = state.assetProgress;
    if (!progress) return null;
    if (asset !== 'all' && progress.asset && progress.asset !== asset && progress.asset !== 'all') return null;
    const step = progress.step
      ? localizedStep(progress.step, progress)
      : tr('recordingAssets.update_in_progress', { asset });
    const raw = Number(progress.progress);
    const percent = Number.isFinite(raw) ? Math.max(0, Math.min(100, Math.round(raw * 100))) : null;
    const text = percent === null ? step : tr('recordingAssets.progress_with_percent', { step, percent });
    const lastLog = state.assetLog && state.assetLog.length ? state.assetLog[state.assetLog.length - 1] : '';
    return h('div', { class: 'hint' }, text, lastLog ? ` · ${localizedLog(lastLog)}` : '');
  }

  function button(label, attrs, onclick) {
    return h('button', { class: 'btn', ...attrs, onclick }, label);
  }

  function updateButton(asset) {
    const check = state.assetCheck && state.assetCheck[asset];
    if (!check || !check.updateAvailable) return null;
    if (busyFor(asset)) {
      return h('button', { class: 'btn primary', disabled: true }, tr('recordingAssets.updating'));
    }
    const info = assetStatus(asset) || fallbackStatus(asset) || {};
    const current = check.current || info.version;
    const latest = check.latest || '?';
    const label = current
      ? tr('recordingAssets.update_asset', { version: latest })
      : tr('recordingAssets.install_asset', { version: latest });
    return button(label, { class: 'btn primary' }, () => update(asset));
  }

  function assetControl(asset) {
    const checking = !!state.assetBusy.check;
    const busy = busyFor(asset);
    const refreshBtn = button(
      state.assetBusy.status ? tr('recordingAssets.refreshing_status') : tr('recordingAssets.refresh_status'),
      { disabled: !!state.assetBusy.status || checking || busy },
      () => refreshStatus()
    );
    const checkBtn = button(
      checking ? tr('recordingAssets.checking_updates') : tr('recordingAssets.check_updates'),
      { disabled: checking || busy || state.assetBusy.status },
      () => check(asset)
    );
    return h(
      'div',
      { class: 'ctl' },
      statusLine(asset),
      h('div', { class: 'ctl' }, refreshBtn, checkBtn, updateButton(asset)),
      checkNode(asset),
      progressNode(asset),
      updateErrorNode(asset),
      statusErrorNode(),
      h('div', { class: 'hint' }, tr('recordingAssets.managed_update_hint'))
    );
  }

  function assetNeedsAction(asset) {
    const check = state.assetCheck && state.assetCheck[asset];
    if (check) return !!check.updateAvailable || !!check.error;
    const info = assetStatus(asset) || fallbackStatus(asset);
    if (!info || !info.installed || info.usable === false) return true;
    const pinned = pinnedVersion(asset);
    if (pinned && info.version) return String(info.version).replace(/^v/i, '').toLowerCase() !== String(pinned).replace(/^v/i, '').toLowerCase();
    return false;
  }

  function componentsCtl() {
    const checking = !!state.assetBusy.check || !!state.assetBusy.status;
    const busy = !!state.assetBusy.all;
    const actionNeeded = assetNeedsAction('hlae') || assetNeedsAction('ffmpeg');
    const controls = [];
    if (actionNeeded) {
      controls.push(
        button(
          busy ? tr('recordingAssets.updating_components') : tr('recordingAssets.install_update_components'),
          { class: 'btn primary', disabled: busy || checking },
          () => update('all')
        )
      );
    }
    controls.push(
      button(
        checking ? tr('recordingAssets.checking_updates') : tr('recordingAssets.check_updates'),
        { disabled: busy || checking },
        () => check('all')
      )
    );
    const summary = actionNeeded
      ? tr('recordingAssets.components_action_hint')
      : tr('recordingAssets.components_up_to_date');
    return h(
      'div',
      { class: 'ctl' },
      h('span', { class: `pill ${actionNeeded ? 'bad' : 'ok'}` }, summary),
      h('div', { class: 'ctl' }, ...controls),
      progressNode('all'),
      updateErrorNode('all'),
      overrideWarningNode()
    );
  }

  function povHookCtl() {
    const pov = state.assets && state.assets.pov && typeof state.assets.pov === 'object' ? state.assets.pov : null;
    if (!pov) {
      if (state.assetBusy.status) return h('div', { class: 'ctl' }, h('span', { class: 'hint' }, tr('recordingAssets.status_loading')));
      return h('div', { class: 'ctl' }, h('span', { class: 'pill' }, tr('recordingAssets.pov_unknown')));
    }
    const available = !!pov.available;
    const warning = pov.warning ? String(pov.warning) : '';
    return h(
      'div',
      { class: 'ctl' },
      h('span', { class: `pill ${available ? 'ok' : 'bad'}` }, tr(available ? 'recordingAssets.pov_available' : 'recordingAssets.pov_missing')),
      pov.path
        ? h('span', { class: 'mono', style: { flex: '1 1 100%', minWidth: '0', overflowWrap: 'anywhere' } }, String(pov.path))
        : null,
      warning ? h('div', { class: 'hint' }, tr('recordingAssets.pov_warning', { warning })) : null
    );
  }

  function handleAssetEvent(ev) {
    if (!ev || typeof ev !== 'object') return;
    if (ev.type === 'progress') {
      state.assetProgress = ev;
    } else if (ev.type === 'log') {
      if (ev.message !== undefined && ev.message !== null && String(ev.message)) {
        state.assetLog = [...(state.assetLog || []).slice(-4), String(ev.message)];
      }
    } else if (ev.type === 'status' || ev.type === 'result') {
      if (ev.status) {
        state.assets = ev.status;
        state.assetStatusError = '';
      }
      if (ev.type === 'result') state.assetProgress = null;
    } else if (ev.type === 'error') {
      state.assetUpdateErrorAsset = ev.asset || '';
      state.assetUpdateError = ev.message || '';
      state.assetProgress = null;
    }
    rerender();
  }

  async function refreshStatus({ silent = false } = {}) {
    if (!api || typeof api.assetsStatus !== 'function') return null;
    if (state.assetBusy.status) return state.assets;
    state.assetBusy = { ...(state.assetBusy || {}), status: true };
    if (!silent) rerender();
    try {
      const result = await api.assetsStatus();
      state.assets = result;
      state.assetStatusError = '';
      return result;
    } catch (error) {
      state.assetStatusError = error.message || String(error);
      return null;
    } finally {
      state.assetBusy = { ...(state.assetBusy || {}), status: false };
      state.assetStatusTried = true;
      rerender();
    }
  }

  function maybeLoadAssetStatus() {
    if (state.assetStatusTried || state.assetBusy?.status) return;
    if (state.env?.capabilities?.recording === false) return;
    if (!api || typeof api.assetsStatus !== 'function') return;
    Promise.resolve(refreshStatus({ silent: true })).then(() => {
      if (
        !state.assetCheckTried &&
        !state.assetBusy?.check &&
        !state.assetStatusError &&
        typeof api.assetsCheck === 'function'
      ) {
        check('all');
      }
    });
  }

  async function check(asset = 'all') {
    if (!api || typeof api.assetsCheck !== 'function') return null;
    if (state.assetBusy.check) return null;
    state.assetBusy = { ...(state.assetBusy || {}), check: true };
    state.assetCheckError = '';
    state.assetCheckTried = true;
    rerender();
    try {
      const result = await api.assetsCheck({ asset });
      state.assetCheck = { ...(state.assetCheck || {}), ...(result || {}) };
      return result;
    } catch (error) {
      state.assetCheckError = error.message || String(error);
      return null;
    } finally {
      state.assetBusy = { ...(state.assetBusy || {}), check: false };
      rerender();
    }
  }

  function versionFromResult(asset, result) {
    if (asset === 'hlae') {
      return (
        result?.managed?.hlaeVersion ||
        result?.status?.hlae?.version ||
        result?.hlae?.version ||
        result?.version ||
        ''
      );
    }
    if (asset === 'ffmpeg') {
      return (
        result?.managed?.ffmpegVersion ||
        result?.status?.ffmpeg?.version ||
        result?.ffmpeg?.version ||
        result?.version ||
        ''
      );
    }
    return '';
  }

  async function update(asset) {
    if (!api || typeof api.assetsUpdate !== 'function') return null;
    if (busyFor(asset) || state.assetBusy.check) return null;
    const key = asset === 'all' ? 'all' : asset;
    state.assetBusy = { ...(state.assetBusy || {}), [key]: true };
    state.assetUpdateError = '';
    state.assetUpdateErrorAsset = '';
    state.assetLog = [];
    state.assetProgress = { asset, step: tr('recordingAssets.starting_update'), progress: 0 };
    rerender();
    try {
      const result = await api.assetsUpdate({ asset, force: false });
      const failed = Array.isArray(result?.failed) ? result.failed.filter(item => item && typeof item === 'object') : [];
      if (failed.length) {
        state.assetUpdateErrorAsset = failed[0].asset || asset;
        state.assetUpdateError = failed
          .map(item => `${item.asset || asset}: ${item.error || trKey('recordingAssets.update_failed_short')}`)
          .join('; ');
        toast(tr('recordingAssets.update_failed_var', { error: state.assetUpdateError }), 'error');
      } else if (asset === 'all') {
        const updated = Array.isArray(result?.updated) ? result.updated : [];
        const skipped = Array.isArray(result?.skipped) ? result.skipped : [];
        if (!updated.length && skipped.length) {
          toast(tr('recordingAssets.components_up_to_date'), 'ok');
        } else {
          const versions = [];
          const hlaeVersion = versionFromResult('hlae', result);
          const ffmpegVersion = versionFromResult('ffmpeg', result);
          if (hlaeVersion) versions.push(`HLAE ${hlaeVersion}`);
          if (ffmpegVersion) versions.push(`FFmpeg ${ffmpegVersion}`);
          toast(
            versions.length
              ? tr('recordingAssets.components_updated_with_var', { versions: versions.join(', ') })
              : tr('recordingAssets.components_updated'),
            'ok'
          );
        }
      } else {
        const version = versionFromResult(asset, result);
        const skipped = Array.isArray(result?.skipped) && result.skipped.includes(asset);
        if (asset === 'hlae') {
          toast(
            skipped
              ? tr('recordingAssets.hlae_up_to_date')
              : version
                ? tr('recordingAssets.hlae_updated_to_var', { version })
                : tr('recordingAssets.hlae_updated'),
            'ok'
          );
        } else {
          toast(
            skipped
              ? tr('recordingAssets.ffmpeg_up_to_date')
              : version
                ? tr('recordingAssets.ffmpeg_updated_to_var', { version })
                : tr('recordingAssets.ffmpeg_updated'),
            'ok'
          );
        }
      }
      const updatedAssets = asset === 'all' ? ['hlae', 'ffmpeg'] : [asset];
      if (state.assetCheck) {
        const next = { ...state.assetCheck };
        for (const name of updatedAssets) {
          if (!next[name]) continue;
          next[name] = {
            ...next[name],
            updateAvailable: false,
            current: versionFromResult(name, result) || next[name].current
          };
        }
        state.assetCheck = next;
      }
      if (typeof refreshEnv === 'function') await refreshEnv();
      await refreshStatus({ silent: true });
      return result;
    } catch (error) {
      state.assetUpdateErrorAsset = asset;
      state.assetUpdateError = error.message || String(error);
      toast(error.message || String(error), 'error');
      return null;
    } finally {
      state.assetBusy = { ...(state.assetBusy || {}), [key]: false };
      state.assetProgress = null;
      rerender();
    }
  }

  if (typeof api !== 'undefined' && api) {
    if (typeof api.onAssetsUpdate === 'function') api.onAssetsUpdate(handleAssetEvent);
  }

  return {
    ASSET_LABEL_KEYS,
    SOURCE_KEYS,
    STEP_KEYS,
    assetStatus,
    fallbackStatus,
    statusInfo,
    statusPillText,
    statusLine,
    checkNode,
    progressNode,
    hlaeUpdateCtl: () => assetControl('hlae'),
    ffmpegAssetCtl: () => assetControl('ffmpeg'),
    componentsCtl,
    overrideWarningNode,
    povHookCtl,
    handleAssetEvent,
    refreshStatus,
    maybeLoadAssetStatus,
    check,
    update,
    assetNeedsAction
  };
})();

function hlaeUpdateCtl() {
  return RecordingAssets.hlaeUpdateCtl();
}
function ffmpegAssetCtl() {
  return RecordingAssets.ffmpegAssetCtl();
}
function componentsCtl() {
  return RecordingAssets.componentsCtl();
}
function overrideWarningNode() {
  return RecordingAssets.overrideWarningNode();
}
function povHookCtl() {
  return RecordingAssets.povHookCtl();
}
function maybeLoadAssetStatus() {
  return RecordingAssets.maybeLoadAssetStatus();
}

if (typeof module !== 'undefined' && module.exports) module.exports = RecordingAssets;
