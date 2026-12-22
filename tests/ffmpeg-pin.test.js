const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { PIN, verifyAsset } = require('../scripts/ffmpeg-vendor');

const vendor = path.join(__dirname, '..', 'vendor', 'ffmpeg');
const sha256 = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

test('vendored FFmpeg archives match the pinned release metadata and SHA-256', () => {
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
    assert.equal(fs.statSync(path.join(vendor, a.archive)).size, a.size);
    assert.equal(sha256(path.join(vendor, a.archive)), a.sha256);
    assert.equal(sums[a.archive], a.sha256);
    assert.equal(verifyAsset(platform).sha256, a.sha256);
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
});
