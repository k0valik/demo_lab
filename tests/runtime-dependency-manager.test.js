const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { createRuntimeDependencyManager, redactLogMessage, progressPhase, compactSummary } = require('../src/lib/runtimeDependencyManager');
const { createRuntimeDependencyStore } = require('../src/lib/runtimeDependencyStore');

const root = path.join(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'vendor', 'runtime-dependencies', 'PIN.json'), 'utf8'));
const tempDir = prefix => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

function readyProbes({ installedAssets = false, geometryReady = false } = {}) {
  return {
    demoparser2: { ok: true, version: '0.42.0' },
    'fraglight-engine': {
      ok: true,
      version: '0.28.0',
      protocol: 1,
      features: ['record', 'autoStart', 'pov-target', 'assets', 'effects.v2', 'camera.v2', 'hud.none']
    },
    'pov-hook': { ok: true },
    hlae: installedAssets
      ? { ok: true, version: 'v2.193.2', path: '/userdata/hlae/HLAE.exe', source: 'managed' }
      : { ok: false, error: 'HLAE is not installed', missingFiles: ['HLAE.exe'] },
    ffmpeg: installedAssets
      ? { ok: true, version: 'N-130505-g065ec55e1d', path: '/userdata/ffmpeg/bin/ffmpeg.exe', source: 'managed' }
      : { ok: false, error: 'FFmpeg is not installed', missingFiles: ['ffmpeg'] },
    'recording-helper': { ok: true },
    replay3d: { ok: true },
    geometry: geometryReady ? { ok: true, version: '2000955' } : { ok: false, missingFiles: ['manifest.json'] },
    cs2: { ok: true, version: '14160' },
    'gegenschlag-engine': {
      ok: true,
      version: '0.1.0',
      protocol: 0,
      features: ['gsi', 'sessions', 'economy-ledger']
    },
    obs: { ok: true, version: '33.0.3' },
    'ocr-small': { ok: false, missingFiles: ['models/PP-OCRv6_small_det.mnn'] },
    'ocr-medium': { ok: false, missingFiles: ['models/PP-OCRv6_medium_det.mnn'] },
    'ocr-mnn': { ok: false, stub: true, error: 'vision not enabled' }
  };
}

function makeManager(overrides = {}) {
  const dir = overrides.dir || tempDir('demolab-dep-manager-');
  const store = createRuntimeDependencyStore({ userData: dir, clock: overrides.clock || (() => 1234567890) });
  const events = [];
  const probeCalls = [];
  const bridgeCalls = [];
  const downloadCalls = [];
  const state = { installedAssets: !!overrides.installedAssets, geometryReady: !!overrides.geometryReady };
  let failUpdate = overrides.failUpdate || null;
  const assetsBridge = {
    async refreshStatusCache() {
      bridgeCalls.push({ method: 'refreshStatusCache' });
      return {};
    },
    async update(params) {
      bridgeCalls.push({ method: 'update', params });
      if (failUpdate) throw failUpdate;
      state.installedAssets = true;
      return {
        updated: [params.asset],
        skipped: [],
        failed: [],
        managed: {
          hlaePath: '/userdata/hlae/HLAE.exe',
          hlaeVersion: 'v2.193.2',
          ffmpegPath: '/userdata/ffmpeg/bin/ffmpeg.exe',
          ffmpegVersion: 'N-130505-g065ec55e1d'
        }
      };
    }
  };
  const manager = createRuntimeDependencyManager({
    manifest: overrides.manifest || manifest,
    platform: 'win32',
    arch: 'x64',
    root,
    userData: dir,
    store,
    assetsBridge,
    ...(overrides.fetchImpl
      ? {
          fetchImpl: async (url, init) => {
            downloadCalls.push({ url, init });
            if (overrides.fetchImpl) return overrides.fetchImpl(url, init, state);
            return { ok: false, status: 500 };
          }
        }
      : {}),
    ...(overrides.downloader ? { downloader: overrides.downloader } : {}),
    getSettings: () => ({}),
    getEnv: () => ({}),
    emit: (channel, payload) => events.push({ channel, payload }),
    now: () => 1700000000000,
    getBlockedReason: overrides.getBlockedReason,
    probe: {
      async probeAll(currentManifest, key, opts = {}) {
        probeCalls.push({ key, includeHello: !!opts.includeHello });
        return readyProbes(state);
      }
    },
    onUpdated: overrides.onUpdated
  });
  return {
    dir,
    store,
    manager,
    events,
    probeCalls,
    bridgeCalls,
    downloadCalls,
    state,
    setFailUpdate: error => {
      failUpdate = error;
    },
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true })
  };
}

