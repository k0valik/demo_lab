const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  validateFraglightReleasePin,
  validateGegenschlagReleasePin,
  detectComponent,
  parseCli
} = require('../scripts/check-release-pins');

const ROOT = path.join(__dirname, '..');
const fixture = name => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'release-pins', name), 'utf8'));
const clone = value => JSON.parse(JSON.stringify(value));

test('release-pin validators accept the candidate fixtures and detect drift', () => {
  const fr = fixture('fraglight-release-pin.json');
  assert.deepEqual(validateFraglightReleasePin(fr), []);
  assert.equal(detectComponent(fr), 'fraglight');
  assert(
    validateFraglightReleasePin({ ...clone(fr), version: '0.29.0' }).some(e => e.includes('version vs vendor pin'))
  );
  assert.deepEqual(validateFraglightReleasePin({ ...clone(fr), version: '0.29.0', features: ['record'] }, { allowPinMismatch: true }).filter(e => e.includes('vs vendor pin')), []);
  assert(validateFraglightReleasePin({ ...clone(fr), releaseAsset: { ...fr.releaseAsset, sha256: 'bad' } }).some(e => e.includes('releaseAsset.sha256')));
  assert(validateFraglightReleasePin({ ...clone(fr), hud: { ...fr.hud, sha256: '7'.repeat(64) } }).some(e => e.includes('hud.sha256')));
  assert(validateFraglightReleasePin({ ...clone(fr), pov: { ...fr.pov, sha256: '8'.repeat(64) } }).some(e => e.includes('pov.sha256')));
  assert(validateFraglightReleasePin({ ...clone(fr), commit: 'short' }).some(e => e.includes('commit must be')));

  const geg = fixture('gegenschlag-release-pin.json');
  assert.deepEqual(validateGegenschlagReleasePin(geg), []);
  assert.equal(detectComponent(geg), 'gegenschlag');
  assert(validateGegenschlagReleasePin({ ...clone(geg), version: '0.2.0' }).some(e => e.includes('version vs pin')));
  assert(
    validateGegenschlagReleasePin({ ...clone(geg), version: '0.2.0' }, { allowPinMismatch: true }).filter(e => e.includes('vs pin')).length === 0
  );
  const missingAsset = clone(geg);
  delete missingAsset.releaseAssets['linux-x64'];
  assert(validateGegenschlagReleasePin(missingAsset).some(e => e.includes('releaseAssets.linux-x64')));
  const badSha = clone(geg);
  badSha.releaseAssets['win32-x64'].sha256 = '0'.repeat(64);
  assert(validateGegenschlagReleasePin(badSha).some(e => e.includes('win32-x64.sha256')));
  const badOcr = clone(geg);
  badOcr.ocr.mnn.sha256 = '9'.repeat(64);
  assert(validateGegenschlagReleasePin(badOcr).some(e => e.includes('ocr.mnn')));
  assert(validateGegenschlagReleasePin({ ...clone(geg), obs: { expectedVersion: '1.0.0', expectedWebSocketVersion: '1' } }).some(e => e.includes('obs')));
});

test('release-pin CLI validates fixtures and reports usage errors', () => {
  const script = path.join(ROOT, 'scripts', 'check-release-pins.js');
  for (const name of ['fraglight-release-pin.json', 'gegenschlag-release-pin.json']) {
    const run = spawnSync(process.execPath, [script, '--file', path.join(__dirname, 'fixtures', 'release-pins', name), '--json'], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 15000
    });
    assert.equal(run.status, 0, run.stderr);
    const report = JSON.parse(run.stdout);
    assert.equal(report.ok, true);
    assert.deepEqual(report.errors, []);
  }
  assert.equal(spawnSync(process.execPath, [script, '--help'], { encoding: 'utf8' }).status, 0);
  assert.equal(spawnSync(process.execPath, [script, '--file', path.join(__dirname, 'missing.json')], { encoding: 'utf8' }).status, 1);
  assert.throws(() => parseCli(['--file']), /requires a value/);
});
