const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { RecordingEngineClient } = require('../src/lib/recordingEngine');
const {
  SIDECAR_MISSING,
  ASSETS_UNSUPPORTED,
  normalizeAsset,
  assetEventPayload,
  runAssetStatus,
  runAssetCheck,
  runAssetUpdate,
  resolveHlaeDir,
  overrideWarning,
  codedError
} = require('../src/lib/recordingAssets');
const { createAssetBridge } = require('../src/lib/recordingAssetBridge');
const { targetForAsset, targetsForAsset } = require('../src/lib/recordingAssetPins');
const ffmpeg = require('../src/lib/ffmpeg');

const root = path.join(__dirname, '..');
const fixture = path.join(__dirname, 'fixtures', 'fake-recording-engine.js');
const tempDir = prefix => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'src', 'locales', 'en-hu.json'), 'utf8'));
const entries = {};
for (const [group, values] of Object.entries(catalog)) {
  if (group.startsWith('_') || !values || typeof values !== 'object' || Array.isArray(values)) continue;
  for (const [key, value] of Object.entries(values)) {
    if (key.startsWith('_') || !value || typeof value !== 'object' || typeof value.en !== 'string') continue;
    entries[`${group}.${key}`] = value;
  }
}
const interpolate = (text, vars) =>
  String(text).replace(/\{([A-Za-z0-9_]+)\}/g, (m, name) =>
    vars && vars[name] !== undefined && vars[name] !== null ? String(vars[name]) : m
  );

const hlaeTarget = targetForAsset('hlae', 'win32');
const ffmpegTargetWin = targetForAsset('ffmpeg', 'win32');
const allTargetsWin = targetsForAsset('all', 'win32').targets;

function spawnAssets(env = {}, scenario = 'assets', onAssetEvent) {
  const logs = [];
  const client = new RecordingEngineClient(process.execPath, {
    args: [fixture, scenario],
    env,
    log: message => logs.push(message),
    ...(onAssetEvent ? { onAssetEvent } : {})
  });
  return { client, logs };
}

function makeBridge(overrides = {}) {
  const calls = { status: [], check: [], update: [], refreshFfmpeg: 0 };
  const statusResult = overrides.statusResult || {
    assetsDir: '/userdata',
    hlae: { dir: '/userdata/hlae', path: '/userdata/hlae/HLAE.exe', installed: true, version: 'v2.193.2', source: 'managed', usable: true },
    ffmpeg: { path: '/userdata/ffmpeg/bin/ffmpeg.exe', installed: true, version: 'N-130505-g065ec55e1d', source: 'managed', usable: true },
    pov: { available: true, path: '/pov/AfxHookSource2.dll' }
  };
  const ops = overrides.assetOps || {
    async status(params) {
      calls.status.push(params);
      return statusResult;
    },
    async check(params) {
      calls.check.push(params);
      return {
        hlae: {
          current: 'v2.193.1',
          latest: hlaeTarget.version,
          updateAvailable: true,
          url: hlaeTarget.url,
          sha256: hlaeTarget.sha256,
          size: hlaeTarget.size,
          verifiedBy: 'vetted_target'
        }
      };
    },
    async update(params, options) {
      calls.update.push(params);
      options.onAssetEvent?.({
        event: 'assets.progress',
        params: { asset: params.asset === 'all' ? 'hlae' : params.asset, step: 'download', done: 1, total: 4, progress: 0.25 }
      });
      options.onAssetEvent?.({
        event: 'assets.log',
        params: { asset: params.asset === 'all' ? 'hlae' : params.asset, message: 'sha ok' }
      });
      return {
        ...statusResult,
        updated: params.asset === 'all' ? ['hlae', 'ffmpeg'] : [params.asset],
        skipped: [],
        managed: {
          hlaeDir: '/userdata/hlae',
          hlaePath: '/userdata/hlae/HLAE.exe',
          hlaeVersion: 'v2.193.2',
          ffmpegPath: '/userdata/ffmpeg/bin/ffmpeg.exe',
          ffmpegVersion: 'N-130505-g065ec55e1d'
        }
      };
    }
  };
  const emitted = [];
  const logs = [];
  const bridge = createAssetBridge({
    getSettings: () => ({ hlae: { path: '/custom/hlae' }, recordingEnginePath: '/engine' }),
    getEnv: () => ({ csgoDir: '/CS2/game/csgo' }),
    getUserData: () => '/userdata',
    getResourcesPath: () => '/resources',
    getPlatform: () => overrides.platform || 'win32',
    repoRoot: '/repo',
    getHlaeDir: () => overrides.hlaeDir || '/userdata/hlae',
    getFfmpegFound: () => overrides.ffmpegFound || '/userdata/ffmpeg/bin/ffmpeg.exe',
    refreshFfmpeg: () => calls.refreshFfmpeg++,
    getRecordingActive: () => !!overrides.allow?.recording,
    getCs2Running: () => !!overrides.allow?.cs2,
    getManifest: overrides.getManifest,
    log: (...parts) => logs.push(parts.join(' ')),
    emit: (channel, payload) => emitted.push({ channel, payload }),
    assetOps: ops,
    ...(overrides.bridge || {})
  });
  return { bridge, calls, emitted, logs, statusResult };
}

