const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  PIN,
  verifyPin,
  binaryName,
  resolveForkDir,
  resolveStageDir,
  verifyForkCheckout,
  resolvePovSource,
  stageRecordingEngine,
  verifyStagedRecordingEngine,
  ensureStagedRecordingEngine,
  parseCli,
  sha256,
  POV_DIR_NAME,
  POV_REQUIRED_FILES,
  PINS_RELATIVE_PATH
} = require('../scripts/recording-engine');
const { resolveEnginePath } = require('../src/lib/recordingEngine');

const root = path.join(__dirname, '..');
const tempDir = prefix => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

function createLicense(repoRoot) {
  const dir = path.join(repoRoot, 'vendor', 'fraglight');
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(root, 'vendor', 'fraglight', 'LICENSE'), path.join(dir, 'LICENSE'));
}

function writeForkBinary(forkDir, platform = 'win32', content = 'fake sidecar binary') {
  const file = path.join(forkDir, 'target', 'release', platform === 'win32' ? 'fraglight-engine.exe' : 'fraglight-engine');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

function writeForkPov(
  forkDir,
  { hook = 'fake afx hook dll', license = 'HLAE MIT license', readme = '# pov hook', patch = 'patch diff', pins = true } = {}
) {
  const dir = path.join(forkDir, 'res', POV_DIR_NAME);
  fs.mkdirSync(dir, { recursive: true });
  if (hook !== null) fs.writeFileSync(path.join(dir, 'AfxHookSource2.dll'), hook);
  if (license !== null) fs.writeFileSync(path.join(dir, 'LICENSE-HLAE.txt'), license);
  if (readme !== null) fs.writeFileSync(path.join(dir, 'README.md'), readme);
  if (patch !== null) fs.writeFileSync(path.join(dir, 'clipforge-parts.patch'), patch);
  if (pins !== false) {
    const pinsPath = path.join(forkDir, PINS_RELATIVE_PATH);
    fs.mkdirSync(path.dirname(pinsPath), { recursive: true });
    const hash = hook !== null ? require('node:crypto').createHash('sha256').update(hook).digest('hex') : '0'.repeat(64);
    fs.writeFileSync(pinsPath, JSON.stringify({ schema: 1, pov: { sha256: hash } }, null, 2));
  }
  return dir;
}

function gitStub(commit = PIN.commit) {
  const calls = [];
  const runGit = args => {
    calls.push(args);
    return `${commit}\n`;
  };
  runGit.calls = calls;
  return runGit;
}

test('pov hook source requires AfxHookSource2.dll and LICENSE-HLAE.txt from the pinned checkout', () => {
  const temp = tempDir('demolab-fraglight-pov-');
  try {
    const forkDir = path.join(temp, 'FragLight');
    fs.mkdirSync(forkDir, { recursive: true });
    assert.throws(() => resolvePovSource({ forkDir }), /patched pov hook directory not found/);
    writeForkPov(forkDir, { license: null });
    assert.throws(() => resolvePovSource({ forkDir }), /LICENSE-HLAE\.txt/);
    writeForkPov(forkDir);
    assert.deepEqual(resolvePovSource({ forkDir }).names.sort(), [
      'AfxHookSource2.dll',
      'LICENSE-HLAE.txt',
      'README.md',
      'clipforge-parts.patch'
    ]);
    assert(POV_REQUIRED_FILES.includes('AfxHookSource2.dll'));
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('FragLight pin records exact fork revision, sidecar crate/binary, targets and build metadata', () => {
  assert.doesNotThrow(() => verifyPin(PIN));
  assert.equal(PIN.repository, 'k0vaclanker/FragLight');
  assert.equal(PIN.source, 'https://github.com/k0vaclanker/FragLight');
  assert.match(PIN.commit, /^[0-9a-f]{40}$/);
  assert.equal(PIN.commit, '8de9990bfd3c14c33771028feb99509e2a8f7e96');
  assert.equal(PIN.version, '0.28.0');
  assert.equal(PIN.crate, 'fraglight-engine');
  assert.equal(PIN.workspaceMember, 'sidecar');
  assert.equal(PIN.binary, 'fraglight-engine');
  assert.equal(PIN.license, 'MIT');
  assert.equal(PIN.rustToolchain, '1.100.1');
  assert.equal(PIN.buildCommand, 'cargo build --release -p fraglight-engine');
  assert.deepEqual(PIN.features, ['record', 'autoStart', 'pov-target', 'assets', 'effects.v2', 'camera.v2', 'hud.none']);
  assert.equal(PIN.targets.win32.arch, 'x64');
  assert.equal(PIN.targets.win32.triple, 'x86_64-pc-windows-msvc');
  assert.equal(PIN.targets.win32.artifact, 'target/release/fraglight-engine.exe');
  assert.equal(PIN.targets.win32.fileName, 'fraglight-engine.exe');
  assert.equal(PIN.targets.linux.artifact, 'target/release/fraglight-engine');
  assert.equal(PIN.targets.linux.fileName, 'fraglight-engine');
  assert.equal(PIN.targets.linux.optional, true);
  assert.equal(binaryName('win32'), 'fraglight-engine.exe');
  assert.equal(binaryName('linux'), 'fraglight-engine');

  assert.throws(() => verifyPin({ ...PIN, commit: '108215a' }), /40-character/);
  assert.throws(() => verifyPin({ ...PIN, rustToolchain: '1.100' }), /exact x\.y\.z/);
  assert.throws(() => verifyPin({ ...PIN, source: 'https://example.com/fork' }), /fork GitHub URL/);
  assert.throws(() => verifyPin({ ...PIN, targets: { linux: PIN.targets.linux } }), /win32 target is required/);
  assert.throws(() => verifyPin({ ...PIN, targets: { win32: { ...PIN.targets.win32, fileName: 'other.exe' } } }), /fileName/);

  const license = fs.readFileSync(path.join(root, 'vendor', 'fraglight', 'LICENSE'), 'utf8');
  assert.match(license, /MIT License/);
  const notices = fs.readFileSync(path.join(root, 'THIRD-PARTY-NOTICES.md'), 'utf8');
  assert.match(notices, /vendor\/fraglight\/PIN\.json/);
  assert(notices.includes(PIN.commit), 'third-party notices record the pinned FragLight commit');
  assert(!fs.existsSync(path.join(root, 'vendor', 'fraglight', 'fraglight-engine.exe')));
});

test('resolveForkDir prefers explicit forkDir, FRAGLIGHT_DIR and the sibling checkout', () => {
  const temp = tempDir('demolab-fraglight-dir-');
  try {
    const repoRoot = path.join(temp, 'demo_lab-pack');
    fs.mkdirSync(repoRoot, { recursive: true });
    assert.equal(resolveForkDir({ repoRoot, env: {} }), path.resolve(repoRoot, '..', 'FragLight'));
    const envDir = path.join(temp, 'env-fork');
    assert.equal(resolveForkDir({ repoRoot, env: { FRAGLIGHT_DIR: envDir } }), path.resolve(envDir));
    assert.equal(
      resolveForkDir({ repoRoot, env: { FRAGLIGHT_DIR: envDir }, forkDir: path.join(temp, 'explicit-fork') }),
      path.resolve(temp, 'explicit-fork')
    );
    assert.equal(resolveStageDir({ repoRoot }), path.join(repoRoot, 'build', 'recording-engine'));
    assert.equal(resolveStageDir({ repoRoot, stageDir: path.join(temp, 'custom-stage') }), path.resolve(temp, 'custom-stage'));
    assert.deepEqual(parseCli(['--verify', '--platform=win32']), { mode: 'verify', platform: 'win32' });
    assert.deepEqual(parseCli(['--verify', '--platform', 'win32']), { mode: 'verify', platform: 'win32' });
    assert.deepEqual(parseCli(['--stage']), { mode: 'stage', platform: process.platform });
    assert.throws(() => parseCli(['--stage', '--platform']), /requires a platform value/);
    assert.throws(() => parseCli(['--stage', '--platform=']), /requires a platform value/);
    assert.throws(() => parseCli(['--stage', '--platform', '--verify']), /requires a platform value/);
    assert.throws(() => parseCli(['--stage', '--platform=win32', '--platform', 'linux']), /Conflicting --platform values/);
    assert.throws(() => parseCli(['--stage', '--platform=darwin']), /No pinned FragLight sidecar target/);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('stageRecordingEngine copies the pinned binary/license and verifyStagedRecordingEngine validates it', () => {
  const temp = tempDir('demolab-fraglight-stage-');
  try {
    const repoRoot = path.join(temp, 'repo');
    const forkDir = path.join(temp, 'FragLight');
    const stageDir = path.join(repoRoot, 'build', 'recording-engine');
    createLicense(repoRoot);
    const source = writeForkBinary(forkDir, 'win32', 'fake sidecar binary');
    writeForkPov(forkDir);
    const runGit = gitStub();
    const logs = [];
    const staged = stageRecordingEngine({
      repoRoot,
      forkDir,
      stageDir,
      platform: 'win32',
      runGit,
      log: message => logs.push(message)
    });
    assert.equal(runGit.calls[0][0], '-C');
    assert.equal(runGit.calls[0][1], path.resolve(forkDir));
    assert.deepEqual(runGit.calls[0].slice(2), ['rev-parse', 'HEAD']);
    assert.equal(staged.path, path.join(stageDir, 'fraglight-engine.exe'));
    assert.equal(staged.sourcePath, source);
    assert.equal(staged.platform, 'win32');
    assert.equal(staged.binary, 'fraglight-engine.exe');
    assert.equal(staged.commit, PIN.commit);
    assert.equal(staged.version, PIN.version);
    assert.equal(staged.size, fs.statSync(source).size);
    assert.equal(staged.sha256, sha256(source));
    assert.equal(fs.readFileSync(staged.path, 'utf8'), 'fake sidecar binary');
    assert(fs.existsSync(path.join(stageDir, 'LICENSE')));
    const povDir = path.join(stageDir, POV_DIR_NAME);
    assert.deepEqual(fs.readdirSync(povDir).sort(), [
      'AfxHookSource2.dll',
      'LICENSE-HLAE.txt',
      'README.md',
      'clipforge-parts.patch'
    ]);
    assert.equal(fs.readFileSync(path.join(povDir, 'AfxHookSource2.dll'), 'utf8'), 'fake afx hook dll');
    assert.equal(staged.povDir, povDir);
    const manifest = JSON.parse(fs.readFileSync(path.join(stageDir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.commit, PIN.commit);
    assert.equal(manifest.rustToolchain, PIN.rustToolchain);
    assert.equal(manifest.sha256, staged.sha256);
    assert.equal(manifest.pov.dir, POV_DIR_NAME);
    assert.equal(manifest.pov.hook, `${POV_DIR_NAME}/AfxHookSource2.dll`);
    assert.equal(manifest.pov.sha256, sha256(path.join(povDir, 'AfxHookSource2.dll')));
    assert.equal(manifest.pov.pinnedSha256, manifest.pov.sha256);
    assert.deepEqual(Object.keys(manifest.pov.files).sort(), [
      'AfxHookSource2.dll',
      'LICENSE-HLAE.txt',
      'README.md',
      'clipforge-parts.patch'
    ]);
    for (const name of Object.keys(manifest.pov.files)) {
      assert.equal(manifest.pov.files[name].sha256, sha256(path.join(povDir, name)));
      assert.equal(manifest.pov.files[name].size, fs.statSync(path.join(povDir, name)).size);
    }
    assert(logs.some(line => /staged fraglight-engine\.exe/.test(line)));
    assert(logs.some(line => /pov\/AfxHookSource2\.dll/.test(line)));

    const verified = verifyStagedRecordingEngine({ repoRoot, stageDir, platform: 'win32' });
    assert.equal(verified.path, staged.path);
    assert.equal(verified.commit, PIN.commit);
    assert.equal(verified.sha256, staged.sha256);
    assert.equal(verified.povDir, povDir);
    assert.equal(verified.pov.sha256, manifest.pov.sha256);

    fs.writeFileSync(staged.path, 'tampered bytes');
    assert.throws(() => verifyStagedRecordingEngine({ repoRoot, stageDir, platform: 'win32' }), /checksum mismatch/);

    fs.writeFileSync(staged.path, 'fake sidecar binary');
    fs.writeFileSync(path.join(povDir, 'AfxHookSource2.dll'), 'tampered hook');
    assert.throws(() => verifyStagedRecordingEngine({ repoRoot, stageDir, platform: 'win32' }), /pov checksum mismatch/);
    fs.writeFileSync(path.join(povDir, 'AfxHookSource2.dll'), 'fake afx hook dll');
    fs.writeFileSync(path.join(stageDir, 'manifest.json'), JSON.stringify({ ...manifest, commit: '0'.repeat(40) }));
    assert.throws(() => verifyStagedRecordingEngine({ repoRoot, stageDir, platform: 'win32' }), /expected pinned commit/);

    fs.rmSync(path.join(stageDir, 'manifest.json'));
    assert.throws(
      () => verifyStagedRecordingEngine({ repoRoot, stageDir, platform: 'win32' }),
      /manifest is missing/
    );
    fs.writeFileSync(path.join(stageDir, 'manifest.json'), JSON.stringify({ ...manifest, version: '9.9.9' }));
    assert.throws(
      () => verifyStagedRecordingEngine({ repoRoot, stageDir, platform: 'win32' }),
      /manifest version 9\.9\.9 does not match pinned version/
    );
    fs.writeFileSync(path.join(stageDir, 'manifest.json'), JSON.stringify({ ...manifest, pov: undefined }));
    assert.throws(() => verifyStagedRecordingEngine({ repoRoot, stageDir, platform: 'win32' }), /missing pov hook checksums/);
    fs.writeFileSync(
      path.join(stageDir, 'manifest.json'),
      JSON.stringify({ ...manifest, pov: { ...manifest.pov, pinnedSha256: '0'.repeat(64) } })
    );
    assert.throws(() => verifyStagedRecordingEngine({ repoRoot, stageDir, platform: 'win32' }), /does not match the FragLight assets\/PINS\.json pin/);
    fs.rmSync(path.join(stageDir, 'manifest.json'));

    fs.rmSync(path.join(stageDir, 'LICENSE'));
    assert.throws(() => verifyStagedRecordingEngine({ repoRoot, stageDir, platform: 'win32' }), /license is missing/);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('stageRecordingEngine stages the optional Linux binary name', () => {
  const temp = tempDir('demolab-fraglight-linux-');
  try {
    const repoRoot = path.join(temp, 'repo');
    const forkDir = path.join(temp, 'FragLight');
    const stageDir = path.join(repoRoot, 'build', 'recording-engine');
    createLicense(repoRoot);
    writeForkBinary(forkDir, 'linux', 'fake linux sidecar');
    writeForkPov(forkDir);
    const staged = stageRecordingEngine({
      repoRoot,
      forkDir,
      stageDir,
      platform: 'linux',
      runGit: gitStub()
    });
    assert.equal(staged.path, path.join(stageDir, 'fraglight-engine'));
    assert.equal(staged.binary, 'fraglight-engine');
    assert.equal(staged.platform, 'linux');
    const verified = verifyStagedRecordingEngine({ repoRoot, stageDir, platform: 'linux' });
    assert.equal(verified.sha256, staged.sha256);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('stageRecordingEngine rejects missing checkout/binary and mismatched fork commit', () => {
  const temp = tempDir('demolab-fraglight-errors-');
  try {
    const repoRoot = path.join(temp, 'repo');
    const forkDir = path.join(temp, 'FragLight');
    const stageDir = path.join(repoRoot, 'build', 'recording-engine');
    createLicense(repoRoot);
    assert.throws(
      () => stageRecordingEngine({ repoRoot, forkDir, stageDir, platform: 'win32', runGit: gitStub() }),
      /FragLight checkout not found/
    );
    fs.mkdirSync(forkDir, { recursive: true });
    assert.throws(
      () =>
        stageRecordingEngine({
          repoRoot,
          forkDir,
          stageDir,
          platform: 'win32',
          runGit: gitStub('0'.repeat(40))
        }),
      /expected pinned commit/
    );
    assert.throws(
      () => {
        verifyForkCheckout({
          forkDir,
          runGit: () => {
            throw new Error('not a git repository');
          }
        });
      },
      /Could not read FragLight checkout revision/
    );
    assert.throws(
      () => stageRecordingEngine({ repoRoot, forkDir, stageDir, platform: 'win32', runGit: gitStub() }),
      /sidecar binary not found/
    );
    writeForkBinary(forkDir, 'win32', '');
    assert.throws(
      () => stageRecordingEngine({ repoRoot, forkDir, stageDir, platform: 'win32', runGit: gitStub() }),
      /empty or not a file/
    );
    writeForkBinary(forkDir, 'win32', 'fake binary');
    writeForkPov(forkDir, { hook: null });
    assert.throws(
      () => stageRecordingEngine({ repoRoot, forkDir, stageDir, platform: 'win32', runGit: gitStub() }),
      /patched pov hook is missing or empty/
    );
    writeForkPov(forkDir);
    fs.rmSync(path.join(repoRoot, 'vendor', 'fraglight', 'LICENSE'));
    assert.throws(
      () => stageRecordingEngine({ repoRoot, forkDir, stageDir, platform: 'win32', runGit: gitStub() }),
      /FragLight license is missing/
    );
    assert.throws(
      () => verifyStagedRecordingEngine({ repoRoot, stageDir, platform: 'win32' }),
      /not staged/
    );
    assert.throws(
      () => verifyStagedRecordingEngine({ repoRoot, stageDir, platform: 'darwin' }),
      /No pinned FragLight sidecar target/
    );
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('ensureStagedRecordingEngine reuses staged output, stages from fork and honors requireBinary', () => {
  const temp = tempDir('demolab-fraglight-ensure-');
  try {
    const repoRoot = path.join(temp, 'repo');
    const forkDir = path.join(temp, 'FragLight');
    const missingFork = path.join(temp, 'missing');
    const stageDir = path.join(repoRoot, 'build', 'recording-engine');
    createLicense(repoRoot);
    assert.throws(
      () =>
        ensureStagedRecordingEngine({
          repoRoot,
          forkDir: missingFork,
          stageDir,
          platform: 'win32',
          requireBinary: true,
          runGit: gitStub()
        }),
      /required for packaging/
    );
    assert.equal(
      ensureStagedRecordingEngine({
        repoRoot,
        forkDir: missingFork,
        stageDir,
        platform: 'win32',
        requireBinary: false,
        runGit: gitStub()
      }),
      null
    );
    writeForkBinary(forkDir, 'win32', 'fake sidecar');
    writeForkPov(forkDir);
    const staged = ensureStagedRecordingEngine({
      repoRoot,
      forkDir,
      stageDir,
      platform: 'win32',
      requireBinary: true,
      runGit: gitStub()
    });
    assert.equal(staged.commit, PIN.commit);
    const reused = ensureStagedRecordingEngine({
      repoRoot,
      forkDir: missingFork,
      stageDir,
      platform: 'win32',
      requireBinary: true,
      runGit: () => {
        throw new Error('git should not run when already staged');
      }
    });
    assert.equal(reused.path, path.join(stageDir, 'fraglight-engine.exe'));
    assert.equal(reused.sha256, staged.sha256);
    fs.rmSync(path.join(stageDir, 'manifest.json'));
    const restaged = ensureStagedRecordingEngine({
      repoRoot,
      forkDir,
      stageDir,
      platform: 'win32',
      requireBinary: true,
      runGit: gitStub()
    });
    assert.equal(restaged.commit, PIN.commit);
    assert(fs.existsSync(path.join(stageDir, 'manifest.json')));
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('electron-builder extraResources and the engine resolver use resources/recording-engine', () => {
  const pkg = require('../package.json');
  assert(JSON.stringify(pkg.build.files).includes('vendor/recording-assets/**'), 'app files carry the vetted asset manifest');
  for (const platform of ['win', 'linux']) {
    const entries = pkg.build[platform].extraResources;
    assert.equal(entries.some(item => item.from === 'build/ffmpeg'), false, `${platform} does not bundle FFmpeg`);
    assert.equal(entries.some(item => item.from === 'build/hlae'), false, `${platform} does not bundle HLAE`);
  }
  const findEntry = list => list.find(entry => entry.from === 'build/recording-engine');
  assert.deepEqual(findEntry(pkg.build.win.extraResources), {
    from: 'build/recording-engine',
    to: 'recording-engine',
    filter: ['fraglight-engine.exe', 'manifest.json', 'LICENSE', 'pov/**']
  });
  assert.deepEqual(findEntry(pkg.build.linux.extraResources), {
    from: 'build/recording-engine',
    to: 'recording-engine',
    filter: ['fraglight-engine', 'manifest.json', 'LICENSE', 'pov/**']
  });

  const temp = tempDir('demolab-engine-resources-');
  try {
    const resourcesPath = path.join(temp, 'resources');
    const packagedDir = path.join(resourcesPath, 'recording-engine');
    fs.mkdirSync(packagedDir, { recursive: true });
    const emptyRepo = path.join(temp, 'empty-repo');
    fs.mkdirSync(emptyRepo, { recursive: true });
    fs.writeFileSync(path.join(packagedDir, 'fraglight-engine.exe'), 'win binary');
    assert.equal(
      resolveEnginePath({ settings: {}, env: {}, resourcesPath, repoRoot: emptyRepo, platform: 'win32' }),
      path.join(packagedDir, 'fraglight-engine.exe')
    );
    fs.writeFileSync(path.join(packagedDir, 'fraglight-engine'), 'linux binary');
    assert.equal(
      resolveEnginePath({ settings: {}, env: {}, resourcesPath, repoRoot: emptyRepo, platform: 'linux' }),
      path.join(packagedDir, 'fraglight-engine')
    );
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }

  const dist = fs.readFileSync(path.join(root, 'scripts', 'dist.js'), 'utf8');
  assert.match(dist, /ensureStagedRecordingEngine/);
  assert(dist.indexOf('ensureStagedRecordingEngine') < dist.indexOf('builder.build'));
  assert.match(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), /build\/recording-engine\//);
});

test('release and sidecar CI workflows build from PIN.json and stage before packaging', () => {
  const release = fs.readFileSync(path.join(root, '.github', 'workflows', 'release.yml'), 'utf8');
  const sidecar = fs.readFileSync(path.join(root, '.github', 'workflows', 'recording-engine.yml'), 'utf8');
  for (const [name, workflow] of [
    ['release', release],
    ['recording-engine', sidecar]
  ]) {
    assert.match(workflow, /require\('\.\/vendor\/fraglight\/PIN\.json'\)\.repository/, `${name} reads repository`);
    assert.match(workflow, /require\('\.\/vendor\/fraglight\/PIN\.json'\)\.commit/, `${name} reads commit`);
    assert.match(workflow, /require\('\.\/vendor\/fraglight\/PIN\.json'\)\.rustToolchain/, `${name} reads toolchain`);
    assert.match(workflow, /id: fraglight/, `${name} pin step id`);
    assert.match(workflow, /repository: \$\{\{ steps\.fraglight\.outputs\.repository \}\}/);
    assert.match(workflow, /ref: \$\{\{ steps\.fraglight\.outputs\.commit \}\}/);
    assert.match(workflow, /steps\.fraglight\.outputs\.toolchain/);
    assert.match(workflow, /path: _fraglight/);
    assert.match(workflow, /Swatinem\/rust-cache@e9d7b9f1e587218970671bac74e5511ed9506e6a/);
    assert.match(workflow, /cargo build --release -p fraglight-engine/);
    assert.match(workflow, /node scripts\/recording-engine\.js --stage/);
    assert(!workflow.includes(PIN.commit), `${name} should not duplicate the pinned commit SHA`);
  }
  assert(release.indexOf('Stage recording engine sidecar') < release.indexOf('Build Windows installer'));
  assert(sidecar.indexOf('method: \'hello\'') > 0);
  assert.match(sidecar, /build\/recording-engine/);
  for (const [name, workflow] of [
    ['release', release],
    ['recording-engine', sidecar]
  ]) {
    assert.match(workflow, /Verify staged pov hook/, `${name} verifies the staged pov hook`);
    assert.match(workflow, /build\/recording-engine\/pov\/AfxHookSource2\.dll/, `${name} checks pov hook presence`);
    assert.match(workflow, /build\/recording-engine\/pov\/LICENSE-HLAE\.txt/, `${name} checks pov license presence`);
  }
  assert.match(sidecar, /\['assets', 'effects\.v2', 'camera\.v2', 'hud\.none'\]/, 'sidecar smoke test checks assets, effects.v2, camera.v2 and hud.none features');
});

test('recording helper packaging pins, extraResources, dist and CI wiring are in place', () => {
  const pkg = require('../package.json');
  const findHelper = list => list.find(entry => entry.from === 'build/recording-helper');
  assert.deepEqual(findHelper(pkg.build.win.extraResources), {
    from: 'build/recording-helper',
    to: 'recording-helper',
    filter: ['node.exe', 'scripts/**', 'node_modules/**', 'LICENSE*', 'manifest.json']
  });
  assert.deepEqual(findHelper(pkg.build.linux.extraResources), {
    from: 'build/recording-helper',
    to: 'recording-helper',
    filter: ['node', 'scripts/**', 'node_modules/**', 'LICENSE*', 'manifest.json']
  });

  const helperPin = require('../vendor/recording-helper/PIN.json');
  const fragPin = require('../vendor/fraglight/PIN.json');
  const nodePin = require('../vendor/node/PIN.json');
  assert.equal(helperPin.fraglightRepository, fragPin.repository);
  assert.equal(helperPin.fraglightCommit, fragPin.commit);
  assert.equal(helperPin.hudSource, 'scripts/hud.cjs');
  assert.match(helperPin.hudSha256, /^[0-9a-f]{64}$/);
  assert.equal(helperPin.nodePin, 'vendor/node/PIN.json');
  assert.equal(nodePin.version, '22.12.0');
  assert.equal(nodePin.targets.win32.url, 'https://nodejs.org/dist/v22.12.0/win-x64/node.exe');
  assert.equal(nodePin.targets.win32.size, 82818704);
  assert.equal(nodePin.targets.win32.sha256, 'b3b117a08ee61efee09e6fd523ab33c0c018da1b570bde08e4fd914dc1170ed6');
  assert(fs.existsSync(path.join(root, 'vendor', 'node', 'LICENSE')));
  assert.equal(
    fs.statSync(path.join(root, 'vendor', 'node', 'LICENSE')).size > 0,
    true
  );
  assert.equal(fs.existsSync(path.join(root, 'vendor', 'node', 'node.exe')), false);

  const ignore = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
  assert.match(ignore, /build\/recording-helper\//);
  assert.match(ignore, /build\/node\//);

  const dist = fs.readFileSync(path.join(root, 'scripts', 'dist.js'), 'utf8');
  assert.match(dist, /ensureStagedRecordingHelper/);
  assert(dist.indexOf('ensureStagedRecordingHelper') < dist.indexOf('builder.build'));

  const release = fs.readFileSync(path.join(root, '.github', 'workflows', 'release.yml'), 'utf8');
  const sidecar = fs.readFileSync(path.join(root, '.github', 'workflows', 'recording-engine.yml'), 'utf8');
  for (const [name, workflow] of [
    ['release', release],
    ['recording-engine', sidecar]
  ]) {
    assert.match(workflow, /FRAGLIGHT_DIR: \$\{\{ github\.workspace \}\}\/_fraglight/, `${name} stages helper from pinned fork`);
    assert.match(workflow, /node scripts\/recording-helper\.js --stage --platform win32/, `${name} stages helper`);
    assert.match(workflow, /node scripts\/recording-helper\.js --verify --platform win32/, `${name} verifies helper`);
    assert.match(workflow, /build\/recording-helper\/node\.exe --version/, `${name} smoke tests staged node.exe`);
    assert.match(workflow, /require\('\.\/vendor\/node\/PIN\.json'\)\.version/, `${name} checks pinned Node version`);
    assert.match(workflow, /node --check build\/recording-helper\/scripts\/hud\.cjs/, `${name} syntax-checks hud.cjs`);
    assert.match(
      workflow,
      /require\('\.\/build\/recording-helper\/node_modules\/@laihoe\/demoparser2'\)/,
      `${name} smoke loads parser shim`
    );
  }
  assert(release.indexOf('Stage recording helper') < release.indexOf('Build Windows installer'));
  assert(release.indexOf('Verify staged recording helper') < release.indexOf('Build Windows installer'));
  assert(sidecar.indexOf('Stage recording helper') > sidecar.indexOf('Verify staged pov hook'));
  assert.match(sidecar, /recording-helper-staged-windows-x64/);
  assert.match(sidecar, /path: build\/recording-helper\//);
  for (const trigger of ['vendor/node/**', 'vendor/recording-helper/**', 'scripts/node-vendor.js', 'scripts/recording-helper.js']) {
    assert(sidecar.includes(`- '${trigger}'`), `sidecar workflow watches ${trigger}`);
  }

  const notices = fs.readFileSync(path.join(root, 'THIRD-PARTY-NOTICES.md'), 'utf8');
  assert.match(notices, /## Node\.js/);
  assert.match(notices, /## Recording helper/);
  assert(notices.includes(nodePin.targets.win32.sha256));
  assert(notices.includes(helperPin.hudSha256));
});
