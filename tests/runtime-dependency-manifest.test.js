const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  ORIGINS,
  validateManifest,
  assertManifest,
  loadManifest,
  findDependency,
  resolvePlatform,
  resolveAll,
  diffManifests,
  platformKey,
  safeRelative
} = require('../src/lib/runtimeDependencyManifest');

const fixturePath = path.join(__dirname, 'fixtures', 'runtime-dependencies', 'manifest.json');
const loadFixture = () => JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
const clone = value => JSON.parse(JSON.stringify(value));

test('fixture runtime-dependency manifest validates and preserves exact pins', () => {
  const manifest = loadManifest(fixturePath);
  assert.deepEqual(validateManifest(manifest), []);
  assert.equal(manifest.schema, 1);
  assert.equal(manifest.release.version, '1.0.1');
  assert.equal(findDependency(manifest, 'hlae').pin.version, 'v2.193.2');
  assert.equal(
    findDependency(manifest, 'ffmpeg').targets['win32-x64'].sha256,
    '81085b0f9ab1bebfa9cb4431d81a3843213ceac813d132cb05ac94510ae26117'
  );
  assert.ok(findDependency(manifest, 'obs'));
  assert.ok(findDependency(manifest, 'ocr-small'));
});

test('platform resolution merges per-platform delivery overrides', () => {
  const manifest = loadFixture();
  const winObs = resolvePlatform(manifest, 'obs', 'win32-x64');
  assert.equal(winObs.supported, true);
  assert.equal(winObs.delivery, 'download');
  assert.equal(winObs.executor, 'builtin-download');
  assert.equal(winObs.download.archive, 'zip');
  assert.equal(winObs.download.executable, 'bin/64bit/obs64.exe');
  assert.deepEqual(winObs.download.files, ['bin/64bit/obs64.exe']);

  const linuxObs = resolvePlatform(manifest, 'obs', 'linux-x64');
  assert.equal(linuxObs.supported, true);
  assert.equal(linuxObs.delivery, 'external');
  assert.equal(linuxObs.executor, 'external-probe');
  assert.equal(linuxObs.download, null);
  assert.equal(linuxObs.probe.type, 'external');
  assert.equal(linuxObs.probe.expectVersion, '33.0.3');

  const linuxSidecar = resolvePlatform(manifest, 'fraglight-engine', 'linux-x64');
  assert.equal(linuxSidecar.supported, false);
  assert.equal(linuxSidecar.version, '0.28.0');

  assert.equal(resolvePlatform(manifest, 'demoparser2', 'linux-x64').delivery, 'bundled');
  assert.equal(resolvePlatform(manifest, 'demoparser2', 'linux-x64').bundled.path, 'vendor/demoparser2/demoparser2.linux-x64-gnu.node');
  assert.equal(resolveAll(manifest, 'win32-x64').length, manifest.dependencies.length);
  assert.throws(() => resolvePlatform(manifest, 'missing-id', 'win32-x64'), /Unknown runtime dependency/);
  assert.equal(platformKey('win32', 'x64'), 'win32-x64');
});

