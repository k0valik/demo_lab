const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createRuntimeDependencyProbe, parseFfmpegVersion, parseSteamInfVersion, bundledCandidates } = require('../src/lib/runtimeDependencyProbe');
const { deriveAllStates, deriveDependencyState } = require('../src/lib/runtimeDependencyState');

const root = path.join(__dirname, '..');
const realManifest = JSON.parse(fs.readFileSync(path.join(root, 'vendor', 'runtime-dependencies', 'PIN.json'), 'utf8'));
const clone = value => JSON.parse(JSON.stringify(value));
const sha = buf => crypto.createHash('sha256').update(buf).digest('hex');
const writeFile = (file, content) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
};

function makeProbeFixture() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-dep-probe-'));
  const appRoot = path.join(temp, 'repo');
  const resourcesPath = path.join(temp, 'resources');
  const userData = path.join(temp, 'userdata');
  const cs2Dir = path.join(temp, 'cs2');
  const manifest = clone(realManifest);

  writeFile(path.join(appRoot, 'package.json'), JSON.stringify({ dependencies: { '@laihoe/demoparser2': '0.42.0' } }));
  const parserBytes = Buffer.from('fake demoparser binary');
  const parserFile = writeFile(path.join(appRoot, 'vendor', 'demoparser2', 'demoparser2.win32-x64-msvc.node'), parserBytes);
  writeFile(path.join(appRoot, 'vendor', 'demoparser2', 'SHA256SUMS'), `${sha(parserBytes)}  demoparser2.win32-x64-msvc.node\n`);
  writeFile(path.join(appRoot, 'vendor', 'demoparser2', 'BASE_COMMIT'), '857808f32a57e5d4b3ecc9e2ff3fa308cfdc3a17\n');
  const demo = manifest.dependencies.find(dep => dep.id === 'demoparser2');
  demo.targets['win32-x64'].size = parserBytes.length;
  demo.targets['win32-x64'].sha256 = sha(parserBytes);

  const engineBytes = Buffer.from('fake fraglight engine');
  const engineFile = writeFile(path.join(resourcesPath, 'recording-engine', 'fraglight-engine.exe'), engineBytes);
  writeFile(path.join(resourcesPath, 'recording-engine', 'LICENSE'), 'MIT');
  const povBytes = Buffer.from('fake pov hook binary content');
  const povFile = writeFile(path.join(resourcesPath, 'recording-engine', 'pov', 'AfxHookSource2.dll'), povBytes);
  writeFile(path.join(resourcesPath, 'recording-engine', 'pov', 'LICENSE-HLAE.txt'), 'MIT');
  writeFile(path.join(resourcesPath, 'recording-engine', 'manifest.json'), JSON.stringify({ version: '0.28.0', sha256: sha(engineBytes) }));
  const pov = manifest.dependencies.find(dep => dep.id === 'pov-hook');
  pov.targets['win32-x64'].size = povBytes.length;
  pov.targets['win32-x64'].sha256 = sha(povBytes);
  const frag = manifest.dependencies.find(dep => dep.id === 'fraglight-engine');
  frag.targets['win32-x64'].path = 'resources/recording-engine/fraglight-engine.exe';

  const replayFile = writeFile(path.join(resourcesPath, 'replay', 'dust-replay.exe'), 'fake replay');
  assert.ok(replayFile);

  const helperDir = path.join(resourcesPath, 'recording-helper');
  const nodeBytes = Buffer.from('fake node runtime');
  const hudBytes = Buffer.from('// fake hud.cjs\n');
  writeFile(path.join(helperDir, 'node.exe'), nodeBytes);
  writeFile(path.join(helperDir, 'scripts', 'hud.cjs'), hudBytes);
  writeFile(path.join(helperDir, 'node_modules', '@laihoe', 'demoparser2', 'index.js'), 'module.exports = {};');
  writeFile(path.join(helperDir, 'node_modules', '@laihoe', 'demoparser2', 'package.json'), '{"name":"@laihoe/demoparser2"}');
  writeFile(
    path.join(helperDir, 'node_modules', '@laihoe', 'demoparser2-win32-x64-msvc', 'demoparser2.win32-x64-msvc.node'),
    parserBytes
  );
  writeFile(
    path.join(helperDir, 'node_modules', '@laihoe', 'demoparser2-win32-x64-msvc', 'package.json'),
    '{"name":"@laihoe/demoparser2-win32-x64-msvc"}'
  );
  const helper = manifest.dependencies.find(dep => dep.id === 'recording-helper');
  helper.pin.hudSha256 = sha(hudBytes);
  helper.pin.nodeSize = nodeBytes.length;

  for (const file of ['de_dust2.mesh', 'de_mirage.mesh', 'de_inferno.mesh']) {
    writeFile(path.join(userData, 'geometry', file), 'AWMH');
  }
  writeFile(path.join(userData, 'geometry', 'manifest.json'), JSON.stringify({ release: '2000955' }));

  writeFile(path.join(cs2Dir, 'game', 'csgo', 'steam.inf'), 'ClientVersion=14160\nServerVersion=14160\n');
  fs.mkdirSync(path.join(cs2Dir, 'game', 'csgo'), { recursive: true });

  const gegFile = writeFile(path.join(resourcesPath, 'gegenschlag-engine', 'gegenschlag-engine.exe'), 'fake gegenschlag');
  const obsFile = writeFile(
    path.join(userData, 'dependencies', 'obs', 'obs-studio', 'bin', '64bit', 'obs64.exe'),
    'fake obs'
  );
  for (const id of ['ocr-small', 'ocr-medium']) {
    const required = manifest.dependencies.find(dep => dep.id === id).targets['win32-x64'].probe.requiredFiles;
    for (const rel of required) writeFile(path.join(userData, 'dependencies', id, ...rel.split('/')), 'model');
  }

  let assetsStatus = {
    hlae: { installed: true, version: 'v2.193.2', path: path.join(userData, 'hlae', 'HLAE.exe'), source: 'managed' },
    ffmpeg: { installed: true, version: 'N-130505-g065ec55e1d', path: path.join(userData, 'ffmpeg', 'bin', 'ffmpeg.exe'), source: 'managed' }
  };
  const calls = { fraglightHello: 0, gegenschlagHello: 0, obsVersion: 0 };
  const probe = createRuntimeDependencyProbe({
    root: appRoot,
    resourcesPath,
    userData,
    platform: 'win32',
    arch: 'x64',
    env: {},
    getSettings: () => ({ recordingHelperPath: helperDir }),
    getEnv: () => ({ cs2Dir }),
    getAssetsStatus: () => assetsStatus,
    fraglightHello: async () => {
      calls.fraglightHello++;
      return {
        protocol: 1,
        version: '0.28.0',
        features: ['record', 'autoStart', 'pov-target', 'assets', 'effects.v2', 'camera.v2', 'hud.none']
      };
    },
    gegenschlagHello: async () => {
      calls.gegenschlagHello++;
      return { engine: 'gegenschlag-engine', engineVersion: '0.1.0', protocol: 0, features: ['gsi', 'sessions', 'economy-ledger'] };
    },
    obsVersion: () => {
      calls.obsVersion++;
      return '33.0.3';
    }
  });
  return { temp, appRoot, resourcesPath, userData, cs2Dir, helperDir, manifest, probe, calls, setAssetsStatus: next => (assetsStatus = next), files: { parserFile, engineFile, povFile, gegFile, obsFile } };
}

