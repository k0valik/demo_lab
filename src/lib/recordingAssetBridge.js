// Main-process bridge for explicit recording-asset status/check/update:
//  - `assets.status` / `assets.check` / `assets.update` delegate to the FragLight sidecar asset
//    manager, passing the vetted target(s) resolved from `vendor/recording-assets/PIN.json`
//    (main-side only; renderer input remains whitelisted to `{ asset, force }`).
//  - `assets.check` is local-only (sidecar compares installed vs supplied target, no upstream
//    latest lookup); `assets.update` downloads only the supplied exact pinned target.
//  - `hlae:check` / `hlae:update` delegate to the same pinned sidecar path only (no legacy bundled
//    archive fallback/download).
const path = require('path');
const {
  runAssetStatus,
  runAssetCheck,
  runAssetUpdate,
  normalizeAsset,
  assetEventPayload
} = require('./recordingAssets');
const { loadManifest, targetsForAsset } = require('./recordingAssetPins');

// IPC/bridge input whitelist: renderer callers may only choose the asset and (for updates) force.
// Paths and vetted targets are resolved main-side in assetParams().
function normalizeAssetInput(input, { allowForce = false } = {}) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const out = {};
  if (source.asset !== undefined) out.asset = source.asset;
  if (allowForce && typeof source.force === 'boolean') out.force = source.force;
  return out;
}

