// Main-process orchestrator for the unified runtime-dependency model. Local probes/records only;
// downloads happen exclusively through explicit update() actions and only via the existing verified
// FragLight sidecar asset path (`fraglight-assets`). Generic `builtin-download` entries are scaffolded
// and explicitly report that no download is implemented yet (no network, no fake progress).
const path = require('path');
const { isObject, platformKey, resolvePlatform, assertManifest, loadEmbeddedManifest } = require('./runtimeDependencyManifest');
const { deriveAllStates } = require('./runtimeDependencyState');
const { createRuntimeDependencyProbe } = require('./runtimeDependencyProbe');
const { createRuntimeDependencyStore } = require('./runtimeDependencyStore');

const UPDATE_EVENT = 'dependencies:update';
const SIDE_CAR_ASSETS = new Set(['hlae', 'ffmpeg']);

function redactLogMessage(value) {
  return String(value ?? '')
    .replace(/\b(authorization)\b\s*[:=]\s*(?:Bearer\s+)?[^\s,;]+(?:\s+[^\s,;]+)?/gi, '$1=[redacted]')
    .replace(/\b(token|password|secret|api[_-]?key)\b\s*[:=]\s*[^\s,;]+/gi, '$1=[redacted]')
    .slice(0, 600);
}

function progressPhase(step) {
  const value = String(step || '').toLowerCase();
  if (value.includes('check')) return 'checking';
  if (value.includes('verify')) return 'verifying';
  if (value.includes('extract')) return 'extracting';
  if (value.includes('install') || value.includes('complete')) return 'installing';
  if (value.includes('download')) return 'downloading';
  return 'downloading';
}

function compactSummary(summary) {
  const { byId, ...rest } = summary;
  return {
    ...rest,
    byId: Object.fromEntries(
      Object.entries(byId || {}).map(([id, state]) => [
        id,
        {
          id,
          title: state.title,
          state: state.state,
          optional: state.optional,
          provenance: state.provenance,
          needsAction: state.needsAction,
          blocked: state.blocked,
          reason: state.reason,
          version: state.version,
          installedVersion: state.installed?.version || '',
          action: state.action ? { ...state.action } : null
        }
      ])
    )
  };
}

