const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');

const ClipPreviewMap = require('../src/lib/clipPreviewMap');
const ClipPreview = require('../src/lib/clipPreview');
const ClipPreviewRender = require('../src/lib/clipPreviewRender');
const ClipPreviewUI = require('../src/renderer/clip-preview');
const RecordingDirector = require('../src/renderer/recording-director');
const presets = require('../src/lib/recordingPresets');
const { loadCatalog, flattenCatalog, createTranslator } = require('../src/lib/i18n');

const root = path.join(__dirname, '..');
const P1 = '76561190000000001';

function tempDir(t, prefix = 'demolab-map-preview-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeS3D2({ positions, normals = null, colors = null, indices, magic = 'S3D2' }) {
  const vertexCount = positions.length / 3;
  const indexCount = indices.length;
  const header = Buffer.alloc(16);
  header.write(magic, 0, 'ascii');
  header.writeUInt32LE(vertexCount, 4);
  header.writeUInt32LE(indexCount, 8);
  header.writeUInt32LE(0, 12);
  const posBuf = Buffer.alloc(vertexCount * 12);
  for (let i = 0; i < positions.length; i++) posBuf.writeFloatLE(positions[i], i * 4);
  const nrmValues = normals || Array.from({ length: vertexCount }, () => [0, 0, 127, 0]).flat();
  const nrmBuf = Buffer.alloc(vertexCount * 4);
  for (let i = 0; i < nrmValues.length; i++) nrmBuf.writeInt8(nrmValues[i], i);
  const colValues = colors || Array.from({ length: vertexCount }, () => [128, 128, 128, 0]).flat();
  const colBuf = Buffer.alloc(vertexCount * 4);
  for (let i = 0; i < colValues.length; i++) colBuf.writeUInt8(colValues[i], i);
  const idxBuf = Buffer.alloc(indexCount * 4);
  for (let i = 0; i < indices.length; i++) idxBuf.writeUInt32LE(indices[i], i * 4);
  return Buffer.concat(magic === 'S3D2' ? [header, posBuf, nrmBuf, colBuf, idxBuf] : [header, posBuf, nrmBuf, idxBuf]);
}

function standardMapBuffer() {
  return makeS3D2({
    positions: [200, -100, 0, 200, 100, 0, 200, 0, 120, 300, -100, 0, 300, 100, 0, 300, 0, 120],
    colors: [255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0],
    indices: [0, 1, 2, 3, 4, 5]
  });
}

function writeCachedMap(dir, mapName, buffer) {
  const mapDir = path.join(dir, 'maps3d', mapName);
  fs.mkdirSync(mapDir, { recursive: true });
  const file = path.join(mapDir, 'map.bin');
  fs.writeFileSync(file, buffer);
  return file;
}

function minimalReplay() {
  return {
    map: 'de_mirage',
    tickrate: 64,
    players: [{ steamid: P1, name: 'POV One' }],
    rounds: [],
    kills: [],
    shots: [],
    nades: [],
    track: null
  };
}

function minimalHighlight() {
  return { round: 1, tickrate: 64, segments: [{ start: 1000, end: 1128 }], kills: [] };
}

function minimalPlan(mapStatus = null) {
  return ClipPreview.buildPreviewPlan({
    replay: minimalReplay(),
    highlight: minimalHighlight(),
    player: { steamid: P1, name: 'POV One', slot: 1 },
    recordingMetadata: { roster: [], clips: [] },
    preset: presets.getBuiltinPreset('pov-only'),
    mapStatus
  });
}

function samplePlan(frameCount = 4) {
  const frames = [];
  for (let i = 0; i < frameCount; i++) {
    const t = frameCount > 1 ? i / (frameCount - 1) : 0;
    frames.push({
      index: i,
      tick: 1000 + i * 20,
      timeSec: t * 2,
      progress: t,
      frameCount,
      camera: {
        position: [0 + t * 30, 0, 64],
        yaw: t * 8,
        pitch: 0,
        fov: 90,
        mode: 'pov',
        phase: 'pov',
        source: 'pov'
      },
      players: [
        {
          steamid: P1,
          name: 'POV One',
          team: 'T',
          alive: true,
          health: 100,
          x: 30 + t * 10,
          y: 0,
          z: 0,
          isPov: true
        }
      ],
      markers: { kills: [], tracers: [], grenades: [] }
    });
  }
  return {
    map: 'de_mirage',
    tickrate: 64,
    clip: { startTick: 1000, endTick: 1120, durationSec: 2, approximate: false },
    frameCount,
    cameraPlan: { mode: 'pov', used: false, fallback: false },
    preset: { id: 'pov-only', name: 'POV' },
    frames,
    warnings: [],
    notices: [],
    summary: { warnings: 0, notices: 0 }
  };
}

function polygonFills(svg) {
  const fills = [];
  for (const match of svg.matchAll(/<polygon [^>]*fill="(#[0-9a-f]{6})" fill-opacity="0\.9"/g)) fills.push(match[1]);
  return fills;
}

function hexRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

