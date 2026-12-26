const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  HELPER_PIN,
  NODE_PIN,
  FRAGLIGHT_PIN,
  LICENSE_NAMES,
  sha256,
  verifyHelperPin,
  stageRecordingHelper,
  verifyStagedRecordingHelper,
  ensureStagedRecordingHelper,
  parseCli
} = require('../scripts/recording-helper');
const nodeVendor = require('../scripts/node-vendor');
const {
  resolveRecordingHelper,
  resolveRecordingHelperInfo,
  nodeExecutableName,
  helperRequirements
} = require('../src/lib/recordingHelper');

const root = path.join(__dirname, '..');
const tempDir = prefix => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const hash = content => crypto.createHash('sha256').update(content).digest('hex');

function fakePins({ hud = '// fake hud script\n', node = 'fake node executable', commit = FRAGLIGHT_PIN.commit } = {}) {
  const nodePin = {
    ...NODE_PIN,
    targets: {
      win32: {
        ...NODE_PIN.targets.win32,
        size: Buffer.byteLength(node),
        sha256: hash(node)
      }
    }
  };
  const helperPin = {
    ...HELPER_PIN,
    fraglightCommit: commit,
    hudSha256: hash(hud)
  };
  return { hud, node, nodePin, helperPin, fraglightPin: FRAGLIGHT_PIN };
}

function createFakeRepo(repoRoot, { winParser = 'fake win parser', linuxParser = 'fake linux parser' } = {}) {
  const write = (rel, content) => {
    const file = path.join(repoRoot, ...rel.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    return file;
  };
  write('vendor/node/LICENSE', 'Node.js license');
  write('vendor/demoparser2/LICENSE', 'demoparser license');
  write('vendor/fraglight/LICENSE', 'FragLight license');
  write('vendor/demoparser2/demoparser2.win32-x64-msvc.node', winParser);
  write('vendor/demoparser2/demoparser2.linux-x64-gnu.node', linuxParser);
  write(
    'vendor/demoparser2/SHA256SUMS',
    `${hash(winParser)}  demoparser2.win32-x64-msvc.node\n${hash(linuxParser)}  demoparser2.linux-x64-gnu.node\n`
  );
  return { repoRoot, winParser, linuxParser };
}

function createFakeFork(forkDir, { hud = '// fake hud script\n' } = {}) {
  const file = path.join(forkDir, 'scripts', 'hud.cjs');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, hud);
  return forkDir;
}

function gitStub(commit = FRAGLIGHT_PIN.commit) {
  return () => `${commit}\n`;
}

