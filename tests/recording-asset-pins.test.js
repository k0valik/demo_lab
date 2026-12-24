const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  MANIFEST_PATH,
  validateManifest,
  assertManifest,
  loadManifest,
  targetForAsset,
  targetsForAsset,
  pinsSummary,
  HLAE_SOURCE_PREFIX,
  HLAE_DOWNLOAD_PREFIX,
  FFMPEG_SOURCE_PREFIX,
  FFMPEG_DOWNLOAD_PREFIX
} = require('../src/lib/recordingAssetPins');

const root = path.join(__dirname, '..');
const clone = value => JSON.parse(JSON.stringify(value));

test('vetted recording-asset manifest is valid and preserves the current exact pins', () => {
  const manifest = loadManifest();
  assert.equal(MANIFEST_PATH, path.join(root, 'vendor', 'recording-assets', 'PIN.json'));
  assert.deepEqual(validateManifest(manifest), []);
  assert.equal(manifest.schema, 1);
  assert.equal(manifest.hlae.version, 'v2.193.2');
  assert.equal(manifest.hlae.url, `${HLAE_DOWNLOAD_PREFIX}v2.193.2/hlae_2_193_2.zip`);
  assert.equal(manifest.hlae.size, 9137061);
  assert.equal(manifest.hlae.sha256, '44eec643c4abbe2965b17a0b5e0a9afce5cb77f437b1907a5dd359c021e0dd86');
  assert.equal(manifest.ffmpeg.version, 'N-130505-g065ec55e1d');
  assert.equal(manifest.ffmpeg.commit, 'N-130505-g065ec55e1d');
  assert.equal(manifest.ffmpeg.source, `${FFMPEG_SOURCE_PREFIX}autobuild-2026-12-21-12-44`);
  assert.equal(manifest.ffmpeg.assets.win32.url, `${FFMPEG_DOWNLOAD_PREFIX}autobuild-2026-12-21-12-44/ffmpeg-N-130505-g065ec55e1d-win64-gpl-shared.zip`);
  assert.equal(manifest.ffmpeg.assets.win32.size, 92959975);
  assert.equal(manifest.ffmpeg.assets.win32.sha256, '81085b0f9ab1bebfa9cb4431d81a3843213ceac813d132cb05ac94510ae26117');
  assert.equal(manifest.ffmpeg.assets.linux.url, `${FFMPEG_DOWNLOAD_PREFIX}autobuild-2026-12-21-12-44/ffmpeg-N-130505-g065ec55e1d-linux64-gpl.tar.xz`);
  assert.equal(manifest.ffmpeg.assets.linux.size, 65144148);
  assert.equal(manifest.ffmpeg.assets.linux.sha256, '097ae9eb4215e26109643a845649faa13fa54777fb9fae33431737f248ae1898');
  assert(new Set(manifest.ffmpeg.assets.win32.files).size === manifest.ffmpeg.assets.win32.files.length);
});

