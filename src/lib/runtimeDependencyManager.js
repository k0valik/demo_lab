// Main-process orchestrator for the unified runtime-dependency model. Local probes/records only;
// downloads happen exclusively through explicit update() actions and only via:
// - `fraglight-assets`: the existing verified FragLight sidecar asset path (HLAE/FFmpeg);
// - `builtin-download`: the generic verified downloader (`runtimeDependencyDownload.js`) with an
//   injected transport (never a default/global network call in this module).
// Onboarding and post-app-update manifest-diff state is derived locally; nothing is downloaded or
// marked seen automatically. Preferences are persisted through the dependency store.
const path = require('path');
const {
  isObject,
  platformKey,
  resolvePlatform,
  assertManifest,
  validateManifest,
  diffManifests,
  loadEmbeddedManifest
} = require('./runtimeDependencyManifest');
const { deriveAllStates } = require('./runtimeDependencyState');
const { createRuntimeDependencyProbe } = require('./runtimeDependencyProbe');
const { createRuntimeDependencyStore } = require('./runtimeDependencyStore');
const { createRuntimeDependencyDownloader } = require('./runtimeDependencyDownload');

const UPDATE_EVENT = 'dependencies:update';
const SIDE_CAR_ASSETS = new Set(['hlae', 'ffmpeg']);
const RELEASE_KIND_ORDER = { bundled: 0, download: 1, external: 2, prerequisite: 3, removed: 4 };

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
          warnings: Array.isArray(state.warnings) ? [...state.warnings] : [],
          action: state.action ? { ...state.action } : null
        }
      ])
    )
  };
}