test('S3D2 parser reads positions, normals, colors, indices and sampled bounds', () => {
  const parsed = ClipPreviewMap.parseCompactMap(standardMapBuffer());
  assert.equal(parsed.ok, true);
  assert.equal(parsed.format, 'S3D2');
  assert.equal(parsed.vertexCount, 6);
  assert.equal(parsed.indexCount, 6);
  assert.equal(parsed.triangleCount, 2);
  assert.equal(parsed.hasColors, true);
  assert.equal(parsed.positions.length, 18);
  assert.equal(parsed.normals.length, 24);
  assert.equal(parsed.colors.length, 24);
  assert.deepEqual(Array.from(parsed.indices), [0, 1, 2, 3, 4, 5]);
  assert.equal(parsed.stats.vertices, 6);
  assert.equal(parsed.stats.triangles, 2);
  assert.equal(parsed.stats.renderedTriangles, 2);
  assert.equal(parsed.stats.sampled, false);
  assert.equal(parsed.stats.hasColors, true);
  assert.deepEqual(parsed.bounds.min, [200, -100, 0]);
  assert.deepEqual(parsed.bounds.max, [300, 100, 120]);
  assert.ok(parsed.stats.x0 <= 200 && parsed.stats.x1 >= 300);
  assert.ok(parsed.stats.y0 <= -100 && parsed.stats.y1 >= 100);
  assert.equal(parsed.triangles.length, 2);
  assert.deepEqual(parsed.triangles[0].points[0], [200, -100, 0]);
  assert.deepEqual(parsed.triangles[0].normal, [0, 0, 1]);
  const rgb = hexRgb(parsed.triangles[0].color);
  assert.ok(rgb[0] > 200 && rgb[1] < 30 && rgb[2] < 30, `first triangle is red: ${parsed.triangles[0].color}`);
  const rgb2 = hexRgb(parsed.triangles[1].color);
  assert.ok(rgb2[1] > 200 && rgb2[0] < 30 && rgb2[2] < 30, `second triangle is green: ${parsed.triangles[1].color}`);

  // Works for a buffer view with a non-4-byte-aligned byteOffset.
  const unaligned = Buffer.concat([Buffer.from([7]), standardMapBuffer()]).subarray(1);
  const parsedUnaligned = ClipPreviewMap.parseCompactMap(unaligned);
  assert.equal(parsedUnaligned.ok, true);
  assert.deepEqual(parsedUnaligned.triangles, parsed.triangles);

  const legacy = makeS3D2({
    positions: [200, -50, 0, 200, 50, 0, 200, 0, 100],
    indices: [0, 1, 2],
    magic: 'S3D1'
  });
  const parsedLegacy = ClipPreviewMap.parseCompactMap(legacy);
  assert.equal(parsedLegacy.ok, true);
  assert.equal(parsedLegacy.format, 'S3D1');
  assert.equal(parsedLegacy.hasColors, false);
  assert.equal(parsedLegacy.colors, null);
  assert.equal(parsedLegacy.triangles.length, 1);
  assert.match(parsedLegacy.triangles[0].color, /^#[0-9a-f]{6}$/);
});

test('S3D2 parser rejects truncated, corrupt, empty and oversized data without throwing', () => {
  assert.equal(ClipPreviewMap.parseCompactMap(null).code, 'invalid_input');
  assert.equal(ClipPreviewMap.parseCompactMap(Buffer.alloc(8)).code, 'truncated_header');
  const badMagic = Buffer.alloc(16);
  badMagic.write('XXXX', 0, 'ascii');
  assert.equal(ClipPreviewMap.parseCompactMap(badMagic).code, 'invalid_magic');

  const empty = Buffer.alloc(16);
  empty.write('S3D2', 0, 'ascii');
  assert.equal(ClipPreviewMap.parseCompactMap(empty).code, 'empty_map');

  const truncated = Buffer.alloc(16);
  truncated.write('S3D2', 0, 'ascii');
  truncated.writeUInt32LE(1, 4);
  truncated.writeUInt32LE(3, 8);
  assert.equal(ClipPreviewMap.parseCompactMap(truncated).code, 'truncated');

  const badIndexCount = Buffer.from(standardMapBuffer());
  badIndexCount.writeUInt32LE(4, 8);
  assert.equal(ClipPreviewMap.parseCompactMap(badIndexCount).code, 'invalid_index_count');

  const badIndex = makeS3D2({ positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 9] });
  assert.equal(ClipPreviewMap.parseCompactMap(badIndex).code, 'invalid_index');

  const badPosition = makeS3D2({ positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2] });
  badPosition.writeFloatLE(NaN, 16);
  assert.equal(ClipPreviewMap.parseCompactMap(badPosition).code, 'invalid_position');

  const tooManyVerts = Buffer.alloc(16);
  tooManyVerts.write('S3D2', 0, 'ascii');
  tooManyVerts.writeUInt32LE(ClipPreviewMap.DEFAULT_MAX_VERTICES + 1, 4);
  tooManyVerts.writeUInt32LE(3, 8);
  assert.equal(ClipPreviewMap.parseCompactMap(tooManyVerts).code, 'too_many_vertices');

  const tooManyIndices = Buffer.alloc(16);
  tooManyIndices.write('S3D2', 0, 'ascii');
  tooManyIndices.writeUInt32LE(1, 4);
  tooManyIndices.writeUInt32LE(ClipPreviewMap.DEFAULT_MAX_INDICES + 3, 8);
  assert.equal(ClipPreviewMap.parseCompactMap(tooManyIndices).code, 'too_many_indices');

  assert.equal(ClipPreviewMap.parseCompactMap(standardMapBuffer(), { maxFileBytes: 32 }).code, 'file_too_large');
});

