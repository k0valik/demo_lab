const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  validateAll,
  compareFraglightPin,
  compareRecordingAssetsPin,
  compareDemoparserPin,
  compareGeometryPin,
  compareGegenschlagPin,
  compareGegenschlagContractSnapshot,
  compareSupplementalPins,
  compareWorkflowPins,
  checkLicenseFiles,
  parseCli
} = require('../scripts/runtime-dependencies');
const { loadManifest } = require('../src/lib/runtimeDependencyManifest');

const ROOT = path.join(__dirname, '..');
const clone = value => JSON.parse(JSON.stringify(value));
const manifest = require('../vendor/runtime-dependencies/PIN.json');
const fragPin = require('../vendor/fraglight/PIN.json');
const helperPin = require('../vendor/recording-helper/PIN.json');
const nodePin = require('../vendor/node/PIN.json');
const assetPin = require('../vendor/recording-assets/PIN.json');
const baseCommit = fs.readFileSync(path.join(ROOT, 'vendor', 'demoparser2', 'BASE_COMMIT'), 'utf8').trim();
const sumsText = fs.readFileSync(path.join(ROOT, 'vendor', 'demoparser2', 'SHA256SUMS'), 'utf8');
const packageJson = require('../package.json');
const gegPin = require('../vendor/gegenschlag/PIN.json');
const sync = require('../tests/fixtures/gegenschlag-protocol/SYNC.json');
const gegContract = require('../tests/fixtures/gegenschlag-contract/demolab-contract.json');

test('unified runtime dependency manifest validates and is in sync with all authoritative pins', () => {
  assert.deepEqual(loadManifest(path.join(ROOT, 'vendor', 'runtime-dependencies', 'PIN.json')), manifest);
  const report = validateAll(ROOT);
  assert.deepEqual(report.errors, []);
  assert.equal(report.ok, true);
  assert.equal(report.manifest.dependencies.length, 14);
  assert.equal(report.supplemental.gegenschlagPin.commit, gegPin.commit);
  assert.equal(report.supplemental.contractSnapshotPresent, true);
});

