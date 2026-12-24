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
  isAssetFallbackError,
  normalizeAsset,
  assetEventPayload,
  runAssetStatus,
  runAssetCheck,
  runAssetUpdate,
  resolveHlaeDir,
  codedError
} = require('../src/lib/recordingAssets');
const { createAssetBridge } = require('../src/lib/recordingAssetBridge');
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

test('asset client methods speak assets.status/check/update and route progress/log separately', async () => {
  const temp = tempDir('demolab-assets-client-');
  const dump = path.join(temp, 'asset-request.json');
  const constructorEvents = [];
  const { client, logs } = spawnAssets({ FAKE_ENGINE_ASSET_DUMP: dump }, 'assets', message =>
    constructorEvents.push(message)
  );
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
      assert.deepEqual(status.hlae, {
        dir: path.join('/userdata/demo', 'hlae'),
        path: path.join('/userdata/demo', 'hlae', 'HLAE.exe'),
        installed: true,
        version: 'v2.193.2',
        source: 'managed',
        usable: true
      });
      assert.equal(status.ffmpeg.installed, true);
      assert.equal(status.ffmpeg.version, 'N-130505-g065ec55e1d');
      assert.equal(status.ffmpeg.path, path.join('/userdata/demo', 'ffmpeg', 'bin', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'));
      assert.deepEqual(JSON.parse(fs.readFileSync(dump, 'utf8')), {
        method: 'assets.status',
        params: { assetsDir: '/userdata/demo' }
      });

      const check = await client.assetsCheck({ asset: 'hlae' });
      assert.equal(check.hlae.latest, 'v2.193.2');
      assert.equal(check.hlae.updateAvailable, true);
      assert.deepEqual(JSON.parse(fs.readFileSync(dump, 'utf8')), {
        method: 'assets.check',
        params: { asset: 'hlae' }
      });

      const updated = await client.assetsUpdate({
        asset: 'ffmpeg',
        assetsDir: '/userdata/demo',
        force: true
      });
      assert.deepEqual(updated.updated, ['ffmpeg']);
      assert.deepEqual(updated.skipped, []);
      assert(updated.managed.ffmpegVersion);
      assert.deepEqual(JSON.parse(fs.readFileSync(dump, 'utf8')), {
        method: 'assets.update',
        params: { asset: 'ffmpeg', assetsDir: '/userdata/demo', force: true }
      });
      assert(assetEvents.some(m => m.event === 'assets.progress' && m.params.asset === 'ffmpeg'));
      assert(assetEvents.some(m => m.event === 'assets.progress' && m.params.progress === 0.5));
      assert(
        assetEvents.some(
          m => m.event === 'assets.log' && /updating asset\(s\): ffmpeg/.test(m.params.message)
        )
      );
      assert(constructorEvents.some(m => m.event === 'assets.progress'), 'constructor onAssetEvent callback receives events');
      assert(constructorEvents.some(m => m.event === 'assets.log'), 'constructor onAssetEvent callback receives logs');
      assert.equal(recordEvents.length, 0, 'asset events are not delivered to record event listeners');
      assert(logs.some(line => /updating asset\(s\): ffmpeg/.test(line)), 'asset.log is forwarded to the client log');

      await assert.rejects(assetClient.assetsCheck({ asset: 'hlae' }), error => {
        assert.equal(error.code, 'assets_failed');
        assert.match(error.message, /check failed/);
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

    const check = await runAssetCheck({ asset: 'hlae', assetsDir: path.join(temp, 'data') }, base);
    assert.equal(check.hlae.updateAvailable, true);
    assert.equal(check.ffmpeg, undefined, 'single-asset check returns only the requested asset');
    assert.deepEqual(JSON.parse(fs.readFileSync(dump, 'utf8')), {
      method: 'assets.check',
      params: { asset: 'hlae', assetsDir: path.join(temp, 'data') }
    });

    const events = [];
    const updated = await runAssetUpdate(
      { asset: 'hlae', assetsDir: path.join(temp, 'data'), force: true },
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
    assert(isAssetFallbackError({ code: SIDECAR_MISSING }));
    assert(isAssetFallbackError({ code: ASSETS_UNSUPPORTED }));
    assert.equal(isAssetFallbackError(new Error('network down')), false);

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

test('asset bridge delegates to the sidecar, emits events, refreshes paths and guards updates', async () => {
  const logs = [];
  const emitted = [];
  const calls = { status: [], check: [], update: [], refreshFfmpeg: 0 };
  let statusResult = {
    assetsDir: '/userdata',
    hlae: { installed: true, usable: true, version: '2.193.2', source: 'managed', dir: '/userdata/hlae' },
    ffmpeg: { installed: true, usable: true, version: 'N-1', source: 'managed', path: '/userdata/ffmpeg/ffmpeg.exe' },
    pov: { available: true, path: '/pov/AfxHookSource2.dll' }
  };
  let allow = { recording: false, cs2: false };
  const assetOps = {
    async status(params, options) {
      calls.status.push({ params, options });
      return statusResult;
    },
    async check(params, options) {
      calls.check.push({ params, options });
      return {
        hlae: {
          current: 'v2.193.1',
          latest: 'v2.193.2',
          updateAvailable: true,
          url: 'https://example/hlae.zip',
          sha256: 'a'.repeat(64),
          size: 9137061,
          verifiedBy: 'github_digest'
        }
      };
    },
    async update(params, options) {
      calls.update.push({ params, options });
      options.onAssetEvent({
        event: 'assets.progress',
        params: { asset: params.asset, step: 'Downloading HLAE…', done: 1, total: 4, progress: 0.25 }
      });
      options.onAssetEvent({ event: 'assets.log', params: { asset: params.asset, message: 'sha ok' } });
      return {
        ...statusResult,
        updated: params.asset === 'all' ? ['hlae', 'ffmpeg'] : [params.asset],
        skipped: [],
        managed: {
          hlaeDir: '/userdata/hlae',
          hlaePath: '/userdata/hlae/HLAE.exe',
          hlaeVersion: 'v2.193.2',
          ffmpegPath: '/userdata/ffmpeg/bin/ffmpeg.exe',
          ffmpegVersion: 'N-2'
        }
      };
    }
  };
  const hlae = {
    latestRelease: async () => {
      throw new Error('fallback should not run');
    },
    hlaeVersion: () => null,
    cmpVersion: () => 0,
    installRelease: async () => {
      throw new Error('fallback should not run');
    }
  };
  const bridge = createAssetBridge({
    getSettings: () => ({ hlae: { path: '/custom/hlae' }, recordingEnginePath: '/engine' }),
    getEnv: () => ({ csgoDir: '/CS2/game/csgo' }),
    getUserData: () => '/userdata',
    getResourcesPath: () => '/resources',
    getPlatform: () => 'win32',
    repoRoot: '/repo',
    hlae,
    getHlaeDir: () => '/custom/hlae',
    getFfmpegFound: () => '/userdata/ffmpeg/ffmpeg.exe',
    refreshFfmpeg: () => calls.refreshFfmpeg++,
    getRecordingActive: () => allow.recording,
    getCs2Running: () => allow.cs2,
    log: (...parts) => logs.push(parts.join(' ')),
    emit: (channel, payload) => emitted.push({ channel, payload }),
    assetOps
  });

  const status = await bridge.status();
  assert.equal(status.assetsDir, '/userdata');
  assert.equal(bridge.getCachedStatus(), status);
  assert.deepEqual(calls.status[0].params, {
    assetsDir: '/userdata',
    hlaeDir: '/custom/hlae',
    ffmpegPath: '/userdata/ffmpeg/ffmpeg.exe'
  });
  assert.equal(calls.status[0].options.resourcesPath, '/resources');
  assert.equal(calls.status[0].options.settings.recordingEnginePath, '/engine');

  // Renderer-supplied path overrides are ignored at the bridge boundary.
  await bridge.check({
    asset: 'hlae',
    assetsDir: '/evil',
    hlaeDir: '/evil-hlae',
    ffmpegPath: '/evil-ffmpeg',
    force: true
  });
  assert.deepEqual(calls.check[0].params, {
    assetsDir: '/userdata',
    hlaeDir: '/custom/hlae',
    ffmpegPath: '/userdata/ffmpeg/ffmpeg.exe',
    asset: 'hlae'
  });
  assert.equal('force' in calls.check[0].params, false);
  calls.check.length = 0;

  const hlaeCheck = await bridge.hlaeCheck();
  assert.deepEqual(hlaeCheck, {
    installed: 'v2.193.1',
    latest: 'v2.193.2',
    published: null,
    size: 9137061,
    updateAvailable: true,
    url: 'https://example/hlae.zip',
    sha256: 'a'.repeat(64),
    verifiedBy: 'github_digest',
    source: 'sidecar'
  });
  assert.deepEqual(calls.check[0].params, {
    assetsDir: '/userdata',
    hlaeDir: '/custom/hlae',
    ffmpegPath: '/userdata/ffmpeg/ffmpeg.exe',
    asset: 'hlae'
  });

  statusResult = {
    ...statusResult,
    ffmpeg: { ...statusResult.ffmpeg, version: 'N-2' },
    hlae: { ...statusResult.hlae, version: '2.193.2' }
  };
  const updated = await bridge.update({
    asset: 'ffmpeg',
    force: true,
    assetsDir: '/evil',
    hlaeDir: '/evil-hlae',
    ffmpegPath: '/evil-ffmpeg',
    extra: 'ignored'
  });
  assert.equal(updated.ffmpeg.version, 'N-2');
  assert.deepEqual(updated.updated, ['ffmpeg']);
  assert.deepEqual(updated.skipped, []);
  assert.deepEqual(calls.update[0].params, {
    assetsDir: '/userdata',
    hlaeDir: '/custom/hlae',
    ffmpegPath: '/userdata/ffmpeg/ffmpeg.exe',
    asset: 'ffmpeg',
    force: true
  });
  assert.equal(calls.refreshFfmpeg, 1);
  assert.equal(calls.status.length, 2, 'status is refreshed after an update');
  assert(
    emitted.some(
      e =>
        e.channel === 'assets:update' &&
        e.payload.type === 'progress' &&
        e.payload.asset === 'ffmpeg' &&
        e.payload.progress === 0.25
    )
  );
  assert(emitted.some(e => e.channel === 'assets:update' && e.payload.type === 'log' && e.payload.message === 'sha ok'));
  assert(emitted.some(e => e.channel === 'assets:update' && e.payload.type === 'result' && e.payload.asset === 'ffmpeg'));
  assert(logs.some(line => /asset progress: ffmpeg Downloading HLAE/.test(line)));

  const hlaeUpdated = await bridge.hlaeUpdate();
  assert.deepEqual(hlaeUpdated, {
    version: 'v2.193.2',
    source: 'sidecar',
    updated: ['hlae'],
    skipped: []
  });
  assert.equal(calls.refreshFfmpeg, 2);

  allow.recording = true;
  await assert.rejects(bridge.update({ asset: 'ffmpeg' }), /Wait until the recording is finished/);
  await assert.rejects(bridge.hlaeUpdate(), /Wait until the recording is finished/);
  allow.recording = false;
  allow.cs2 = true;
  await assert.rejects(bridge.update({ asset: 'ffmpeg' }), /Close CS2 before updating recording assets/);
  await assert.rejects(bridge.hlaeUpdate(), /Close CS2 before updating recording assets/);
});

test('asset bridge whitelists renderer input to asset/force and never accepts path fields', () => {
  const calls = { status: [], check: [], update: [] };
  const bridge = createAssetBridge({
    getUserData: () => '/userdata',
    getResourcesPath: () => '/resources',
    getPlatform: () => 'linux',
    repoRoot: '/repo',
    getHlaeDir: () => '/userdata/hlae',
    getFfmpegFound: () => '/resources/ffmpeg/ffmpeg',
    assetOps: {
      async status(params) {
        calls.status.push(params);
        return { assetsDir: '/userdata', hlae: {}, ffmpeg: {}, pov: {} };
      },
      async check(params) {
        calls.check.push(params);
        return { hlae: { updateAvailable: false } };
      },
      async update(params) {
        calls.update.push(params);
        return { assetsDir: '/userdata', hlae: {}, ffmpeg: {}, updated: ['ffmpeg'], skipped: [] };
      }
    }
  });
  return (async () => {
    await bridge.status({ assetsDir: '/evil', hlaeDir: '/evil', ffmpegPath: '/evil' });
    await bridge.check({ asset: 'ffmpeg', assetsDir: '/evil', hlaeDir: '/evil', ffmpegPath: '/evil', force: true });
    await bridge.update({ asset: 'ffmpeg', force: true, assetsDir: '/evil', hlaeDir: '/evil', ffmpegPath: '/evil' });
    assert.deepEqual(calls.status[0], { assetsDir: '/userdata', hlaeDir: '/userdata/hlae', ffmpegPath: '/resources/ffmpeg/ffmpeg' });
    assert.deepEqual(calls.check[0], {
      assetsDir: '/userdata',
      hlaeDir: '/userdata/hlae',
      ffmpegPath: '/resources/ffmpeg/ffmpeg',
      asset: 'ffmpeg'
    });
    assert.deepEqual(calls.update[0], {
      assetsDir: '/userdata',
      hlaeDir: '/userdata/hlae',
      ffmpegPath: '/resources/ffmpeg/ffmpeg',
      asset: 'ffmpeg',
      force: true
    });
    const main = fs.readFileSync(path.join(root, 'src/main.js'), 'utf8');
    assert.match(main, /handle\('assets:check', params => assetsBridge\.check\(normalizeAssetInput\(params\)\)\)/);
    assert.match(main, /handle\('assets:update', params => assetsBridge\.update\(normalizeAssetInput\(params, \{ allowForce: true \}\)\)\)/);
    assert.doesNotMatch(main, /assetsBridge\.(check|update)\(params \|\| \{\}\)/);
  })();
});

test('bundled FFmpeg layout is classified as bundled and reports pinned version metadata', async () => {
  const temp = tempDir('demolab-bundled-ffmpeg-');
  try {
    const resources = path.join(temp, 'resources');
    const ffmpegDir = path.join(resources, 'ffmpeg');
    fs.mkdirSync(ffmpegDir, { recursive: true });
    const exe = path.join(ffmpegDir, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
    fs.writeFileSync(exe, 'fake bundled ffmpeg');
    const { writeVersionMetadata, VERSION_FILE, PIN } = require('../scripts/ffmpeg-vendor');
    writeVersionMetadata(ffmpegDir);
    assert.equal(fs.readFileSync(path.join(ffmpegDir, VERSION_FILE), 'utf8'), PIN.commit);

    const bridge = createAssetBridge({
      getUserData: () => path.join(temp, 'userdata'),
      getResourcesPath: () => resources,
      getPlatform: () => process.platform,
      repoRoot: path.join(temp, 'repo'),
      getHlaeDir: () => path.join(resources, 'hlae'),
      getFfmpegFound: () => exe,
      assetOps: {
        async status(params) {
          const version = fs.readFileSync(path.join(path.dirname(params.ffmpegPath), VERSION_FILE), 'utf8').trim();
          return {
            assetsDir: params.assetsDir,
            hlae: { dir: params.hlaeDir, path: path.join(params.hlaeDir, 'HLAE.exe'), installed: false, version: null, source: 'custom', usable: false },
            ffmpeg: { path: params.ffmpegPath, installed: true, version, source: 'custom', usable: true },
            pov: { available: false, path: null }
          };
        },
        async check(params) {
          const version = fs.readFileSync(path.join(path.dirname(params.ffmpegPath), VERSION_FILE), 'utf8').trim();
          return { ffmpeg: { current: version, latest: PIN.commit, updateAvailable: version !== PIN.commit } };
        }
      }
    });
    const status = await bridge.status();
    assert.equal(status.ffmpeg.version, PIN.commit);
    assert.equal(status.ffmpeg.source, 'bundled', 'resolved bundled resources path is not shown as custom');
    const check = await bridge.check({ asset: 'ffmpeg' });
    assert.equal(check.ffmpeg.updateAvailable, false, 'bundled version metadata matches the pinned manifest');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('legacy HLAE channels fall back to the bundled pinned baseline when the sidecar is missing/unsupported', async () => {
  const emitted = [];
  const calls = [];
  const hlae = {
    latestRelease: async () => ({
      version: '2.193.2',
      published: '2026-11-24T03:15:52Z',
      size: 9137061,
      url: 'https://example/hlae.zip',
      sha256: 'aaa'
    }),
    hlaeVersion: () => '2.193.1',
    cmpVersion: (a, b) => (a === b ? 0 : a > b ? 1 : -1),
    installRelease: async (release, dir, ffmpegPath) => {
      calls.push({ release, dir, ffmpegPath });
      return release.version;
    }
  };
  const makeBridge = failure =>
    createAssetBridge({
      getSettings: () => ({ hlae: { path: '' } }),
      getEnv: () => ({}),
      getUserData: () => '/userdata',
      getResourcesPath: () => '/resources',
      getPlatform: () => 'win32',
      repoRoot: '/repo',
      hlae,
      getHlaeDir: () => '/userdata/hlae',
      getFfmpegFound: () => '/userdata/ffmpeg/ffmpeg.exe',
      refreshFfmpeg: () => {},
      log: () => {},
      emit: (channel, payload) => emitted.push({ channel, payload }),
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

  for (const failure of [
    codedError(SIDECAR_MISSING, 'Recording engine sidecar is required for asset management: missing'),
    codedError(ASSETS_UNSUPPORTED, 'The recording engine sidecar does not support asset management')
  ]) {
    emitted.length = 0;
    const bridge = makeBridge(failure);
    const check = await bridge.hlaeCheck();
    assert.deepEqual(check, {
      installed: '2.193.1',
      latest: '2.193.2',
      published: '2026-11-24T03:15:52Z',
      size: 9137061,
      updateAvailable: true,
      source: 'bundled'
    });
    const result = await bridge.hlaeUpdate();
    assert.deepEqual(result, { version: '2.193.2', source: 'bundled' });
    assert.equal(calls.at(-1).dir, '/userdata/hlae');
    assert.equal(calls.at(-1).ffmpegPath, '/userdata/ffmpeg/ffmpeg.exe');
    assert(emitted.some(e => e.channel === 'assets:update' && e.payload.type === 'progress' && e.payload.asset === 'hlae'));
    assert(emitted.some(e => e.channel === 'assets:update' && e.payload.type === 'result' && e.payload.result.source === 'bundled'));
    assert.equal(await bridge.refreshStatusCache(), null);
  }

  const networkFailure = new Error('network down');
  const bridge = makeBridge(networkFailure);
  await assert.rejects(bridge.hlaeCheck(), /network down/);
  await assert.rejects(bridge.hlaeUpdate(), /network down/);
});

test('path resolution prefers settings overrides, sidecar-managed folders and then bundled fallbacks', () => {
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
      resolveHlaeDir({ userData, settings: { hlae: { path: '/custom' } }, resourcesPath: resources, repoRoot: repo }),
      path.resolve('/custom')
    );
    assert.equal(
      resolveHlaeDir({ userData, settings: {}, resourcesPath: resources, repoRoot: repo }),
      path.join(userData, 'hlae'),
      'fresh/default install uses the sidecar-managed userData folder'
    );
    makeHlae(path.join(userData, 'hlae'));
    makeHlae(path.join(resources, 'hlae'));
    makeHlae(path.join(repo, 'tools', 'hlae'));
    assert.equal(
      resolveHlaeDir({ userData, settings: {}, resourcesPath: resources, repoRoot: repo }),
      path.join(userData, 'hlae'),
      'managed userData/hlae wins over bundled resources and tools'
    );
    fs.rmSync(path.join(userData, 'hlae'), { recursive: true, force: true });
    assert.equal(
      resolveHlaeDir({ userData, settings: {}, resourcesPath: resources, repoRoot: repo }),
      path.join(resources, 'hlae'),
      'bundled resources/hlae is the fallback when managed is absent'
    );
    fs.rmSync(path.join(resources, 'hlae'), { recursive: true, force: true });
    assert.equal(
      resolveHlaeDir({ userData, settings: {}, resourcesPath: resources, repoRoot: repo }),
      path.join(repo, 'tools', 'hlae'),
      'legacy tools/hlae dev fallback still works'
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
    assert.equal(ffmpeg.resolve(custom, opts), custom, 'explicit settings override wins');
    assert.equal(ffmpeg.resolve('', opts), managed, 'sidecar-managed <userData>/ffmpeg/bin/ffmpeg is preferred');
    fs.rmSync(managed);
    makeFfmpeg(managedLegacy, 'legacy');
    assert.equal(ffmpeg.resolve('', opts), managedLegacy, 'legacy flattened managed ffmpeg remains a fallback');
    fs.rmSync(managedLegacy);
    assert.equal(ffmpeg.resolve('', opts), bundled, 'bundled resources/ffmpeg is the fallback');
    fs.rmSync(bundled);
    assert.equal(ffmpeg.resolve('', opts), devBuild, 'dev build/ffmpeg remains a source-run fallback');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

function mountRecordingAssetsUi(overrides = {}) {
  const source = fs.readFileSync(path.join(root, 'src', 'renderer', 'recording-assets.js'), 'utf8');
  const listeners = { assets: null, hlae: null };
  const toasts = [];
  const calls = { status: 0, check: [], update: [], hlaeUpdate: 0, refreshEnv: 0, renderSettings: 0 };
  const state = {
    view: 'settings',
    env: {
      capabilities: { platform: 'win32', recording: true },
      hlae: { dir: 'C:\\bundled\\hlae', installed: true, version: '2.193.1' },
      ffmpeg: 'C:\\bundled\\ffmpeg\\ffmpeg.exe'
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
      if (params.asset === 'hlae') {
        return {
          hlae: {
            current: 'v2.193.1',
            latest: 'v2.193.2',
            updateAvailable: true,
            url: 'https://example/hlae.zip',
            sha256: 'a'.repeat(64),
            size: 9137061,
            verifiedBy: 'github_digest'
          }
        };
      }
      if (params.asset === 'ffmpeg') {
        return {
          ffmpeg: {
            current: 'N-1',
            latest: 'N-130505-g065ec55e1d',
            updateAvailable: true,
            url: 'https://example/ffmpeg.zip',
            sha256: 'b'.repeat(64),
            size: 92959975,
            verifiedBy: 'pinned_manifest'
          }
        };
      }
      return {};
    },
    async assetsUpdate(params) {
      calls.update.push(params);
      return {
        assetsDir: 'C:\\Users\\Friend\\AppData\\Roaming\\cs2-demolab',
        ffmpeg: { path: 'C:\\Users\\Friend\\AppData\\Roaming\\cs2-demolab\\ffmpeg\\bin\\ffmpeg.exe', installed: true, version: 'N-130505-g065ec55e1d', source: 'managed', usable: true },
        updated: ['ffmpeg'],
        skipped: [],
        managed: { ffmpegVersion: 'N-130505-g065ec55e1d' }
      };
    },
    async hlaeUpdate() {
      calls.hlaeUpdate++;
      return { version: 'v2.193.2', source: 'sidecar', updated: ['hlae'], skipped: [] };
    },
    async pickFile() {
      return null;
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
  return {
    ui: context.__RecordingAssets,
    state,
    api,
    calls,
    toasts,
    listeners,
    text,
    all,
    button
  };
}

test('recording asset UI renders sidecar status, check/update flows, progress and Hungarian copy', async () => {
  const mounted = mountRecordingAssetsUi();
  const { ui, state, calls, toasts, listeners, text, button } = mounted;
  await ui.refreshStatus({ silent: true });
  assert.equal(calls.status, 1);
  assert.equal(state.assets.assetsDir, 'C:\\Users\\Friend\\AppData\\Roaming\\cs2-demolab');
  assert.equal(state.assetStatusTried, true);

  let hlaeTree = ui.hlaeUpdateCtl();
  let hlaeText = text(hlaeTree);
  assert.match(hlaeText, /HLAE v2\.193\.2/);
  assert.match(hlaeText, /Sidecar-kezelt/);
  assert.match(hlaeText, /AfxHookSource2\.dll|HLAE\.exe/);
  assert.match(hlaeText, /A frissítés állapota még nincs ellenőrizve/);
  assert.ok(button(hlaeTree, entries['recordingAssets.check_updates'].hu), 'has Check for updates button');

  const checkBtn = button(hlaeTree, entries['recordingAssets.check_updates'].hu);
  await checkBtn.attrs.onclick();
  await Promise.resolve();
  assert.equal(calls.check[0].asset, 'hlae');
  assert.equal(state.assetCheck.hlae.updateAvailable, true);
  hlaeTree = ui.hlaeUpdateCtl();
  hlaeText = text(hlaeTree);
  assert.match(hlaeText, /Frissítés elérhető: v2\.193\.2/);
  const updateBtn = button(hlaeTree, 'Frissítés: v2.193.2');
  assert.ok(updateBtn, 'shows update button when an update is available');

  const pending = updateBtn.attrs.onclick();
  listeners.assets({
    type: 'progress',
    asset: 'hlae',
    step: 'download',
    done: 1,
    total: 4,
    progress: 0.5
  });
  listeners.assets({ type: 'log', asset: 'hlae', message: 'sha ok' });
  let progressText = text(ui.progressNode('hlae'));
  assert.match(progressText, /Letöltés… \(50%\)/, 'known sidecar step enum is localized');
  assert.match(progressText, /Nyers sidecar napló: sha ok/);
  listeners.assets({ type: 'progress', asset: 'hlae', step: 'unknown_step', progress: 0.75 });
  progressText = text(ui.progressNode('hlae'));
  assert.match(progressText, /unknown_step \(75%\)/, 'unknown step keeps raw fallback');
  listeners.assets({ type: 'log', asset: 'hlae', message: 'updating asset(s): hlae (assetsDir=C:\\data)' });
  progressText = text(ui.progressNode('hlae'));
  assert.match(progressText, /Eszközök frissítése: hlae \(kezelt mappa: C:\\data\)/);
  listeners.assets({ type: 'log', asset: 'hlae', message: 'update failed: checksum mismatch' });
  progressText = text(ui.progressNode('hlae'));
  assert.match(progressText, /Sidecar frissítés sikertelen: checksum mismatch/);
  assert.equal(ui.progressNode('ffmpeg'), null, 'progress is scoped to the updated asset');
  await pending;
  assert.equal(calls.hlaeUpdate, 1);
  assert.equal(calls.refreshEnv, 1);
  assert.equal(toasts.at(-1).kind, 'ok');
  assert.match(toasts.at(-1).msg, /HLAE frissítve: v2\.193\.2/);
  assert.equal(state.assetCheck.hlae.updateAvailable, false);
  assert.equal(state.assetProgress, null);

  const ffmpegTree = ui.ffmpegAssetCtl();
  const ffmpegText = text(ffmpegTree);
  assert.match(ffmpegText, /FFmpeg N-130505-g065ec55e1d/);
  assert.match(ffmpegText, /C:\\Users\\Friend\\AppData\\Roaming\\cs2-demolab\\ffmpeg\\bin\\ffmpeg\.exe/);
  assert.ok(button(ffmpegTree, entries['recordingAssets.browse'].hu), 'keeps the ffmpeg Browse action');
  await button(ffmpegTree, entries['recordingAssets.check_updates'].hu).attrs.onclick();
  await Promise.resolve();
  assert.equal(calls.check[1].asset, 'ffmpeg');
  const ffmpegUpdateBtn = button(ui.ffmpegAssetCtl(), 'Frissítés: N-130505-g065ec55e1d');
  assert.ok(ffmpegUpdateBtn, 'offers the ffmpeg update');
  await ffmpegUpdateBtn.attrs.onclick();
  assert.equal(calls.update[0].asset, 'ffmpeg');
  assert.equal(calls.update[0].force, false);
  assert.match(toasts.at(-1).msg, /ffmpeg frissítve: N-130505-g065ec55e1d/);

  const povTree = ui.povHookCtl();
  assert.match(text(povTree), /Elérhető/);
  assert.match(text(povTree), /AfxHookSource2\.dll/);
  state.assets = { ...state.assets, pov: { available: false, path: '' } };
  assert.match(text(ui.povHookCtl()), /Hiányzik/);
  state.assets = null;
  assert.match(text(ui.povHookCtl()), /Az állapot nem érhető el/);
});

test('recording asset UI shows fallback status/errors and handles explicit check/update failures', async () => {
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
      },
      async hlaeUpdate() {
        throw new Error('update failed');
      }
    },
    state: {
      assetCheck: { hlae: { current: '2.193.1', latest: '2.193.2', updateAvailable: true } }
    }
  });
  const { ui, state, toasts, text, button } = mounted;
  await ui.refreshStatus({ silent: true });
  assert.equal(state.assetStatusTried, true);
  assert.equal(state.assetStatusError, 'sidecar missing');
  const hlaeTree = ui.hlaeUpdateCtl();
  const copy = text(hlaeTree);
  assert.match(copy, /Az eszközállapot nem érhető el: sidecar missing/);
  assert.match(copy, /a csomagolt rögzített eszközök/);
  assert.match(copy, /HLAE 2\.193\.1/, 'falls back to the local/bundled HLAE status');
  assert.match(copy, /Csomagolt/);

  await button(hlaeTree, entries['recordingAssets.check_updates'].hu).attrs.onclick();
  assert.equal(state.assetCheck.hlae.error, "couldn't get the latest HLAE version: network down");
  assert.match(
    text(ui.hlaeUpdateCtl()),
    /Frissítésellenőrzés sikertelen: couldn't get the latest HLAE version: network down/
  );

  state.assetCheck = { hlae: { current: 'v2.193.1', latest: 'v2.193.2', updateAvailable: true } };
  const updateBtn = button(ui.hlaeUpdateCtl(), 'Frissítés: v2.193.2');
  assert.ok(updateBtn);
  await updateBtn.attrs.onclick();
  assert.equal(state.assetUpdateError, 'update failed');
  assert.equal(toasts.at(-1).kind, 'error');
  assert.match(text(ui.hlaeUpdateCtl()), /Frissítés sikertelen: update failed/);

  const ffmpegTree = ui.ffmpegAssetCtl();
  assert.match(text(ffmpegTree), /C:\\bundled\\ffmpeg\\ffmpeg\.exe/, 'ffmpeg fallback path is shown');
  assert.match(text(ui.povHookCtl()), /Az állapot nem érhető el/);

  state.assets = { pov: { available: true, path: '' } };
  state.assetBusy = { status: true };
  assert.match(text(ui.hlaeUpdateCtl()), /Frissítés…/, 'shows a loading label while refreshing');
  state.env = {};
  state.assets = null;
  assert.match(text(ui.hlaeUpdateCtl()), /Eszközállapot betöltése…/);
});

test('recording asset UI reports already up to date and custom source paths from the sidecar contract', async () => {
  const mounted = mountRecordingAssetsUi({
    api: {
      async assetsUpdate(params) {
        mounted.calls.update.push(params);
        return {
          assetsDir: '/managed',
          ffmpeg: { path: '/managed/ffmpeg/bin/ffmpeg.exe', installed: true, version: 'N-1', source: 'managed', usable: true },
          updated: [],
          skipped: ['ffmpeg'],
          managed: { ffmpegVersion: 'N-1' }
        };
      }
    },
    state: {
      assetCheck: { ffmpeg: { current: 'N-1', latest: 'N-2', updateAvailable: true } },
      assets: {
        assetsDir: '/managed',
        hlae: { dir: '/custom/hlae', path: '/custom/hlae/HLAE.exe', installed: true, version: 'v2.193.2', source: 'custom', usable: true },
        ffmpeg: { path: '/managed/ffmpeg/bin/ffmpeg.exe', installed: true, version: 'N-1', source: 'managed', usable: true },
        pov: { available: false, path: null }
      }
    }
  });
  const { ui, state, toasts, text, button } = mounted;
  assert.match(text(ui.hlaeUpdateCtl()), /Egyéni útvonal/);
  assert.match(text(ui.ffmpegAssetCtl()), /Sidecar-kezelt/);
  assert.match(text(ui.hlaeUpdateCtl()), /A frissítések a DemoLab kezelt alkalmazásadatok mappájába települnek/);
  const btn = button(ui.ffmpegAssetCtl(), 'Frissítés: N-2');
  assert.ok(btn);
  await btn.attrs.onclick();
  assert.match(toasts.at(-1).msg, /Az ffmpeg már naprakész/);
  assert.equal(state.assetCheck.ffmpeg.updateAvailable, false);
});

test('recording asset UI surfaces pov hook warning and partial update failures', async () => {
  const mounted = mountRecordingAssetsUi({
    api: {
      async assetsStatus() {
        return {
          assetsDir: '/managed',
          ffmpeg: { path: '/managed/ffmpeg/bin/ffmpeg.exe', installed: true, version: 'N-1', source: 'managed', usable: true },
          pov: { available: false, path: '/pov/AfxHookSource2.dll', warning: 'pov hook checksum mismatch' }
        };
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
  const logs = [];
  const emitted = [];
  const bridge = createAssetBridge({
    getUserData: () => '/userdata',
    getResourcesPath: () => '/resources',
    getPlatform: () => 'linux',
    repoRoot: '/repo',
    getHlaeDir: () => '/userdata/hlae',
    getFfmpegFound: () => '/userdata/ffmpeg/bin/ffmpeg',
    log: (...args) => logs.push(args.join(' ')),
    emit: (channel, payload) => emitted.push({ channel, payload }),
    assetOps: {
      async status() {
        return { assetsDir: '/userdata', hlae: {}, ffmpeg: {}, pov: {} };
      },
      async update() {
        return {
          assetsDir: '/userdata',
          hlae: { path: '/userdata/hlae/HLAE.exe', installed: true, version: 'v2.193.2', source: 'managed', usable: true },
          ffmpeg: { path: '/userdata/ffmpeg/bin/ffmpeg', installed: false, version: null, source: 'unknown', usable: false },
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
  const appSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'app.js'), 'utf8');
  const keys = new Set();
  for (const source of [moduleSource, appSource]) {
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
  // Main-process errors routed through trMain keep a localized template.
  assert.ok(entries['recordingAssets.sidecar_missing_template']);
  assert.ok(entries['recordingAssets.sidecar_unsupported_features_template']);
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