test('manager initial local state lists every manifest component without downloading or updating', async () => {
  const h = makeManager({ installedAssets: false });
  try {
    const state = await h.manager.getState();
    assert.equal(state.platformKey, 'win32-x64');
    assert.equal(state.release.version, manifest.release.version);
    assert.equal(state.states.length, manifest.dependencies.length);
    assert.deepEqual(h.probeCalls, [{ key: 'win32-x64', includeHello: false }]);
    assert.equal(h.bridgeCalls.length, 0, 'no sidecar spawn on initial local state');
    assert.equal(state.summary.byId.hlae.state, 'missing');
    assert.equal(state.summary.byId.ffmpeg.state, 'missing');
    assert.equal(state.summary.byId['fraglight-engine'].state, 'ready');
    assert.equal(state.summary.byId.obs.state, 'ready');
    assert.equal(state.summary.byId['gegenschlag-engine'].state, 'ready');
    assert.equal(state.summary.byId.geometry.state, 'missing');
    assert.equal(state.summary.byId.geometry.needsAction, false, 'optional missing does not nag');
    assert.equal(h.events.filter(ev => ev.channel === 'dependencies:update' && ev.payload.type === 'state').length, 1);

    const summary = h.manager.getSummary();
    assert.equal(summary.platformKey, 'win32-x64');
    assert.equal(summary.overall, 'attention');
    assert.equal(summary.byId.hlae.state, 'missing');
    assert.equal(summary.byId.hlae.probe, undefined, 'env summary stays compact');
    assert.equal(compactSummary(state.summary).byId.hlae.action.type, 'install');

    const cached = await h.manager.getState();
    assert.equal(cached, state, 'cached state returned until an explicit check');
    assert.equal(h.probeCalls.length, 1);

    assert.equal(h.manager.getState !== undefined, true);
    assert.doesNotMatch(
      fs.readFileSync(path.join(root, 'src', 'lib', 'runtimeDependencyManager.js'), 'utf8'),
      /require\(['"](?:https?|net|tls|dns)['"]\)|\bfetch\(/
    );
  } finally {
    h.cleanup();
  }
});

test('manager check re-probes locally including hello and refreshes sidecar status', async () => {
  const h = makeManager({ installedAssets: true });
  try {
    await h.manager.getState();
    assert.deepEqual(h.probeCalls, [{ key: 'win32-x64', includeHello: false }]);
    const eventsBefore = h.events.length;
    const next = await h.manager.check();
    assert.deepEqual(h.probeCalls[1], { key: 'win32-x64', includeHello: true });
    assert.deepEqual(h.bridgeCalls, [{ method: 'refreshStatusCache' }]);
    assert.equal(next.summary.byId.hlae.state, 'ready');
    assert.equal(next.summary.byId.ffmpeg.state, 'ready');
    assert.ok(h.events.slice(eventsBefore).some(ev => ev.channel === 'dependencies:update' && ev.payload.type === 'state'));
  } finally {
    h.cleanup();
  }
});

test('manager update delegates HLAE/FFmpeg only to the verified sidecar path with whitelisted input', async () => {
  const h = makeManager();
  try {
    await h.manager.getState();
    const result = await h.manager.update({
      id: 'hlae',
      force: true,
      target: { url: 'https://evil.example/hlae.zip' },
      assetsDir: '/evil',
      url: 'https://evil.example'
    });
    assert.deepEqual(h.bridgeCalls.filter(call => call.method === 'update'), [
      { method: 'update', params: { asset: 'hlae', force: true } }
    ]);
    assert.deepEqual(result.updated, ['hlae']);
    assert.deepEqual(result.failed, []);
    assert.equal(result.results.hlae.ok, true);
    const record = h.store.record('hlae');
    assert.equal(record.version, 'v2.193.2');
    assert.equal(record.sha256, '44eec643c4abbe2965b17a0b5e0a9afce5cb77f437b1907a5dd359c021e0dd86');
    assert.equal(record.size, 9137061);
    assert.equal(record.url.endsWith('hlae_2_193_2.zip'), true);
    assert.equal(record.license, 'MIT');
    assert.equal(record.managedDir, 'hlae');
    assert.equal(record.manifestRelease, manifest.release.version);
    assert.ok(record.installedAt > 0);
    assert.equal(result.state.summary.byId.hlae.state, 'ready');
    assert(h.events.some(ev => ev.payload.type === 'state' && ev.payload.state.summary.byId.hlae.state === 'ready'));
    assert(h.events.some(ev => ev.payload.type === 'complete' && ev.payload.updated[0] === 'hlae'));

    const combined = await h.manager.update({ ids: ['hlae', 'ffmpeg'], force: false });
    assert.deepEqual(combined.updated, ['hlae', 'ffmpeg']);
    assert.deepEqual(
      h.bridgeCalls.filter(call => call.method === 'update').slice(1).map(call => call.params),
      [
        { asset: 'hlae', force: false },
        { asset: 'ffmpeg', force: false }
      ]
    );
    assert.equal(h.store.record('ffmpeg').version, 'N-130505-g065ec55e1d');
    assert.equal(h.store.record('ffmpeg').sha256, '81085b0f9ab1bebfa9cb4431d81a3843213ceac813d132cb05ac94510ae26117');

    const all = await h.manager.update({ id: 'all' });
    assert.deepEqual(all.updated, ['hlae', 'ffmpeg']);
  } finally {
    h.cleanup();
  }
});

test('manager blocks updates while recording/CS2 active and reports sidecar failures without losing state', async () => {
  const blocked = makeManager({ getBlockedReason: () => 'Close CS2 before updating recording assets.' });
  try {
    await blocked.manager.getState();
    await assert.rejects(blocked.manager.update({ id: 'hlae' }), /Close CS2 before updating recording assets/);
    assert.equal(blocked.bridgeCalls.filter(call => call.method === 'update').length, 0);
    assert.equal(blocked.manager.isUpdating(), false);
  } finally {
    blocked.cleanup();
  }

  const failing = makeManager();
  try {
    await failing.manager.getState();
    failing.setFailUpdate(new Error('checksum mismatch token=secret'));
    const result = await failing.manager.update({ id: 'hlae' });
    assert.deepEqual(result.updated, []);
    assert.equal(result.failed.length, 1);
    assert.match(result.failed[0].error, /checksum mismatch/);
    assert.equal(failing.store.record('hlae'), null);
    assert.equal(result.state.errors.hlae, 'checksum mismatch token=[redacted]');
    assert(result.state.summary.byId.hlae.state === 'missing' || result.state.summary.byId.hlae.state === 'error');
    assert(failing.events.some(ev => ev.payload.type === 'error' && /token=\[redacted\]/.test(ev.payload.message)));
    await assert.rejects(failing.manager.update({ id: 'no-such-id' }), /Unknown runtime dependency/);
    await assert.rejects(failing.manager.update({}), /Choose at least one/);
  } finally {
    failing.cleanup();
  }
});

test('manager scaffolds future download/external/bundled actions without network or fake success', async () => {
  const h = makeManager();
  try {
    await h.manager.getState();
    const geometry = await h.manager.update({ id: 'geometry' });
    assert.deepEqual(geometry.updated, []);
    assert.equal(geometry.results.geometry.code, 'DOWNLOAD_EXECUTOR_UNAVAILABLE');
    assert.match(geometry.failed[0].error, /no network request was made/i);
    assert.equal(h.bridgeCalls.filter(call => call.method === 'update').length, 0);
    assert.equal(geometry.state.summary.byId.geometry.state, 'error');

    const bundled = await h.manager.update({ id: 'fraglight-engine' });
    assert.match(bundled.failed[0].error, /included with DemoLab/);
    assert.equal(bundled.updated.length, 0);

    const external = await h.manager.update({ id: 'obs' });
    assert.match(external.failed[0].error, /external prerequisite/);
    assert.equal(external.updated.length, 0);
    assert.equal(h.bridgeCalls.filter(call => call.method === 'update').length, 0);
  } finally {
    h.cleanup();
  }
});

test('manager handles normalized asset progress/log/result events, declined preferences and release changes', async () => {
  const h = makeManager();
  try {
    await h.manager.getState();
    h.manager.ingestAssetEvent({ type: 'progress', asset: 'hlae', progress: 0.4, step: 'download' });
    h.manager.ingestAssetEvent({ type: 'log', asset: 'hlae', message: 'token=abc123 download step' });
    const progress = h.events.find(ev => ev.payload.type === 'progress');
    assert.deepEqual(progress.payload, {
      type: 'progress',
      ids: ['hlae'],
      asset: 'hlae',
      phase: 'downloading',
      progress: 0.4,
      step: 'download'
    });
    const log = h.events.find(ev => ev.payload.type === 'log');
    assert.equal(log.payload.message, 'token=[redacted] download step');
    const withOp = await h.manager.refresh({ includeHello: false });
    assert.equal(withOp.summary.byId.hlae.state, 'updating');
    assert.equal(withOp.summary.byId.hlae.operation.progress, 0.4);

    h.manager.ingestAssetEvent({
      type: 'result',
      asset: 'ffmpeg',
      result: { updated: ['ffmpeg'], skipped: [], failed: [] }
    });
    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setTimeout(resolve, 10));
    h.manager.ingestAssetEvent({ type: 'error', asset: 'hlae', message: 'failed authorization: Bearer xyz' });
    const errorEvent = h.events.find(ev => ev.payload.type === 'error');
    assert.match(errorEvent.payload.message, /authorization=\[redacted\]/);

    await h.manager.check();
    const declined = h.manager.setDeclined('geometry', true);
    assert.ok(declined.declined.includes('geometry'));
    await h.manager.refresh({ includeHello: false });
    let state = await h.manager.getState();
    assert.equal(state.summary.byId.geometry.state, 'declined');
    assert.equal(state.preferences.declined.includes('geometry'), true);

    h.store.markReleaseSeen('1.0.0');
    await h.manager.refresh({ includeHello: false });
    state = await h.manager.getState();
    assert.equal(state.releaseChanged, true);
    h.manager.markReleaseSeen();
    await h.manager.refresh({ includeHello: false });
    state = await h.manager.getState();
    assert.equal(state.releaseChanged, false);
    assert.equal(progressPhase('verify_executable'), 'verifying');
    assert.equal(redactLogMessage('password=abc path=/x'), 'password=[redacted] path=/x');
  } finally {
    h.cleanup();
  }
});

function makeZip(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data || '');
    const crcTable = (() => {
      const table = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        table[n] = c >>> 0;
      }
      return table;
    })();
    let crc = 0xffffffff;
    for (const byte of data) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    crc = (crc ^ 0xffffffff) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    chunks.push(local, name, data);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(data.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(name.length, 28);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, name);
    offset += 30 + name.length + data.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cdBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, cdBuf, end]);
}