test('pin comparators detect drift in fraglight/helper, recording assets, demoparser, geometry and workflows', () => {
  const fragErrors = compareFraglightPin(manifest, {
    fragPin: { ...fragPin, commit: '1'.repeat(40), features: [...fragPin.features, 'new'] },
    helperPin: { ...helperPin, hudSha256: '2'.repeat(64), fraglightCommit: '1'.repeat(40) },
    nodePin: { ...nodePin, targets: { win32: { ...nodePin.targets.win32, sha256: '3'.repeat(64) } } }
  });
  assert(fragErrors.some(e => e.includes('fraglight-engine.pin.commit')));
  assert(fragErrors.some(e => e.includes('fraglight-engine.pin.features')));
  assert(fragErrors.some(e => e.includes('recording-helper.pin.hudSha256')));
  assert(fragErrors.some(e => e.includes('recording-helper.pin.commit')));
  assert(fragErrors.some(e => e.includes('recording-helper.pin.nodeSha256')));

  const assetErrors = compareRecordingAssetsPin(manifest, {
    ...assetPin,
    hlae: { ...assetPin.hlae, sha256: '4'.repeat(64), size: 1 },
    ffmpeg: { ...assetPin.ffmpeg, assets: { ...assetPin.ffmpeg.assets, linux: { ...assetPin.ffmpeg.assets.linux, size: 2 } } }
  });
  assert(assetErrors.some(e => e.includes('hlae.target.sha256')));
  assert(assetErrors.some(e => e.includes('hlae.target.size')));
  assert(assetErrors.some(e => e.includes('ffmpeg.linux.size')));
  assert(compareRecordingAssetsPin(manifest, { ...assetPin, schema: 9 }).some(e => e.includes('schema')));

  const parserErrors = compareDemoparserPin(manifest, {
    baseCommit: '0'.repeat(40),
    sumsText,
    packageJson: { ...packageJson, dependencies: { ...packageJson.dependencies, '@laihoe/demoparser2': '9.9.9' } },
    files: {
      'win32-x64': { sha256: '5'.repeat(64), size: 1 },
      'linux-x64': { sha256: '6'.repeat(64), size: 2 }
    }
  });
  assert(parserErrors.some(e => e.includes('demoparser2.pin.commit')));
  assert(parserErrors.some(e => e.includes('demoparser2.pin.version')));
  assert(parserErrors.some(e => e.includes('win32-x64.file.sha256')));
  assert(parserErrors.some(e => e.includes('linux-x64.file.size')));

  const manifestGeo = manifest.dependencies.find(dep => dep.id === 'geometry');
  const geometryExpected = {
    tag: manifestGeo.pin.tag,
    geometryUrl: manifestGeo.targets['win32-x64'].url,
    geometrySize: manifestGeo.targets['win32-x64'].size,
    geometrySha256: manifestGeo.targets['win32-x64'].sha256
  };
  assert.deepEqual(compareGeometryPin(manifest), []);
  const geoErrors = compareGeometryPin(manifest, { ...geometryExpected, geometrySha256: '7'.repeat(64), geometrySize: 1 });
  assert(geoErrors.some(e => e.includes('geometry.win32-x64.sha256')));
  assert(geoErrors.some(e => e.includes('geometry.linux-x64.size')));
  const geometryDrift = clone(manifest);
  const driftGeo = geometryDrift.dependencies.find(dep => dep.id === 'geometry');
  driftGeo.pin.tag = 'other-tag';
  driftGeo.targets['linux-x64'].sha256 = '8'.repeat(64);
  const internalErrors = compareGeometryPin(geometryDrift);
  assert(internalErrors.some(e => e.includes('geometry.source')));
  assert(internalErrors.some(e => e.includes('geometry.linux-x64.sha256')));

  assert(checkLicenseFiles(ROOT, manifest).length === 0);
  const missingLicense = clone(manifest);
  missingLicense.dependencies[0].licenseFiles = ['vendor/nope/LICENSE'];
  assert(checkLicenseFiles(ROOT, missingLicense).some(e => e.includes('license file missing')));
});

test('Gegenschlag pin, mirror SYNC and contract snapshot comparators detect drift', () => {
  const errors = compareGegenschlagPin(
    { ...gegPin, commit: '8'.repeat(40), features: ['gsi'], obs: { expectedVersion: '1.0.0', expectedWebSocketVersion: '1' } },
    { sync: { ...sync, engineCommit: '9'.repeat(40), files: ['SYNC.json'] }, mirrorFiles: ['protocol.md'] }
  );
  assert(errors.some(e => e.includes('engineCommit')));
  assert(errors.some(e => e.includes('mirror SYNC.json files')));
  assert(errors.some(e => e.includes('ocr')) === false);
  assert(compareGegenschlagPin({ ...gegPin, commit: 'bad' }, { sync }).some(e => e.includes('commit must be')));
  assert(compareGegenschlagContractSnapshot(gegPin, { ...gegContract, features: ['gsi'], protocol: 1 }).length >= 2);
});

test('supplemental component pins mirror the pinned Gegenschlag metadata and detect drift', () => {
  assert.deepEqual(compareSupplementalPins(manifest, gegPin), []);
  const drift = JSON.parse(JSON.stringify(manifest));
  const geg = drift.dependencies.find(dep => dep.id === 'gegenschlag-engine');
  geg.pin.commit = '1'.repeat(40);
  geg.probe.expectProtocol = 1;
  const obs = drift.dependencies.find(dep => dep.id === 'obs');
  obs.pin.version = '9.9.9';
  const ocr = drift.dependencies.find(dep => dep.id === 'ocr-small');
  ocr.targets['win32-x64'].probe.requiredFiles = ['wrong.mnn'];
  const mnn = drift.dependencies.find(dep => dep.id === 'ocr-mnn');
  mnn.pin.version = '0.0.0';
  const errors = compareSupplementalPins(drift, gegPin);
  assert(errors.some(e => e.includes('gegenschlag-engine.pin.commit')));
  assert(errors.some(e => e.includes('gegenschlag-engine.probe.expectProtocol')));
  assert(errors.some(e => e.includes('obs.pin.version')));
  assert(errors.some(e => e.includes('ocr-small.probe.requiredFiles')));
  assert(errors.some(e => e.includes('ocr-mnn.pin.version')));
});

