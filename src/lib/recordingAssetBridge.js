// Main-process bridge for explicit recording-asset status/check/update (Slice 5):
//  - `assets.status` / `assets.check` / `assets.update` delegate to the FragLight sidecar asset
//    manager (explicit update model A) and forward `assets.progress`/`assets.log` events to the
//    renderer on the `assets:update` channel.
//  - legacy `hlae:check` / `hlae:update` keep working by delegating to the sidecar when it supports
//    asset management, and falling back to DemoLab's bundled pinned HLAE baseline for offline/repair.
const {
  runAssetStatus,
  runAssetCheck,
  runAssetUpdate,
  isAssetFallbackError,
  normalizeAsset,
  assetEventPayload
} = require('./recordingAssets');

function createAssetBridge({
  getSettings = () => ({}),
  getEnv = () => ({}),
  getUserData = () => '',
  getResourcesPath = () => process.resourcesPath,
  getPlatform = () => process.platform,
  repoRoot,
  hlae,
  getHlaeDir = () => '',
  getFfmpegFound = () => '',
  refreshFfmpeg = () => {},
  getRecordingActive = () => false,
  getCs2Running = () => false,
  claimUpdate = null,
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
  let hlaeLatest = null;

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

  function assetParams(extra = {}) {
    const out = {};
    const assetsDir = getUserData();
    if (assetsDir) out.assetsDir = assetsDir;
    const hlaeDir = getHlaeDir();
    if (hlaeDir) out.hlaeDir = hlaeDir;
    const ffmpegPath = getFfmpegFound();
    if (ffmpegPath) out.ffmpegPath = ffmpegPath;
    return { ...out, ...extra };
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

  async function status(params = {}) {
    const result = await ops.status(assetParams(params), engineOptions());
    cachedStatus = result;
    return result;
  }

  async function check(input = {}) {
    const asset = normalizeAsset(input?.asset);
    const { asset: _asset, ...rest } = input || {};
    const result = await ops.check(assetParams({ ...rest, asset }), engineOptions());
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
    const asset = normalizeAsset(input?.asset);
    assertUpdateAllowed();
    const release = claimUpdateOwner();
    const request = { ...input, asset };
    try {
      const result = await ops.update(
        assetParams(request),
        engineOptions({ onAssetEvent: message => forwardAssetEvent(message) })
      );
      refreshFfmpeg();
      const refreshed = await status().catch(error => {
        log('asset status refresh failed:', error.message);
        return null;
      });
      emit('assets:update', { type: 'result', asset, result, status: refreshed });
      return result;
    } catch (error) {
      emit('assets:update', { type: 'error', asset, message: error.message });
      throw error;
    } finally {
      release();
    }
  }

  async function hlaeCheckFallback(manual) {
    hlaeLatest = await hlae.latestRelease();
    const installed = hlae.hlaeVersion(getHlaeDir());
    const updateAvailable = !installed || hlae.cmpVersion(hlaeLatest.version, installed) > 0;
    const result = {
      installed,
      latest: hlaeLatest.version,
      published: hlaeLatest.published ?? null,
      size: hlaeLatest.size ?? null,
      updateAvailable,
      source: 'bundled'
    };
    if (!manual && updateAvailable) emit('hlae:update-available', result);
    return result;
  }

  // Legacy HLAE check: sidecar assets.check when available, else the bundled pinned release.
  async function hlaeCheck(manual = true) {
    try {
      const result = await check({ asset: 'hlae' });
      const info = result?.hlae || {};
      if (info.latest) hlaeLatest = { version: info.latest, url: info.url, sha256: info.sha256 };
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
    } catch (error) {
      if (!isAssetFallbackError(error)) throw error;
      log('HLAE check fallback to bundled pin:', error.message);
      return hlaeCheckFallback(manual);
    }
  }

  function extractVersion(result) {
    const status = result?.status && typeof result.status === 'object' ? result.status : result;
    const managed = result?.managed && typeof result.managed === 'object' ? result.managed : {};
    return {
      status,
      version: managed.hlaeVersion || status?.hlae?.version || result?.hlae?.version || result?.version || null
    };
  }

  async function hlaeUpdateFallback() {
    const latest = hlaeLatest || (await hlae.latestRelease());
    emit('assets:update', {
      type: 'progress',
      asset: 'hlae',
      step: `Installing bundled HLAE ${latest.version}…`,
      progress: 0
    });
    try {
      const version = await hlae.installRelease(latest, getHlaeDir(), getFfmpegFound() || 'ffmpeg');
      hlaeLatest = latest;
      refreshFfmpeg();
      const refreshed = await refreshStatusCache();
      emit('assets:update', { type: 'result', asset: 'hlae', result: { version, source: 'bundled' }, status: refreshed });
      log('HLAE updated to', version, '(bundled fallback)');
      return { version, source: 'bundled' };
    } catch (error) {
      emit('assets:update', { type: 'error', asset: 'hlae', message: error.message });
      throw error;
    }
  }

  // Legacy HLAE update: sidecar assets.update when available, else bundled pinned HLAE archive.
  async function hlaeUpdate() {
    assertUpdateAllowed();
    const release = claimUpdateOwner();
    try {
      try {
        const result = await ops.update(
          assetParams({ asset: 'hlae' }),
          engineOptions({ onAssetEvent: message => forwardAssetEvent(message) })
        );
        const { status: finalStatus, version: rawVersion } = extractVersion(result);
        refreshFfmpeg();
        let refreshed = null;
        if (finalStatus && finalStatus.hlae && finalStatus.ffmpeg) {
          cachedStatus = finalStatus;
          refreshed = finalStatus;
        } else {
          refreshed = await refreshStatusCache();
        }
        const version = rawVersion || refreshed?.hlae?.version || null;
        emit('assets:update', { type: 'result', asset: 'hlae', result, status: refreshed });
        log('HLAE updated to', version || 'unknown');
        return {
          version: version || 'unknown',
          source: 'sidecar',
          ...(Array.isArray(result?.updated) ? { updated: result.updated } : {}),
          ...(Array.isArray(result?.skipped) ? { skipped: result.skipped } : {})
        };
      } catch (error) {
        if (!isAssetFallbackError(error)) {
          emit('assets:update', { type: 'error', asset: 'hlae', message: error.message });
          throw error;
        }
        log('HLAE update fallback to bundled pin:', error.message);
        return hlaeUpdateFallback();
      }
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

module.exports = { createAssetBridge };