function createAssetBridge({
  getSettings = () => ({}),
  getEnv = () => ({}),
  getUserData = () => '',
  getResourcesPath = () => process.resourcesPath,
  getPlatform = () => process.platform,
  repoRoot,
  getHlaeDir = () => '',
  getFfmpegFound = () => '',
  refreshFfmpeg = () => {},
  getRecordingActive = () => false,
  getCs2Running = () => false,
  claimUpdate = null,
  getManifest = () => loadManifest(),
  log = () => {},
  emit = () => {},
  assetOps = {}
} = {}) {
  const ops = {
    status: runAssetStatus,
    check: runAssetCheck,
    update: runAssetUpdate,
    ...assetOps
  };
  let cachedStatus = null;
  let cachedCheck = null;

  function engineOptions(extra = {}) {
    return {
      settings: getSettings(),
      env: getEnv(),
      resourcesPath: getResourcesPath(),
      platform: getPlatform(),
      repoRoot,
      log: message => log('assets:', message),
      onAssetEvent: extra.onAssetEvent
    };
  }

  // Main-resolved paths plus the manifest target(s) for the requested asset. `target` carries one
  // asset's target; `targets` carries { hlae, ffmpeg } for combined `all` requests.
  function assetParams(extra = {}, { withTargets = true } = {}) {
    const out = {};
    const assetsDir = getUserData();
    if (assetsDir) out.assetsDir = assetsDir;
    const hlaeDir = getHlaeDir();
    if (hlaeDir) out.hlaeDir = hlaeDir;
    const ffmpegPath = getFfmpegFound();
    if (ffmpegPath) out.ffmpegPath = ffmpegPath;
    const clean = normalizeAssetInput(extra, { allowForce: true });
    out.asset = normalizeAsset(clean.asset);
    if (clean.asset === undefined) delete out.asset;
    if (clean.force !== undefined) out.force = clean.force;
    if (withTargets) {
      Object.assign(out, targetsForAsset(normalizeAsset(clean.asset), getPlatform(), getManifest()));
    }
    return out;
  }

  function assertUpdateAllowed() {
    if (getRecordingActive()) throw new Error('Wait until the recording is finished.');
    if (getCs2Running()) throw new Error('Close CS2 before updating recording assets.');
  }

  function claimUpdateOwner() {
    if (typeof claimUpdate !== 'function') return () => {};
    const release = claimUpdate();
    return typeof release === 'function' ? release : () => {};
  }

  function forwardAssetEvent(message) {
    const payload = assetEventPayload(message);
    if (!payload) return;
    const label = payload.step || payload.message || '';
    log(`asset ${payload.type}:`, payload.asset || 'all', label);
    emit('assets:update', payload);
  }

  async function status() {
    const result = await ops.status(assetParams({}, { withTargets: false }), engineOptions());
    cachedStatus = result;
    return result;
  }

  async function check(input = {}) {
    const asset = normalizeAsset(input?.asset);
    const result = await ops.check(assetParams({ asset }), engineOptions());
    cachedCheck = { ...(cachedCheck || {}), ...result };
    return result;
  }

  async function refreshStatusCache() {
    try {
      return await status();
    } catch (error) {
      log('asset status refresh failed:', error.message);
      return null;
    }
  }

  async function update(input = {}) {
    const clean = normalizeAssetInput(input, { allowForce: true });
    const asset = normalizeAsset(clean.asset);
    assertUpdateAllowed();
    const release = claimUpdateOwner();
    try {
      const rawResult = await ops.update(
        assetParams({ ...clean, asset }),
        engineOptions({ onAssetEvent: message => forwardAssetEvent(message) })
      );
      if (Array.isArray(rawResult?.failed) && rawResult.failed.length) {
        for (const item of rawResult.failed) {
          log('asset update partial failure:', item?.asset || asset, item?.error || 'unknown error');
        }
      }
      refreshFfmpeg();
      const refreshed = await status().catch(error => {
        log('asset status refresh failed:', error.message);
        return null;
      });
      emit('assets:update', { type: 'result', asset, result: rawResult, status: refreshed });
      return rawResult;
    } catch (error) {
      emit('assets:update', { type: 'error', asset, message: error.message });
      throw error;
    } finally {
      release();
    }
  }

  // Legacy HLAE check delegates to the pinned sidecar assets.check only (local-only).
  async function hlaeCheck() {
    const result = await check({ asset: 'hlae' });
    const info = result?.hlae || {};
    const mapped = {
      installed: info.current ?? null,
      latest: info.latest ?? info.current ?? null,
      published: info.published ?? null,
      size: info.size ?? null,
      updateAvailable: !!info.updateAvailable,
      source: 'sidecar'
    };
    for (const key of ['url', 'sha256', 'verifiedBy', 'error']) {
      if (info[key] !== undefined) mapped[key] = info[key];
    }
    return mapped;
  }

  // Legacy HLAE update delegates to the pinned sidecar assets.update only (no bundled fallback).
  async function hlaeUpdate() {
    assertUpdateAllowed();
    const release = claimUpdateOwner();
    try {
      const result = await ops.update(
        assetParams({ asset: 'hlae' }),
        engineOptions({ onAssetEvent: message => forwardAssetEvent(message) })
      );
      const statusObj = result?.status && typeof result.status === 'object' ? result.status : result;
      const managed = result?.managed && typeof result.managed === 'object' ? result.managed : {};
      const version = managed.hlaeVersion || statusObj?.hlae?.version || result?.hlae?.version || result?.version || null;
      refreshFfmpeg();
      let refreshed = null;
      if (statusObj && statusObj.hlae && statusObj.ffmpeg) {
        cachedStatus = statusObj;
        refreshed = statusObj;
      } else {
        refreshed = await refreshStatusCache();
      }
      emit('assets:update', { type: 'result', asset: 'hlae', result, status: refreshed });
      log('HLAE updated to', version || 'unknown');
      return {
        version: version || 'unknown',
        source: 'sidecar',
        ...(Array.isArray(result?.updated) ? { updated: result.updated } : {}),
        ...(Array.isArray(result?.skipped) ? { skipped: result.skipped } : {})
      };
    } catch (error) {
      emit('assets:update', { type: 'error', asset: 'hlae', message: error.message });
      throw error;
    } finally {
      release();
    }
  }

  return {
    status,
    check,
    update,
    hlaeCheck,
    hlaeUpdate,
    refreshStatusCache,
    getCachedStatus: () => cachedStatus,
    getCachedCheck: () => cachedCheck
  };
}

module.exports = { createAssetBridge, normalizeAssetInput };