test('workflow pin checker enforces pinned action SHAs, toolchains, Node version and parser pin source', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-workflows-'));
  try {
    const wf = path.join(dir, '.github', 'workflows');
    fs.mkdirSync(wf, { recursive: true });
    fs.mkdirSync(path.join(dir, 'replay'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'vendor', 'demoparser2'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'vendor', 'demoparser2', 'BASE_COMMIT'), `${baseCommit}\n`);
    fs.writeFileSync(path.join(dir, 'replay', 'rust-toolchain.toml'), 'channel = "1.100.1"\n');
    fs.writeFileSync(path.join(wf, 'ci.yml'), 'env:\n  RUST_TOOLCHAIN: 1.100.1\nsteps:\n  - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1\n    with:\n      node-version: 22.12.0\n');
    fs.writeFileSync(path.join(wf, 'parser.yml'), 'steps:\n  - run: tr -d " " < vendor/demoparser2/BASE_COMMIT\n');
    fs.writeFileSync(
      path.join(wf, 'release.yml'),
      'on:\n  workflow_dispatch:\nsteps:\n  - run: ${{ steps.fraglight.outputs.toolchain }}\n  - run: runtime-dependencies.js\n  - run: gh attestation verify artifact\n'
    );
    const errors = compareWorkflowPins(dir, { manifest, fragPin, nodePin, baseCommit });
    assert.deepEqual(errors, []);

    fs.writeFileSync(path.join(wf, 'ci.yml'), 'steps:\n  - uses: actions/checkout@v4\n  - run: node-version: 20\n');
    fs.writeFileSync(path.join(wf, 'bad.yml'), 'on:\n  pull_request_target:\npermissions: write-all\nenv:\n  RUST_TOOLCHAIN: 1.100.1\nsteps:\n  - uses: actions/setup-node@main\n');
    const bad = compareWorkflowPins(dir, { manifest, fragPin, nodePin, baseCommit });
    assert(bad.some(e => e.includes('must be pinned by full 40-char SHA')));
    assert(bad.some(e => e.includes('pull_request_target is forbidden')));
    assert(bad.some(e => e.includes('write-all permissions are forbidden')));
    assert(bad.some(e => e.includes('node-version')));
    assert(bad.some(e => e.includes('floating action ref')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runtime dependency CLI validates and reports JSON; help and bad args behave', () => {
  const script = path.join(__dirname, '..', 'scripts', 'runtime-dependencies.js');
  const run = spawnSync(process.execPath, [script, '--validate', '--json'], { cwd: ROOT, encoding: 'utf8', timeout: 15000 });
  assert.equal(run.status, 0, run.stderr);
  const report = JSON.parse(run.stdout);
  assert.equal(report.ok, true);
  assert.deepEqual(report.errors, []);
  assert.equal(report.manifest.release.version, packageJson.version);
  assert.equal(spawnSync(process.execPath, [script, '--help'], { encoding: 'utf8' }).status, 0);
  assert.equal(spawnSync(process.execPath, [script, '--nope'], { encoding: 'utf8' }).status, 2);
  assert.throws(() => parseCli(['--diff']), /requires a previous manifest/);
  const diff = spawnSync(process.execPath, [script, '--diff', path.join(ROOT, 'tests', 'fixtures', 'runtime-dependencies', 'manifest.json'), '--json'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 15000
  });
  assert.equal(diff.status, 0, diff.stderr);
  const parsed = JSON.parse(diff.stdout);
  assert.ok(Array.isArray(parsed.added) && Array.isArray(parsed.changed));
  assert.equal(parsed.releaseChanged, false);
});