function response(body) {
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    arrayBuffer: async () => body
  };
}

test('manager builtin-download verifies and atomically installs manifest-pinned archives with progress', async () => {
  const payload = makeZip([{ name: 'de_dust2.mesh', data: 'mesh-dust2' }, { name: 'de_mirage.mesh', data: 'mesh-mirage' }]);
  const testManifest = JSON.parse(JSON.stringify(manifest));
  const geometry = testManifest.dependencies.find(dep => dep.id === 'geometry');
  for (const target of Object.values(geometry.targets)) {
    target.size = payload.length;
    target.sha256 = crypto.createHash('sha256').update(payload).digest('hex');
    target.files = ['de_dust2.mesh'];
  }
  const events = [];
  const h = makeManager({
    manifest: testManifest,
    fetchImpl: async (url, init, state) => {
      state.geometryReady = true;
      assert.match(url, /^https:\/\/github\.com\/pnxenopoulos\/awpy-data\/releases\/download\/2000955\/geometry\.zip$/);
      assert.equal(init.redirect, 'manual');
      return response(payload);
    }
  });
  try {
    const initial = await h.manager.getState();
    assert.equal(initial.summary.byId.geometry.state, 'missing');
    assert.equal(initial.capabilities.builtinDownload, true);
    const outcome = await h.manager.update({ id: 'geometry' });
    assert.deepEqual(outcome.updated, ['geometry']);
    assert.deepEqual(outcome.failed, []);
    assert.equal(outcome.results.geometry.ok, true);
    assert.equal(h.downloadCalls.length, 1);
    const installed = path.join(h.dir, 'geometry');
    assert.equal(fs.readFileSync(path.join(installed, 'de_dust2.mesh'), 'utf8'), 'mesh-dust2');
    assert.equal(fs.existsSync(path.join(installed, '.demolab-install.json')), true);
    const record = h.store.record('geometry');
    assert.equal(record.version, '2000955');
    assert.equal(record.path, installed);
    assert.equal(record.executor, 'builtin-download');
    assert.equal(record.manifestRelease, manifest.release.version);
    assert.equal(outcome.state.summary.byId.geometry.state, 'ready');
    const progress = h.events.filter(ev => ev.payload.type === 'progress' && ev.payload.ids?.includes('geometry'));
    assert.ok(progress.length >= 3);
    assert.ok(progress.some(ev => ev.payload.phase === 'verifying'));
    assert.ok(progress.some(ev => ev.payload.phase === 'installing'));
    assert.ok(h.events.some(ev => ev.payload.type === 'log' && /verified/.test(ev.payload.message)));
    assert.ok(h.events.some(ev => ev.payload.type === 'complete' && ev.payload.updated.includes('geometry')));
    assert.equal(events.length, 0);

    // Bad checksum keeps the previous install and reports a retryable error.
    const bad = makeManager({
      manifest: testManifest,
      fetchImpl: async () => response(Buffer.from('tampered'))
    });
    try {
      await bad.manager.getState();
      const failed = await bad.manager.update({ id: 'geometry' });
      assert.deepEqual(failed.updated, []);
      assert.equal(failed.failed.length, 1);
      assert.match(failed.failed[0].error, /size mismatch|checksum/i);
      assert.equal(bad.store.record('geometry'), null);
      assert.equal(failed.state.summary.byId.geometry.state, 'error');
    } finally {
      bad.cleanup();
    }
  } finally {
    h.cleanup();
  }
});