function createRuntimeDependencyManager(options = {}) {
  const root = options.root || path.join(__dirname, '..', '..');
  const manifest = options.manifest || loadEmbeddedManifest({ root });
  assertManifest(manifest);
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  const key = options.platformKey || platformKey(platform, arch);
  const userData = options.userData || '';
  const store = options.store || createRuntimeDependencyStore({ userData, ...(options.storeOptions || {}) });
  const assetsBridge = options.assetsBridge || null;
  const log = typeof options.log === 'function' ? options.log : () => {};
  const emit = typeof options.emit === 'function' ? options.emit : () => {};
  const now = typeof options.now === 'function' ? options.now : Date.now;
  const getBlockedReason = typeof options.getBlockedReason === 'function' ? options.getBlockedReason : () => '';
  const onUpdated = typeof options.onUpdated === 'function' ? options.onUpdated : null;
  const probe =
    options.probe ||
    createRuntimeDependencyProbe({
      root,
      resourcesPath: options.resourcesPath || '',
      userData,
      platform,
      arch,
      env: options.env || process.env,
      getSettings: options.getSettings || (() => ({})),
      getEnv: options.getEnv || (() => ({})),
      getAssetsStatus: () => assetsBridge?.getCachedStatus?.() || null,
      getGegenschlagStatus: options.getGegenschlagStatus || (() => null),
      fraglightHello: options.fraglightHello,
      gegenschlagHello: options.gegenschlagHello,
      ffmpegVersion: options.ffmpegVersion,
      obsVersion: options.obsVersion,
      spawnImpl: options.spawnImpl,
      timeoutMs: options.timeoutMs
    });

  const emitUpdate = payload => emit('dependencies:update', payload);
  const dependencyIds = new Set(manifest.dependencies.map(dep => dep.id));
  let probes = null;
  let snapshot = null;
  let operations = {};
  let lastErrors = {};
  let refreshPromise = null;
  let updating = false;
  let assetIngestChain = Promise.resolve();

  function normalizedInput(input) {
    const source = isObject(input) ? input : {};
    const force = source.force === true;
    let ids = [];
    if (typeof source.id === 'string' && source.id) ids.push(source.id);
    if (Array.isArray(source.ids)) ids.push(...source.ids.filter(item => typeof item === 'string'));
    if (ids.includes('all')) {
      ids = ids.filter(id => id !== 'all');
      for (const dep of manifest.dependencies) {
        if (dep.delivery === 'download' && dep.executor === 'fraglight-assets' && !ids.includes(dep.id)) ids.push(dep.id);
      }
    }
    for (const id of ids) {
      if (!dependencyIds.has(id)) throw new Error(`Unknown runtime dependency: ${id}`);
    }
    return { ids: [...new Set(ids)], force };
  }

  function buildSnapshot() {
    const prefs = store.preferences();
    const derived = deriveAllStates({
      manifest,
      platformKey: key,
      records: store.records(),
      probes: probes || {},
      operations,
      blockedReason: getBlockedReason() || '',
      declined: prefs.declined
    });
    return {
      platformKey: key,
      release: { ...manifest.release },
      checkedAt: now(),
      states: derived.states,
      summary: derived.summary,
      releaseChanged: !!prefs.lastSeenRelease && prefs.lastSeenRelease !== manifest.release.version,
      preferences: prefs,
      operations: JSON.parse(JSON.stringify(operations)),
      errors: { ...lastErrors }
    };
  }

  function emitState() {
    if (!snapshot) return;
    emitUpdate({ type: 'state', state: snapshot });
  }

  async function refresh({ includeHello = false, emitEvent = true } = {}) {
    if (refreshPromise) {
      if (!includeHello) return refreshPromise;
      return refreshPromise.then(() => refresh({ includeHello: true, emitEvent }));
    }
    refreshPromise = (async () => {
      try {
        if (includeHello && assetsBridge && typeof assetsBridge.refreshStatusCache === 'function') {
          await assetsBridge.refreshStatusCache();
        }
        probes = await probe.probeAll(manifest, key, { includeHello });
        snapshot = buildSnapshot();
        if (emitEvent) emitState();
        return snapshot;
      } catch (error) {
        log('dependency probe refresh failed:', error?.message || error);
        throw error;
      } finally {
        refreshPromise = null;
      }
    })();
    return refreshPromise;
  }

  async function getState() {
    if (snapshot) return snapshot;
    return refresh({ includeHello: false });
  }

  function getSummary() {
    if (!snapshot) return null;
    const prefs = store.preferences();
    const base = compactSummary(snapshot.summary);
    return {
      platformKey: snapshot.platformKey,
      release: snapshot.release,
      checkedAt: snapshot.checkedAt,
      releaseChanged: !!prefs.lastSeenRelease && prefs.lastSeenRelease !== manifest.release.version,
      ...base
    };
  }

  async function check() {
    for (const [id, op] of Object.entries(operations)) {
      if (op?.phase === 'error') delete operations[id];
    }
    lastErrors = {};
    const next = await refresh({ includeHello: true });
    return next;
  }

  function mapAssetIds(asset) {
    if (asset === 'all') return ['hlae', 'ffmpeg'];
    if (asset === 'hlae' || asset === 'ffmpeg') return [asset];
    return [];
  }

  function ingestAssetEvent(payload) {
    if (!isObject(payload)) return;
    const ids = mapAssetIds(payload.asset);
    if (!ids.length) return;
    if (payload.type === 'progress') {
      const phase = progressPhase(payload.step);
      for (const id of ids) {
        operations[id] = {
          phase,
          ...(Number.isFinite(Number(payload.progress)) ? { progress: Math.max(0, Math.min(1, Number(payload.progress))) } : {}),
          ...(payload.step ? { step: String(payload.step) } : {})
        };
      }
      emitUpdate({
        type: 'progress',
        ids,
        asset: payload.asset,
        phase,
        ...(Number.isFinite(Number(payload.progress)) ? { progress: Math.max(0, Math.min(1, Number(payload.progress))) } : {}),
        step: payload.step ? String(payload.step) : ''
      });
      return;
    }
    if (payload.type === 'log') {
      emitUpdate({
        type: 'log',
        ids,
        asset: payload.asset,
        message: redactLogMessage(payload.message)
      });
      return;
    }
    if (payload.type === 'error') {
      const message = redactLogMessage(payload.message || 'Update failed');
      for (const id of ids) {
        lastErrors[id] = message;
        operations[id] = { phase: 'error', error: message };
      }
      emitUpdate({ type: 'error', ids, asset: payload.asset, message });
      assetIngestChain = assetIngestChain
        .then(() => refresh({ includeHello: false }))
        .catch(error => log('dependency state refresh after asset error failed:', error?.message || error));
      return;
    }
    if (payload.type === 'result') {
      const result = isObject(payload.result) ? payload.result : {};
      const failedItems = Array.isArray(result.failed) ? result.failed.filter(item => isObject(item)) : [];
      const updated = Array.isArray(result.updated) ? result.updated : [];
      for (const id of ids) {
        delete operations[id];
        if (updated.includes(id) || (Array.isArray(result.skipped) && result.skipped.includes(id))) lastErrors[id] = '';
      }
      for (const item of failedItems) {
        if (typeof item.asset === 'string' && dependencyIds.has(item.asset)) {
          lastErrors[item.asset] = redactLogMessage(item.error || 'Update failed');
        }
      }
      emitUpdate({
        type: 'result',
        ids,
        asset: payload.asset,
        updated,
        skipped: Array.isArray(result.skipped) ? result.skipped : [],
        failed: failedItems.map(item => ({ asset: String(item.asset || payload.asset || ''), error: redactLogMessage(item.error || '') }))
      });
      assetIngestChain = assetIngestChain
        .then(() => refresh({ includeHello: false }))
        .catch(error => log('dependency state refresh after asset result failed:', error?.message || error));
    }
  }

  function recordAfterUpdate(id, result) {
    let effective;
    try {
      effective = resolvePlatform(manifest, id, key);
    } catch {
      return;
    }
    if (!effective.supported || effective.delivery !== 'download' || !effective.download) return;
    const managed = isObject(result?.managed) ? result.managed : {};
    let installedPath = '';
    if (id === 'hlae') {
      installedPath = managed.hlaePath || managed.hlaeDir || result?.hlae?.path || result?.hlae?.dir || '';
    } else if (id === 'ffmpeg') {
      installedPath = managed.ffmpegPath || result?.ffmpeg?.path || '';
    }
    try {
      store.saveRecord(id, {
        version: effective.version,
        sha256: effective.download.sha256,
        size: effective.download.size,
        url: effective.download.url,
        source: effective.source,
        license: effective.license,
        tag: effective.tag || '',
        commit: effective.commit || '',
        executor: effective.executor,
        managedDir: effective.managedDir || '',
        path: installedPath,
        manifestRelease: manifest.release.version,
        installedAt: now()
      });
    } catch (error) {
      log('could not save dependency install record:', error?.message || error);
    }
  }

  async function update(input = {}) {
    const { ids, force } = normalizedInput(input);
    if (!ids.length) throw new Error('Choose at least one runtime dependency to update.');
    if (updating) throw new Error('Another dependency update is already running.');
    const blocked = String(getBlockedReason() || '').trim();
    if (blocked) throw new Error(blocked);
    updating = true;
    const results = {};
    const updated = [];
    const failed = [];
    try {
      for (const id of ids) {
        const effective = resolvePlatform(manifest, id, key);
        if (!effective.supported) {
          failed.push({ id, error: `${effective.title} is not available on this OS.` });
          continue;
        }
        if (effective.delivery !== 'download' || !effective.download) {
          const message =
            effective.delivery === 'bundled'
              ? `${effective.title} is included with DemoLab; update or reinstall the DemoLab release to repair it.`
              : `${effective.title} is an external prerequisite and is not downloaded by DemoLab.`;
          results[id] = { ok: false, error: message };
          failed.push({ id, error: message });
          lastErrors[id] = message;
          continue;
        }
        if (effective.executor === 'builtin-download') {
          const message = `Automatic downloads for ${effective.title} are not implemented yet; no network request was made.`;
          results[id] = { ok: false, code: 'DOWNLOAD_EXECUTOR_UNAVAILABLE', error: message };
          failed.push({ id, error: message });
          lastErrors[id] = message;
          operations[id] = { phase: 'error', error: message };
          emitUpdate({ type: 'error', ids: [id], asset: id, code: 'DOWNLOAD_EXECUTOR_UNAVAILABLE', message });
          continue;
        }
        if (!effective.executor || effective.executor !== 'fraglight-assets' || !SIDE_CAR_ASSETS.has(id)) {
          const message = `No update action is available for ${effective.title}.`;
          results[id] = { ok: false, error: message };
          failed.push({ id, error: message });
          lastErrors[id] = message;
          continue;
        }
        if (!assetsBridge || typeof assetsBridge.update !== 'function') {
          const message = `Recording engine sidecar is required to update ${effective.title}.`;
          results[id] = { ok: false, error: message };
          failed.push({ id, error: message });
          lastErrors[id] = message;
          operations[id] = { phase: 'error', error: message };
          continue;
        }
        operations[id] = { phase: 'checking', progress: 0, step: 'check' };
        lastErrors[id] = '';
        snapshot = buildSnapshot();
        emitState();
        try {
          const result = await assetsBridge.update({ asset: id, force });
          const failedItems = Array.isArray(result?.failed) ? result.failed.filter(item => isObject(item)) : [];
          const ownFailure = failedItems.find(item => item.asset === id || item.asset === 'all' || !item.asset);
          if (ownFailure) throw new Error(ownFailure.error || `${effective.title} update failed`);
          delete operations[id];
          lastErrors[id] = '';
          recordAfterUpdate(id, result);
          results[id] = { ok: true, result };
          updated.push(id);
          if (onUpdated) {
            try {
              await onUpdated({ id, result });
            } catch (error) {
              log('dependency post-update hook failed:', error?.message || error);
            }
          }
        } catch (error) {
          const message = redactLogMessage(error?.message || String(error));
          delete operations[id];
          lastErrors[id] = message;
          results[id] = { ok: false, error: message };
          failed.push({ id, error: message });
          emitUpdate({ type: 'error', ids: [id], asset: id, message });
        }
      }
      await assetIngestChain.catch(error => log('dependency event refresh failed:', error?.message || error));
      await refresh({ includeHello: false });
      const outcome = { updated, failed, results, state: snapshot };
      emitUpdate({ type: 'complete', updated, failed });
      return outcome;
    } finally {
      updating = false;
    }
  }

  return {
    manifest,
    platformKey: key,
    getState,
    refresh,
    check,
    update,
    getSummary,
    ingestAssetEvent,
    markReleaseSeen: version => store.markReleaseSeen(version === undefined ? manifest.release.version : version),
    setDeclined: (id, declined) => {
      const next = store.setDeclined(id, declined);
      if (snapshot) {
        snapshot = buildSnapshot();
        emitState();
      }
      return next;
    },
    isUpdating: () => updating
  };
}

module.exports = {
  UPDATE_EVENT,
  createRuntimeDependencyManager,
  redactLogMessage,
  progressPhase,
  compactSummary
};