test('parser samples the largest triangles deterministically within the preview budget', () => {
  // Triangle areas are proportional to the heights below (base is constant 100).
  const heights = [50, 10, 90, 40, 90, 70];
  const positions = [];
  const indices = [];
  for (let i = 0; i < heights.length; i++) {
    const x = 200 + i * 20;
    positions.push(x, -50, 0, x, 50, 0, x, 0, heights[i]);
    indices.push(i * 3, i * 3 + 1, i * 3 + 2);
  }
  const buffer = makeS3D2({ positions, indices });
  const a = ClipPreviewMap.parseCompactMap(buffer, { maxTriangles: 3 });
  const b = ClipPreviewMap.parseCompactMap(buffer, { maxTriangles: 3 });
  assert.equal(a.ok, true);
  assert.equal(a.stats.triangles, heights.length);
  assert.equal(a.stats.renderedTriangles, 3);
  assert.equal(a.stats.sampled, true);
  assert.equal(a.stats.sampleStrategy, 'largest-area');
  assert.equal(a.triangles.length, 3);
  assert.deepEqual(a.triangles, b.triangles);
  // Largest areas are index 2 and 4 (height 90, tie kept by earlier index) plus index 5 (70),
  // returned sorted by original triangle index for deterministic output.
  assert.deepEqual(a.triangles.map(t => t.points[0][0]), [240, 280, 300]);
  const all = ClipPreviewMap.parseCompactMap(buffer, { maxTriangles: 20 });
  assert.equal(all.stats.sampled, false);
  assert.equal(all.stats.sampleStrategy, 'all');
  assert.deepEqual(all.triangles.map(t => t.points[0][0]), [200, 220, 240, 260, 280, 300]);
});

test('parser preserves multi-level vertical bounds and selects largest triangles across levels', () => {
  // Nuke-style multi-level synthetic geometry: lower floor z=-1000, upper floor z=+1000.
  const positions = [
    // index 0..2: lower floor (large area 100 * 100 / 2 = 5000)
    -50, -50, -1000, 50, -50, -1000, -50, 50, -1000,
    // index 3..5: upper floor (larger area 120 * 100 / 2 = 6000)
    -60, -50, 1000, 60, -50, 1000, -60, 50, 1000,
    // index 6..8: small mid-level triangle (area 500)
    0, 0, 0, 10, 0, 0, 0, 10, 0
  ];
  const buffer = makeS3D2({ positions, indices: [0, 1, 2, 3, 4, 5, 6, 7, 8] });
  const parsed = ClipPreviewMap.parseCompactMap(buffer, { maxTriangles: 2 });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.stats.bounds.min[2], -1000);
  assert.equal(parsed.stats.bounds.max[2], 1000);
  const selectedZ = parsed.triangles.map(t => t.points[0][2]).sort((a, b) => a - b);
  assert.deepEqual(selectedZ, [-1000, 1000]);
  // Ensure the renderer accepts a multi-level map mesh and a camera on the lower level.
  const plan = samplePlan();
  plan.map = 'de_nuke';
  plan.frames[0].camera.position = [0, 0, -936];
  plan.frames[0].players[0] = { ...plan.frames[0].players[0], x: 0, y: 0, z: -1000 };
  const svg = ClipPreviewRender.renderFrameSvg(plan, plan.frames[0], {
    width: 480,
    height: 270,
    showMinimap: false,
    mapProvider: { resolve: () => ({ kind: 'local-mesh', walls: [], stats: parsed.stats, triangles: parsed.triangles }) }
  });
  assert.ok(svg.startsWith('<svg '));
  assert.ok(svg.includes('LOCAL MESH'));
  assert.ok(svg.includes('de_nuke'));
});

test('default loader limits accept real CS2 map scale headers', () => {
  // Local real S3D2 exports: de_dust2 4,393,127 verts / 13,637,499 indices / 142,412,552 bytes;
  // de_inferno 8,417,639 verts / 25,259,616 indices / 269,391,260 bytes (the largest seen).
  assert.ok(ClipPreviewMap.DEFAULT_MAX_VERTICES >= 8417639);
  assert.ok(ClipPreviewMap.DEFAULT_MAX_INDICES >= 25259616);
  assert.ok(ClipPreviewMap.DEFAULT_MAX_FILE_BYTES >= 269391260);
  for (const [vertices, indices] of [
    [4393127, 13637499],
    [8417639, 25259616]
  ]) {
    const header = Buffer.alloc(16);
    header.write('S3D2', 0, 'ascii');
    header.writeUInt32LE(vertices, 4);
    header.writeUInt32LE(indices, 8);
    const result = ClipPreviewMap.parseCompactMap(header);
    assert.equal(result.ok, false);
    assert.equal(
      result.code,
      'truncated',
      `${vertices}/${indices}: large counts reach the truncation check instead of too_many_*`
    );
  }
});