test('manager derives first-run onboarding and persists skip/decline preferences without downloading', async () => {
  const h = makeManager();
  try {
    let state = await h.manager.getState();
    assert.equal(state.onboarding.pending, true);
    assert.equal(state.onboarding.onboarded, false);
    const ids = state.onboarding.items.map(item => item.id);
    assert.ok(ids.includes('hlae') && ids.includes('ffmpeg') && ids.includes('geometry'));
    const hlae = state.onboarding.items.find(item => item.id === 'hlae');
    assert.equal(hlae.required, true);
    assert.equal(hlae.selectedDefault, true);
    assert.equal(hlae.available, true);
    assert.equal(hlae.size, 9137061);
    assert.equal(hlae.license, 'MIT');
    assert.ok(hlae.source.includes('advancedfx/advancedfx/releases/tag/v2.193.2'));
    assert.match(hlae.sha256, /^[0-9a-f]{64}$/);
    const geometry = state.onboarding.items.find(item => item.id === 'geometry');
    assert.equal(geometry.optional, true);
    assert.equal(geometry.required, false);
    assert.equal(geometry.available, false, 'no injected transport in this test manager');
    assert.equal(geometry.selectedDefault, false);
    assert.equal(state.onboarding.selectedBytes, 9137061 + 92959975);
    assert.equal(state.preferences.onboarded, false, 'deriving onboarding does not mutate preferences');
    assert.equal(h.downloadCalls.length, 0);
    assert.equal(h.bridgeCalls.filter(call => call.method === 'update').length, 0);

    await assert.rejects(async () => h.manager.setPreference({ id: 'hlae', declined: true }), /required and cannot be skipped/);
    state = h.manager.setPreference({ id: 'geometry', declined: true });
    assert.equal(state.summary.byId.geometry.state, 'declined');
    assert.equal(state.onboarding.items.some(item => item.id === 'geometry'), false);
    assert.equal(state.preferences.declined.includes('geometry'), true);

    state = h.manager.setPreference({ id: 'geometry', declined: false });
    assert.equal(state.preferences.declined.includes('geometry'), false);
    assert.equal(h.store.preferences().onboarded, false);

    state = h.manager.setPreference({ onboarded: true });
    assert.equal(state.onboarding.pending, false);
    assert.equal(state.preferences.onboarded, true);
    assert.equal(state.preferences.lastSeenRelease, manifest.release.version);
    assert.equal(state.releaseChanged, false);
    assert.deepEqual(h.store.seenManifest(), manifest);
    assert.throws(() => h.manager.setPreference({}), /No dependency preference change/);
    assert.throws(() => h.manager.setPreference({ id: 'no-such', declined: true }), /Unknown runtime dependency/);
  } finally {
    h.cleanup();
  }
});