test('manifest validator rejects schema drift, non-official origins, bad hashes/sizes and unsafe layout', () => {
  const base = loadManifest();
  const invalidCases = [
    ['schema', m => (m.schema = 2), /schema/],
    ['missing hlae', m => delete m.hlae, /hlae section is required/],
    ['missing ffmpeg', m => delete m.ffmpeg, /ffmpeg section is required/],
    ['hlae non-official source', m => (m.hlae.source = 'https://github.com/evil/advancedfx/releases/tag/v2.193.2'), /official advancedfx/],
    ['hlae mismatched source', m => (m.hlae.source = `${HLAE_SOURCE_PREFIX}v2.193.1`), /official advancedfx/],
    ['hlae non-official url', m => (m.hlae.url = 'https://example.com/hlae.zip'), /official advancedfx/],
    ['hlae mismatched archive name', m => (m.hlae.url = `${HLAE_DOWNLOAD_PREFIX}v2.193.2/latest.zip`), /archive must be hlae_2_193_2\.zip/],
    ['hlae size zero', m => (m.hlae.size = 0), /positive integer/],
    ['hlae size string', m => (m.hlae.size = '9137061'), /positive integer/],
    ['hlae short sha', m => (m.hlae.sha256 = 'abc'), /hex digest/],
    ['hlae uppercase sha', m => (m.hlae.sha256 = m.hlae.sha256.toUpperCase()), /hex digest/],
    ['hlae zero sha', m => (m.hlae.sha256 = '0'.repeat(64)), /non-zero/],
    ['hlae placeholder sha', m => (m.hlae.sha256 = '<sha256>'), /placeholder/],
    ['hlae missing required file', m => (m.hlae.files = ['HLAE.exe']), /x64\/AfxHookSource2\.dll/],
    ['hlae traversal file', m => m.hlae.files.push('../evil.dll'), /unsafe\/invalid path/],
    ['ffmpeg commit mismatch', m => (m.ffmpeg.commit = 'N-1-gx'), /commit must equal/],
    ['ffmpeg non-official source', m => (m.ffmpeg.source = 'https://github.com/evil/FFmpeg-Builds/releases/tag/autobuild-2026-12-21-12-44'), /official FFmpeg-Builds/],
    ['ffmpeg bad source tag', m => (m.ffmpeg.source = `${FFMPEG_SOURCE_PREFIX}latest`), /autobuild timestamp/],
    ['ffmpeg latest source', m => (m.ffmpeg.source = `${FFMPEG_SOURCE_PREFIX}latest`), /official FFmpeg-Builds|autobuild/],
    ['ffmpeg missing platform', m => delete m.ffmpeg.assets.linux, /linux is required/],
    ['ffmpeg non-official url', m => (m.ffmpeg.assets.win32.url = 'https://example.com/ffmpeg.zip'), /official FFmpeg-Builds/],
    ['ffmpeg mismatched archive url', m => (m.ffmpeg.assets.win32.url = `${FFMPEG_DOWNLOAD_PREFIX}autobuild-2026-12-21-12-44/other.zip`), /must end with/],
    ['ffmpeg bad executable', m => (m.ffmpeg.assets.win32.executable = 'bin/ffmpeg'), /executable must be bin\/ffmpeg\.exe/],
    ['ffmpeg missing executable in files', m => m.ffmpeg.assets.win32.files.splice(0, 1), /must include bin\/ffmpeg\.exe/],
    ['ffmpeg missing license', m => m.ffmpeg.assets.linux.files.splice(1, 1), /must include LICENSE\.txt/],
    ['ffmpeg missing dlls', m => (m.ffmpeg.assets.win32.files = m.ffmpeg.assets.win32.files.filter(f => !f.endsWith('.dll'))), /shared-build DLLs/],
    ['ffmpeg traversal file', m => m.ffmpeg.assets.linux.files.push('bin/../../evil'), /unsafe\/invalid path/],
    ['ffmpeg unsafe root', m => (m.ffmpeg.assets.win32.root = '../root'), /root must be a safe/],
    ['ffmpeg placeholder version', m => (m.ffmpeg.version = 'TODO'), /placeholder/],
    ['ffmpeg zero sha', m => (m.ffmpeg.assets.linux.sha256 = '0'.repeat(64)), /non-zero/],
    ['placeholder url', m => (m.ffmpeg.assets.linux.url = `${FFMPEG_DOWNLOAD_PREFIX}<tag>/ffmpeg.tar.xz`), /placeholder/]
  ];
  for (const [label, mutate, pattern] of invalidCases) {
    const manifest = clone(base);
    mutate(manifest);
    const errors = validateManifest(manifest);
    assert(errors.length > 0, `${label} should be rejected`);
    assert(errors.some(error => pattern.test(error)), `${label}: ${errors.join('; ')}`);
    assert.throws(() => assertManifest(manifest), /Invalid recording asset manifest/);
  }
  assert.deepEqual(validateManifest(null), ['manifest must be a JSON object']);
  assert.deepEqual(validateManifest(base), []);
});

