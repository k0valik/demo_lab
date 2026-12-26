const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  resolveRuntimePath,
  resolveAllRuntimePaths,
  resolveParser,
  geometryDirFor,
  helperCandidates,
  overrideWarnings,
  ENV_OVERRIDES
} = require('../src/lib/runtimePaths');
const { resolveHlaeDir, overrideWarning: hlaeOverrideWarning } = require('../src/lib/recordingAssets');
const ffmpeg = require('../src/lib/ffmpeg');
const { resolveEnginePathInfo: resolveFraglightInfo } = require('../src/lib/recordingEngine');
const { resolveRecordingHelperInfo } = require('../src/lib/recordingHelper');
const { resolveEnginePathInfo: resolveGegenschlagInfo } = require('../src/lib/gegenschlagEngine');
const { Replay3d } = require('../src/lib/replay3d');

const root = path.join(__dirname, '..');
const tempDir = prefix => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const write = (file, content = 'x') => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
};
const mkdir = dir => {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
const chmodExec = file => {
  fs.chmodSync(file, 0o755);
  return file;
};

function withTemp(fn) {
  const dir = tempDir('demolab-paths-');
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const base = (dir, extra = {}) => ({
  repoRoot: path.join(dir, 'repo'),
  resourcesPath: path.join(dir, 'resources'),
  userData: path.join(dir, 'userdata'),
  platform: 'linux',
  arch: 'x64',
  env: {},
  settings: {},
  ...extra
});

test('env overrides and degraded env vars are ordered first and warned without silent fallback', () => {
  withTemp(dir => {
    const envFile = chmodExec(write(path.join(dir, 'repo', 'env-ffmpeg')));
    const managed = chmodExec(write(path.join(dir, 'userdata', 'ffmpeg', 'bin', 'ffmpeg')));
    const opts = base(dir);
    let info = resolveRuntimePath('ffmpeg', { ...opts, envOverride: envFile });
    assert.equal(info.path, envFile);
    assert.equal(info.tier, 'env');
    assert.equal(info.source, 'DEMOLAB_FFMPEG_PATH');
    assert.match(info.warning, /Developer FFmpeg override in use/);

    // Missing env override falls back to managed, but the warning stays visible.
    info = resolveRuntimePath('ffmpeg', { ...opts, envOverride: path.join(dir, 'missing-ffmpeg') });
    assert.equal(info.path, managed);
    assert.equal(info.tier, 'managed');
    assert.match(info.warning, /not found; falling back/);
  });
});

test('ffmpeg precedence: env > managed (FFmpeg-Builds layout then legacy flat) > dev build > system; no packaged resources', () => {
  withTemp(dir => {
    const opts = base(dir);
    const managed = path.join(dir, 'userdata', 'ffmpeg', 'bin', 'ffmpeg');
    const flat = path.join(dir, 'userdata', 'ffmpeg', 'ffmpeg');
    const dev = path.join(dir, 'repo', 'build', 'ffmpeg', 'ffmpeg');
    const system = chmodExec(write(path.join(dir, 'bin', 'ffmpeg')));
    const bundled = chmodExec(write(path.join(dir, 'resources', 'ffmpeg', 'ffmpeg')));
    chmodExec(write(managed));
    chmodExec(write(flat));
    chmodExec(write(dev));
    const pathEnv = path.dirname(system);
    const shared = { ...opts, pathEnv };
    assert.equal(resolveRuntimePath('ffmpeg', shared).path, managed);
    assert.equal(resolveRuntimePath('ffmpeg', shared).tier, 'managed');
    fs.rmSync(managed);
    const legacy = resolveRuntimePath('ffmpeg', shared);
    assert.equal(legacy.path, flat);
    assert.equal(legacy.tier, 'managed');
    assert.match(legacy.candidates.find(item => item.path === flat).label, /legacy layout/);
    fs.rmSync(flat);
    assert.equal(resolveRuntimePath('ffmpeg', shared).path, dev);
    assert.equal(resolveRuntimePath('ffmpeg', shared).tier, 'dev');
    fs.rmSync(dev);
    const sys = resolveRuntimePath('ffmpeg', shared);
    assert.equal(sys.path, system);
    assert.equal(sys.tier, 'system');
    assert.notEqual(sys.path, bundled, 'packaged resources/ffmpeg is never used');
    assert.equal(ffmpeg.resolve('', shared), system, 'ffmpeg.resolve consumes the same resolver');
    const missingOpts = { ...shared, pathEnv: path.join(dir, 'empty'), skipPath: false, isExecutable: () => false };
    assert.equal(resolveRuntimePath('ffmpeg', missingOpts).path, '');
    assert.equal(ffmpeg.resolve('', missingOpts), null);

    // Legacy saved path settings are ignored (never candidates) and warned.
    chmodExec(write(managed));
    const legacyInfo = resolveRuntimePath('ffmpeg', { ...opts, settings: { ffmpegPath: '/old/ffmpeg' } });
    assert.equal(legacyInfo.path, managed);
    assert.match(legacyInfo.warning, /Saved FFmpeg path setting is ignored/);
    assert.match(ffmpeg.overrideWarning({ settings: { ffmpegPath: '/old' }, env: {}, userData: opts.userData, platform: 'linux' }), /Saved FFmpeg path setting is ignored/);
    assert.match(ffmpeg.overrideWarning({ settings: {}, env: { DEMOLAB_FFMPEG_PATH: '/dev-ffmpeg' }, userData: opts.userData, platform: 'linux' }), /Developer FFmpeg override in use/);
  });
});

test('HLAE precedence: env > managed install > dev tools/build > managed install target; legacy settings ignored', () => {
  withTemp(dir => {
    const opts = base(dir);
    const managed = path.join(dir, 'userdata', 'hlae');
    const writeHlae = dirPath => {
      write(path.join(dirPath, 'HLAE.exe'));
      write(path.join(dirPath, 'x64', 'AfxHookSource2.dll'));
    };
    // Empty managed folder is still returned as the install target.
    mkdir(managed);
    const missingInstall = resolveRuntimePath('hlae', opts);
    assert.equal(missingInstall.path, managed);
    assert.equal(missingInstall.tier, 'managed');
    assert.equal(missingInstall.candidates.find(item => item.path === managed).tier, 'managed');
    const tools = mkdir(path.join(dir, 'repo', 'tools', 'hlae'));
    writeHlae(tools);
    assert.equal(resolveRuntimePath('hlae', opts).path, tools);
    const dev = mkdir(path.join(dir, 'repo', 'build', 'hlae'));
    writeHlae(dev);
    fs.rmSync(tools, { recursive: true, force: true });
    assert.equal(resolveRuntimePath('hlae', opts).path, dev);
    writeHlae(managed);
    assert.equal(resolveRuntimePath('hlae', opts).path, managed);
    // Packaged resources/hlae is never used.
    const packaged = mkdir(path.join(dir, 'resources', 'hlae'));
    writeHlae(packaged);
    fs.rmSync(managed, { recursive: true, force: true });
    assert.equal(resolveRuntimePath('hlae', opts).path, dev);
    const envDir = path.join(dir, 'env-hlae');
    assert.equal(resolveRuntimePath('hlae', { ...opts, env: { DEMOLAB_HLAE_DIR: envDir } }).path, envDir);
    assert.equal(resolveHlaeDir({ ...opts, env: { DEMOLAB_HLAE_DIR: envDir } }), envDir);
    const legacy = resolveRuntimePath('hlae', { ...opts, settings: { hlae: { path: '/old' } } });
    assert.match(legacy.warning, /Saved HLAE folder setting is ignored/);
    assert.match(
      hlaeOverrideWarning({ settings: { hlae: { path: '/old' } }, env: {}, userData: opts.userData }),
      /Saved HLAE folder setting is ignored/
    );
  });
});

test('FragLight engine precedence: env > managed > legacy settings > packaged > dev build/tools; wrappers agree', () => {
  withTemp(dir => {
    const opts = base(dir);
    const name = 'fraglight-engine';
    const managed = write(path.join(dir, 'userdata', 'dependencies', 'fraglight-engine', name));
    const settingsFile = write(path.join(dir, 'settings-engine'));
    const packaged = write(path.join(dir, 'resources', 'recording-engine', name));
    const devBuild = write(path.join(dir, 'repo', 'build', 'recording-engine', name));
    const envFile = write(path.join(dir, 'env-engine'));
    const step = extra => resolveRuntimePath('fraglight', { ...opts, ...extra });
    assert.equal(step({ env: { DEMOLAB_RECORDING_ENGINE: envFile } }).path, envFile);
    assert.equal(step({ settings: { recordingEnginePath: settingsFile } }).path, managed);
    fs.rmSync(managed);
    assert.equal(step({ settings: { recordingEnginePath: settingsFile } }).path, settingsFile);
    assert.match(step({ settings: { recordingEnginePath: settingsFile } }).warning, /Developer FragLight engine setting override in use/);
    fs.rmSync(settingsFile);
    assert.equal(step({}).path, packaged);
    fs.rmSync(packaged);
    assert.equal(step({}).path, devBuild);
    const wrapper = resolveFraglightInfo({
      settings: {},
      env: {},
      resourcesPath: opts.resourcesPath,
      repoRoot: opts.repoRoot,
      platform: opts.platform
    });
    assert.equal(wrapper.path, devBuild);
    fs.rmSync(devBuild);
    const missing = resolveFraglightInfo({
      settings: {},
      env: {},
      resourcesPath: path.join(dir, 'missing-res'),
      repoRoot: path.join(dir, 'empty-repo'),
      platform: 'linux'
    });
    assert.equal(missing.path, null);
    assert.match(missing.error, /Recording engine \(fraglight-engine\) was not found/);
  });
});

test('recording helper candidates order env > managed > settings > packaged > dev and validate full layout', () => {
  withTemp(dir => {
    const opts = base(dir);
    const makeHelper = (dirPath, platform) => {
      const node = platform === 'win32' ? 'node.exe' : 'node';
      write(path.join(dirPath, node));
      write(path.join(dirPath, 'scripts', 'hud.cjs'));
      write(path.join(dirPath, 'node_modules', '@laihoe', 'demoparser2', 'index.js'));
      write(path.join(dirPath, 'node_modules', '@laihoe', 'demoparser2', 'package.json'));
      write(path.join(dirPath, 'node_modules', '@laihoe', 'demoparser2-win32-x64-msvc', 'demoparser2.win32-x64-msvc.node'));
      write(path.join(dirPath, 'node_modules', '@laihoe', 'demoparser2-win32-x64-msvc', 'package.json'));
      return dirPath;
    };
    const envDir = makeHelper(path.join(dir, 'env-helper'), 'win32');
    const managedDir = makeHelper(path.join(dir, 'userdata', 'dependencies', 'recording-helper'), 'win32');
    const settingsDir = makeHelper(path.join(dir, 'settings-helper'), 'win32');
    const packagedDir = makeHelper(path.join(dir, 'resources', 'recording-helper'), 'win32');
    const devDir = makeHelper(path.join(dir, 'repo', 'build', 'recording-helper'), 'win32');
    const resolve = extra =>
      resolveRecordingHelperInfo({
        ...opts,
        platform: 'win32',
        ...extra
      });
    assert.equal(resolve({ env: { DEMOLAB_RECORDING_HELPER_DIR: envDir }, settings: { recordingHelperPath: settingsDir } }).helper.parserDir, envDir);
    assert.equal(resolve({ settings: { recordingHelperPath: settingsDir } }).helper.parserDir, managedDir);
    fs.rmSync(managedDir, { recursive: true, force: true });
    assert.equal(resolve({ settings: { recordingHelperPath: settingsDir } }).helper.parserDir, settingsDir);
    fs.rmSync(settingsDir, { recursive: true, force: true });
    assert.equal(resolve({}).helper.parserDir, packagedDir);
    fs.rmSync(packagedDir, { recursive: true, force: true });
    assert.equal(resolve({}).helper.parserDir, devDir);
    assert.deepEqual(
      helperCandidates({ ...opts, env: { DEMOLAB_RECORDING_HELPER_DIR: envDir } }).candidates.map(item => item.tier),
      expectTiers(['env', 'managed', 'bundled', 'dev'])
    );
    const missing = resolve({ resourcesPath: path.join(dir, 'none'), repoRoot: path.join(dir, 'empty') });
    assert.equal(missing.helper, null);
    assert.match(missing.error, /Recording helper was not found/);
  });
});

function expectTiers(tiers) {
  return tiers;
}

test('Gegenschlag engine precedence: env > managed > legacy settings > packaged > dev/tools/sibling', () => {
  withTemp(dir => {
    const opts = base(dir);
    const name = 'gegenschlag-engine';
    const sibling = write(path.join(dir, 'Gegenschlag', 'target', 'debug', name));
    const siblingRelease = write(path.join(dir, 'Gegenschlag', 'target', 'release', name));
    const tools = write(path.join(dir, 'repo', 'tools', 'gegenschlag-engine', name));
    const dev = write(path.join(dir, 'repo', 'build', 'gegenschlag-engine', name));
    const packaged = write(path.join(dir, 'resources', 'gegenschlag-engine', name));
    const settingsFile = write(path.join(dir, 'settings-geg'));
    const managed = write(path.join(dir, 'userdata', 'dependencies', 'gegenschlag-engine', name));
    const envFile = write(path.join(dir, 'env-geg'));
    const step = extra => resolveRuntimePath('gegenschlag', { ...opts, ...extra });
    assert.equal(step({ env: { DEMOLAB_GEGENSCHLAG_ENGINE: envFile } }).path, envFile);
    assert.equal(step({ settings: { gegenschlagEnginePath: settingsFile } }).path, managed);
    fs.rmSync(managed);
    const fromSettings = resolveGegenschlagInfo({ ...opts, settings: { gegenschlagEnginePath: settingsFile } });
    assert.equal(fromSettings.path, settingsFile);
    assert.match(fromSettings.warning, /Developer Gegenschlag engine setting override in use/);
    fs.rmSync(settingsFile);
    assert.equal(step({}).path, packaged);
    fs.rmSync(packaged);
    assert.equal(step({}).path, dev);
    fs.rmSync(dev);
    assert.equal(step({}).path, tools);
    fs.rmSync(tools);
    assert.equal(step({}).path, siblingRelease);
    fs.rmSync(siblingRelease);
    assert.equal(step({}).path, sibling);
    fs.rmSync(sibling);
    const missing = resolveGegenschlagInfo({ ...opts, resourcesPath: path.join(dir, 'none'), repoRoot: path.join(dir, 'empty') });
    assert.equal(missing.path, null);
    assert.match(missing.error, /Gegenschlag engine \(gegenschlag-engine\) was not found/);
  });
});

test('3D replay, parser, OBS and geometry use the shared resolver and agree with consumers', () => {
  withTemp(dir => {
    const opts = base(dir);
    const replayName = 'dust-replay';
    const devReplay = write(path.join(dir, 'repo', 'replay', 'target', 'release', replayName));
    const packagedReplay = write(path.join(dir, 'resources', 'replay', replayName));
    const managedReplay = write(path.join(dir, 'userdata', 'dependencies', 'replay3d', replayName));
    assert.equal(resolveRuntimePath('replay3d', opts).path, managedReplay);
    const viewer = new Replay3d({ root: opts.repoRoot, resources: null, userData: opts.userData, platform: 'linux', env: {} });
    assert.equal(viewer.exe(), managedReplay);
    fs.rmSync(managedReplay);
    assert.equal(resolveRuntimePath('replay3d', opts).path, packagedReplay);
    const packagedViewer = new Replay3d({ root: opts.repoRoot, resources: opts.resourcesPath, platform: 'linux', env: {} });
    assert.equal(packagedViewer.exe(), packagedReplay);
    fs.rmSync(packagedReplay);
    assert.equal(resolveRuntimePath('replay3d', opts).path, devReplay);

    // Parser env override is explicit + warned; vendored parser remains bundled default.
    const parserNpm = resolveParser({
      repoRoot: opts.repoRoot,
      platform: 'linux',
      arch: 'x64',
      env: { DEMOLAB_PARSER: 'npm' }
    });
    assert.equal(parserNpm.source, 'npm');
    assert.equal(parserNpm.tier, 'env');
    assert.match(parserNpm.warning, /Developer parser override in use/);
    const vendoredFile = write(path.join(dir, 'repo', 'vendor', 'demoparser2', 'demoparser2.linux-x64-gnu.node'));
    const parserVendored = resolveParser({ repoRoot: opts.repoRoot, platform: 'linux', arch: 'x64', env: {} });
    assert.equal(parserVendored.source, 'vendored');
    assert.equal(parserVendored.path, vendoredFile);

    // OBS: env > managed > system external.
    const sysObs = write(path.join(dir, 'usr', 'bin', 'obs'));
    const managedObs = write(path.join(dir, 'userdata', 'dependencies', 'obs', 'obs-studio', 'bin', 'obs'));
    const envObs = write(path.join(dir, 'custom-obs'));
    assert.equal(resolveRuntimePath('obs', { ...opts, env: { GEGENSCHLAG_OBS_EXE: envObs } }).path, envObs);
    assert.match(resolveRuntimePath('obs', { ...opts, env: { GEGENSCHLAG_OBS_EXE: envObs } }).warning, /Developer OBS override in use/);
    assert.equal(resolveRuntimePath('obs', opts).path, managedObs);
    fs.rmSync(managedObs);
    const sysInfo = resolveRuntimePath('obs', { ...opts, env: {}, pathEnv: path.dirname(sysObs) });
    // Known Linux locations are checked before PATH; both are system/external candidates.
    assert.equal(sysInfo.tier, 'external');
    assert.equal(sysInfo.path.endsWith('/obs'), true);

    // Geometry cache path is centralized.
    assert.equal(geometryDirFor({ userData: opts.userData }), path.join(opts.userData, 'geometry'));
    assert.equal(resolveRuntimePath('geometry', opts).path, path.join(opts.userData, 'geometry'));
  });
});

test('resolveAllRuntimePaths and overrideWarnings expose every component without throwing', () => {
  withTemp(dir => {
    const opts = base(dir, {
      env: { DEMOLAB_HLAE_DIR: path.join(dir, 'h'), DEMOLAB_RECORDING_ENGINE: path.join(dir, 'e') },
      settings: { recordingHelperPath: path.join(dir, 'helper') }
    });
    const all = resolveAllRuntimePaths(opts);
    assert.deepEqual(Object.keys(all).sort(), [
      'ffmpeg',
      'fraglight',
      'gegenschlag',
      'geometry',
      'hlae',
      'obs',
      'parser',
      'recording-helper',
      'replay3d'
    ]);
    for (const [kind, info] of Object.entries(all)) {
      assert.equal(info.kind, kind);
      assert.ok(Array.isArray(info.warnings));
    }
    const warnings = overrideWarnings(opts);
    assert(warnings.some(line => /Developer HLAE override in use/.test(line)));
    assert(warnings.some(line => /Developer FragLight engine override in use/.test(line)));
    assert(warnings.some(line => /Developer recording helper setting override in use/.test(line)));
  });
});

test('override env keys are documented per component', () => {
  assert.equal(ENV_OVERRIDES.hlae, 'DEMOLAB_HLAE_DIR');
  assert.equal(ENV_OVERRIDES.ffmpeg, 'DEMOLAB_FFMPEG_PATH');
  assert.equal(ENV_OVERRIDES.fraglight, 'DEMOLAB_RECORDING_ENGINE');
  assert.equal(ENV_OVERRIDES['recording-helper'], 'DEMOLAB_RECORDING_HELPER_DIR');
  assert.equal(ENV_OVERRIDES.gegenschlag, 'DEMOLAB_GEGENSCHLAG_ENGINE');
  assert.equal(ENV_OVERRIDES.obs, 'GEGENSCHLAG_OBS_EXE');
  assert.equal(ENV_OVERRIDES.parser, 'DEMOLAB_PARSER');
});