test('manifest validator rejects schema drift, non-official origins, unsafe layout and placeholder values', () => {
  const cases = [
    ['schema', m => (m.schema = 2), /schema must be 1/],
    ['missing release', m => delete m.release, /release must be an object/],
    ['bad release version', m => (m.release.version = 'latest'), /release\.version/],
    ['empty dependencies', m => (m.dependencies = []), /dependencies must be a non-empty array/],
    ['duplicate id', m => m.dependencies.push(clone(m.dependencies[0])), /duplicate dependency id/],
    ['bad id', m => (m.dependencies[0].id = 'Bad Id'), /id must match/],
    ['unknown kind', m => (m.dependencies[0].kind = 'plugin'), /kind must be one of/],
    ['unknown delivery', m => (m.dependencies[0].delivery = 'auto'), /delivery must be one of/],
    ['unknown executor', m => (m.dependencies[0].executor = 'magic'), /executor must be one of/],
    ['missing license', m => delete m.dependencies[0].license, /license must be a non-empty/],
    ['bad licenseFiles path', m => (m.dependencies[0].licenseFiles = ['../LICENSE']), /licenseFiles must contain safe relative/],
    ['bad featureGates', m => (m.dependencies[0].featureGates = ['']), /featureGates must be a list/],
    ['self requires', m => (m.dependencies[0].requires = ['demoparser2']), /requires must not reference itself/],
    ['unknown requires', m => (m.dependencies[0].requires = ['ghost']), /requires references unknown dependency ghost/],
    ['bad managedDir', m => (m.dependencies[4].managedDir = '../outside'), /managedDir must be a safe relative/],
    ['unknown origin', m => (m.dependencies[4].origin = 'evil'), /origin must be a known official origin/],
    ['bad pin version', m => (m.dependencies[0].pin.version = '<version>'), /pin\.version must be a non-empty/],
    ['bad pin commit', m => (m.dependencies[0].pin.commit = 'abc'), /pin\.commit must be a full 40-character/],
    ['non-https source', m => (m.dependencies[0].source = 'http://github.com/x/y'), /source must be an https URL/],
    ['latest source', m => (m.dependencies[0].source = 'https://github.com/x/y/releases/latest'), /must not use releases\/latest/],
    ['bad platform key', m => (m.dependencies[0].targets['windows'] = {}), /platform key must look like/],
    ['bad probe type', m => (m.dependencies[0].probe.type = 'shell'), /probe\.type must be one of/],
    ['bad probe expectProtocol', m => (m.dependencies[0].probe.expectProtocol = -1), /expectProtocol must be a non-negative/],
    ['bad probe requiredFiles', m => (m.dependencies[0].probe.requiredFiles = ['../x']), /requiredFiles contains an unsafe\/invalid path/],
    ['download wrong origin prefix', m => (m.dependencies[4].origin = 'hlae'), /pin\.repository must be advancedfx\/advancedfx/],
    ['download wrong origin url', m => delete m.dependencies[4].origin, /download entries require a known origin/],
    ['download missing tag', m => delete m.dependencies[4].pin.tag, /pin\.tag/],
    ['download latest url', m => {
      m.dependencies[4].targets['win32-x64'].url = 'https://github.com/advancedfx/advancedfx/releases/latest/hlae.zip';
      m.dependencies[4].pin.tag = 'latest';
    }, /releases\/latest/],
    [
      'download url outside tag path',
      m => (m.dependencies[4].targets['win32-x64'].url = 'https://github.com/advancedfx/advancedfx/releases/download/v9.9.9/hlae_2_193_2.zip'),
      /official pinned origin prefix/
    ],
    [
      'download non-https url',
      m => (m.dependencies[4].targets['win32-x64'].url = 'http://github.com/advancedfx/advancedfx/releases/download/v2.193.2/hlae_2_193_2.zip'),
      /\.url must be an exact https URL/
    ],
    ['download size zero', m => (m.dependencies[4].targets['win32-x64'].size = 0), /size must be a positive integer/],
    ['download size string', m => (m.dependencies[4].targets['win32-x64'].size = '9'), /size must be a positive integer/],
    ['download short sha', m => (m.dependencies[4].targets['win32-x64'].sha256 = 'abc'), /sha256 must be a non-zero/],
    ['download zero sha', m => (m.dependencies[4].targets['win32-x64'].sha256 = '0'.repeat(64)), /sha256 must be a non-zero/],
    ['download placeholder sha', m => (m.dependencies[4].targets['win32-x64'].sha256 = '<sha>'), /sha256 must be a non-zero/],
    ['download bad archive', m => (m.dependencies[4].targets['win32-x64'].archive = 'rar'), /archive must be one of/],
    [
      'download own executable not listed',
      m => (m.dependencies[4].targets['win32-x64'].executable = 'other.exe'),
      /files must include the executable/
    ],
    [
      'download traversal file',
      m => m.dependencies[4].targets['win32-x64'].files.push('../evil.dll'),
      /files contains an unsafe\/invalid path/
    ],
    ['download missing files', m => delete m.dependencies[4].targets['win32-x64'].files, /files must list the required extracted files/],
    ['file archive requires fileName', m => {
      const target = m.dependencies[4].targets['win32-x64'];
      target.archive = 'file';
      delete target.files;
      delete target.executable;
    }, /fileName must be a safe plain file name/],
    ['file archive rejects root', m => {
      const target = m.dependencies[4].targets['win32-x64'];
      target.archive = 'file';
      target.fileName = 'node.exe';
      target.files = ['node.exe'];
      target.root = 'bin';
    }, /root is not valid for archive "file"/],
    [
      'download with external executor',
      m => (m.dependencies[4].executor = 'external-probe'),
      /download entries must use a download executor/
    ],
    [
      'bundled with download executor',
      m => (m.dependencies[0].executor = 'builtin-download'),
      /bundled entries must use bundled-verify or app-updater/
    ],
    ['bundled missing path', m => delete m.dependencies[0].targets['win32-x64'].path, /path must be a safe relative/],
    ['bundled unsafe path', m => (m.dependencies[0].targets['win32-x64'].path = '../evil.node'), /path must be a safe relative/],
    ['bundled bad sha', m => (m.dependencies[0].targets['win32-x64'].sha256 = 'bad'), /sha256 must be a non-zero/],
    ['bundled with url', m => (m.dependencies[0].targets['win32-x64'].url = 'https://example.invalid/x'), /url is not valid for bundled/],
    [
      'external with url',
      m => (m.dependencies[8].targets['linux-x64'].url = 'https://example.invalid/obs'),
      /must not declare download url/
    ],
    ['external wrong executor', m => (m.dependencies[8].targets['linux-x64'].executor = 'builtin-download'), /must use external-probe/],
    ['prerequisite wrong executor', m => (m.dependencies[11].executor = 'builtin-download'), /must use external-probe/],
    ['missing targets', m => (m.dependencies[0].targets = {}), /targets must be a non-empty object/],
    ['managedDir required for download', m => delete m.dependencies[4].managedDir, /managedDir is required for downloaded dependencies/]
  ];
  for (const [name, mutate, pattern] of cases) {
    const manifest = clone(loadFixture());
    mutate(manifest);
    const errors = validateManifest(manifest);
    assert.ok(errors.some(error => pattern.test(error)), `${name}: expected ${pattern}, got ${JSON.stringify(errors)}`);
  }
  assert.throws(() => assertManifest({ schema: 2 }), /Invalid runtime dependency manifest/);
});

