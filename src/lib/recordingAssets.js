// Asset management over the FragLight fork sidecar (Slice 5 binary ownership):
// the sidecar owns HLAE/FFmpeg checks and explicit pulls/updates, while DemoLab keeps the bundled
// pinned assets as an offline/repair baseline. These helpers spawn a short-lived sidecar client
// for `assets.status` (local-only), `assets.check` (explicit network check) and `assets.update`
// (explicit update with progress/log events), reusing resolveEnginePathInfo for lookup.
const fs = require('fs');
const path = require('path');
const { RecordingEngineClient, resolveEnginePathInfo } = require('./recordingEngine');

const SIDECAR_MISSING = 'SIDECAR_MISSING';
const ASSETS_UNSUPPORTED = 'ASSETS_UNSUPPORTED';
const ASSET_VALUES = ['hlae', 'ffmpeg', 'all'];

function codedError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function isAssetFallbackError(error) {
  return !!error && (error.code === SIDECAR_MISSING || error.code === ASSETS_UNSUPPORTED);
}

function normalizeAsset(value) {
  return ASSET_VALUES.includes(value) ? value : 'all';
}

function assetEventPayload(message) {
  if (!message || typeof message !== 'object' || typeof message.event !== 'string') return null;
  const params = message.params && typeof message.params === 'object' ? message.params : {};
  if (message.event === 'assets.progress') return { type: 'progress', ...params };
  if (message.event === 'assets.log') return { type: 'log', ...params };
  return null;
}

function openAssetClient(options = {}) {
  if (options.client) return { client: options.client, owned: false };
  const info = resolveEnginePathInfo({
    settings: options.settings,
    env: options.env,
    resourcesPath: options.resourcesPath,
    platform: options.platform,
    repoRoot: options.repoRoot
  });
  if (!info.path) {
    throw codedError(
      SIDECAR_MISSING,
      `Recording engine sidecar is required for asset management: ${info.error || 'fraglight-engine was not found.'}`
    );
  }
  const client = new RecordingEngineClient(info.path, {
    args: options.engineArgs || [],
    env: options.engineEnv,
    spawnImpl: options.spawnImpl,
    log: options.log,
    onAssetEvent: options.onAssetEvent
  });
  return { client, owned: true, path: info.path, source: info.source };
}

async function ensureAssetsFeature(client) {
  if (!client || typeof client.hello !== 'function') return;
  const hello = await client.hello();
  if (hello && Array.isArray(hello.features) && !hello.features.includes('assets')) {
    throw codedError(
      ASSETS_UNSUPPORTED,
      `The recording engine sidecar does not support asset management (features: ${hello.features.join(', ') || 'none'}). Update the FragLight sidecar.`
    );
  }
}

function unsupportedMethodError(method) {
  return codedError(
    ASSETS_UNSUPPORTED,
    `The recording engine sidecar does not support asset management (${method} is unavailable). Update the FragLight sidecar.`
  );
}

async function withAssetClient(options, fn, methodName = 'assets') {
  const opened = openAssetClient(options);
  try {
    await ensureAssetsFeature(opened.client);
    return await fn(opened.client, opened);
  } catch (error) {
    if (error && error.code === 'unknown_method') throw unsupportedMethodError(methodName);
    throw error;
  } finally {
    if (opened.owned) {
      try {
        await Promise.resolve(opened.client.shutdown()).catch(() => {});
      } catch {}
      try {
        opened.client.close();
      } catch {}
    }
  }
}

function runAssetStatus(params = {}, options = {}) {
  return withAssetClient(options, client => client.assetsStatus(params), 'assets.status');
}

function runAssetCheck(params = {}, options = {}) {
  const asset = normalizeAsset(params?.asset);
  const request = { ...params, asset };
  return withAssetClient(options, client => client.assetsCheck(request), 'assets.check');
}

function runAssetUpdate(params = {}, options = {}) {
  const asset = normalizeAsset(params?.asset);
  const request = { ...params, asset };
  return withAssetClient(options, client => client.assetsUpdate(request), 'assets.update');
}

// HLAE location: explicit settings override, then the sidecar-managed <userData>/hlae, then a
// bundled/extracted resources/hlae copy and the legacy tools/hlae dev folder, defaulting to the
// managed folder so a fresh install/update lands there.
function resolveHlaeDir({
  userData,
  settings = {},
  resourcesPath,
  repoRoot = path.join(__dirname, '..', '..'),
  isInstalled = defaultHlaeInstalled
} = {}) {
  const override = String(settings?.hlae?.path || '').trim();
  if (override) return path.resolve(override);
  const candidates = [];
  const add = dir => {
    if (!dir) return;
    const resolved = path.resolve(String(dir));
    if (!candidates.includes(resolved)) candidates.push(resolved);
  };
  if (userData) add(path.join(userData, 'hlae'));
  if (resourcesPath) add(path.join(resourcesPath, 'hlae'));
  add(path.join(repoRoot, 'tools', 'hlae'));
  for (const dir of candidates) {
    try {
      if (isInstalled(dir)) return dir;
    } catch {}
  }
  return candidates[0] || '';
}

function defaultHlaeInstalled(dir) {
  try {
    return (
      fs.statSync(path.join(dir, 'HLAE.exe')).isFile() &&
      fs.statSync(path.join(dir, 'x64', 'AfxHookSource2.dll')).isFile()
    );
  } catch {
    return false;
  }
}

module.exports = {
  SIDECAR_MISSING,
  ASSETS_UNSUPPORTED,
  ASSET_VALUES,
  codedError,
  isAssetFallbackError,
  normalizeAsset,
  assetEventPayload,
  openAssetClient,
  ensureAssetsFeature,
  withAssetClient,
  runAssetStatus,
  runAssetCheck,
  runAssetUpdate,
  resolveHlaeDir,
  defaultHlaeInstalled
};