test('manager compares the previous seen manifest for the post-update prompt and persists dismissal/acknowledgement', async () => {
  const previous = JSON.parse(JSON.stringify(manifest));
  previous.release.version = '1.0.0';
  const prevFrag = previous.dependencies.find(dep => dep.id === 'fraglight-engine');
  prevFrag.pin.version = '0.27.0';
  const prevHlae = previous.dependencies.find(dep => dep.id === 'hlae');
  prevHlae.pin.version = 'v2.192.0';
  prevHlae.pin.tag = 'v2.192.0';
  prevHlae.source = 'https://github.com/advancedfx/advancedfx/releases/tag/v2.192.0';
  prevHlae.targets['win32-x64'].url = 'https://github.com/advancedfx/advancedfx/releases/download/v2.192.0/hlae_2_192_0.zip';
  prevHlae.targets['win32-x64'].sha256 = '1'.repeat(64);
  const h = makeManager();
  try {
    await h.manager.getState();
    h.store.saveSeenManifest(previous);
    h.store.markReleaseSeen('1.0.0');
    await h.manager.refresh({ includeHello: false });
    let state = await h.manager.getState();
    assert.equal(state.releaseChanged, true);
    assert.equal(state.releaseUpdate.changed, true);
    assert.equal(state.releaseUpdate.pending, true);
    assert.equal(state.releaseUpdate.previousRelease, '1.0.0');
    assert.equal(state.releaseUpdate.currentRelease, manifest.release.version);
    assert.equal(state.releaseUpdate.diffAvailable, true);
    const bundled = state.releaseUpdate.items.find(item => item.id === 'fraglight-engine');
    assert.equal(bundled.kind, 'bundled');
    assert.equal(bundled.includedInApp, true);
    assert.equal(bundled.fromVersion, '0.27.0');
    assert.equal(bundled.toVersion, '0.28.0');
    assert.equal(bundled.needsAction, false);
    const hlae = state.releaseUpdate.items.find(item => item.id === 'hlae');
    assert.equal(hlae.kind, 'download');
    assert.equal(hlae.fromVersion, 'v2.192.0');
    assert.equal(hlae.toVersion, 'v2.193.2');
    assert.equal(hlae.needsAction, true);
    assert.equal(hlae.selectedDefault, true);
    assert.equal(state.releaseUpdate.counts.bundled >= 1, true);
    assert.equal(state.releaseUpdate.counts.actionable >= 1, true);
    assert.equal(state.onboarding.pending, true, 'preferences still un-onboarded in this test');

    state = h.manager.setPreference({ dismissRelease: true });
    assert.equal(state.releaseUpdate.dismissed, true);
    assert.equal(state.releaseUpdate.pending, false);
    assert.equal(state.preferences.dismissedRelease, manifest.release.version);
    assert.equal(h.store.preferences().lastSeenRelease, '1.0.0', 'dismissing does not acknowledge the release');

    state = h.manager.setPreference({ releaseSeen: true });
    assert.equal(state.releaseChanged, false);
    assert.equal(state.releaseUpdate.pending, false);
    assert.equal(state.preferences.lastSeenRelease, manifest.release.version);
    assert.equal(state.preferences.dismissedRelease, '');
    assert.deepEqual(h.store.seenManifest(), manifest);
  } finally {
    h.cleanup();
  }
});