test('manifest diff reports added, removed, changed and unchanged dependencies', () => {
  const prev = loadFixture();
  const next = clone(prev);
  next.release.version = '1.0.2';
  const hlae = next.dependencies.find(dep => dep.id === 'hlae');
  hlae.pin.version = 'v2.194.0';
  hlae.pin.tag = 'v2.194.0';
  hlae.source = `${ORIGINS.hlae.sourcePrefix}v2.194.0`;
  hlae.targets['win32-x64'].url = `${ORIGINS.hlae.downloadPrefix}v2.194.0/hlae_2_194_0.zip`;
  hlae.targets['win32-x64'].sha256 = '1'.repeat(64);
  next.dependencies = next.dependencies.filter(dep => dep.id !== 'pov-hook');
  next.dependencies.push({
    id: 'extra-asset',
    title: 'Extra asset',
    kind: 'asset',
    delivery: 'external',
    executor: 'external-probe',
    pin: { version: '1.0.0' },
    license: 'MIT',
    targets: { 'win32-x64': {} }
  });
  const diff = diffManifests(prev, next);
  assert.equal(diff.releaseChanged, true);
  assert.deepEqual(diff.added, [{ id: 'extra-asset', version: '1.0.0' }]);
  assert.deepEqual(diff.removed, [{ id: 'pov-hook', version: 'hlae-v2.193.2-mirv_pov+clipforge-parts' }]);
  assert.equal(diff.changed.length, 1);
  assert.equal(diff.changed[0].id, 'hlae');
  assert.equal(diff.changed[0].fromVersion, 'v2.193.2');
  assert.equal(diff.changed[0].toVersion, 'v2.194.0');
  assert.ok(diff.changed[0].fields.version);
  assert.ok(diff.changed[0].fields.targets);
  assert.ok(diff.unchanged.includes('ffmpeg'));
  assert.ok(diff.unchanged.includes('demoparser2'));

  const platformDiff = diffManifests(prev, next, 'win32-x64');
  assert.equal(platformDiff.changed.length, 1);
  assert.ok(platformDiff.changed[0].fields.target);
  assert.equal(safeRelative('a/b.txt'), true);
  assert.equal(safeRelative('../b.txt'), false);
});

test('embedded unified manifest loads from the repo root and includes supplemental components', () => {
  const { loadEmbeddedManifest } = require('../src/lib/runtimeDependencyManifest');
  const root = path.join(__dirname, '..');
  const embedded = loadEmbeddedManifest({ root });
  assert.equal(embedded.release.version, require('../package.json').version);
  assert.equal(embedded.dependencies.length, 14);
  for (const id of ['gegenschlag-engine', 'obs', 'ocr-small', 'ocr-medium', 'ocr-mnn', 'geometry', 'cs2']) {
    assert.ok(embedded.dependencies.some(dep => dep.id === id), `embedded manifest includes ${id}`);
  }
  assert.equal(embedded.dependencies.find(dep => dep.id === 'hlae').delivery, 'download');
  assert.equal(embedded.dependencies.find(dep => dep.id === 'gegenschlag-engine').delivery, 'external');
});