// Compact item description shared by the onboarding checklist and the post-update prompt.
function downloadItemFromState(state, available, extra = {}) {
  const needAction =
    ['install', 'update'].includes(state.action?.type || '') ||
    ['missing', 'outdated', 'incompatible', 'error', 'blocked'].includes(state.state);
  const canAct = needAction && available;
  return {
    kind: 'download',
    id: state.id,
    title: state.title,
    optional: !!state.optional,
    required: !state.optional,
    state: state.state,
    needsAction: needAction,
    available,
    action: needAction ? state.action?.type || 'install' : null,
    version: state.version || '',
    installedVersion: state.installed?.version || '',
    size: state.pinned?.size || 0,
    license: state.license || '',
    licenseFiles: [...(state.licenseFiles || [])],
    source: state.source || '',
    url: state.pinned?.url || '',
    sha256: state.pinned?.sha256 || '',
    executor: state.executor || '',
    featureGates: [...(state.featureGates || [])],
    blocked: !!state.blocked,
    blockedReason: state.blockedReason || '',
    reason: state.reason || '',
    selectedDefault: canAct && !state.optional,
    ...extra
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
  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : null;
  const downloader =
    options.downloader ||
    createRuntimeDependencyDownloader({
      store,
      fetchImpl,
      ...(options.fs ? { fs: options.fs } : {}),
      clock: now,
      ...(options.downloadLimits ? { limits: options.downloadLimits } : {})
    });
  const hasBuiltinDownload =
    typeof downloader.downloadAndInstall === 'function' && downloader.hasTransport !== false;
  const hasSidecarAssets = !!(assetsBridge && typeof assetsBridge.update === 'function');
  try {
    store.cleanupTemp();
  } catch {}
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
      gegeschlagHello: options.gegeschlagHello,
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

  function executorAvailable(state) {
    if (!state) return false;
    if (state.executor === 'fraglight-assets') return hasSidecarAssets;
    if (state.executor === 'builtin-download') return hasBuiltinDownload;
    return false;
  }

  function seenManifestSnapshot() {
    try {
      const seen = store.seenManifest();
      if (!seen) return null;
      return validateManifest(seen).length === 0 ? seen : null;
    } catch {
      return null;
    }
  }

  function buildOnboarding(states, prefs) {
    const items = [];
    for (const state of states) {
      if (!state.supported || state.delivery !== 'download') continue;
      if (prefs.declined.includes(state.id)) continue;
      if (['ready', 'updating', 'declined', 'unsupported'].includes(state.state)) continue;
      if (!['install', 'update'].includes(state.action?.type || '')) continue;
      items.push(downloadItemFromState(state, executorAvailable(state)));
    }
    const pending = !prefs.onboarded && items.length > 0;
    const totalBytes = items.reduce((sum, item) => sum + (Number(item.size) || 0), 0);
    const selectedBytes = items.filter(item => item.selectedDefault).reduce((sum, item) => sum + (Number(item.size) || 0), 0);
    return {
      pending,
      onboarded: !!prefs.onboarded,
      requiredCount: items.filter(item => !item.optional).length,
      optionalCount: items.filter(item => item.optional).length,
      totalBytes,
      selectedBytes,
      items
    };
  }

  function buildReleaseUpdate(states, prefs, seen) {
    const currentRelease = manifest.release.version;
    const previousRelease = prefs.lastSeenRelease || '';
    const changed = !!previousRelease && previousRelease !== currentRelease;
    const dismissed = prefs.dismissedRelease === currentRelease;
    let diff = null;
    if (seen) {
      try {
        diff = diffManifests(seen, manifest, key);
      } catch {
        diff = null;
      }
    }
    const byId = Object.fromEntries(states.map(state => [state.id, state]));
    const prevById = new Map((seen?.dependencies || []).map(dep => [dep.id, dep]));
    const items = [];

    function bundledItem(id, nextEffective, fromVersion, extra = {}) {
      const state = byId[id];
      return {
        kind: 'bundled',
        id,
        title: nextEffective?.title || state?.title || prevById.get(id)?.title || id,
        optional: nextEffective ? !!nextEffective.optional : !!state?.optional,
        required: nextEffective ? !nextEffective.optional : !!state && !state.optional,
        version: nextEffective?.version || state?.version || '',
        fromVersion: fromVersion || '',
        toVersion: nextEffective?.version || state?.version || '',
        state: state?.state || 'unknown',
        includedInApp: true,
        needsAction: state?.state === 'incompatible',
        action: state?.state === 'incompatible' ? 'reinstall-app' : null,
        reason: state?.reason || '',
        selectedDefault: false,
        ...extra
      };
    }

    function guidanceItem(id, nextEffective, fromVersion, extra = {}) {
      const state = byId[id];
      const delivery = nextEffective?.delivery || state?.delivery || 'external';
      return {
        kind: delivery,
        id,
        title: nextEffective?.title || state?.title || id,
        optional: nextEffective ? !!nextEffective.optional : !!state?.optional,
        required: nextEffective ? !nextEffective.optional : false,
        version: nextEffective?.version || state?.version || '',
        fromVersion: fromVersion || '',
        toVersion: nextEffective?.version || state?.version || '',
        state: state?.state || 'unknown',
        needsAction: false,
        action: null,
        source: nextEffective?.source || state?.source || '',
        license: nextEffective?.license || state?.license || '',
        selectedDefault: false,
        ...extra
      };
    }

    if (diff) {
      for (const change of diff.changed) {
        let nextEffective = null;
        try {
          nextEffective = resolvePlatform(manifest, change.id, key);
        } catch {}
        if (!nextEffective || !nextEffective.supported) {
          if (nextEffective) items.push(guidanceItem(change.id, nextEffective, change.fromVersion, { unsupported: true }));
          continue;
        }
        if (nextEffective.delivery === 'bundled') {
          items.push(bundledItem(change.id, nextEffective, change.fromVersion));
        } else if (nextEffective.delivery === 'download') {
          const state = byId[change.id];
          if (state) {
            items.push(
              downloadItemFromState(state, executorAvailable(state), {
                fromVersion: change.fromVersion,
                toVersion: change.toVersion
              })
            );
          }
        } else {
          items.push(guidanceItem(change.id, nextEffective, change.fromVersion));
        }
      }
      for (const added of diff.added) {
        let nextEffective = null;
        try {
          nextEffective = resolvePlatform(manifest, added.id, key);
        } catch {}
        if (!nextEffective || !nextEffective.supported) continue;
        if (nextEffective.delivery === 'bundled') {
          items.push(bundledItem(added.id, nextEffective, '', { added: true }));
        } else if (nextEffective.delivery === 'download') {
          const state = byId[added.id];
          if (state) {
            items.push(downloadItemFromState(state, executorAvailable(state), { fromVersion: '', toVersion: added.version, added: true }));
          }
        } else {
          items.push(guidanceItem(added.id, nextEffective, '', { added: true }));
        }
      }
      for (const removed of diff.removed) {
        const prevDep = prevById.get(removed.id);
        items.push({
          kind: 'removed',
          id: removed.id,
          title: prevDep?.title || removed.id,
          optional: !!prevDep?.optional,
          required: false,
          version: removed.version || prevDep?.pin?.version || '',
          fromVersion: removed.version || prevDep?.pin?.version || '',
          toVersion: '',
          state: 'removed',
          needsAction: false,
          action: null,
          note: 'removed',
          selectedDefault: false
        });
      }
    } else {
      // No previous manifest snapshot: show bundled components as included and any downloadable
      // component that still needs an explicit action.
      for (const state of states) {
        if (!state.supported) continue;
        if (state.delivery === 'bundled') {
          items.push(bundledItem(state.id, state, ''));
        } else if (state.delivery === 'download' && !prefs.declined.includes(state.id)) {
          const needAction =
            ['install', 'update'].includes(state.action?.type || '') ||
            ['missing', 'outdated', 'incompatible', 'error', 'blocked'].includes(state.state);
          if (needAction) items.push(downloadItemFromState(state, executorAvailable(state), { fromVersion: '', toVersion: state.version || '' }));
        }
      }
    }
    items.sort((a, b) => {
      const orderDiff = (RELEASE_KIND_ORDER[a.kind] ?? 9) - (RELEASE_KIND_ORDER[b.kind] ?? 9);
      return orderDiff || a.id.localeCompare(b.id);
    });
    const actionable = items.filter(item => item.kind === 'download' && item.needsAction && item.available);
    return {
      changed,
      pending: changed && !dismissed,
      dismissed,
      previousRelease,
      currentRelease,
      diffAvailable: !!diff,
      counts: {
        bundled: items.filter(item => item.kind === 'bundled').length,
        download: items.filter(item => item.kind === 'download').length,
        actionable: actionable.length,
        removed: items.filter(item => item.kind === 'removed').length
      },
      items
    };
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
    const seen = seenManifestSnapshot();
    return {
      platformKey: key,
      release: { ...manifest.release },
      checkedAt: now(),
      states: derived.states,
      summary: derived.summary,
      releaseChanged: !!prefs.lastSeenRelease && prefs.lastSeenRelease !== manifest.release.version,
      preferences: prefs,
      onboarding: buildOnboarding(derived.states, prefs),
      releaseUpdate: buildReleaseUpdate(derived.states, prefs, seen),
      capabilities: { fraglightAssets: hasSidecarAssets, builtinDownload: hasBuiltinDownload },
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
      onboardingPending: !!snapshot.onboarding?.pending,
      releaseUpdatePending: !!snapshot.releaseUpdate?.pending,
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
    let installedPath = managed.path || (isObject(result?.record) ? result.record.path || '' : '');
    if (!installedPath) {
      if (id === 'hlae') {
        installedPath = managed.hlaePath || managed.hlaeDir || result?.hlae?.path || result?.hlae?.dir || '';
      } else if (id === 'ffmpeg') {
        installedPath = managed.ffmpegPath || result?.ffmpeg?.path || '';
      }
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
          operations[id] = { phase: 'downloading', progress: 0, step: 'download' };
          lastErrors[id] = '';
          snapshot = buildSnapshot();
          emitState();
          try {
            const result = await downloader.downloadAndInstall(effective, {
              manifestRelease: manifest.release.version,
              onProgress: progress => {
                const phase = progress?.phase || 'downloading';
                const value = Number(progress?.progress);
                const nextOp = {
                  phase,
                  ...(Number.isFinite(value) ? { progress: Math.max(0, Math.min(1, value)) } : {}),
                  ...(progress?.step ? { step: String(progress.step) } : {})
                };
                operations[id] = nextOp;
                emitUpdate({
                  type: 'progress',
                  ids: [id],
                  asset: id,
                  phase,
                  ...(Number.isFinite(value) ? { progress: Math.max(0, Math.min(1, value)) } : {}),
                  step: progress?.step ? String(progress.step) : ''
                });
              },
              onLog: message => {
                emitUpdate({ type: 'log', ids: [id], asset: id, message: redactLogMessage(message) });
              }
            });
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
            const code = error?.code || '';
            operations[id] = { phase: 'error', error: message };
            lastErrors[id] = message;
            results[id] = { ok: false, ...(code ? { code } : {}), error: message };
            failed.push({ id, error: message });
            emitUpdate({ type: 'error', ids: [id], asset: id, ...(code ? { code } : {}), message });
          }
          continue;
        }
        if (!effective.executor || effective.executor !== 'fraglight-assets' || !SIDE_CAR_ASSETS.has(id)) {
          const message = `No update action is available for ${effective.title}.`;
          results[id] = { ok: false, error: message };
          failed.push({ id, error: message });
          lastErrors[id] = message;
          continue;
        }
        if (!hasSidecarAssets) {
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

  function rebuildAndEmit() {
    if (!snapshot) return null;
    snapshot = buildSnapshot();
    emitState();
    return snapshot;
  }

  function markReleaseSeen(version, { manifest: seen = null } = {}) {
    const target = version === undefined ? manifest.release.version : String(version);
    const prefs = store.savePreferences({
      lastSeenRelease: target,
      ...(target === manifest.release.version ? { dismissedRelease: '' } : {})
    });
    if (target === manifest.release.version) store.saveSeenManifest(seen || manifest);
    rebuildAndEmit();
    return prefs;
  }

  function setDeclined(id, declined) {
    const next = store.setDeclined(id, declined);
    rebuildAndEmit();
    return next;
  }

  // Explicit preference mutations from the renderer: decline/enable optional downloads, complete or
  // skip onboarding, acknowledge a new app release manifest, or dismiss the prompt for this release.
  function setPreference(raw) {
    if (!isObject(raw)) throw new Error('Invalid dependency preference request.');
    let prefs = store.preferences();
    let changed = false;
    const hasId = raw.id !== undefined || raw.declined !== undefined;
    if (hasId) {
      if (typeof raw.id !== 'string' || !dependencyIds.has(raw.id)) throw new Error(`Unknown runtime dependency: ${raw.id}`);
      if (typeof raw.declined !== 'boolean') throw new Error('declined must be true or false.');
      const effective = resolvePlatform(manifest, raw.id, key);
      if (raw.declined && !effective.optional) throw new Error(`${effective.title} is required and cannot be skipped.`);
      prefs = store.setDeclined(raw.id, raw.declined);
      changed = true;
    }
    if (raw.dismissRelease !== undefined) {
      if (raw.dismissRelease !== true) throw new Error('dismissRelease must be true.');
      prefs = store.savePreferences({ dismissedRelease: manifest.release.version });
      changed = true;
    }
    if (raw.onboarded !== undefined) {
      if (raw.onboarded !== true) throw new Error('onboarded must be true.');
      prefs = store.savePreferences({
        onboarded: true,
        lastSeenRelease: manifest.release.version,
        dismissedRelease: ''
      });
      store.saveSeenManifest(manifest);
      changed = true;
    }
    if (raw.releaseSeen !== undefined) {
      if (raw.releaseSeen !== true) throw new Error('releaseSeen must be true.');
      prefs = store.savePreferences({ lastSeenRelease: manifest.release.version, dismissedRelease: '' });
      store.saveSeenManifest(manifest);
      changed = true;
    }
    if (!changed) throw new Error('No dependency preference change requested.');
    const next = rebuildAndEmit();
    return next || getState();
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
    markReleaseSeen,
    setDeclined,
    setPreference,
    isUpdating: () => updating,
    hasBuiltinDownload: () => hasBuiltinDownload
  };
}

module.exports = {
  UPDATE_EVENT,
  createRuntimeDependencyManager,
  redactLogMessage,
  progressPhase,
  compactSummary
};
