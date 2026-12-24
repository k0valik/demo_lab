// Asset management over the FragLight fork sidecar:
// the sidecar performs local checks and verified explicit updates against vetted targets supplied
// by DemoLab's `vendor/recording-assets/PIN.json` manifest. These helpers spawn a short-lived
// sidecar client for `assets.status` (local-only), `assets.check` (local-only comparison against
// the supplied target) and `assets.update` (explicit verified download/install), reusing
// resolveEnginePathInfo for lookup.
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

// HLAE location: sidecar-managed <userData>/hlae is the primary/effective folder; dev checkouts can
// fall back to tools/hlae or build/hlae only when one of those has a usable install. The installer
// no longer bundles resources/hlae. A developer override via env DEMOLAB_HLAE_DIR is explicit;
// saved legacy settings.hlae.path values are ignored (never silently shadow managed updates) and
// surfaced as a warning.
function resolveHlaeDir({
  userData,
  settings = {},
  env = {},
  resourcesPath,
  repoRoot = path.join(__dirname, '..', '..'),
  isInstalled = defaultHlaeInstalled
} = {}) {
  const devOverride = String(env?.DEMOLAB_HLAE_DIR || '').trim();
  if (devOverride) return path.resolve(devOverride);
  const candidates = [];
  const add = dir => {
    if (!dir) return;
    const resolved = path.resolve(String(dir));
    if (!candidates.includes(resolved)) candidates.push(resolved);
  };
  if (userData) add(path.join(userData, 'hlae'));
  add(path.join(repoRoot, 'tools', 'hlae'));
  add(path.join(repoRoot, 'build', 'hlae'));
  for (const dir of candidates) {
    try {
      if (isInstalled(dir)) return dir;
    } catch {}
  }
  return (userData ? path.resolve(path.join(userData, 'hlae')) : '') || candidates[0] || '';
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

function overrideWarning({ settings = {}, env = {}, userData } = {}) {
  const dev = String(env?.DEMOLAB_HLAE_DIR || '').trim();
  if (dev) return `Developer HLAE override in use: ${path.resolve(dev)}`;
  const legacy = String(settings?.hlae?.path || '').trim();
  if (legacy) {
    const managed = userData ? path.join(path.resolve(userData), 'hlae') : 'the managed app-data folder';
    return `Saved HLAE folder setting is ignored; using ${managed}.`;
  }
  return '';
}

module.exports = {
  SIDECAR_MISSING,
  ASSETS_UNSUPPORTED,
  ASSET_VALUES,
  codedError,
  normalizeAsset,
  assetEventPayload,
  openAssetClient,
  ensureAssetsFeature,
  withAssetClient,
  runAssetStatus,
  runAssetCheck,
  runAssetUpdate,
  resolveHlaeDir,
  defaultHlaeInstalled,
  overrideWarning
};