test('map name normalization and cache path resolution stay local and safe', t => {
  assert.deepEqual(ClipPreviewMap.normalizeMapName(' DE_Mirage '), {
    ok: true,
    code: null,
    mapName: 'de_mirage'
  });
  assert.equal(ClipPreviewMap.normalizeMapName('workshop/123/de_dust2').mapName, 'de_dust2');
  assert.equal(ClipPreviewMap.normalizeMapName('maps\\de_inferno.vpk').mapName, 'de_inferno');
  assert.equal(ClipPreviewMap.normalizeMapName('de_ancient.bsp').mapName, 'de_ancient');
  for (const map of ['de_cache', 'de_nuke', 'de_mirage', 'de_train', 'de_overpass', 'de_anubis']) {
    assert.equal(ClipPreviewMap.normalizeMapName(map).mapName, map);
    assert.equal(ClipPreviewMap.normalizeMapName(`${map}.VPK`).mapName, map);
  }
  for (const bad of ['', '   ', '..', '../..', 'de mirage', 'de/mirage/', 'a'.repeat(65), 'de_mirage;rm']) {
    assert.equal(ClipPreviewMap.normalizeMapName(bad).ok, false, `reject ${JSON.stringify(bad)}`);
    assert.equal(ClipPreviewMap.normalizeMapName(bad).code, 'invalid_map_name');
  }

  const dir = tempDir(t);
  const rootDir = path.join(dir, 'maps3d');
  const resolved = ClipPreviewMap.resolveMapPath('workshop/42/DE_MIRAGE', { root: rootDir });
  assert.equal(resolved.ok, true);
  assert.equal(resolved.mapName, 'de_mirage');
  assert.equal(path.relative(path.resolve(rootDir), resolved.path), path.join('de_mirage', 'map.bin'));
  assert.equal(resolved.relativePath, path.join('de_mirage', 'map.bin'));

  const traversal = ClipPreviewMap.resolveMapPath('../../etc/passwd', { root: rootDir });
  assert.equal(traversal.ok, true);
  assert.equal(traversal.mapName, 'passwd');
  assert.ok(path.relative(path.resolve(rootDir), traversal.path).startsWith('passwd'));

  assert.equal(ClipPreviewMap.resolveMapPath('de_mirage', { root: null }).code, 'maps_root_missing');
  assert.equal(ClipPreviewMap.resolveMapPath('..', { root: rootDir }).code, 'invalid_map_name');

  const missing = ClipPreviewMap.resolveMapFile('de_mirage', { root: rootDir });
  assert.equal(missing.ok, false);
  assert.equal(missing.status, 'missing');
  assert.equal(missing.code, 'map_missing');
  writeCachedMap(dir, 'de_mirage', standardMapBuffer());
  const found = ClipPreviewMap.resolveMapFile('de_mirage', { root: rootDir });
  assert.equal(found.ok, true);
  assert.equal(found.status, 'found');
  assert.equal(found.mapName, 'de_mirage');
  assert.equal(found.bytes, standardMapBuffer().length);
});

test('local map loader returns structured fallbacks for missing/corrupt/empty files', t => {
  const dir = tempDir(t);
  const mapsRoot = path.join(dir, 'maps3d');
  const missing = ClipPreviewMap.loadLocalMapBlockout({ mapName: 'de_mirage', mapsRoot });
  assert.equal(missing.ok, false);
  assert.equal(missing.status, 'missing');
  assert.equal(missing.code, 'map_missing');
  assert.equal(missing.blockout, null);

  const invalidName = ClipPreviewMap.loadLocalMapBlockout({ mapName: '..', mapsRoot });
  assert.equal(invalidName.ok, false);
  assert.equal(invalidName.status, 'invalid');
  assert.equal(invalidName.code, 'invalid_map_name');

  const noRoot = ClipPreviewMap.loadLocalMapBlockout({ mapName: 'de_mirage', mapsRoot: null });
  assert.equal(noRoot.ok, false);
  assert.equal(noRoot.status, 'unavailable');
  assert.equal(noRoot.code, 'maps_root_missing');

  const mapDir = path.join(mapsRoot, 'de_mirage');
  fs.mkdirSync(mapDir, { recursive: true });
  fs.writeFileSync(path.join(mapDir, 'map.bin'), Buffer.from('not a map'));
  const corrupt = ClipPreviewMap.loadLocalMapBlockout({ mapName: 'de_mirage', mapsRoot });
  assert.equal(corrupt.ok, false);
  assert.equal(corrupt.status, 'invalid');
  assert.equal(corrupt.code, 'truncated_header');
  assert.equal(corrupt.blockout, null);

  const empty = Buffer.alloc(16);
  empty.write('S3D2', 0, 'ascii');
  fs.writeFileSync(path.join(mapDir, 'map.bin'), empty);
  const emptyResult = ClipPreviewMap.loadLocalMapBlockout({ mapName: 'de_mirage', mapsRoot });
  assert.equal(emptyResult.ok, false);
  assert.equal(emptyResult.status, 'empty');
  assert.equal(emptyResult.code, 'empty_map');

  fs.writeFileSync(path.join(mapDir, 'map.bin'), standardMapBuffer());
  const tooBig = ClipPreviewMap.loadLocalMapBlockout({ mapName: 'de_mirage', mapsRoot, maxFileBytes: 20 });
  assert.equal(tooBig.ok, false);
  assert.equal(tooBig.status, 'invalid');
  assert.equal(tooBig.code, 'file_too_large');

  const loaded = ClipPreviewMap.loadLocalMapBlockout({ mapName: 'workshop/1/de_mirage', mapsRoot });
  assert.equal(loaded.ok, true);
  assert.equal(loaded.status, 'loaded');
  assert.equal(loaded.mapName, 'de_mirage');
  assert.equal(loaded.format, 'S3D2');
  assert.equal(loaded.blockout.kind, 'local-mesh');
  assert.deepEqual(loaded.blockout.walls, []);
  assert.equal(loaded.blockout.triangles.length, 2);
  assert.equal(loaded.blockout.stats.vertices, 6);
  assert.equal(loaded.blockout.stats.triangles, 2);
  assert.equal(loaded.blockout.stats.mapSource, 'local-mesh');
  assert.equal(loaded.blockout.stats.mapName, 'de_mirage');
});

