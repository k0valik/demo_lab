const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PINNED_RELEASE, latestRelease, archiveName, verifiedArchive, hlaeFiles } = require('../src/lib/hlae');

test('HLAE update lookup returns the pinned, checksum-verified release without network access', async () => {
  assert.deepEqual(PINNED_RELEASE, {
    version: '2.193.2',
    published: '2026-11-24T03:15:52Z',
    url: 'https://github.com/advancedfx/advancedfx/releases/download/v2.193.2/hlae_2_193_2.zip',
    size: 9137061,
    sha256: '44eec643c4abbe2965b17a0b5e0a9afce5cb77f437b1907a5dd359c021e0dd86'
  });
  assert.deepEqual(await latestRelease(), PINNED_RELEASE);
  assert.equal(archiveName(PINNED_RELEASE), 'hlae_2_193_2.zip');
  assert.match(PINNED_RELEASE.sha256, /^[0-9a-f]{64}$/);
});

test('HLAE pin ships license and third-party notices', () => {
  const root = path.join(__dirname, '..');
  assert.match(fs.readFileSync(path.join(root, 'vendor', 'hlae', 'LICENSE'), 'utf8'), /MIT License/);
  assert.match(fs.readFileSync(path.join(root, 'THIRD-PARTY-NOTICES.md'), 'utf8'), /HLAE/);
  const pkg = require('../package.json');
  assert(JSON.stringify(pkg.build.win.extraResources).includes('build/hlae'));
});

test('HLAE verifiedArchive rejects wrong size or checksum', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-hlae-'));
  try {
    const file = path.join(dir, 'hlae.zip');
    fs.writeFileSync(file, 'hlae payload');
    const release = {
      size: 12,
      sha256: crypto.createHash('sha256').update('hlae payload').digest('hex')
    };
    assert(await verifiedArchive(file, release));
    assert(!(await verifiedArchive(file, { ...release, size: 13 })));
    assert(!(await verifiedArchive(file, { ...release, sha256: '0'.repeat(64) })));
    assert(!(await verifiedArchive(file, { ...release, sha256: null })));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('hlae.js keeps only install/version/pinned helpers; session driver lives in hlaeSession.js', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/lib/hlae.js'), 'utf8');
  const helpers = require('../src/lib/hlae');
  assert.equal(helpers.HlaeSession, undefined);
  assert.equal(typeof helpers.hlaeFiles, 'function');
  assert.equal(typeof helpers.cs2Pids, 'function');
  assert.equal(typeof helpers.FFMPEG_OPTS, 'object');
  assert.doesNotMatch(source, /HlaeSession|netconport|net\.connect|require\(['"]net['"]\)|require\(['"]child_process['"]\).*spawn/);
  assert.deepEqual(hlaeFiles('C:\\hlae'), {
    exe: path.join('C:\\hlae', 'HLAE.exe'),
    hook: path.join('C:\\hlae', 'x64', 'AfxHookSource2.dll'),
    ini: path.join('C:\\hlae', 'ffmpeg', 'ffmpeg.ini')
  });
});