test('probe helpers resolve bundled resources and parse local version strings', () => {
  assert.deepEqual(bundledCandidates('vendor/demoparser2/x.node', { root: '/repo', resourcesPath: '/res' }), [
    path.join('/repo', 'vendor', 'demoparser2', 'x.node')
  ]);
  assert.deepEqual(bundledCandidates('resources/recording-engine/a.exe', { root: '/repo', resourcesPath: '/res' }), [
    path.join('/res', 'recording-engine', 'a.exe'),
    path.join('/repo', 'build', 'recording-engine', 'a.exe')
  ]);
  assert.deepEqual(bundledCandidates('resources/replay/dust-replay', { root: '/repo', resourcesPath: '/res' }), [
    path.join('/res', 'replay', 'dust-replay'),
    path.join('/repo', 'replay', 'target', 'release', 'dust-replay')
  ]);
  assert.equal(parseFfmpegVersion('ffmpeg version 8.0.1 Copyright'), '8.0.1');
  assert.equal(parseFfmpegVersion('nonsense'), '');
  assert.equal(parseSteamInfVersion('/no/such/file'), '');
});

test('local probes report all manifest components with pinned hashes, versions and hello hooks (no network)', async () => {
  const fixture = makeProbeFixture();
  try {
    const results = await fixture.probe.probeAll(fixture.manifest, 'win32-x64', { includeHello: true });
    assert.deepEqual(Object.keys(results).sort(), fixture.manifest.dependencies.map(dep => dep.id).sort());
    assert.equal(results.demoparser2.ok, true);
    assert.equal(results.demoparser2.version, '0.42.0');
    assert.equal(results.demoparser2.sha256, sha(fs.readFileSync(fixture.files.parserFile)));
    assert.equal(results['fraglight-engine'].ok, true);
    assert.equal(results['fraglight-engine'].version, '0.28.0');
    assert.equal(results['fraglight-engine'].protocol, 1);
    assert(results['fraglight-engine'].features.includes('camera.v2'));
    assert.equal(results['pov-hook'].ok, true);
    assert.equal(results['pov-hook'].sha256, sha(Buffer.from('fake pov hook binary content')));
    assert.equal(results.hlae.ok, true);
    assert.equal(results.hlae.version, 'v2.193.2');
    assert.equal(results.ffmpeg.ok, true);
    assert.equal(results.ffmpeg.version, 'N-130505-g065ec55e1d');
    assert.equal(results['recording-helper'].ok, true);
    assert.equal(results.replay3d.ok, true);
    assert.equal(results.geometry.ok, true);
    assert.equal(results.cs2.ok, true);
    assert.equal(results.cs2.version, '14160');
    assert.equal(results['gegenschlag-engine'].ok, true);
    assert.equal(results['gegenschlag-engine'].version, '0.1.0');
    assert.equal(results['gegenschlag-engine'].protocol, 0);
    assert.equal(results.obs.ok, true);
    assert.equal(results.obs.version, '33.0.3');
    assert.equal(results['ocr-small'].ok, true);
    assert.equal(results['ocr-medium'].ok, true);
    assert.equal(results['ocr-mnn'].ok, false);
    assert.equal(results['ocr-mnn'].stub, true);
    assert.equal(fixture.calls.fraglightHello, 1);
    assert.equal(fixture.calls.gegenschlagHello, 1);
    assert.equal(fixture.calls.obsVersion, 1);

    const withoutHello = await fixture.probe.probeAll(fixture.manifest, 'win32-x64', { includeHello: false });
    assert.equal(withoutHello['fraglight-engine'].ok, true);
    assert.equal(withoutHello['fraglight-engine'].version, '0.28.0');
    assert.equal(withoutHello['fraglight-engine'].protocol, undefined);
    assert.equal(fixture.calls.fraglightHello, 1);
    assert.equal(fixture.calls.gegenschlagHello, 1);

    const derived = deriveAllStates({
      manifest: fixture.manifest,
      platformKey: 'win32-x64',
      probes: results,
      records: {
        hlae: { version: 'v2.193.2', sha256: 'a'.repeat(64), source: 'managed' },
        ffmpeg: { version: 'N-130505-g065ec55e1d', sha256: 'b'.repeat(64), source: 'managed' }
      }
    });
    assert.equal(derived.summary.byId['fraglight-engine'].state, 'ready');
    assert.equal(derived.summary.byId['pov-hook'].state, 'ready');
    assert.equal(derived.summary.byId.hlae.state, 'outdated', 'install archive sha differs from archive record until re-recorded by manager');
    assert.equal(derived.summary.byId['gegenschlag-engine'].state, 'ready');
    assert.equal(derived.summary.byId.obs.state, 'ready');
    assert.equal(derived.summary.byId['ocr-small'].state, 'ready');
    assert.equal(derived.summary.byId['ocr-mnn'].state, 'missing');
    assert.equal(derived.summary.byId['ocr-mnn'].optional, true);
    assert.equal(derived.summary.byId['ocr-mnn'].needsAction, false);

    assert.doesNotMatch(
      fs.readFileSync(path.join(root, 'src', 'lib', 'runtimeDependencyProbe.js'), 'utf8'),
      /require\(['"](?:https?|net|tls|dns)['"]\)|\bfetch\(/
    );
  } finally {
    fs.rmSync(fixture.temp, { recursive: true, force: true });
  }
});

test('probes surface missing files, hash/size drift and hello failures locally', async () => {
  const fixture = makeProbeFixture();
  try {
    fs.rmSync(fixture.files.povFile);
    let results = await fixture.probe.probeAll(fixture.manifest, 'win32-x64', { includeHello: false });
    assert.equal(results['fraglight-engine'].ok, false);
    assert.ok(results['fraglight-engine'].missingFiles.includes('pov/AfxHookSource2.dll'));
    assert.equal(results['pov-hook'].ok, false);
    assert.ok(results['pov-hook'].missingFiles.includes('AfxHookSource2.dll'));

    const fresh = makeProbeFixture();
    try {
      fs.writeFileSync(fresh.files.parserFile, 'tampered parser binary bytes');
      results = await fresh.probe.probeAll(fresh.manifest, 'win32-x64', { includeHello: false });
      assert.equal(results.demoparser2.ok, true);
      assert.notEqual(
        results.demoparser2.sha256,
        fresh.manifest.dependencies.find(dep => dep.id === 'demoparser2').targets['win32-x64'].sha256
      );
      const tamperedState = deriveDependencyState({
        manifest: fresh.manifest,
        id: 'demoparser2',
        platformKey: 'win32-x64',
        probe: results.demoparser2
      });
      assert.equal(tamperedState.state, 'incompatible');
      assert.equal(tamperedState.reason, 'sha256-mismatch');

      const badHello = createRuntimeDependencyProbe({
        root: fresh.appRoot,
        resourcesPath: fresh.resourcesPath,
        userData: fresh.userData,
        platform: 'win32',
        arch: 'x64',
        getSettings: () => ({ recordingHelperPath: fresh.helperDir }),
        getEnv: () => ({ cs2Dir: fresh.cs2Dir }),
        getAssetsStatus: () => ({ hlae: { installed: false }, ffmpeg: { installed: false } }),
        fraglightHello: async () => {
          throw new Error('handshake crashed');
        },
        gegenschlagHello: async () => ({ engineVersion: '0.1.0', protocol: 0, features: ['gsi'] })
      });
      const failed = await badHello.probeAll(fresh.manifest, 'win32-x64', { includeHello: true });
      assert.equal(failed['fraglight-engine'].incompatible, true);
      assert.equal(failed['fraglight-engine'].reason, 'hello-failed');
      assert.match(failed['fraglight-engine'].error, /handshake crashed/);
      assert.equal(failed.hlae.ok, false);
      assert.equal(failed.ffmpeg.ok, false);

      const missingCs2 = createRuntimeDependencyProbe({
        root: fresh.appRoot,
        resourcesPath: fresh.resourcesPath,
        userData: fresh.userData,
        platform: 'win32',
        arch: 'x64',
        getSettings: () => ({ recordingHelperPath: fresh.helperDir, cs2Dir: path.join(fresh.temp, 'missing-cs2') }),
        getEnv: () => ({}),
        getAssetsStatus: () => null,
        fraglightHello: async () => ({ version: '0.28.0', protocol: 1, features: [] }),
        gegenschlagHello: async () => ({ engineVersion: '0.1.0', protocol: 0, features: ['gsi'] })
      });
      const cs2Probe = await missingCs2.probeDependency(fresh.manifest, 'cs2', 'win32-x64');
      assert.equal(cs2Probe.ok, false);
    } finally {
      fs.rmSync(fresh.temp, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(fixture.temp, { recursive: true, force: true });
  }
});

test('probes use the centralized resolver and surface developer override warnings', async () => {
  const fixture = makeProbeFixture();
  try {
    const envEngineDir = path.join(fixture.temp, 'env-engine');
    const envEngine = writeFile(path.join(envEngineDir, 'fraglight-engine.exe'), 'fake env engine');
    writeFile(path.join(envEngineDir, 'LICENSE'), 'MIT');
    writeFile(path.join(envEngineDir, 'pov', 'AfxHookSource2.dll'), 'pov');
    writeFile(path.join(envEngineDir, 'manifest.json'), JSON.stringify({ version: '0.28.0', sha256: sha(Buffer.from('fake env engine')) }));
    const probe = createRuntimeDependencyProbe({
      root: fixture.appRoot,
      resourcesPath: fixture.resourcesPath,
      userData: fixture.userData,
      platform: 'win32',
      arch: 'x64',
      env: { DEMOLAB_RECORDING_ENGINE: envEngine },
      getSettings: () => ({}),
      getEnv: () => ({ cs2Dir: fixture.cs2Dir }),
      getAssetsStatus: () => ({
        hlae: { installed: true, version: 'v2.193.2', path: path.join(fixture.userData, 'hlae', 'HLAE.exe'), source: 'managed' },
        ffmpeg: { installed: true, version: 'N-130505-g065ec55e1d', path: path.join(fixture.userData, 'ffmpeg', 'bin', 'ffmpeg.exe'), source: 'managed' }
      }),
      fraglightHello: async () => ({ protocol: 1, version: '0.28.0', features: ['record', 'autoStart', 'pov-target', 'assets', 'effects.v2', 'camera.v2', 'hud.none'] }),
      gegenschlagHello: async () => ({ engineVersion: '0.1.0', protocol: 0, features: ['gsi', 'sessions', 'economy-ledger'] })
    });
    const result = await probe.probeDependency(fixture.manifest, 'fraglight-engine', 'win32-x64', { includeHello: true });
    assert.equal(result.ok, true);
    assert.equal(result.path, path.resolve(envEngine));
    assert(result.warnings.some(line => /Developer FragLight engine override in use/.test(line)));

    // HLAE override warnings survive the sidecar asset-status path too (not only the local fallback).
    const envHlaeDir = path.join(fixture.temp, 'env-hlae');
    fs.mkdirSync(envHlaeDir, { recursive: true });
    const hlaeProbe = createRuntimeDependencyProbe({
      root: fixture.appRoot,
      resourcesPath: fixture.resourcesPath,
      userData: fixture.userData,
      platform: 'win32',
      arch: 'x64',
      env: { DEMOLAB_HLAE_DIR: envHlaeDir },
      getSettings: () => ({}),
      getEnv: () => ({ cs2Dir: fixture.cs2Dir }),
      getAssetsStatus: () => ({
        hlae: { installed: true, version: 'v2.193.2', path: path.join(envHlaeDir, 'HLAE.exe'), source: 'custom' },
        ffmpeg: { installed: true, version: 'N-130505-g065ec55e1d', path: path.join(fixture.userData, 'ffmpeg', 'bin', 'ffmpeg.exe'), source: 'managed' }
      }),
      fraglightHello: async () => ({ protocol: 1, version: '0.28.0', features: ['record', 'autoStart', 'pov-target', 'assets', 'effects.v2', 'camera.v2', 'hud.none'] }),
      gegenschlagHello: async () => ({ engineVersion: '0.1.0', protocol: 0, features: ['gsi', 'sessions', 'economy-ledger'] })
    });
    const hlaeResult = await hlaeProbe.probeDependency(fixture.manifest, 'hlae', 'win32-x64');
    assert.equal(hlaeResult.ok, true);
    assert(hlaeResult.warnings.some(line => /Developer HLAE override in use/.test(line)));
  } finally {
    fs.rmSync(fixture.temp, { recursive: true, force: true });
  }
});

test('geometry probe accepts both legacy local caches and managed install markers, rejecting drift', async () => {
  const fixture = makeProbeFixture();
  try {
    const geometry = fixture.manifest.dependencies.find(dep => dep.id === 'geometry');
    const expectedSha = geometry.targets['win32-x64'].sha256;
    const dir = path.join(fixture.userData, 'geometry');
    // Existing local cache (legacy manifest.json) keeps working (covered in the main probe test).
    let probe = await fixture.probe.probeDependency(fixture.manifest, 'geometry', 'win32-x64');
    assert.equal(probe.ok, true);
    assert.equal(probe.source, 'local-cache');

    fs.rmSync(path.join(dir, 'manifest.json'));
    fs.writeFileSync(
      path.join(dir, '.demolab-install.json'),
      JSON.stringify({ schema: 1, id: 'geometry', version: '2000955', sha256: expectedSha })
    );
    probe = await fixture.probe.probeDependency(fixture.manifest, 'geometry', 'win32-x64');
    assert.equal(probe.ok, true);
    assert.equal(probe.source, 'managed');
    assert.equal(probe.sha256, expectedSha);
    assert.equal(probe.version, '2000955');

    fs.writeFileSync(
      path.join(dir, '.demolab-install.json'),
      JSON.stringify({ schema: 1, id: 'geometry', version: '2000955', sha256: 'f'.repeat(64) })
    );
    probe = await fixture.probe.probeDependency(fixture.manifest, 'geometry', 'win32-x64');
    assert.equal(probe.ok, false);
    assert.ok(probe.missingFiles.includes('.demolab-install.json'));

    fs.writeFileSync(
      path.join(dir, '.demolab-install.json'),
      JSON.stringify({ schema: 1, id: 'geometry', version: '2000000', sha256: expectedSha })
    );
    probe = await fixture.probe.probeDependency(fixture.manifest, 'geometry', 'win32-x64');
    assert.equal(probe.ok, false);
  } finally {
    fs.rmSync(fixture.temp, { recursive: true, force: true });
  }
});