test('local mesh provider renders colored, depth-sorted, clipped and bounded triangles deterministically', t => {
  const dir = tempDir(t);
  writeCachedMap(dir, 'de_mirage', standardMapBuffer());
  const loaded = ClipPreviewMap.loadLocalMapBlockout({
    mapName: 'de_mirage',
    mapsRoot: path.join(dir, 'maps3d')
  });
  assert.equal(loaded.ok, true);
  const plan = samplePlan();
  const options = {
    width: 480,
    height: 270,
    showMinimap: false,
    mapProvider: { resolve: () => loaded.blockout }
  };
  const a = ClipPreviewRender.renderFrames(plan, options);
  const b = ClipPreviewRender.renderFrames(plan, options);
  assert.equal(a.length, plan.frames.length);
  assert.deepEqual(
    a.map(f => f.svg),
    b.map(f => f.svg)
  );
  assert.ok(new Set(a.map(f => f.svg)).size > 1, 'frames animate with a mesh provider');
  for (const frame of a) {
    assert.ok(frame.svg.includes('LOCAL MESH'));
    assert.ok(frame.svg.includes('<polygon points='));
    assert.ok(!frame.svg.includes('fill="url(#floor)"'), 'synthetic floor is not drawn over a real mesh');
    assert.ok(!frame.svg.includes('stroke-opacity="0.22"'), 'synthetic grid is not drawn over a real mesh');
  }
  const fills = polygonFills(a[0].svg);
  assert.equal(fills.length, 2);
  const red = fills.findIndex(hex => {
    const [r, g, bl] = hexRgb(hex);
    return r > g && r > bl;
  });
  const green = fills.findIndex(hex => {
    const [r, g, bl] = hexRgb(hex);
    return g > r && g > bl;
  });
  assert.ok(red >= 0 && green >= 0, `colored triangles rendered: ${fills.join(',')}`);
  assert.ok(green < red, 'farther (x=300) triangle is painted before nearer (x=200) triangle');
  const wideFrame = ClipPreviewRender.renderFrameSvg(plan, plan.frames[0], {
    width: 720,
    height: 405,
    showMinimap: false,
    mapProvider: { resolve: () => loaded.blockout }
  });
  const badge = /<rect x="([0-9.]+)" y="7" width="([0-9.]+)"/.exec(wideFrame);
  assert.ok(badge, 'HUD status badge is rendered');
  assert.ok(Number(badge[1]) + Number(badge[2]) <= 710, 'local-mesh HUD badge stays inside the frame');
  assert.ok(Number(badge[2]) > 122, 'local-mesh HUD badge widens for the longer label');

  // Triangle crossing the camera near plane is clipped rather than crashing/dropping everything.
  const nearPlane = ClipPreviewRender.renderFrameSvg(plan, plan.frames[0], {
    width: 480,
    height: 270,
    showMinimap: false,
    mapProvider: {
      resolve: () => ({
        kind: 'local-mesh',
        label: 'clipped',
        walls: [],
        stats: loaded.blockout.stats,
        triangles: [
          {
            points: [[-100, -50, 64], [200, -50, 64], [200, 50, 64]],
            color: '#00aa00',
            normal: [0, 0, 1]
          }
        ]
      })
    }
  });
  assert.ok(nearPlane.includes('<polygon points='));

  // Oversized custom triangle lists are bounded deterministically by the renderer.
  const many = Array.from({ length: ClipPreviewRender.MAX_MESH_TRIANGLES + 80 }, () => ({
    points: [[200, -50, 0], [200, 50, 0], [200, 0, 100]],
    color: '#00aa00',
    normal: [0, 0, 1]
  }));
  const bounded = ClipPreviewRender.renderFrameSvg(plan, plan.frames[0], {
    width: 480,
    height: 270,
    showMinimap: false,
    mapProvider: { resolve: () => ({ kind: 'local-mesh', walls: [], triangles: many }) }
  });
  const polygons = (bounded.match(/<polygon /g) || []).length;
  assert.ok(polygons > 0 && polygons <= ClipPreviewRender.MAX_MESH_TRIANGLES, `bounded polygons ${polygons}`);
  // Malformed triangles are ignored without crashing.
  const malformed = ClipPreviewRender.renderFrameSvg(plan, plan.frames[0], {
    width: 480,
    height: 270,
    showMinimap: false,
    mapProvider: { resolve: () => ({ kind: 'local-mesh', walls: [], triangles: [null, ['bad']] }) }
  });
  assert.ok(malformed.startsWith('<svg '));
});