test('manifest maps vetted targets to the sidecar target/targets contract', () => {
  const manifest = loadManifest();
  const hlae = targetForAsset('hlae', 'win32', manifest);
  assert.equal(hlae.version, 'v2.193.2');
  assert.equal(hlae.platform, 'win32');
  assert.deepEqual(hlae.files, ['HLAE.exe', 'x64/AfxHookSource2.dll']);
  assert.equal(hlae.sha256.length, 64);
  assert.throws(() => targetForAsset('hlae', 'linux', manifest), /HLAE is only supported on Windows/);

  const win = targetForAsset('ffmpeg', 'win32', manifest);
  assert.equal(win.platform, 'win32');
  assert.equal(win.executable, 'bin/ffmpeg.exe');
  assert.equal(win.archive, 'ffmpeg-N-130505-g065ec55e1d-win64-gpl-shared.zip');
  assert.equal(win.root, 'ffmpeg-N-130505-g065ec55e1d-win64-gpl-shared');
  assert(win.files.includes('LICENSE.txt'));
  const linux = targetForAsset('ffmpeg', 'linux', manifest);
  assert.equal(linux.platform, 'linux');
  assert.equal(linux.executable, 'bin/ffmpeg');
  assert.throws(() => targetForAsset('ffmpeg', 'darwin', manifest), /No pinned FFmpeg target/);
  assert.throws(() => targetForAsset('pov', 'win32', manifest), /Unsupported recording asset/);

  assert.deepEqual(targetsForAsset('hlae', 'win32', manifest), { target: hlae });
  assert.deepEqual(targetsForAsset('ffmpeg', 'linux', manifest), { target: linux });
  const all = targetsForAsset('all', 'win32', manifest);
  assert.deepEqual(Object.keys(all.targets).sort(), ['ffmpeg', 'hlae']);
  assert.deepEqual(all.targets.hlae, hlae);
  assert.deepEqual(all.targets.ffmpeg, win);
  assert.throws(() => targetsForAsset('all', 'linux', manifest), /HLAE is only supported on Windows/);

  const summary = pinsSummary(manifest);
  assert.equal(summary.hlae.version, 'v2.193.2');
  assert.equal(summary.ffmpeg.version, 'N-130505-g065ec55e1d');
  assert.equal(summary.ffmpeg.assets.win32.sha256, manifest.ffmpeg.assets.win32.sha256);
});

test('single DemoLab manifest replaces duplicate pins and stale docs/code references', () => {
  for (const retired of ['vendor/ffmpeg', 'vendor/hlae', 'scripts/ffmpeg-vendor.js', 'scripts/hlae-vendor.js']) {
    assert.equal(fs.existsSync(path.join(root, retired)), false, `${retired} retired`);
  }
  const notices = fs.readFileSync(path.join(root, 'THIRD-PARTY-NOTICES.md'), 'utf8');
  assert.doesNotMatch(notices, /vendor\/ffmpeg|vendor\/hlae|PINNED_RELEASE/);
  assert.match(notices, /vendor\/recording-assets\/PIN\.json/);
  const agents = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
  assert.match(agents, /vendor\/recording-assets\/PIN\.json/);
  assert.doesNotMatch(agents, /vendor\/ffmpeg\/PIN\.json/);
  const hlaeSource = fs.readFileSync(path.join(root, 'src', 'lib', 'hlae.js'), 'utf8');
  assert.doesNotMatch(hlaeSource, /advancedfx|PINNED_RELEASE|https:\/\//);
  const bridgeSource = fs.readFileSync(path.join(root, 'src', 'lib', 'recordingAssetBridge.js'), 'utf8');
  assert.doesNotMatch(bridgeSource, /installRelease|latestRelease|bundledArchive/);
  const manifest = loadManifest();
  assert.match(manifest.ffmpeg.source, /^https:\/\/github\.com\/FFmpeg-Builds\/FFmpeg-Builds\/releases\/tag\//);
  assert.match(manifest.hlae.url, /^https:\/\/github\.com\/advancedfx\/advancedfx\/releases\/download\//);
});
