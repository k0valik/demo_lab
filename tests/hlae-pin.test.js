const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadManifest, HLAE_SOURCE_PREFIX, HLAE_DOWNLOAD_PREFIX } = require('../src/lib/recordingAssetPins');

const root = path.join(__dirname, '..');

test('HLAE manifest entry records the exact pinned release, official URL, size, SHA-256 and license', () => {
  const manifest = loadManifest();
  const hlae = manifest.hlae;
  assert.equal(hlae.version, 'v2.193.2');
  assert.equal(hlae.source, `${HLAE_SOURCE_PREFIX}v2.193.2`);
  assert.equal(hlae.url, `${HLAE_DOWNLOAD_PREFIX}v2.193.2/hlae_2_193_2.zip`);
  assert.equal(hlae.size, 9137061);
  assert.equal(hlae.sha256, '44eec643c4abbe2965b17a0b5e0a9afce5cb77f437b1907a5dd359c021e0dd86');
  assert.equal(hlae.license, 'MIT');
  assert.deepEqual(hlae.files, ['HLAE.exe', 'x64/AfxHookSource2.dll']);
});

test('HLAE pin ships license and third-party notices without bundled installer assets', () => {
  assert.match(fs.readFileSync(path.join(root, 'vendor', 'recording-assets', 'LICENSE-HLAE.txt'), 'utf8'), /MIT License/);
  assert.match(fs.readFileSync(path.join(root, 'vendor', 'recording-assets', 'LICENSE-HLAE.txt'), 'utf8'), /AdvancedFX|HLAE/i);
  const notices = fs.readFileSync(path.join(root, 'THIRD-PARTY-NOTICES.md'), 'utf8');
  assert.match(notices, /HLAE/);
  assert.match(notices, /vendor\/recording-assets\/PIN\.json/);
  const pkg = require('../package.json');
  assert.equal(JSON.stringify(pkg.build).includes('build/hlae'), false);
  assert.equal(JSON.stringify(pkg.build).includes('build/ffmpeg'), false);
});

test('hlae.js keeps only local file/version/process helpers; no bundled download/install or session driver', () => {
  const source = fs.readFileSync(path.join(root, 'src', 'lib', 'hlae.js'), 'utf8');
  const helpers = require('../src/lib/hlae');
  assert.deepEqual(Object.keys(helpers).sort(), ['cs2Pids', 'hlaeFiles', 'hlaeVersion', 'isInstalled', 'missingFiles']);
  assert.equal(helpers.PINNED_RELEASE, undefined);
  assert.equal(helpers.latestRelease, undefined);
  assert.equal(helpers.installRelease, undefined);
  assert.equal(helpers.bundledArchive, undefined);
  assert.equal(helpers.HlaeSession, undefined);
  assert.doesNotMatch(source, /PINNED_RELEASE|latestRelease|installRelease|bundledArchive|https\.get|createHash|Expand-Archive/);
  assert.doesNotMatch(source, /HlaeSession|netconport|net\.connect|require\(['"]net['"]\)/);
  assert.deepEqual(helpers.hlaeFiles('C:\\hlae'), {
    exe: path.join('C:\\hlae', 'HLAE.exe'),
    hook: path.join('C:\\hlae', 'x64', 'AfxHookSource2.dll'),
    ini: path.join('C:\\hlae', 'ffmpeg', 'ffmpeg.ini')
  });
});

test('local HLAE missingFiles/isInstalled checks required files without network', () => {
  const { missingFiles, isInstalled, hlaeVersion } = require('../src/lib/hlae');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-hlae-local-'));
  try {
    assert.deepEqual(missingFiles(dir, 'win32').sort(), ['HLAE.exe', path.join('x64', 'AfxHookSource2.dll')].sort());
    assert.equal(isInstalled(dir, 'win32'), false);
    fs.mkdirSync(path.join(dir, 'x64'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'HLAE.exe'), 'exe');
    fs.writeFileSync(path.join(dir, 'x64', 'AfxHookSource2.dll'), 'hook');
    fs.writeFileSync(path.join(dir, 'changelog.xml'), '<changelog><version>2.193.2</version></changelog>');
    assert.deepEqual(missingFiles(dir, 'win32'), []);
    assert.equal(isInstalled(dir, 'win32'), true);
    assert.equal(hlaeVersion(dir), '2.193.2');
    assert.deepEqual(missingFiles(dir, 'linux'), ['HLAE is only supported on Windows']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
