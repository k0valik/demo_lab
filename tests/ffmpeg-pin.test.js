const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PIN, VERSION_FILE, writeVersionMetadata } = require('../scripts/ffmpeg-vendor');
const { verifyFile } = require('../scripts/pinned-download');

const root = path.join(__dirname, '..');
const vendor = path.join(root, 'vendor', 'ffmpeg');

test('FFmpeg pin metadata records the exact upstream release, URLs and checksums', () => {
  assert.equal(PIN.commit, 'N-130505-g065ec55e1d');
  assert.match(PIN.source, /^https:\/\/github\.com\/FFmpeg-Builds\/FFmpeg-Builds\/releases\/tag\/autobuild-/);
  const sums = Object.fromEntries(
    fs
      .readFileSync(path.join(vendor, 'SHA256SUMS'), 'utf8')
      .trim()
      .split(/\r?\n/)
      .map(line => line.trim().split(/\s+/))
      .map(([hash, name]) => [name, hash])
  );
  for (const platform of ['win32', 'linux']) {
    const a = PIN.assets[platform];
    assert.match(
      a.url,
      new RegExp(`/releases/download/${PIN.source.split('/').pop()}/${a.archive.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)
    );
    assert.match(a.sha256, /^[0-9a-f]{64}$/);
    assert(a.size > 0);
    assert.equal(sums[a.archive], a.sha256);
  }
  assert.equal(PIN.assets.win32.files.filter(f => f.endsWith('.dll')).length, 7);
  assert(PIN.assets.win32.files.includes('bin/ffmpeg.exe'));
  assert(PIN.assets.linux.files.includes('bin/ffmpeg'));
});

test('FFmpeg build pin includes license and source details', () => {
  assert.equal(PIN.license, 'GPLv3');
  const license = fs.readFileSync(path.join(vendor, 'LICENSE.txt'), 'utf8');
  assert.match(license, /GNU GENERAL PUBLIC LICENSE/);
  assert.match(license, /Version 3/);
  assert(fs.readFileSync(path.join(vendor, 'README.md'), 'utf8').includes('ffmpeg.org/download.html'));
  assert(fs.readFileSync(path.join(root, 'THIRD-PARTY-NOTICES.md'), 'utf8').includes('FFmpeg'));
});

test('FFmpeg archives are not committed or packaged into the app', () => {
  assert(!fs.readdirSync(vendor).some(name => /\.(zip|tar\.xz)$/.test(name)), 'no FFmpeg archive in vendor/ffmpeg');
  const pkg = require('../package.json');
  assert(!JSON.stringify(pkg.build.files).includes('vendor/**'));
  assert(!JSON.stringify(pkg.build).includes('vendor/ffmpeg'));
  assert(JSON.stringify(pkg.build.win.extraResources).includes('build/ffmpeg'));
  for (const platform of ['win', 'linux']) {
    const entry = pkg.build[platform].extraResources.find(item => item.from === 'build/ffmpeg');
    assert.ok(entry, `${platform} bundles build/ffmpeg`);
    assert(entry.filter.includes(VERSION_FILE), `${platform} bundles ${VERSION_FILE}`);
  }
});

test('FFmpeg staging writes clipforge_version.txt with the pinned manifest version', () => {
  assert.equal(VERSION_FILE, 'clipforge_version.txt');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'demolab-ffmpeg-version-'));
  try {
    const file = writeVersionMetadata(dir);
    assert.equal(path.basename(file), 'clipforge_version.txt');
    assert.equal(fs.readFileSync(file, 'utf8'), PIN.commit);
    assert.equal(fs.readFileSync(file, 'utf8'), 'N-130505-g065ec55e1d');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('pinned download verification checks exact size and SHA-256', () => {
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
