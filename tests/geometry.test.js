const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { ensureGeometry, GEOMETRY_RELEASE } = require('../src/lib/geometry');

test('existing geometry pack checks for missing Cobblestone but skips installed and unsupported maps', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'geometry-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ release: GEOMETRY_RELEASE.tag }));
  fs.writeFileSync(path.join(dir, 'de_nuke.mesh'), 'installed');
  const calls = [];
  const manifest = {
    maps: ['de_cbble'],
    artifacts: { 'geometry.zip': { sha256: GEOMETRY_RELEASE.geometrySha256 } }
  };
  const fetch = async url => {
    calls.push(url);
    if (url === GEOMETRY_RELEASE.geometryUrl) return { ok: false, status: 503 };
    if (url === GEOMETRY_RELEASE.manifestUrl) return { ok: true, json: async () => manifest };
    throw new Error(`Unexpected URL: ${url}`);
  };
  const ensure = map => ensureGeometry(dir, fetch, undefined, map);
  await ensure('de_nuke');
  assert.equal(calls.length, 0);
  await ensure('unknown');
  assert.equal(calls.length, 1);
  await assert.rejects(ensure('de_cbble'), /503/);
  assert.equal(calls.length, 3);
  assert.equal(calls.at(-1), GEOMETRY_RELEASE.geometryUrl);
  assert.equal(fs.readFileSync(path.join(dir, 'de_nuke.mesh'), 'utf8'), 'installed');
});

test('refuses a geometry manifest or archive that does not match the pinned release', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'geometry-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const manifest = { maps: ['de_cbble'], artifacts: { 'geometry.zip': { sha256: '0'.repeat(64) } } };
  const badManifest = async url => {
    if (url === GEOMETRY_RELEASE.manifestUrl) return { ok: true, json: async () => manifest };
    throw new Error(`Unexpected URL: ${url}`);
  };
  await assert.rejects(ensureGeometry(dir, badManifest, undefined, 'de_cbble'), /manifest does not match/i);

  const goodManifest = async url => {
    if (url === GEOMETRY_RELEASE.manifestUrl)
      return {
        ok: true,
        json: async () => ({ maps: ['de_cbble'], artifacts: { 'geometry.zip': { sha256: GEOMETRY_RELEASE.geometrySha256 } } })
      };
    if (url === GEOMETRY_RELEASE.geometryUrl) return { ok: true, arrayBuffer: async () => Buffer.alloc(GEOMETRY_RELEASE.geometrySize) };
    throw new Error(`Unexpected URL: ${url}`);
  };
  await assert.rejects(ensureGeometry(dir, goodManifest, undefined, 'de_cbble'), /checksum mismatch/i);
});