test('synthetic blockout fallback stays byte-identical without a map provider or mesh', () => {
  const plan = samplePlan();
  const base = ClipPreviewRender.renderFrames(plan, { width: 720, height: 405 });
  assert.deepEqual(
    ClipPreviewRender.renderFrames(plan, {
      width: 720,
      height: 405,
      mapProvider: () => {
        throw new Error('provider unavailable');
      }
    }),
    base
  );
  assert.deepEqual(
    ClipPreviewRender.renderFrames(plan, { width: 720, height: 405, mapProvider: { resolve: () => null } }),
    base
  );
  const synthetic = ClipPreviewRender.resolveMapBlockout(plan, {
    mapProvider: {
      resolve: (_plan, { stats }) => ClipPreviewRender.syntheticMapProvider(_plan, { stats })
    }
  });
  assert.equal(synthetic.kind, 'synthetic');
  assert.equal(synthetic.walls, null);
  assert.deepEqual(
    ClipPreviewRender.renderFrames(plan, {
      width: 720,
      height: 405,
      mapProvider: { resolve: (_plan, { stats }) => ClipPreviewRender.syntheticMapProvider(_plan, { stats }) }
    }),
    base
  );
  assert.ok(base[0].svg.includes('APPROX BLOCKOUT'));
  assert.ok(!base[0].svg.includes('LOCAL MESH'));
});

test('preview plans add localized map notices for loaded, missing and invalid caches', () => {
  const defaultPlan = minimalPlan();
  assert.ok(defaultPlan.notices.some(n => n.code === 'synthetic_map'));
  assert.ok(!defaultPlan.notices.some(n => n.code === 'local_map_loaded'));
  assert.ok(!defaultPlan.notices.some(n => n.code === 'local_map_missing'));

  const loadedPlan = minimalPlan({
    status: 'loaded',
    mapName: 'de_mirage',
    code: null,
    stats: { vertices: 6, triangles: 2, renderedTriangles: 2 }
  });
  const loadedNotice = loadedPlan.notices.find(n => n.code === 'local_map_loaded');
  assert.ok(loadedNotice);
  assert.equal(loadedNotice.params.map, 'de_mirage');
  assert.equal(loadedNotice.params.vertices, 6);
  assert.equal(loadedNotice.params.triangles, 2);
  assert.ok(!loadedPlan.notices.some(n => n.code === 'synthetic_map'));

  const missingPlan = minimalPlan({ status: 'missing', mapName: 'de_mirage', code: 'map_missing' });
  assert.ok(missingPlan.notices.some(n => n.code === 'synthetic_map'));
  const missingNotice = missingPlan.notices.find(n => n.code === 'local_map_missing');
  assert.ok(missingNotice);
  assert.equal(missingNotice.params.map, 'de_mirage');

  const invalidPlan = ClipPreview.buildPreviewPlan({
    replay: minimalReplay(),
    highlight: minimalHighlight(),
    player: { steamid: P1, name: 'POV One', slot: 1 },
    recordingMetadata: { roster: [], clips: [] },
    preset: presets.getBuiltinPreset('pov-only'),
    options: { mapStatus: { status: 'invalid', mapName: 'de_mirage', code: 'truncated' } }
  });
  const invalidWarning = invalidPlan.warnings.find(w => w.code === 'local_map_invalid');
  assert.ok(invalidWarning);
  assert.equal(invalidWarning.params.reason, 'truncated');
  assert.ok(invalidPlan.notices.some(n => n.code === 'synthetic_map'));

  const emptyPlan = minimalPlan({ status: 'empty', mapName: 'de_mirage', code: 'empty_map' });
  assert.equal(emptyPlan.warnings.find(w => w.code === 'local_map_invalid')?.params?.reason, 'empty_map');
});