function writeFakeNode(dir, content = 'fake node executable') {
  const file = path.join(dir, 'fake-node');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

function stageOptions(temp, { platform = 'win32', node = 'fake node executable', winParser, linuxParser } = {}) {
  const repoRoot = path.join(temp, 'repo');
  const forkDir = path.join(temp, 'FragLight');
  const stageDir = path.join(repoRoot, 'build', 'recording-helper');
  const pins = fakePins({ node });
  createFakeRepo(repoRoot, { winParser, linuxParser });
  createFakeFork(forkDir);
  const nodeExe = writeFakeNode(temp, node);
  return {
    repoRoot,
    forkDir,
    stageDir,
    platform,
    helperPin: pins.helperPin,
    nodePin: pins.nodePin,
    fraglightPin: pins.fraglightPin,
    env: {},
    nodeExe,
    runGit: gitStub()
  };
}

test('Node.js and recording helper pins are pinned to exact versions, hashes and notices', () => {
  assert.doesNotThrow(() => nodeVendor.verifyPin(NODE_PIN));
  assert.equal(NODE_PIN.version, '22.12.0');
  assert.equal(NODE_PIN.source, 'https://nodejs.org/dist/v22.12.0/');
  assert.equal(NODE_PIN.targets.win32.url, 'https://nodejs.org/dist/v22.12.0/win-x64/node.exe');
  assert.equal(NODE_PIN.targets.win32.fileName, 'node.exe');
  assert.equal(NODE_PIN.targets.win32.size, 82818704);
  assert.equal(NODE_PIN.targets.win32.sha256, 'b3b117a08ee61efee09e6fd523ab33c0c018da1b570bde08e4fd914dc1170ed6');
  assert.throws(() => nodeVendor.verifyPin({ ...NODE_PIN, version: '22.12' }), /exact x\.y\.z/);
  assert.throws(() => nodeVendor.verifyPin({ ...NODE_PIN, source: 'https://example.com/' }), /official nodejs\.org/);
  assert.throws(
    () => nodeVendor.verifyPin({ ...NODE_PIN, targets: { win32: { ...NODE_PIN.targets.win32, url: 'https://example.com/node.exe' } } }),
    /under https/
  );
  assert.throws(
    () => nodeVendor.verifyPin({ ...NODE_PIN, targets: { win32: { ...NODE_PIN.targets.win32, sha256: 'abc' } } }),
    /SHA-256/
  );

  assert.doesNotThrow(() => verifyHelperPin(HELPER_PIN, FRAGLIGHT_PIN));
  assert.equal(HELPER_PIN.fraglightCommit, FRAGLIGHT_PIN.commit);
  assert.equal(HELPER_PIN.hudSource, 'scripts/hud.cjs');
  assert.equal(HELPER_PIN.hudSha256, '6061cf469fcd2e7353eb3d4fc87bf39ea3558f201f1d0b8e2f9ff97889c60fff');
  assert.equal(HELPER_PIN.nodePin, 'vendor/node/PIN.json');
  assert.equal(HELPER_PIN.parser.package, '@laihoe/demoparser2');
  assert.equal(HELPER_PIN.parser.win32.fileName, 'demoparser2.win32-x64-msvc.node');
  assert.equal(HELPER_PIN.parser.linux.fileName, 'demoparser2.linux-x64-gnu.node');
  assert.throws(
    () => verifyHelperPin({ ...HELPER_PIN, fraglightCommit: '0'.repeat(40) }, FRAGLIGHT_PIN),
    /does not match vendor\/fraglight\/PIN\.json commit/
  );
  assert.throws(() => verifyHelperPin({ ...HELPER_PIN, hudSha256: 'abc' }, FRAGLIGHT_PIN), /hudSha256/);
  assert.throws(() => verifyHelperPin({ ...HELPER_PIN, nodePin: 'other.json' }, FRAGLIGHT_PIN), /nodePin/);
  assert.throws(() => verifyHelperPin({ ...HELPER_PIN, parser: { ...HELPER_PIN.parser, win32: undefined } }, FRAGLIGHT_PIN), /win32/);

  const nodeLicense = fs.readFileSync(path.join(root, 'vendor', 'node', 'LICENSE'), 'utf8');
  assert.match(nodeLicense, /Copyright Node\.js contributors/);
  assert.match(nodeLicense, /Permission is hereby granted, free of charge/);
  const notices = fs.readFileSync(path.join(root, 'THIRD-PARTY-NOTICES.md'), 'utf8');
  assert.match(notices, /Node\.js `22\.12\.0`/);
  assert(notices.includes(NODE_PIN.targets.win32.sha256));
  assert.match(notices, /scripts\/hud\.cjs/);
  assert(notices.includes(HELPER_PIN.hudSha256));
});

test('node-vendor caches, verifies exact size/SHA-256 and rejects mismatches without runtime network', async () => {
  const temp = tempDir('demolab-node-vendor-');
  try {
    const pins = fakePins({ node: 'pinned node bytes' });
    const cacheDir = path.join(temp, 'cache');
    let downloads = 0;
    const downloadImpl = async (url, file) => {
      downloads++;
      assert.equal(url, pins.nodePin.targets.win32.url);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, pins.node);
    };
    const first = await nodeVendor.ensureNodeExe({
      platform: 'win32',
      cacheDir,
      env: {},
      pin: pins.nodePin,
      downloadImpl
    });
    assert.equal(first.file, path.join(cacheDir, 'node.exe'));
    assert.equal(first.source, 'cache');
    assert.equal(first.version, '22.12.0');
    assert.equal(downloads, 1);
    const second = await nodeVendor.ensureNodeExe({
      platform: 'win32',
      cacheDir,
      env: {},
      pin: pins.nodePin,
      downloadImpl: async () => {
        throw new Error('cache reuse should not download');
      }
    });
    assert.equal(second.file, first.file);
    assert.equal(downloads, 1);

    await assert.rejects(
      nodeVendor.ensureNodeExe({
        platform: 'win32',
        cacheDir: path.join(temp, 'bad-cache'),
        env: {},
        pin: pins.nodePin,
        downloadImpl: async (url, file) => {
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(file, 'wrong node bytes!');
        }
      }),
      error => {
        assert.match(error.message, /size\/checksum verification/);
        assert.match(error.message, /removed incomplete file/);
        return true;
      }
    );
    assert.equal(fs.existsSync(path.join(temp, 'bad-cache', 'node.exe')), false);

    const nodeExe = writeFakeNode(temp, pins.node);
    const overridden = await nodeVendor.ensureNodeExe({
      platform: 'win32',
      cacheDir: path.join(temp, 'unused'),
      env: { NODE_EXE: nodeExe },
      pin: pins.nodePin,
      downloadImpl: async () => {
        throw new Error('NODE_EXE should avoid downloads');
      }
    });
    assert.equal(overridden.file, path.resolve(nodeExe));
    assert.equal(overridden.source, 'NODE_EXE');
    assert.throws(
      () =>
        nodeVendor.verifyNodeExe(writeFakeNode(path.join(temp, 'wrong'), 'other bytes'), {
          platform: 'win32',
          pin: pins.nodePin
        }),
      /size mismatch|checksum mismatch/
    );
    await assert.rejects(
      nodeVendor.ensureNodeExe({
        platform: 'win32',
        cacheDir: path.join(temp, 'unused2'),
        env: { NODE_EXE: writeFakeNode(path.join(temp, 'wrong2'), 'other bytes') },
        pin: pins.nodePin
      }),
      /NODE_EXE does not match/
    );
    await assert.rejects(
      nodeVendor.ensureNodeExe({ platform: 'darwin', pin: pins.nodePin }),
      /No pinned Node\.js executable for platform/
    );
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('stageRecordingHelper stages Node, hud.cjs, parser shim, licenses and manifest; verify validates it', async () => {
  const temp = tempDir('demolab-helper-stage-');
  try {
    const opts = stageOptions(temp);
    const logs = [];
    const staged = await stageRecordingHelper({ ...opts, log: line => logs.push(line) });
    const dir = opts.stageDir;
    assert.equal(staged.stageDir, dir);
    assert.equal(staged.platform, 'win32');
    assert.equal(staged.fraglight.commit, FRAGLIGHT_PIN.commit);
    assert.equal(fs.readFileSync(path.join(dir, 'node.exe'), 'utf8'), 'fake node executable');
    assert.equal(fs.readFileSync(path.join(dir, 'scripts', 'hud.cjs'), 'utf8'), '// fake hud script\n');
    assert.equal(
      fs.readFileSync(path.join(dir, 'node_modules', '@laihoe', 'demoparser2', 'index.js'), 'utf8'),
      "module.exports = require('@laihoe/demoparser2-win32-x64-msvc');\n"
    );
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'node_modules', '@laihoe', 'demoparser2', 'package.json'), 'utf8')), {
      name: '@laihoe/demoparser2',
      version: '0.42.0',
      main: 'index.js',
      license: 'MIT'
    });
    assert.equal(
      JSON.parse(
        fs.readFileSync(path.join(dir, 'node_modules', '@laihoe', 'demoparser2-win32-x64-msvc', 'package.json'), 'utf8')
      ).main,
      'demoparser2.win32-x64-msvc.node'
    );
    assert.equal(
      fs.readFileSync(
        path.join(dir, 'node_modules', '@laihoe', 'demoparser2-win32-x64-msvc', 'demoparser2.win32-x64-msvc.node'),
        'utf8'
      ),
      'fake win parser'
    );
    for (const name of Object.values(LICENSE_NAMES)) assert(fs.existsSync(path.join(dir, name)), name);
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.schema, 1);
    assert.equal(manifest.platform, 'win32');
    assert.equal(manifest.fraglight.commit, FRAGLIGHT_PIN.commit);
    assert.equal(manifest.node.file, 'node.exe');
    assert.equal(manifest.node.version, '22.12.0');
    assert.equal(manifest.node.sha256, opts.nodePin.targets.win32.sha256);
    assert.equal(manifest.node.pinned, true);
    assert.equal(manifest.hud.sha256, opts.helperPin.hudSha256);
    assert.equal(manifest.hud.pinnedSha256, opts.helperPin.hudSha256);
    assert.equal(manifest.parser.sha256, hash('fake win parser'));
    assert.equal(manifest.parser.expectedSha256, hash('fake win parser'));
    assert.equal(manifest.files['scripts/hud.cjs'].sha256, opts.helperPin.hudSha256);
    for (const rel of [
      'node.exe',
      'scripts/hud.cjs',
      'node_modules/@laihoe/demoparser2/index.js',
      'node_modules/@laihoe/demoparser2/package.json',
      'node_modules/@laihoe/demoparser2-win32-x64-msvc/package.json',
      'node_modules/@laihoe/demoparser2-win32-x64-msvc/demoparser2.win32-x64-msvc.node',
      ...Object.values(LICENSE_NAMES)
    ]) {
      assert(manifest.files[rel], `manifest file entry ${rel}`);
    }
    assert(!('manifest.json' in manifest.files));
    assert(logs.some(line => /staged recording helper \(win32\)/.test(line)));

    const verified = verifyStagedRecordingHelper(opts);
    assert.equal(verified.stageDir, dir);
    assert.equal(verified.nodePath, path.join(dir, 'node.exe'));
    assert.equal(verified.hudPath, path.join(dir, 'scripts', 'hud.cjs'));
    assert.equal(
      verified.parserPath,
      path.join(dir, 'node_modules', '@laihoe', 'demoparser2-win32-x64-msvc', 'demoparser2.win32-x64-msvc.node')
    );

    // Tampered staged file breaks manifest file hashes.
    fs.writeFileSync(path.join(dir, 'scripts', 'hud.cjs'), '// tampered');
    assert.throws(() => verifyStagedRecordingHelper(opts), /checksum mismatch for scripts\/hud\.cjs/);
    fs.writeFileSync(path.join(dir, 'scripts', 'hud.cjs'), '// fake hud script\n');
    assert.doesNotThrow(() => verifyStagedRecordingHelper(opts));

    // Missing staged file.
    fs.rmSync(path.join(dir, 'LICENSE-NODE.txt'));
    assert.throws(() => verifyStagedRecordingHelper(opts), /missing or empty/);
    fs.writeFileSync(path.join(dir, 'LICENSE-NODE.txt'), 'Node.js license');

    // Missing manifest / invalid manifest.
    const manifestPath = path.join(dir, 'manifest.json');
    const originalManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    fs.rmSync(manifestPath);
    assert.throws(() => verifyStagedRecordingHelper(opts), /manifest is missing/);
    fs.writeFileSync(manifestPath, '{not json');
    assert.throws(() => verifyStagedRecordingHelper(opts), /manifest is unreadable/);

    // Pinned FragLight commit mismatch.
    fs.writeFileSync(manifestPath, JSON.stringify({ ...originalManifest, fraglight: { ...originalManifest.fraglight, commit: '0'.repeat(40) } }));
    assert.throws(() => verifyStagedRecordingHelper(opts), /expected pinned commit/);

    // Missing file list entry.
    const files = { ...originalManifest.files };
    delete files['scripts/hud.cjs'];
    fs.writeFileSync(manifestPath, JSON.stringify({ ...originalManifest, files }));
    assert.throws(() => verifyStagedRecordingHelper(opts), /missing file entry scripts\/hud\.cjs/);

    // hud.cjs pinned hash mismatch in manifest.
    fs.writeFileSync(
      manifestPath,
      JSON.stringify({ ...originalManifest, hud: { ...originalManifest.hud, pinnedSha256: '0'.repeat(64) } })
    );
    assert.throws(() => verifyStagedRecordingHelper(opts), /does not match the pinned hash/);

    // Parser hash against vendor/demoparser2/SHA256SUMS.
    fs.writeFileSync(manifestPath, JSON.stringify(originalManifest));
    const sumsPath = path.join(opts.repoRoot, 'vendor', 'demoparser2', 'SHA256SUMS');
    const originalSums = fs.readFileSync(sumsPath, 'utf8');
    fs.writeFileSync(sumsPath, originalSums.replace(hash('fake win parser'), '0'.repeat(64)));
    assert.throws(() => verifyStagedRecordingHelper(opts), /parser checksum mismatch.*SHA256SUMS/);
    fs.writeFileSync(sumsPath, originalSums);

    // Node pin mismatch (manifest-staged node still matches manifest, not vendor/node/PIN.json).
    const wrongNodePin = {
      ...opts.nodePin,
      targets: { win32: { ...opts.nodePin.targets.win32, sha256: '0'.repeat(64) } }
    };
    assert.throws(() => verifyStagedRecordingHelper({ ...opts, nodePin: wrongNodePin }), /does not match vendor\/node\/PIN\.json/);
    assert.doesNotThrow(() => verifyStagedRecordingHelper(opts));

    // Platform mismatch.
    assert.throws(() => verifyStagedRecordingHelper({ ...opts, platform: 'linux' }), /platform win32, expected linux|expected pinned/);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('stageRecordingHelper fails clearly on missing checkout, pinned commit, hud pin, parser sums and licenses', async () => {
  const temp = tempDir('demolab-helper-errors-');
  try {
    const opts = stageOptions(temp);
    await assert.rejects(
      stageRecordingHelper({ ...opts, forkDir: path.join(temp, 'missing-fork') }),
      /FragLight checkout not found/
    );
    await assert.rejects(
      stageRecordingHelper({ ...opts, runGit: gitStub('0'.repeat(40)) }),
      /expected pinned commit/
    );
    await assert.rejects(
      stageRecordingHelper({ ...opts, helperPin: { ...opts.helperPin, hudSha256: '0'.repeat(64) } }),
      /scripts\/hud\.cjs checksum is/
    );
    fs.rmSync(path.join(opts.forkDir, 'scripts', 'hud.cjs'));
    await assert.rejects(stageRecordingHelper(opts), /scripts\/hud\.cjs is missing/);
    createFakeFork(opts.forkDir);

    const winParser = path.join(opts.repoRoot, 'vendor', 'demoparser2', 'demoparser2.win32-x64-msvc.node');
    fs.writeFileSync(winParser, 'tampered parser');
    await assert.rejects(stageRecordingHelper(opts), /Vendored demoparser binary checksum mismatch/);
    fs.rmSync(winParser);
    await assert.rejects(stageRecordingHelper(opts), /demoparser binary .* is missing/);

    const fresh = tempDir('demolab-helper-errors-fresh-');
    try {
      const opts2 = stageOptions(fresh);
      fs.rmSync(path.join(opts2.repoRoot, 'vendor', 'node', 'LICENSE'));
      await assert.rejects(stageRecordingHelper(opts2), /vendor\/node\/LICENSE license is missing/);
    } finally {
      fs.rmSync(fresh, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('stageRecordingHelper supports optional Linux staging with the Linux parser and NODE_EXE/process node', async () => {
  const temp = tempDir('demolab-helper-linux-');
  try {
    const opts = stageOptions(temp, {
      platform: 'linux',
      node: 'fake linux node executable',
      winParser: 'fake win parser',
      linuxParser: 'fake linux parser'
    });
    const staged = await stageRecordingHelper(opts);
    const dir = opts.stageDir;
    assert.equal(staged.platform, 'linux');
    assert(fs.existsSync(path.join(dir, 'node')));
    assert(fs.existsSync(path.join(dir, 'node_modules', '@laihoe', 'demoparser2-linux-x64-gnu', 'demoparser2.linux-x64-gnu.node')));
    assert.equal(
      fs.readFileSync(path.join(dir, 'node_modules', '@laihoe', 'demoparser2', 'index.js'), 'utf8'),
      "module.exports = require('@laihoe/demoparser2-linux-x64-gnu');\n"
    );
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.node.file, 'node');
    assert.equal(manifest.node.pinned, false);
    assert.equal(manifest.node.version, 'unpinned');
    assert.equal(manifest.parser.fileName, 'demoparser2.linux-x64-gnu.node');
    const verified = verifyStagedRecordingHelper(opts);
    assert.equal(verified.nodePath, path.join(dir, 'node'));
    assert.equal(verified.parserDir, dir);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('ensureStagedRecordingHelper reuses valid output, stages when available and honors requireHelper', async () => {
  const temp = tempDir('demolab-helper-ensure-');
  try {
    const opts = stageOptions(temp);
    assert.equal(parseCli(['--verify', '--platform=win32']).mode, 'verify');
    assert.equal(parseCli(['--verify', '--platform', 'win32']).platform, 'win32');
    assert.equal(parseCli(['--ensure']).mode, 'ensure');
    assert.equal(parseCli(['--stage', '--platform=linux']).platform, 'linux');
    assert.equal(parseCli(['--stage', '--platform', 'win32']).platform, 'win32');
    assert.throws(() => parseCli(['--stage', '--platform']), /requires a platform value/);
    assert.throws(() => parseCli(['--stage', '--platform=']), /requires a platform value/);
    assert.throws(() => parseCli(['--stage', '--platform', '--verify']), /requires a platform value/);
    assert.throws(() => parseCli(['--stage', '--platform', 'win32', '--platform=linux']), /Conflicting --platform values/);
    assert.throws(() => parseCli(['--stage', '--platform', 'darwin']), /Unsupported platform/);

    await assert.rejects(
      ensureStagedRecordingHelper({
        ...opts,
        forkDir: path.join(temp, 'missing-fork'),
        requireHelper: true,
        ensureNode: async () => {
          throw new Error('node vendor should not run');
        }
      }),
      /Recording helper is required for packaging/
    );
    assert.equal(
      await ensureStagedRecordingHelper({
        ...opts,
        forkDir: path.join(temp, 'missing-fork'),
        requireHelper: false,
        ensureNode: async () => {
          throw new Error('node vendor should not run');
        }
      }),
      null
    );

    const staged = await ensureStagedRecordingHelper({ ...opts, requireHelper: true });
    assert.equal(staged.stageDir, opts.stageDir);
    const reused = await ensureStagedRecordingHelper({
      ...opts,
      forkDir: path.join(temp, 'missing-fork'),
      requireHelper: true,
      runGit: () => {
        throw new Error('git should not run when already staged');
      },
      ensureNode: async () => {
        throw new Error('node vendor should not run when already staged');
      }
    });
    assert.equal(reused.stageDir, opts.stageDir);
    assert.equal(reused.files['node.exe'].sha256, staged.files['node.exe'].sha256);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

function writeHelperDir(dir, { platform = 'win32', node = 'node.exe' } = {}) {
  const write = (rel, content = 'x') => {
    const file = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    return file;
  };
  write(node);
  write('scripts/hud.cjs', '// hud');
  write('node_modules/@laihoe/demoparser2/index.js', "module.exports = require('@laihoe/demoparser2-win32-x64-msvc');");
  write('node_modules/@laihoe/demoparser2/package.json', '{"main":"index.js"}');
  if (platform === 'win32') {
    write('node_modules/@laihoe/demoparser2-win32-x64-msvc/package.json', '{"main":"demoparser2.win32-x64-msvc.node"}');
    write('node_modules/@laihoe/demoparser2-win32-x64-msvc/demoparser2.win32-x64-msvc.node');
  } else {
    write('node_modules/@laihoe/demoparser2-linux-x64-gnu/package.json', '{"main":"demoparser2.linux-x64-gnu.node"}');
    write('node_modules/@laihoe/demoparser2-linux-x64-gnu/demoparser2.linux-x64-gnu.node');
  }
  return dir;
}

test('resolveRecordingHelper checks env override, settings, packaged resources and dev build in order', () => {
  const temp = tempDir('demolab-helper-resolver-');
  try {
    const resourcesPath = path.join(temp, 'resources');
    const repoRoot = path.join(temp, 'repo');
    const settingsDir = writeHelperDir(path.join(temp, 'settings-helper'));
    const envDir = writeHelperDir(path.join(temp, 'env-helper'));
    const packagedDir = writeHelperDir(path.join(resourcesPath, 'recording-helper'));
    const devDir = writeHelperDir(path.join(repoRoot, 'build', 'recording-helper'));

    assert.equal(nodeExecutableName('win32'), 'node.exe');
    assert.equal(nodeExecutableName('linux'), 'node');
    assert.equal(helperRequirements('win32').length, 6);

    const first = resolveRecordingHelper({
      settings: { recordingHelperPath: settingsDir },
      env: { DEMOLAB_RECORDING_HELPER_DIR: envDir },
      resourcesPath,
      repoRoot,
      platform: 'win32'
    });
    assert.deepEqual(
      { nodePath: first.nodePath, parserDir: first.parserDir, source: first.source },
      {
        nodePath: path.join(envDir, 'node.exe'),
        parserDir: envDir,
        source: 'DEMOLAB_RECORDING_HELPER_DIR'
      },
      'explicit env override wins over legacy settings'
    );
    const fromSettings = resolveRecordingHelper({
      settings: { recordingHelperPath: settingsDir },
      env: {},
      resourcesPath,
      repoRoot,
      platform: 'win32'
    });
    assert.deepEqual(
      { nodePath: fromSettings.nodePath, parserDir: fromSettings.parserDir, source: fromSettings.source },
      {
        nodePath: path.join(settingsDir, 'node.exe'),
        parserDir: settingsDir,
        source: 'settings.recordingHelperPath'
      }
    );

    // An incomplete explicit setting falls through to the env override.
    const broken = path.join(temp, 'broken-helper');
    fs.mkdirSync(path.join(broken, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(broken, 'node.exe'), 'x');
    fs.writeFileSync(path.join(broken, 'scripts', 'hud.cjs'), '// hud');
    const info = resolveRecordingHelperInfo({
      settings: { recordingHelperPath: broken },
      env: { DEMOLAB_RECORDING_HELPER_DIR: envDir },
      resourcesPath,
      repoRoot,
      platform: 'win32'
    });
    assert.equal(info.helper.source, 'DEMOLAB_RECORDING_HELPER_DIR');
    assert.equal(info.helper.parserDir, envDir);
    const brokenOnly = resolveRecordingHelperInfo({
      settings: { recordingHelperPath: broken },
      env: {},
      resourcesPath: path.join(temp, 'no-resources'),
      repoRoot: path.join(temp, 'no-repo'),
      platform: 'win32'
    });
    assert.equal(brokenOnly.helper, null);
    assert(brokenOnly.checked[0].missing.some(item => item.rel.includes('demoparser2')));

    const fromResources = resolveRecordingHelper({
      settings: {},
      env: {},
      resourcesPath,
      repoRoot,
      platform: 'win32'
    });
    assert.equal(fromResources.source, 'packaged resources');
    assert.equal(fromResources.parserDir, packagedDir);

    const fromDev = resolveRecordingHelper({
      settings: {},
      env: {},
      resourcesPath: path.join(temp, 'missing-resources'),
      repoRoot,
      platform: 'win32'
    });
    assert.equal(fromDev.source, 'dev build');
    assert.equal(fromDev.parserDir, devDir);

    const missingInfo = resolveRecordingHelperInfo({
      settings: {},
      env: {},
      resourcesPath: path.join(temp, 'none'),
      repoRoot: path.join(temp, 'empty-repo'),
      platform: 'win32'
    });
    assert.equal(missingInfo.helper, null);
    assert.equal(resolveRecordingHelper({ settings: {}, env: {}, resourcesPath: path.join(temp, 'none'), repoRoot: path.join(temp, 'empty-repo'), platform: 'win32' }), null);
    assert.match(missingInfo.error, /Recording helper was not found\. Checked:/);
    assert(missingInfo.checked.length >= 2);

    // Platform matters: a Windows helper is not accepted on Linux.
    assert.equal(
      resolveRecordingHelper({ settings: {}, env: {}, resourcesPath, repoRoot: path.join(temp, 'empty-repo'), platform: 'linux' }),
      null
    );

    // Linux helper layout resolves using the Linux node/parser names.
    const linuxResources = path.join(temp, 'linux-resources');
    const linuxDir = writeHelperDir(path.join(linuxResources, 'recording-helper'), { platform: 'linux', node: 'node' });
    const linuxHelper = resolveRecordingHelper({
      settings: {},
      env: {},
      resourcesPath: linuxResources,
      repoRoot: path.join(temp, 'empty-repo'),
      platform: 'linux'
    });
    assert.equal(linuxHelper.nodePath, path.join(linuxDir, 'node'));
    assert.equal(linuxHelper.parserDir, linuxDir);
    assert.equal(linuxHelper.source, 'packaged resources');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('resolveRecordingHelper uses exists injection and never needs network or PATH', () => {
  const helperDir = path.resolve('/helper');
  const existing = new Set([
    path.join(helperDir, 'node.exe'),
    path.join(helperDir, 'scripts', 'hud.cjs'),
    path.join(helperDir, 'node_modules', '@laihoe', 'demoparser2', 'index.js'),
    path.join(helperDir, 'node_modules', '@laihoe', 'demoparser2', 'package.json'),
    path.join(helperDir, 'node_modules', '@laihoe', 'demoparser2-win32-x64-msvc', 'demoparser2.win32-x64-msvc.node'),
    path.join(helperDir, 'node_modules', '@laihoe', 'demoparser2-win32-x64-msvc', 'package.json')
  ]);
  const checkedPaths = [];
  const helper = resolveRecordingHelper({
    settings: { recordingHelperPath: helperDir },
    env: {},
    resourcesPath: path.resolve('/resources'),
    repoRoot: path.resolve('/repo'),
    platform: 'win32',
    exists: file => {
      checkedPaths.push(file);
      return existing.has(file);
    }
  });
  assert.equal(helper.nodePath, path.join(helperDir, 'node.exe'));
  assert.equal(helper.parserDir, helperDir);
  assert.equal(helper.source, 'settings.recordingHelperPath');
  assert(checkedPaths.every(file => file.startsWith(helperDir)));
});
