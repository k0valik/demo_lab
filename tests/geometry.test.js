const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const geometry = require('../src/lib/geometry');
const { MapGeometry, loadGeometry } = geometry;

// Minimal valid AWMH mesh (the format documented in src/lib/geometry.js): one triangle in the XY plane.
function meshBuffer() {
  const buf = Buffer.alloc(16 + 3 * 12 + 1 * 12);
  buf.write('AWMH', 0, 'latin1');
  buf.writeUInt32LE(1, 4);
  buf.writeUInt32LE(3, 8);
  buf.writeUInt32LE(1, 12);
  let offset = 16;
  for (const vertex of [
    [0, 0, 0],
    [100, 0, 0],
    [0, 100, 0]
  ]) {
    for (const value of vertex) {
      buf.writeFloatLE(value, offset);
      offset += 4;
    }
  }
  for (const index of [0, 1, 2]) {
    buf.writeUInt32LE(index, offset);
    offset += 4;
  }
  return buf;
}

test('loadGeometry reads local cached meshes and returns null when absent', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'geometry-local-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.equal(loadGeometry(dir, 'de_dust2'), null);
  fs.writeFileSync(path.join(dir, 'de_dust2.mesh'), meshBuffer());
  const geo = loadGeometry(dir, 'de_dust2');
  assert.ok(geo instanceof MapGeometry);
  assert.equal(geo.triangles, 1);
  assert.equal(geo.blocked(25, 25, 10, 25, 25, -10), true, 'ray crossing the triangle is blocked');
  assert.equal(geo.blocked(25, 25, 10, 25, 25, 5), false, 'ray above the triangle is clear');
  assert.equal(loadGeometry(dir, '../de_dust2'), null, 'map names are joined as plain file names only');
});

test('geometry module performs no downloads itself and no longer exports a downloader/pin', () => {
  assert.deepEqual(Object.keys(geometry).sort(), ['MapGeometry', 'loadGeometry']);
  assert.equal(geometry.ensureGeometry, undefined);
  assert.equal(geometry.GEOMETRY_RELEASE, undefined);
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'lib', 'geometry.js'), 'utf8');
  assert.doesNotMatch(source, /require\(['"](?:https?|net|tls|dns)['"]\)|require\(['"]crypto['"]\)|require\(['"]zlib['"]\)|\bfetch\(|ensureGeometry/);
});