test('locales and renderer warning mapping cover local map notices', () => {
  const entries = flattenCatalog(loadCatalog());
  const keys = ['clipPreview.warn_local_map_loaded', 'clipPreview.warn_local_map_missing', 'clipPreview.warn_local_map_invalid'];
  for (const key of keys) {
    const entry = entries[key];
    assert.ok(entry, `locale key ${key} exists`);
    assert.ok(entry.en.trim().length > 0 && entry.hu.trim().length > 0, `${key} localized EN/HU`);
    const enVars = new Set([...(entry.en.matchAll(/\{(\w+)\}/g))].map(m => m[1]).sort());
    const huVars = new Set([...(entry.hu.matchAll(/\{(\w+)\}/g))].map(m => m[1]).sort());
    assert.deepEqual([...enVars], [...huVars], `${key} placeholders match`);
  }
  assert.equal(ClipPreviewUI.PREVIEW_WARNING_KEYS.local_map_loaded, 'clipPreview.warn_local_map_loaded');
  assert.equal(ClipPreviewUI.PREVIEW_WARNING_KEYS.local_map_missing, 'clipPreview.warn_local_map_missing');
  assert.equal(ClipPreviewUI.PREVIEW_WARNING_KEYS.local_map_invalid, 'clipPreview.warn_local_map_invalid');
  const translator = createTranslator({ catalog: loadCatalog(), language: 'hu' });
  const text = ClipPreviewUI.warningText(
    { code: 'local_map_invalid', params: { reason: 'truncated' } },
    (key, vars) => translator.t(key, vars)
  );
  assert.match(text, /truncated/);
  assert.notEqual(text, entries['clipPreview.warn_local_map_invalid'].en);
});

