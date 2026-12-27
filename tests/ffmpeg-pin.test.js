const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  loadManifest,
  FFMPEG_SOURCE_PREFIX,
  FFMPEG_DOWNLOAD_PREFIX,
  FFMPEG_EXECUTABLES
} = require('../src/lib/recordingAssetPins');
const { verifyFile } = require('../scripts/pinned-download');

const root = path.join(__dirname, '..');

test('FFmpeg pin metadata records the exact upstream release, URLs and checksums in the manifest', () => {
  const manifest = loadManifest();
  const ffmpeg = manifest.ffmpeg;
  assert.equal(ffmpeg.version, 'N-130505-g065ec55e1d');
  assert.equal(ffmpeg.commit, 'N-130505-g065ec55e1d');
  assert.equal(ffmpeg.source, `${FFMPEG_SOURCE_PREFIX}autobuild-2026-12-21-12-44`);
  assert.equal(ffmpeg.license, 'GPLv3');
  for (const platform of ['win32', 'linux']) {
    const asset = ffmpeg.assets[platform];
    assert.match(asset.url, new RegExp(`^${FFMPEG_DOWNLOAD_PREFIX.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}autobuild-2026-12-21-12-44/`));
    assert.equal(asset.url, `${FFMPEG_DOWNLOAD_PREFIX}autobuild-2026-12-21-12-44/${asset.archive}`);
    assert.match(asset.sha256, /^[0-9a-f]{64}$/);
    assert(asset.size > 0);
    assert.equal(asset.executable, FFMPEG_EXECUTABLES[platform]);
    assert(asset.files.includes(asset.executable));
    assert(asset.files.includes('LICENSE.txt'));
    assert.equal(asset.root, `ffmpeg-N-130505-g065ec55e1d-${platform === 'win32' ? 'win64' : 'linux64'}-gpl${platform === 'win32' ? '-shared' : ''}`);
  }
  const win = ffmpeg.assets.win32;
  assert.equal(win.size, 92959975);
  assert.equal(win.sha256, '81085b0f9ab1bebfa9cb4431d81a3843213ceac813d132cb05ac94510ae26117');
  assert.equal(win.files.filter(f => f.endsWith('.dll')).length, 7);
  assert.equal(win.files.includes('bin/ffmpeg.exe'), true);
  const linux = ffmpeg.assets.linux;
  assert.equal(linux.size, 65144148);
  assert.equal(linux.sha256, '097ae9eb4215e26109643a845649faa13fa54777fb9fae33431737f248ae1898');
  assert.equal(linux.files.includes('bin/ffmpeg'), true);
});

test('FFmpeg build pin includes license and notices for runtime-downloaded assets', () => {
  const manifest = loadManifest();
  assert.equal(manifest.ffmpeg.license, 'GPLv3');
  const license = fs.readFileSync(path.join(root, 'vendor', 'recording-assets', 'LICENSE-FFMPEG.txt'), 'utf8');
  assert.match(license, /GNU GENERAL PUBLIC LICENSE/);
  assert.match(license, /Version 3/);
  const readme = fs.readFileSync(path.join(root, 'vendor', 'recording-assets', 'README.md'), 'utf8');
  assert.match(readme, /ffmpeg\.org\/download\.html|FFmpeg-Builds/);
  assert.match(readme, /not bundled|never|runtime/i);
  const notices = fs.readFileSync(path.join(root, 'THIRD-PARTY-NOTICES.md'), 'utf8');
  assert.match(notices, /FFmpeg/);
  assert.match(notices, /vendor\/recording-assets\/PIN\.json/);
  assert.match(notices, /not bundled|runtime/i);
});

test('FFmpeg archives and bundled baselines are not committed or packaged into the app', () => {
  assert.equal(fs.existsSync(path.join(root, 'vendor', 'ffmpeg')), false, 'old vendor/ffmpeg pin directory retired');
  assert.equal(fs.existsSync(path.join(root, 'vendor', 'hlae')), false, 'old vendor/hlae pin directory retired');
  const pkg = require('../package.json');
  assert(!JSON.stringify(pkg.build.files).includes('vendor/ffmpeg'));
  assert(JSON.stringify(pkg.build.files).includes('vendor/recording-assets/**'));
  for (const platform of ['win', 'linux']) {
    const entries = pkg.build[platform].extraResources || [];
    assert.equal(entries.some(item => item.from === 'build/ffmpeg'), false, `${platform} does not bundle FFmpeg`);
    assert.equal(entries.some(item => item.from === 'build/hlae'), false, `${platform} does not bundle HLAE`);
    assert(entries.some(item => item.from === 'build/recording-engine'));
    assert(entries.some(item => item.from === 'build/recording-helper'));
  }
  assert.equal(fs.existsSync(path.join(root, 'scripts', 'ffmpeg-vendor.js')), false);
  assert.equal(fs.existsSync(path.join(root, 'scripts', 'hlae-vendor.js')), false);
  const dist = fs.readFileSync(path.join(root, 'scripts', 'dist.js'), 'utf8');
  assert.doesNotMatch(dist, /ffmpeg-vendor|hlae-vendor|extractAsset|stageHlae|build\/ffmpeg|build\/hlae/);
});

test('FFmpeg staging/pin helper used for build-time downloads still verifies exact size and SHA-256', () => {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'demolab-pin-'));
  try {
    const file = path.join(dir, 'asset.bin');
    fs.writeFileSync(file, 'pinned bytes');
    const sha256 = require('node:crypto').createHash('sha256').update('pinned bytes').digest('hex');
    assert(verifyFile(file, { size: 12, sha256 }));
    assert(!verifyFile(file, { size: 11, sha256 }));
    assert(!verifyFile(file, { size: 12, sha256: '0'.repeat(64) }));
    assert(!verifyFile(path.join(dir, 'missing'), { size: 12, sha256 }));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