test('asset client methods speak assets.status/check/update and route progress/log separately', async () => {
  const temp = tempDir('demolab-assets-client-');
  const dump = path.join(temp, 'asset-request.json');
  const { client, logs } = spawnAssets({ FAKE_ENGINE_ASSET_DUMP: dump }, 'assets');
  try {
    const hello = await client.hello();
    assert.equal(hello.protocol, 1);
    assert(hello.features.includes('assets'));

    const recordEvents = [];
    const assetEvents = [];
    const assetClient = new RecordingEngineClient(process.execPath, {
      args: [fixture, 'assets'],
      env: { FAKE_ENGINE_ASSETS_FAIL: 'check' },
      log: () => {}
    });
    try {
      client.onEvent(message => recordEvents.push(message));
      client.onAssetEvent(message => assetEvents.push(message));

      const status = await client.assetsStatus({ assetsDir: '/userdata/demo' });
      assert.equal(status.assetsDir, '/userdata/demo');
      assert.equal(status.hlae.installed, true);
      assert.equal(status.hlae.version, 'v2.193.2');
      assert.equal(status.ffmpeg.version, 'N-130505-g065ec55e1d');
      assert.deepEqual(JSON.parse(fs.readFileSync(dump, 'utf8')), {
        method: 'assets.status',
        params: { assetsDir: '/userdata/demo' }
      });

      const check = await client.assetsCheck({ asset: 'hlae', target: hlaeTarget });
      assert.equal(check.hlae.latest, 'v2.193.2');
      assert.equal(check.hlae.updateAvailable, true);
      assert.deepEqual(JSON.parse(fs.readFileSync(dump, 'utf8')), {
        method: 'assets.check',
        params: { asset: 'hlae', target: hlaeTarget }
      });

      const updated = await client.assetsUpdate({
        asset: 'ffmpeg',
        assetsDir: '/userdata/demo',
        target: ffmpegTargetWin,
        force: true
      });
      assert.deepEqual(updated.updated, ['ffmpeg']);
      assert.deepEqual(updated.skipped, []);
      assert(updated.managed.ffmpegVersion);
      assert.deepEqual(JSON.parse(fs.readFileSync(dump, 'utf8')), {
        method: 'assets.update',
        params: { asset: 'ffmpeg', assetsDir: '/userdata/demo', target: ffmpegTargetWin, force: true }
      });
      assert(assetEvents.some(m => m.event === 'assets.progress' && m.params.progress === 0.5));
      assert(assetEvents.some(m => m.event === 'assets.log' && /updating asset\(s\): ffmpeg/.test(m.params.message)));
      assert.equal(recordEvents.length, 0, 'asset events are not delivered to record event listeners');
      assert(logs.some(line => /updating asset\(s\): ffmpeg/.test(line)), 'asset.log is forwarded to the client log');

      await assert.rejects(assetClient.assetsCheck({ asset: 'hlae', target: hlaeTarget }), error => {
        assert.equal(error.code, 'assets_failed');
        assert.match(error.message, /check failed/);
        return true;
      });
      await assert.rejects(client.assetsCheck({ asset: 'hlae' }), error => {
        assert.equal(error.code, 'invalid_request');
        return true;
      });
      await assetClient.shutdown().catch(() => {});
      await client.shutdown().catch(() => {});
    } finally {
      client.close();
      assetClient.close();
    }
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('asset helpers spawn the sidecar, forward events and report missing/unsupported sidecars clearly', async () => {
  const temp = tempDir('demolab-assets-helper-');
  try {
    const dump = path.join(temp, 'asset-dump.json');
    const base = {
      settings: { recordingEnginePath: process.execPath },
      env: {},
      engineArgs: [fixture, 'assets'],
      engineEnv: { FAKE_ENGINE_ASSET_DUMP: dump },
      resourcesPath: path.join(temp, 'none'),
      repoRoot: path.join(temp, 'repo'),
      platform: 'linux'
    };
    const status = await runAssetStatus({ assetsDir: path.join(temp, 'data') }, base);
    assert.equal(status.assetsDir, path.join(temp, 'data'));
    assert.equal(status.pov.available, true);

    const check = await runAssetCheck(
      { asset: 'hlae', assetsDir: path.join(temp, 'data'), target: hlaeTarget },
      base
    );
    assert.equal(check.hlae.updateAvailable, true);
    assert.equal(check.ffmpeg, undefined, 'single-asset check returns only the requested asset');
    assert.deepEqual(JSON.parse(fs.readFileSync(dump, 'utf8')), {
      method: 'assets.check',
      params: { asset: 'hlae', assetsDir: path.join(temp, 'data'), target: hlaeTarget }
    });

    const events = [];
    const updated = await runAssetUpdate(
      { asset: 'hlae', assetsDir: path.join(temp, 'data'), target: hlaeTarget, force: true },
      { ...base, onAssetEvent: message => events.push(message) }
    );
    assert.deepEqual(updated.updated, ['hlae']);
    assert(events.some(m => m.event === 'assets.progress'));
    assert(events.some(m => m.event === 'assets.log'));

    const missingOptions = {
      settings: {},
      env: {},
      resourcesPath: path.join(temp, 'missing-resources'),
      repoRoot: path.join(temp, 'empty-repo'),
      platform: 'linux'
    };
    await assert.rejects(runAssetStatus({}, missingOptions), error => {
      assert.equal(error.code, SIDECAR_MISSING);
      assert.match(error.message, /Recording engine sidecar is required for asset management/);
      return true;
    });

    const unsupported = spawnAssets({ FAKE_ENGINE_NO_ASSETS: '1' }, 'happy');
    try {
      await assert.rejects(runAssetStatus({}, { ...base, client: unsupported.client }), error => {
        assert.equal(error.code, ASSETS_UNSUPPORTED);
        assert.match(error.message, /does not support asset management/);
        return true;
      });
    } finally {
      unsupported.client.close();
    }
    assert.equal(normalizeAsset('bogus'), 'all');
    assert.equal(normalizeAsset('ffmpeg'), 'ffmpeg');
    assert.deepEqual(
      assetEventPayload({ event: 'assets.progress', params: { asset: 'hlae', step: 'x', progress: 0.5 } }),
      { type: 'progress', asset: 'hlae', step: 'x', progress: 0.5 }
    );
    assert.deepEqual(assetEventPayload({ event: 'assets.log', params: { asset: 'hlae', message: 'm' } }), {
      type: 'log',
      asset: 'hlae',
      message: 'm'
    });
    assert.equal(assetEventPayload({ event: 'record.progress', params: {} }), null);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('asset bridge delegates to the sidecar with manifest targets, emits events, refreshes paths and guards updates', async () => {
  const { bridge, calls, emitted, logs, statusResult } = makeBridge();
  const allow = { recording: false, cs2: false };
  // Rebuild with mutable allow flags via overrides
  const mutable = makeBridge({
    allow,
    bridge: {}
  });
  // Use the first bridge for exact params/events, and a allow-aware bridge for guards.
  const status = await bridge.status();
  assert.equal(status.assetsDir, '/userdata');
  assert.equal(bridge.getCachedStatus(), status);
  assert.deepEqual(calls.status[0], {
    assetsDir: '/userdata',
    hlaeDir: '/userdata/hlae',
    ffmpegPath: '/userdata/ffmpeg/bin/ffmpeg.exe'
  });
  assert.equal('target' in calls.status[0], false, 'local status does not need a target');

  // Renderer-supplied path/target overrides are ignored at the bridge boundary.
  await bridge.check({
    asset: 'hlae',
    assetsDir: '/evil',
    hlaeDir: '/evil-hlae',
    ffmpegPath: '/evil-ffmpeg',
    target: { url: 'https://evil' },
    targets: { hlae: { url: 'https://evil' } },
    force: true
  });
  assert.deepEqual(calls.check[0], {
    assetsDir: '/userdata',
    hlaeDir: '/userdata/hlae',
    ffmpegPath: '/userdata/ffmpeg/bin/ffmpeg.exe',
    asset: 'hlae',
    target: hlaeTarget
  });

  const hlaeCheck = await bridge.hlaeCheck();
  assert.deepEqual(hlaeCheck, {
    installed: 'v2.193.1',
    latest: 'v2.193.2',
    published: null,
    size: hlaeTarget.size,
    updateAvailable: true,
    url: hlaeTarget.url,
    sha256: hlaeTarget.sha256,
    verifiedBy: 'vetted_target',
    source: 'sidecar'
  });

  const updated = await bridge.update({
    asset: 'ffmpeg',
    force: true,
    assetsDir: '/evil',
    hlaeDir: '/evil-hlae',
    ffmpegPath: '/evil-ffmpeg',
    target: { url: 'https://evil' },
    extra: 'ignored'
  });
  assert.equal(updated.ffmpeg.version, statusResult.ffmpeg.version);
  assert.deepEqual(updated.updated, ['ffmpeg']);
  assert.deepEqual(calls.update[0], {
    assetsDir: '/userdata',
    hlaeDir: '/userdata/hlae',
    ffmpegPath: '/userdata/ffmpeg/bin/ffmpeg.exe',
    asset: 'ffmpeg',
    force: true,
    target: ffmpegTargetWin
  });
  assert.equal(calls.refreshFfmpeg, 1);
  assert.equal(calls.status.length, 2, 'status is refreshed after an update');
  assert(
    emitted.some(
      e => e.channel === 'assets:update' && e.payload.type === 'progress' && e.payload.asset === 'ffmpeg' && e.payload.progress === 0.25
    )
  );
  assert(emitted.some(e => e.channel === 'assets:update' && e.payload.type === 'log' && e.payload.message === 'sha ok'));
  assert(emitted.some(e => e.channel === 'assets:update' && e.payload.type === 'result' && e.payload.asset === 'ffmpeg'));
  assert(logs.some(line => /asset progress: ffmpeg download/.test(line)));

  const hlaeUpdated = await bridge.hlaeUpdate();
  assert.deepEqual(hlaeUpdated, {
    version: 'v2.193.2',
    source: 'sidecar',
    updated: ['hlae'],
    skipped: []
  });
  assert.equal(calls.update[1].asset, 'hlae');
  assert.deepEqual(calls.update[1].target, hlaeTarget);
  assert.equal(calls.refreshFfmpeg, 2);

  allow.recording = true;
  await assert.rejects(mutable.bridge.update({ asset: 'ffmpeg' }), /Wait until the recording is finished/);
  await assert.rejects(mutable.bridge.hlaeUpdate(), /Wait until the recording is finished/);
  allow.recording = false;
  allow.cs2 = true;
  await assert.rejects(mutable.bridge.update({ asset: 'ffmpeg' }), /Close CS2 before updating recording assets/);
  await assert.rejects(mutable.bridge.hlaeUpdate(), /Close CS2 before updating recording assets/);
});

test('combined all check/update sends targets for both managed assets', async () => {
  const { bridge, calls } = makeBridge();
  await bridge.check({ asset: 'all' });
  assert.deepEqual(calls.check[0], {
    assetsDir: '/userdata',
    hlaeDir: '/userdata/hlae',
    ffmpegPath: '/userdata/ffmpeg/bin/ffmpeg.exe',
    asset: 'all',
    targets: allTargetsWin
  });
  await bridge.update({ asset: 'all' });
  assert.deepEqual(calls.update[0], {
    assetsDir: '/userdata',
    hlaeDir: '/userdata/hlae',
    ffmpegPath: '/userdata/ffmpeg/bin/ffmpeg.exe',
    asset: 'all',
    targets: allTargetsWin
  });
});

test('asset bridge whitelists renderer input to asset/force and never accepts path or target fields', async () => {
  const calls = [];
  const bridge = createAssetBridge({
    getUserData: () => '/userdata',
    getResourcesPath: () => '/resources',
    getPlatform: () => 'win32',
    repoRoot: '/repo',
    getHlaeDir: () => '/userdata/hlae',
    getFfmpegFound: () => '/userdata/ffmpeg/bin/ffmpeg.exe',
    assetOps: {
      async status(params) {
        calls.push({ method: 'status', params });
        return { assetsDir: '/userdata', hlae: {}, ffmpeg: {}, pov: {} };
      },
      async check(params) {
        calls.push({ method: 'check', params });
        return { hlae: { updateAvailable: false } };
      },
      async update(params) {
        calls.push({ method: 'update', params });
        return { assetsDir: '/userdata', hlae: {}, ffmpeg: {}, updated: ['ffmpeg'], skipped: [] };
      }
    }
  });
  await bridge.status({ assetsDir: '/evil', hlaeDir: '/evil', ffmpegPath: '/evil' });
  await bridge.check({ asset: 'ffmpeg', assetsDir: '/evil', hlaeDir: '/evil', ffmpegPath: '/evil', target: { url: 'https://evil' }, targets: { ffmpeg: { url: 'https://evil' } }, force: true });
  await bridge.update({ asset: 'ffmpeg', force: true, assetsDir: '/evil', hlaeDir: '/evil', ffmpegPath: '/evil', target: { url: 'https://evil' } });
  assert.deepEqual(calls[0], { method: 'status', params: { assetsDir: '/userdata', hlaeDir: '/userdata/hlae', ffmpegPath: '/userdata/ffmpeg/bin/ffmpeg.exe' } });
  assert.deepEqual(calls[1], {
    method: 'check',
    params: {
      assetsDir: '/userdata',
      hlaeDir: '/userdata/hlae',
      ffmpegPath: '/userdata/ffmpeg/bin/ffmpeg.exe',
      asset: 'ffmpeg',
      target: ffmpegTargetWin
    }
  });
  assert.deepEqual(calls[2], {
    method: 'update',
    params: {
      assetsDir: '/userdata',
      hlaeDir: '/userdata/hlae',
      ffmpegPath: '/userdata/ffmpeg/bin/ffmpeg.exe',
      asset: 'ffmpeg',
      force: true,
      target: ffmpegTargetWin
    }
  });
  const main = fs.readFileSync(path.join(root, 'src/lib/appIpc.js'), 'utf8');
  assert.match(main, /handle\('assets:check', params => assetsBridge\.check\(normalizeAssetInput\(params\)\)\)/);
  assert.match(main, /handle\('assets:update', params => assetsBridge\.update\(normalizeAssetInput\(params, \{ allowForce: true \}\)\)\)/);
  assert.doesNotMatch(main, /assetsBridge\.(check|update)\(params \|\| \{\}\)/);
});

test('legacy HLAE channels delegate to the pinned sidecar only and never fall back to a bundled archive', async () => {
  const emitted = [];
  for (const failure of [
    codedError(SIDECAR_MISSING, 'Recording engine sidecar is required for asset management: missing'),
    codedError(ASSETS_UNSUPPORTED, 'The recording engine sidecar does not support asset management')
  ]) {
    emitted.length = 0;
    const made = makeBridge({
      assetOps: {
        status: async () => {
          throw failure;
        },
        check: async () => {
          throw failure;
        },
        update: async () => {
          throw failure;
        }
      }
    });
    await assert.rejects(made.bridge.hlaeCheck(), error => error === failure);
    await assert.rejects(made.bridge.hlaeUpdate(), error => {
      assert.equal(error, failure);
      return true;
    });
    assert(made.emitted.some(e => e.channel === 'assets:update' && e.payload.type === 'error' && e.payload.asset === 'hlae'));
  }
  const networkFailure = new Error('network down');
  const { bridge } = makeBridge({
    assetOps: {
      check: async () => {
        throw networkFailure;
      },
      update: async () => {
        throw networkFailure;
      }
    }
  });
  await assert.rejects(bridge.hlaeCheck(), /network down/);
  await assert.rejects(bridge.hlaeUpdate(), /network down/);
});

test('path resolution uses managed app-data folders primarily, dev overrides explicitly and never bundled resources', () => {
  const temp = tempDir('demolab-asset-paths-');
  try {
    const userData = path.join(temp, 'userdata');
    const resources = path.join(temp, 'resources');
    const repo = path.join(temp, 'repo');
    const makeHlae = dir => {
      fs.mkdirSync(path.join(dir, 'x64'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'HLAE.exe'), 'exe');
      fs.writeFileSync(path.join(dir, 'x64', 'AfxHookSource2.dll'), 'hook');
    };
    assert.equal(
      resolveHlaeDir({ userData, settings: { hlae: { path: '/custom' } }, env: {}, repoRoot: repo }),
      path.join(userData, 'hlae'),
      'saved settings.hlae.path is ignored; managed userData/hlae is primary'
    );
    assert.match(
      overrideWarning({ settings: { hlae: { path: '/custom' } }, env: {}, userData }),
      /Saved HLAE folder setting is ignored/
    );
    assert.equal(
      resolveHlaeDir({ userData, settings: {}, env: { DEMOLAB_HLAE_DIR: '/dev-override' }, repoRoot: repo }),
      path.resolve('/dev-override'),
      'explicit developer env override wins'
    );
    assert.match(
      overrideWarning({ settings: {}, env: { DEMOLAB_HLAE_DIR: '/dev-override' }, userData }),
      /Developer HLAE override in use/
    );
    makeHlae(path.join(resources, 'hlae'));
    assert.equal(
      resolveHlaeDir({ userData, settings: {}, env: {}, resourcesPath: resources, repoRoot: repo }),
      path.join(userData, 'hlae'),
      'packaged resources/hlae is not a fallback'
    );
    makeHlae(path.join(userData, 'hlae'));
    assert.equal(
      resolveHlaeDir({ userData, settings: {}, env: {}, resourcesPath: resources, repoRoot: repo }),
      path.join(userData, 'hlae')
    );
    fs.rmSync(path.join(userData, 'hlae'), { recursive: true, force: true });
    assert.equal(
      resolveHlaeDir({ userData, settings: {}, env: {}, resourcesPath: resources, repoRoot: repo }),
      path.join(userData, 'hlae'),
      'missing managed folder still resolves to the managed path for installation'
    );
    makeHlae(path.join(repo, 'tools', 'hlae'));
    assert.equal(
      resolveHlaeDir({ userData, settings: {}, env: {}, resourcesPath: resources, repoRoot: repo }),
      path.join(repo, 'tools', 'hlae'),
      'dev tools/hlae fallback works when managed is absent'
    );
    fs.rmSync(path.join(repo, 'tools', 'hlae'), { recursive: true, force: true });
    makeHlae(path.join(repo, 'build', 'hlae'));
    assert.equal(
      resolveHlaeDir({ userData, settings: {}, env: {}, resourcesPath: resources, repoRoot: repo }),
      path.join(repo, 'build', 'hlae'),
      'dev build/hlae fallback works'
    );

    const makeFfmpeg = (file, content = 'bin') => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
      fs.chmodSync(file, 0o755);
    };
    const managed = path.join(userData, 'ffmpeg', 'bin', 'ffmpeg');
    const managedLegacy = path.join(userData, 'ffmpeg', 'ffmpeg');
    const bundled = path.join(resources, 'ffmpeg', 'ffmpeg');
    const devBuild = path.join(repo, 'build', 'ffmpeg', 'ffmpeg');
    const custom = path.join(temp, 'custom-ffmpeg');
    makeFfmpeg(managed, 'managed');
    makeFfmpeg(bundled, 'bundled');
    makeFfmpeg(devBuild, 'dev');
    makeFfmpeg(custom, 'custom');
    const opts = { platform: 'linux', userData, resourcesPath: resources, repoRoot: repo, pathEnv: path.join(temp, 'empty') };
    assert.equal(ffmpeg.resolve(custom, opts), custom, 'explicit developer override wins');
    assert.equal(ffmpeg.resolve('', opts), managed, 'sidecar-managed <userData>/ffmpeg/bin/ffmpeg is preferred');
    fs.rmSync(managed);
    makeFfmpeg(managedLegacy, 'legacy');
    assert.equal(ffmpeg.resolve('', opts), managedLegacy, 'legacy flattened managed ffmpeg remains a fallback');
    fs.rmSync(managedLegacy);
    assert.equal(ffmpeg.resolve('', opts), devBuild, 'dev build/ffmpeg fallback is used without packaged resources');
    fs.rmSync(devBuild);
    const fallback = ffmpeg.resolve('', opts);
    assert.notEqual(fallback, bundled, 'packaged resources/ffmpeg is never used');
    assert(fallback === null || fallback === '/usr/bin/ffmpeg' || fallback === '/usr/local/bin/ffmpeg');
    assert.match(
      ffmpeg.overrideWarning({ settings: { ffmpegPath: '/old' }, env: {}, userData, platform: 'linux' }),
      /Saved FFmpeg path setting is ignored/
    );
    assert.match(
      ffmpeg.overrideWarning({ settings: {}, env: { DEMOLAB_FFMPEG_PATH: '/dev-ffmpeg' }, userData, platform: 'linux' }),
      /Developer FFmpeg override in use/
    );
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

function mountRecordingAssetsUi(overrides = {}) {
  const source = fs.readFileSync(path.join(root, 'src', 'renderer', 'recording-assets.js'), 'utf8');
  const listeners = { assets: null };
  const toasts = [];
  const calls = { status: 0, check: [], update: [], refreshEnv: 0, renderSettings: 0 };
  const state = {
    view: 'settings',
    env: {
      capabilities: { platform: 'win32', recording: true },
      assetPins: { hlae: { version: 'v2.193.2' }, ffmpeg: { version: 'N-130505-g065ec55e1d' } },
      hlae: { dir: 'C:\\Users\\Friend\\AppData\\Roaming\\cs2-demolab\\hlae', installed: true, version: '2.193.1' },
      ffmpeg: 'C:\\Users\\Friend\\AppData\\Roaming\\cs2-demolab\\ffmpeg\\bin\\ffmpeg.exe',
      assetOverrideWarning: ''
    },
    assets: null,
    assetCheck: null,
    assetBusy: {},
    assetProgress: null,
    assetLog: [],
    assetStatusError: '',
    assetCheckError: '',
    assetUpdateError: '',
    assetUpdateErrorAsset: '',
    assetStatusTried: false,
    assetCheckTried: false,
    ...(overrides.state || {})
  };
  const api = {
    onAssetsUpdate: fn => {
      listeners.assets = fn;
      return () => {};
    },
    async assetsStatus() {
      calls.status++;
      return {
        assetsDir: 'C:\\Users\\Friend\\AppData\\Roaming\\cs2-demolab',
        hlae: {
          dir: 'C:\\Users\\Friend\\AppData\\Roaming\\cs2-demolab\\hlae',
          path: 'C:\\Users\\Friend\\AppData\\Roaming\\cs2-demolab\\hlae\\HLAE.exe',
          installed: true,
          version: 'v2.193.2',
          source: 'managed',
          usable: true
        },
        ffmpeg: {
          path: 'C:\\Users\\Friend\\AppData\\Roaming\\cs2-demolab\\ffmpeg\\bin\\ffmpeg.exe',
          installed: true,
          version: 'N-130505-g065ec55e1d',
          source: 'managed',
          usable: true
        },
        pov: {
          available: true,
          path: 'C:\\Program Files\\CS2 DemoLab\\resources\\recording-engine\\pov\\AfxHookSource2.dll'
        }
      };
    },
    async assetsCheck(params) {
      calls.check.push(params);
      const result = {};
      const asset = params.asset || 'all';
      if (asset === 'all' || asset === 'hlae') {
        result.hlae = {
          current: 'v2.193.1',
          latest: 'v2.193.2',
          updateAvailable: true,
          url: hlaeTarget.url,
          sha256: hlaeTarget.sha256,
          size: hlaeTarget.size,
          verifiedBy: 'vetted_target'
        };
      }
      if (asset === 'all' || asset === 'ffmpeg') {
        result.ffmpeg = {
          current: 'N-1',
          latest: 'N-130505-g065ec55e1d',
          updateAvailable: true,
          url: ffmpegTargetWin.url,
          sha256: ffmpegTargetWin.sha256,
          size: ffmpegTargetWin.size,
          verifiedBy: 'vetted_target'
        };
      }
      return result;
    },
    async assetsUpdate(params) {
      calls.update.push(params);
      return {
        assetsDir: 'C:\\Users\\Friend\\AppData\\Roaming\\cs2-demolab',
        hlae: { path: 'C:\\Users\\Friend\\AppData\\Roaming\\cs2-demolab\\hlae\\HLAE.exe', installed: true, version: 'v2.193.2', source: 'managed', usable: true },
        ffmpeg: { path: 'C:\\Users\\Friend\\AppData\\Roaming\\cs2-demolab\\ffmpeg\\bin\\ffmpeg.exe', installed: true, version: 'N-130505-g065ec55e1d', source: 'managed', usable: true },
        updated: params.asset === 'all' ? ['hlae', 'ffmpeg'] : [params.asset],
        skipped: [],
        managed: { hlaeVersion: 'v2.193.2', ffmpegVersion: 'N-130505-g065ec55e1d' }
      };
    },
    ...(overrides.api || {})
  };
  const trKey = (key, vars) => {
    const entry = entries[key];
    assert.ok(entry, `locale key ${key} exists`);
    assert(entry.en.trim().length > 0, `${key} has English`);
    assert(entry.hu.trim().length > 0, `${key} has Hungarian`);
    return interpolate(entry.hu, vars);
  };
  const h = (tag, attrs = {}, ...children) => ({
    tag,
    attrs: attrs || {},
    children: children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false),
    onclick: attrs?.onclick
  });
  const context = {
    state,
    api,
    h,
    trKey,
    trText: interpolate,
    toast: (msg, kind) => toasts.push({ msg, kind }),
    save: async () => {},
    refreshEnv: async () => {
      calls.refreshEnv++;
    },
    renderSettings: () => {
      calls.renderSettings++;
    },
    console,
    Promise,
    setTimeout
  };
  vm.createContext(context);
  vm.runInContext(`${source}\nthis.__RecordingAssets = RecordingAssets;`, context);
  const text = node => {
    if (typeof node === 'string') return node;
    if (!node || typeof node !== 'object') return '';
    return (node.children || []).map(text).join(' ');
  };
  const all = node => (node && typeof node === 'object' ? [node, ...(node.children || []).flatMap(all)] : []);
  const button = (tree, label) => all(tree).find(n => n.tag === 'button' && text(n).includes(label));
  return { ui: context.__RecordingAssets, state, api, calls, toasts, listeners, text, all, button };
}

test('recording asset UI renders managed status, pinned targets, per-asset and combined install/update flows', async () => {
  const mounted = mountRecordingAssetsUi();
  const { ui, state, calls, toasts, listeners, text, button } = mounted;
  await ui.refreshStatus({ silent: true });
  assert.equal(calls.status, 1);
  assert.equal(state.assetStatusTried, true);
  ui.maybeLoadAssetStatus(); // already tried -> no duplicate status call
  assert.equal(calls.status, 1);

  let hlaeTree = ui.hlaeUpdateCtl();
  let hlaeText = text(hlaeTree);
  assert.match(hlaeText, /HLAE v2\.193\.2/);
  assert.match(hlaeText, /Sidecar-kezelt/);
  assert.match(hlaeText, /Rögzített célverzió: v2\.193\.2/);
  assert.match(hlaeText, /A frissítés állapota még nincs ellenőrizve/);
  assert.ok(button(hlaeTree, entries['recordingAssets.check_updates'].hu));

  await button(hlaeTree, entries['recordingAssets.check_updates'].hu).attrs.onclick();
  assert.equal(calls.check[0].asset, 'hlae');
  assert.equal(state.assetCheck.hlae.updateAvailable, true);
  hlaeTree = ui.hlaeUpdateCtl();
  hlaeText = text(hlaeTree);
  assert.match(hlaeText, /Frissítés elérhető: v2\.193\.1 → v2\.193\.2/);
  const updateBtn = button(hlaeTree, 'Frissítés: v2.193.2');
  assert.ok(updateBtn);

  const pending = updateBtn.attrs.onclick();
  listeners.assets({ type: 'progress', asset: 'hlae', step: 'download', done: 1, total: 4, progress: 0.5 });
  listeners.assets({ type: 'log', asset: 'hlae', message: 'sha ok' });
  let progressText = text(ui.progressNode('hlae'));
  assert.match(progressText, /Letöltés… \(50%\)/);
  assert.match(progressText, /Nyers sidecar napló: sha ok/);
  listeners.assets({ type: 'progress', asset: 'hlae', step: 'unknown_step', progress: 0.75 });
  progressText = text(ui.progressNode('hlae'));
  assert.match(progressText, /unknown_step \(75%\)/);
  listeners.assets({ type: 'log', asset: 'hlae', message: 'updating asset(s): hlae (assetsDir=C:\\data)' });
  assert.match(text(ui.progressNode('hlae')), /Eszközök frissítése: hlae \(kezelt mappa: C:\\data\)/);
  listeners.assets({ type: 'log', asset: 'hlae', message: 'update failed: checksum mismatch' });
  assert.match(text(ui.progressNode('hlae')), /Sidecar frissítés sikertelen: checksum mismatch/);
  assert.equal(ui.progressNode('ffmpeg'), null, 'progress is scoped to the updated asset');
  await pending;
  assert.equal(calls.update.length, 1);
  assert.equal(calls.update[0].asset, 'hlae');
  assert.equal(calls.refreshEnv, 1);
  assert.match(toasts.at(-1).msg, /HLAE frissítve: v2\.193\.2/);
  assert.equal(state.assetCheck.hlae.updateAvailable, false);
  assert.equal(state.assetProgress, null);

  assert.equal(text(ui.hlaeUpdateCtl()).includes(entries['recordingAssets.browse'].hu), false, 'no HLAE Browse control');
  assert.equal(text(ui.ffmpegAssetCtl()).includes(entries['recordingAssets.browse'].hu), false, 'no FFmpeg Browse control');

  await ui.check('all');
  assert.equal(calls.check.at(-1).asset, 'all');
  const combinedBtn = button(ui.componentsCtl(), entries['recordingAssets.install_update_components'].hu);
  assert.ok(combinedBtn, 'combined install/update action');
  await combinedBtn.attrs.onclick();
  assert.equal(calls.update.at(-1).asset, 'all');
  assert.equal(calls.update.at(-1).force, false);
  assert.match(toasts.at(-1).msg, /Felvételi komponensek frissítve/);
  assert.equal(state.assetCheck.ffmpeg.updateAvailable, false);
  assert.equal(ui.assetNeedsAction('hlae'), false);
  assert.equal(ui.assetNeedsAction('ffmpeg'), false);
  assert.match(text(ui.componentsCtl()), /A felvételi komponensek naprakészek/);

  const povTree = ui.povHookCtl();
  assert.match(text(povTree), /Elérhető/);
  state.assets = { ...state.assets, pov: { available: false, path: '' } };
  assert.match(text(ui.povHookCtl()), /Hiányzik/);
  state.assets = null;
  assert.match(text(ui.povHookCtl()), /Az állapot nem érhető el/);
});

test('recording asset UI shows pinned fallback status, override warnings, errors and partial failures', async () => {
  const mounted = mountRecordingAssetsUi({
    api: {
      async assetsStatus() {
        throw new Error('sidecar missing');
      },
      async assetsCheck() {
        return {
          hlae: {
            current: 'v2.193.1',
            latest: null,
            updateAvailable: false,
            url: null,
            error: "couldn't get the latest HLAE version: network down"
          }
        };
      },
      async assetsUpdate() {
        throw new Error('update failed');
      }
    },
    state: {
      assetCheck: { hlae: { current: '2.193.1', latest: '2.193.2', updateAvailable: true } },
      env: {
        capabilities: { platform: 'win32', recording: true },
        assetPins: { hlae: { version: 'v2.193.2' }, ffmpeg: { version: 'N-130505-g065ec55e1d' } },
        hlae: { dir: 'C:\\managed\\hlae', installed: true, version: '2.193.1' },
        ffmpeg: 'C:\\managed\\ffmpeg\\ffmpeg.exe',
        assetOverrideWarning: 'Saved HLAE folder setting is ignored; using C:\\managed\\hlae.'
      }
    }
  });
  const { ui, state, toasts, text, button } = mounted;
  await ui.refreshStatus({ silent: true });
  assert.equal(state.assetStatusTried, true);
  assert.equal(state.assetStatusError, 'sidecar missing');
  const hlaeTree = ui.hlaeUpdateCtl();
  const copy = text(hlaeTree);
  assert.match(copy, /Az eszközállapot nem érhető el: sidecar missing/);
  assert.match(copy, /a felvételi sidecar elérhető/);
  assert.match(copy, /HLAE 2\.193\.1/);
  assert.match(text(ui.componentsCtl()), /Saved HLAE folder setting is ignored/);

  await button(hlaeTree, entries['recordingAssets.check_updates'].hu).attrs.onclick();
  assert.equal(state.assetCheck.hlae.error, "couldn't get the latest HLAE version: network down");
  assert.match(text(ui.hlaeUpdateCtl()), /Frissítésellenőrzés sikertelen: couldn't get the latest HLAE version: network down/);

  state.assetCheck = { hlae: { current: 'v2.193.1', latest: 'v2.193.2', updateAvailable: true } };
  const updateBtn = button(ui.hlaeUpdateCtl(), 'Frissítés: v2.193.2');
  assert.ok(updateBtn);
  await updateBtn.attrs.onclick();
  assert.equal(state.assetUpdateError, 'update failed');
  assert.equal(toasts.at(-1).kind, 'error');
  assert.match(text(ui.hlaeUpdateCtl()), /Frissítés sikertelen: update failed/);

  assert.match(text(ui.ffmpegAssetCtl()), /C:\\managed\\ffmpeg\\ffmpeg\.exe/);
  assert.match(text(ui.povHookCtl()), /Az állapot nem érhető el/);

  state.assets = { pov: { available: true, path: '' } };
  state.assetBusy = { status: true };
  assert.match(text(ui.hlaeUpdateCtl()), /Frissítés…/);
  state.env = {};
  state.assets = null;
  assert.match(text(ui.hlaeUpdateCtl()), /Eszközállapot betöltése…/);
});

test('recording asset UI reports up-to-date and partial update failures', async () => {
  const mounted = mountRecordingAssetsUi({
    api: {
      async assetsStatus() {
        return { assetsDir: '/managed', hlae: {}, ffmpeg: {}, pov: { available: true, path: '/pov/AfxHookSource2.dll', warning: 'runtime checksum mismatch' } };
      },
      async assetsUpdate() {
        return {
          assetsDir: '/managed',
          hlae: { dir: '/managed/hlae', path: '/managed/hlae/HLAE.exe', installed: true, version: 'v2.193.2', source: 'managed', usable: true },
          ffmpeg: { path: '/managed/ffmpeg/bin/ffmpeg.exe', installed: true, version: 'N-1', source: 'managed', usable: true },
          updated: ['hlae'],
          skipped: [],
          failed: [{ asset: 'ffmpeg', error: 'checksum mismatch' }]
        };
      }
    },
    state: {
      assetCheck: { ffmpeg: { current: 'N-1', latest: 'N-2', updateAvailable: true } },
      assets: { pov: { available: true, path: '/pov/AfxHookSource2.dll', warning: 'runtime checksum mismatch' } }
    }
  });
  const { ui, state, toasts, text, button } = mounted;
  assert.match(text(ui.povHookCtl()), /Játék HUD hook figyelmeztetés: runtime checksum mismatch/);
  const updateBtn = button(ui.ffmpegAssetCtl(), 'Frissítés: N-2');
  assert.ok(updateBtn);
  await updateBtn.attrs.onclick();
  assert.equal(toasts.at(-1).kind, 'error');
  assert.match(toasts.at(-1).msg, /ffmpeg: checksum mismatch/);
  assert.equal(state.assetUpdateErrorAsset, 'ffmpeg');
  assert.match(state.assetUpdateError, /checksum mismatch/);
  assert.match(text(ui.ffmpegAssetCtl()), /Frissítés sikertelen: ffmpeg: checksum mismatch/);
});

test('asset bridge preserves and logs partial "all" asset update failures from the sidecar', async () => {
  const { bridge, logs, emitted } = makeBridge({
    assetOps: {
      async status() {
        return { assetsDir: '/userdata', hlae: {}, ffmpeg: {}, pov: {} };
      },
      async update() {
        return {
          assetsDir: '/userdata',
          hlae: { path: '/userdata/hlae/HLAE.exe', installed: true, version: 'v2.193.2', source: 'managed', usable: true },
          ffmpeg: { path: '/userdata/ffmpeg/bin/ffmpeg.exe', installed: false, version: null, source: 'unknown', usable: false },
          updated: ['hlae'],
          skipped: [],
          failed: [{ asset: 'ffmpeg', error: 'checksum mismatch' }]
        };
      }
    }
  });
  const result = await bridge.update({ asset: 'all' });
  assert.deepEqual(result.updated, ['hlae']);
  assert.deepEqual(result.failed, [{ asset: 'ffmpeg', error: 'checksum mismatch' }]);
  assert(logs.some(line => /asset update partial failure: ffmpeg checksum mismatch/.test(line)));
  assert(emitted.some(e => e.channel === 'assets:update' && e.payload.type === 'result' && Array.isArray(e.payload.result.failed)));
});

test('all recording-assets locale keys used by the UI exist with EN/HU text and matching placeholders', () => {
  const moduleSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'recording-assets.js'), 'utf8');
  const settingsUiSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'settings-ui.js'), 'utf8');
  const recordingUiSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'recording-ui.js'), 'utf8');
  const keys = new Set();
  for (const source of [moduleSource, settingsUiSource, recordingUiSource]) {
    for (const match of source.matchAll(/['"](recordingAssets\.[A-Za-z0-9_]+)['"]/g)) keys.add(match[1]);
  }
  assert(keys.size >= 30);
  const placeholders = text =>
    [...String(text).matchAll(/\{([A-Za-z0-9_]+)\}/g)]
      .map(m => m[1])
      .sort()
      .join(',');
  for (const key of keys) {
    const entry = entries[key];
    assert.ok(entry, `locale key ${key} exists`);
    assert(entry.en.trim().length > 0, `${key} has English`);
    assert(entry.hu.trim().length > 0, `${key} has Hungarian`);
    assert.equal(placeholders(entry.en), placeholders(entry.hu), `${key} keeps placeholders`);
  }
  assert.ok(entries['recordingAssets.close_cs2_before_updating_recording_assets']);
  assert.ok(entries['recordingAssets.sidecar_missing_template']);
  assert.ok(entries['recordingAssets.sidecar_unsupported_features_template']);
  assert.ok(entries['recordingAssets.install_update_components']);
  for (const step of ['check', 'download', 'verify', 'extract', 'verify_executable', 'install', 'complete', 'error']) {
    const key = `recordingAssets.step_${step}`;
    assert.ok(entries[key], `sidecar asset step key ${key} exists`);
    assert.match(entries[key].hu, /[a-záéíóöőúüű]/i, `${key} has Hungarian copy`);
  }
  const assetsUi = fs.readFileSync(path.join(root, 'src', 'renderer', 'recording-assets.js'), 'utf8');
  assert.doesNotMatch(assetsUi, /onHlaeUpdate|handleHlaeUpdate/);
  const preload = fs.readFileSync(path.join(root, 'src', 'preload.js'), 'utf8');
  assert.doesNotMatch(preload, /onHlaeUpdate|hlae:update-available/);
});