test('local map provider and preview:plan wiring stay local, read-only and asset-free', () => {
  const mapSource = fs.readFileSync(path.join(root, 'src', 'lib', 'clipPreviewMap.js'), 'utf8');
  for (const match of mapSource.matchAll(/require\(['"]([^'"]+)['"]\)/g)) {
    assert.ok(['fs', 'path'].includes(match[1]), `only local fs/path requires, got ${match[1]}`);
  }
  assert.doesNotMatch(
    mapSource,
    /child_process|node:child_process|require\(['"](?:https?|net|tls|dgram)['"]\)|fetch\s*\(|XMLHttpRequest|WebSocket|spawn\s*\(|exec\s*\(/i
  );

  const mainSource = fs.readFileSync(path.join(root, 'src', 'lib', 'previewIpc.js'), 'utf8');
  const handler = mainSource.slice(mainSource.indexOf("handle('preview:plan'"));
  assert.match(handler, /ClipPreviewMap\.loadLocalMapBlockout\(/);
  assert.match(handler, /maps3d/);
  assert.match(handler, /mapSource/);
  assert.match(handler, /mapBlockout/);
  assert.doesNotMatch(
    handler,
    /runRecording|requireCapability|record:start|hlae|child_process|spawn\s*\(|exec\s*\(|fetch\s*\(|https?:\/\//
  );
  const preloadSource = fs.readFileSync(path.join(root, 'src', 'preload.js'), 'utf8');
  assert.match(preloadSource, /previewPlan:/);

  const rendererSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'clip-preview.js'), 'utf8');
  assert.match(rendererSource, /source\.mapSource/);
  assert.match(rendererSource, /source\.mapBlockout/);
  assert.match(rendererSource, /mapProvider/);
  assert.doesNotMatch(rendererSource, /api\.record\b|api\.watchDemo\b|replay3dOpen|trainingStart|scenarioRecord/);

  const scriptSource = fs.readFileSync(path.join(root, 'scripts', 'check-clip-preview-map.js'), 'utf8');
  assert.doesNotMatch(scriptSource, /child_process|spawn\s*\(|exec\s*\(|fetch\s*\(|https?:\/\//);
});

test('check-clip-preview-map script validates cached fixtures and reports missing maps', t => {
  const dir = tempDir(t);
  const mapsRoot = path.join(dir, 'maps3d');
  writeCachedMap(dir, 'de_mirage', standardMapBuffer());
  const script = path.join(root, 'scripts', 'check-clip-preview-map.js');
  const ok = spawnSync(process.execPath, [script, '--map', 'de_mirage', '--maps-root', mapsRoot, '--json'], {
    encoding: 'utf8'
  });
  assert.equal(ok.status, 0, ok.stderr);
  const parsed = JSON.parse(ok.stdout);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.status, 'loaded');
  assert.equal(parsed.map, 'de_mirage');
  assert.equal(parsed.stats.vertices, 6);
  assert.equal(parsed.stats.triangles, 2);

  const missing = spawnSync(process.execPath, [script, '--map', 'de_dust2', '--maps-root', mapsRoot, '--json'], {
    encoding: 'utf8'
  });
  assert.equal(missing.status, 1);
  const missingParsed = JSON.parse(missing.stdout);
  assert.equal(missingParsed.ok, false);
  assert.equal(missingParsed.status, 'missing');

  fs.writeFileSync(path.join(mapsRoot, 'de_mirage', 'map.bin'), Buffer.from('bad'));
  const invalid = spawnSync(process.execPath, [script, '--map', 'de_mirage', '--maps-root', mapsRoot, '--json'], {
    encoding: 'utf8'
  });
  assert.equal(invalid.status, 1);
  assert.equal(JSON.parse(invalid.stdout).status, 'invalid');
});

test('temp cache fixture integrates with preview plan and the preview modal renderer', async t => {
  const dir = tempDir(t);
  writeCachedMap(dir, 'de_mirage', standardMapBuffer());
  const loaded = ClipPreviewMap.loadLocalMapBlockout({
    mapName: 'de_mirage',
    mapsRoot: path.join(dir, 'maps3d')
  });
  assert.equal(loaded.ok, true);
  const mapSource = {
    status: loaded.status,
    mapName: loaded.mapName,
    code: loaded.code,
    message: loaded.message,
    format: loaded.format,
    stats: loaded.stats
  };
  const plan = minimalPlan(mapSource);
  assert.ok(plan.notices.some(n => n.code === 'local_map_loaded'));
  const frames = ClipPreviewRender.renderFrames(plan, {
    width: 480,
    height: 270,
    mapProvider: { resolve: () => loaded.blockout }
  });
  assert.ok(frames.length > 0);
  assert.ok(frames[0].svg.includes('LOCAL MESH'));
  assert.ok(frames[0].svg.includes('<polygon points='));

  const source = fs.readFileSync(path.join(root, 'src', 'renderer', 'clip-preview.js'), 'utf8');
  const translator = createTranslator({ catalog: loadCatalog(), language: 'en' });
  const trKey = (key, vars) => translator.t(key, vars);
  function fakeNode(tag, attrs = {}, ...children) {
    const node = {
      tag,
      attrs: { ...attrs },
      children: [],
      textContent: '',
      value: attrs.value,
      src: attrs.src,
      setAttribute(key, value) {
        this.attrs[key] = value;
      },
      querySelector(sel) {
        const cls = sel.startsWith('.') ? sel.slice(1) : sel;
        const stack = [...this.children];
        while (stack.length) {
          const item = stack.shift();
          if (item && typeof item === 'object') {
            const classes = String(item.attrs?.class || '').split(/\s+/);
            if (classes.includes(cls)) return item;
            if (Array.isArray(item.children)) stack.push(...item.children);
          }
        }
        return null;
      },
      replaceChildren(...next) {
        this.children = next.flat(Infinity).filter(child => child != null && child !== false);
      }
    };
    node.children = children.flat(Infinity).filter(child => child != null && child !== false);
    return node;
  }
  const allNodes = node => {
    if (!node || typeof node !== 'object') return [];
    const list = [node];
    for (const child of node.children || []) {
      if (child && typeof child === 'object') list.push(...allNodes(child));
    }
    return list;
  };
  const allText = node => {
    if (typeof node === 'string') return node;
    if (!node || typeof node !== 'object') return '';
    return [node.textContent || '', ...(node.children || []).map(allText)].join(' ');
  };
  let modalRoot = null;
  const apiCalls = [];
  const context = vm.createContext({
    state: { view: 'highlights', hl: {} },
    h: fakeNode,
    hL: fakeNode,
    loc: (key, vars) => trKey(key, vars),
    locFn: fn => fn(),
    icon: svg => fakeNode('svg', { svg }),
    ICONS: { x: 'x', check: 'check', play: 'play' },
    toast: () => {},
    spinner: px => fakeNode('span', { class: 'spinner', size: px }),
    modal: content => {
      modalRoot = content;
      return content;
    },
    closeModal: () => {},
    trKey,
    renderHighlights: () => {},
    RecordingDirector,
    ClipPreview,
    ClipPreviewRender,
    api: {
      presetsList: async () => ({
        presets: presets.listBuiltinPresets(),
        builtinIds: presets.BUILTIN_PRESETS.map(p => p.id),
        defaultPresetId: 'pov-only'
      }),
      previewPlan: async payload => {
        apiCalls.push(payload);
        return {
          replay: minimalReplay(),
          highlight: minimalHighlight(),
          player: { steamid: P1, name: 'POV One', slot: 1 },
          recordingMetadata: { roster: [], clips: [] },
          preset: presets.getBuiltinPreset('pov-only'),
          mapSource,
          mapBlockout: loaded.blockout
        };
      }
    },
    setTimeout: () => 0,
    clearTimeout: () => {},
    console
  });
  vm.runInContext(`${source}\nthis.__previewUI = ClipPreviewUI;`, context);
  const ui = context.__previewUI;
  try {
    await ui.open({
      item: { demoPath: '/tmp/fake.dem', map: 'de_mirage', highlight: { id: 'cand-1' } },
      presetId: 'pov-only',
      catalog: {
        presets: [{ id: 'pov-only', name: 'POV' }],
        builtinIds: ['pov-only'],
        defaultPresetId: 'pov-only'
      }
    });
    assert.equal(apiCalls.length, 1);
    assert.ok(modalRoot, 'preview modal opened');
    const img = allNodes(modalRoot).find(node => node.attrs?.class === 'clip-preview-frame');
    assert.ok(img && String(img.src).startsWith('data:image/svg+xml'));
    const svg = decodeURIComponent(String(img.src).slice(String(img.src).indexOf(',') + 1));
    assert.ok(svg.includes('LOCAL MESH'));
    assert.ok(svg.includes('<polygon points='));
    const modalText = allText(modalRoot);
    assert.ok(modalText.includes('Local cached CS2 map mesh loaded'), 'local map notice is shown');
  } finally {
    ui.close();
  }
});
