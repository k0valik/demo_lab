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
  stageRecordingEngine,
  verifyStagedRecordingEngine,
  ensureStagedRecordingEngine,
  parseCli,
  sha256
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

function gitStub(commit = PIN.commit) {
  const calls = [];
  const runGit = args => {
    calls.push(args);
    return `${commit}\n`;
  };
  runGit.calls = calls;
  return runGit;
}

test('FragLight pin records exact fork revision, sidecar crate/binary, targets and build metadata', () => {
  assert.doesNotThrow(() => verifyPin(PIN));
  assert.equal(PIN.repository, 'k0vaclanker/FragLight');
  assert.equal(PIN.source, 'https://github.com/k0vaclanker/FragLight');
  assert.match(PIN.commit, /^[0-9a-f]{40}$/);
  assert.equal(PIN.version, '0.28.0');
  assert.equal(PIN.crate, 'fraglight-engine');
  assert.equal(PIN.workspaceMember, 'sidecar');
  assert.equal(PIN.binary, 'fraglight-engine');
  assert.equal(PIN.license, 'MIT');
  assert.equal(PIN.rustToolchain, '1.100.1');
  assert.equal(PIN.buildCommand, 'cargo build --release -p fraglight-engine');
  assert.deepEqual(PIN.features, ['record', 'autoStart', 'pov-target']);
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
    assert.deepEqual(parseCli(['--stage']), { mode: 'stage', platform: process.platform });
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
    const manifest = JSON.parse(fs.readFileSync(path.join(stageDir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.commit, PIN.commit);
    assert.equal(manifest.rustToolchain, PIN.rustToolchain);
    assert.equal(manifest.sha256, staged.sha256);
    assert(logs.some(line => /staged fraglight-engine\.exe/.test(line)));

    const verified = verifyStagedRecordingEngine({ repoRoot, stageDir, platform: 'win32' });
    assert.equal(verified.path, staged.path);
    assert.equal(verified.commit, PIN.commit);
    assert.equal(verified.sha256, staged.sha256);

    fs.writeFileSync(staged.path, 'tampered bytes');
    assert.throws(() => verifyStagedRecordingEngine({ repoRoot, stageDir, platform: 'win32' }), /checksum mismatch/);

    fs.writeFileSync(staged.path, 'fake sidecar binary');
    fs.writeFileSync(path.join(stageDir, 'manifest.json'), JSON.stringify({ ...manifest, commit: '0'.repeat(40) }));
    assert.throws(() => verifyStagedRecordingEngine({ repoRoot, stageDir, platform: 'win32' }), /expected pinned commit/);

    fs.rmSync(path.join(stageDir, 'manifest.json'));
    const unmanifested = verifyStagedRecordingEngine({ repoRoot, stageDir, platform: 'win32' });
    assert.equal(unmanifested.commit, null);
    assert.equal(unmanifested.path, staged.path);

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
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('electron-builder extraResources and the engine resolver use resources/recording-engine', () => {
  const pkg = require('../package.json');
  const findEntry = list => list.find(entry => entry.from === 'build/recording-engine');
  assert.deepEqual(findEntry(pkg.build.win.extraResources), {
    from: 'build/recording-engine',
    to: 'recording-engine',
    filter: ['fraglight-engine.exe', 'manifest.json', 'LICENSE']
  });
  assert.deepEqual(findEntry(pkg.build.linux.extraResources), {
    from: 'build/recording-engine',
    to: 'recording-engine',
    filter: ['fraglight-engine', 'manifest.json', 'LICENSE']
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
  assert.match(sidecar, /method: 'hello'/);
  assert.match(sidecar, /build\/recording-engine/);
});
