const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const RadarMaps = require('../src/lib/radarMaps');
const audit = require('../scripts/audit-radars');

const root = path.join(__dirname, '..');
const radarDir = path.join(root, 'src', 'renderer', 'radar');
const mapsJson = JSON.parse(fs.readFileSync(path.join(radarDir, 'maps.json'), 'utf8'));

// Minimal 1x1 PNG header (IHDR only) for synthetic asset fixtures; never treated as a real image.
function pngHeader(width = 1024, height = 1024) {
  const buf = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

function tempRadarDir(t, maps, images = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-radar-audit-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'maps.json'), JSON.stringify(maps, null, 1));
  for (const [name, size] of Object.entries(images)) {
    fs.writeFileSync(path.join(dir, name), pngHeader(size?.w ?? 1024, size?.h ?? 1024));
  }
  return dir;
}

test('radar map resolution uses exact entries, strips night/version variants and returns null for unknown maps', () => {
  assert.equal(RadarMaps.RADAR_SIZE, 1024);
  assert.equal(RadarMaps.normalizeMapName('  DE_Dust2 '), 'de_dust2');
  assert.equal(RadarMaps.baseMapName('de_ancient_night'), 'de_ancient');
  assert.equal(RadarMaps.baseMapName('de_ancient_v2'), 'de_ancient');
  const maps = {
    de_mirage: { x: -3230, y: 1713, scale: 5 },
    de_ancient: { x: -2953, y: 2164, scale: 5 },
    de_ancient_night: { x: -2953, y: 2164, scale: 5 }
  };
  const info = RadarMaps.resolveInfo(maps, 'DE_MIRAGE');
  assert.equal(info, maps.de_mirage);
  assert.equal(RadarMaps.resolveInfo(maps, 'de_ancient_night'), maps.de_ancient_night);
  assert.equal(RadarMaps.resolveInfo(maps, 'de_mirage_night'), maps.de_mirage);
  assert.equal(RadarMaps.resolveInfo(maps, 'de_ancient_v7'), maps.de_ancient);
  assert.equal(RadarMaps.resolveInfo(maps, 'de_cbble'), null);
  assert.equal(RadarMaps.resolveInfo(null, 'de_mirage'), null);
  assert.equal(RadarMaps.resolveInfo(maps, ''), null);
  assert.equal(RadarMaps.keyFor(maps, maps.de_ancient_night, 'de_ancient_night'), 'de_ancient_night');
  assert.equal(RadarMaps.keyFor(maps, maps.de_mirage, 'de_mirage_night'), 'de_mirage');
  assert.equal(RadarMaps.keyFor(maps, null, 'de_unknown_night'), 'de_unknown_night');
});

test('radar overview transforms map world coordinates to pixels and detect lower levels', () => {
  const info = { x: -3453, y: 2887, scale: 7, lowerBelow: -495 };
  assert.deepEqual(Array.from(RadarMaps.toPixel(info, -3453 + 70, 2887 - 140)), [10, 20]);
  const missing = Array.from(RadarMaps.toPixel(null, 0, 0));
  assert.ok(missing.every(Number.isNaN));
  assert.equal(RadarMaps.inBounds(info, -3453, 2887), true);
  assert.equal(RadarMaps.inBounds(info, -3453 + 1024 * 7, 2887 - 1024 * 7), true);
  assert.equal(RadarMaps.inBounds(info, -3453 - 1, 2887), false);
  assert.equal(RadarMaps.inBounds({ x: 0, y: 0, scale: 0 }, 0, 0), false);
  assert.equal(RadarMaps.onLower(info, -496), true);
  assert.equal(RadarMaps.onLower(info, -495), false);
  assert.equal(RadarMaps.onLower(info, -100), false);
  assert.equal(RadarMaps.onLower({ x: 0, y: 0, scale: 1 }, -100), false);
  assert.equal(RadarMaps.onLower(info, NaN), false);
  assert.equal(RadarMaps.onLower(info, undefined), false);
});

test('radar frames pick upper, lower and Rush room images and fall back safely', () => {
  const nuke = { x: -3453, y: 2887, scale: 7, lowerBelow: -495 };
  assert.deepEqual(RadarMaps.frame(nuke, 'de_nuke'), {
    x: -3453,
    y: 2887,
    scale: 7,
    lowerBelow: -495,
    src: 'radar/de_nuke.png'
  });
  assert.equal(RadarMaps.frame(nuke, 'de_nuke', { lower: true }).src, 'radar/de_nuke_lower.png');
  // No lowerBelow -> requesting lower must not point at a nonexistent image.
  assert.equal(RadarMaps.frame({ x: 0, y: 0, scale: 4 }, 'de_dust2', { lower: true }).src, 'radar/de_dust2.png');
  const rush = {
    x: -11240,
    y: 9944,
    scale: 18.910156,
    rooms: { roomparty: { x: 454, y: 1184, scale: 1.585938 }, room101: { x: 1376, y: 3520, scale: 1.78125 } }
  };
  assert.deepEqual(RadarMaps.frame(rush, 'rush_001', { room: 'roomparty' }), {
    x: 454,
    y: 1184,
    scale: 1.585938,
    src: 'radar/rush_001_roomparty.png'
  });
  // Unknown room falls back to the whole-hotel overview.
  assert.equal(RadarMaps.frame(rush, 'rush_001', { room: 'room999' }).src, 'radar/rush_001.png');
  assert.equal(RadarMaps.frame(null, 'de_dust2'), null);
});

test('Rush multi-room selection counts covered world positions and returns a deterministic room', () => {
  const rush = mapsJson.rush_001;
  assert.ok(rush.rooms.roomparty && rush.rooms.room101);
  const roomPoint = room => {
    const r = rush.rooms[room];
    return [r.x + 512 * r.scale, r.y - 512 * r.scale];
  };
  assert.equal(RadarMaps.bestRoom(rush, []), null);
  assert.equal(RadarMaps.bestRoom(rush, [roomPoint('roomparty')]), 'roomparty');
  const mixed = [roomPoint('room101'), roomPoint('room101'), roomPoint('roomparty'), [999999, -999999]];
  assert.equal(RadarMaps.bestRoom(rush, mixed), 'room101');
  const counts = RadarMaps.roomCounts(rush, mixed);
  assert.equal(counts.room101, 2);
  assert.equal(counts.roomparty, 1);
  assert.equal(counts.convoy, 0);
  assert.equal(RadarMaps.bestRoom(rush, [[999999, -999999]]), null);
  assert.equal(RadarMaps.roomLabel('roomparty'), 'Party room');
  assert.equal(RadarMaps.roomLabel('convoy'), 'Convoy');
  assert.equal(RadarMaps.roomLabel('room203'), 'Room 203');
  // A Rush room transform converts world positions to its own pixels.
  const room = rush.rooms.roomparty;
  const px = RadarMaps.toPixel(room, room.x + 32 * room.scale, room.y - 16 * room.scale);
  assert.ok(Math.abs(px[0] - 32) < 1e-6 && Math.abs(px[1] - 16) < 1e-6);
});

test('renderer radar helpers stay in sync with the shared pure module (VM smoke)', () => {
  const source = fs.readFileSync(path.join(root, 'src', 'renderer', 'radar-images.js'), 'utf8');
  const shared = fs.readFileSync(path.join(root, 'src', 'lib', 'radarMaps.js'), 'utf8');
  const ctx = vm.createContext({
    api: { radarMaps: async () => mapsJson },
    rerender() {},
    select: (...args) => args,
    pickSvg: x => x,
    PICK_ICONS: { layers: 'layers' },
    Image: class {
      set src(v) {
        this._src = v;
      }
    }
  });
  vm.runInContext(`${shared}\n${source}\nradarMaps = ${JSON.stringify(mapsJson)};\nthis.__r = { RADAR_SIZE, radarInfo, radarName, toPx, radarFrame, bestRoom, onLower, roomLabel };`, ctx);
  const r = ctx.__r;
  assert.equal(r.RADAR_SIZE, 1024);
  const rush = r.radarInfo('rush_001');
  assert.equal(r.radarName(rush, 'rush_001'), 'rush_001');
  assert.equal(r.radarFrame(rush, 'rush_001', { room: 'convoy' }).src, 'radar/rush_001_convoy.png');
  const nuke = r.radarInfo('de_nuke');
  assert.equal(r.onLower(nuke, -600), true);
  assert.equal(r.radarFrame(nuke, 'de_nuke', { lower: true }).src, 'radar/de_nuke_lower.png');
  assert.equal(r.radarFrame(r.radarInfo('de_dust2'), 'de_dust2', { lower: true }).src, 'radar/de_dust2.png');
  // Rush room selection through the renderer delegation.
  const room = rush.rooms.room101;
  assert.equal(r.bestRoom(rush, [[room.x + 10, room.y - 10]]), 'room101');
  assert.equal(r.radarInfo('de_unknown'), null);
});

test('bundled radar assets match maps.json with all referenced images present', () => {
  const report = audit.auditRadarAssets({ radarDir });
  assert.equal(report.assets.ok, true, JSON.stringify(report.errors));
  assert.equal(report.entries.length, 18);
  assert.equal(report.assets.missing.length, 0);
  assert.equal(report.assets.unreferenced.length, 0);
  for (const entry of report.entries) {
    assert.equal(entry.errors.length, 0, entry.name);
    assert.ok(entry.scale > 0);
    if (entry.lowerBelow !== undefined) assert.ok(entry.rooms.length === 0 || entry.name === 'rush_001');
  }
  // Known source-image dimension anomaly is reported as a warning, never silently hidden.
  const dims = report.warnings.filter(w => w.code === 'image_dimension');
  assert.deepEqual(
    dims.map(w => w.image),
    ['rush_001_room401.png']
  );
  assert.equal(dims[0].width, 1024);
  assert.equal(dims[0].height, 1025);
  assert.ok(report.warnings.some(w => w.code === 'room_outside_overview' && w.map === 'rush_001' && w.room === 'convoy'));
});

test('audit script validates synthetic radar assets and flags missing, invalid and unreferenced images', t => {
  const dir = tempRadarDir(
    t,
    {
      de_test: { x: -100, y: 100, scale: 2, lowerBelow: -10, rooms: { room1: { x: 0, y: 50, scale: 1 } } },
      de_bad: { x: 'x', y: 0, scale: 0 },
      de_missing_lower: { x: 0, y: 0, scale: 2, lowerBelow: 5 }
    },
    {
      'de_test.png': { w: 1024, h: 1024 },
      'de_test_lower.png': { w: 1024, h: 900 },
      'de_test_room1.png': { w: 1024, h: 1024 },
      'de_bad.png': { w: 1024, h: 1024 },
      'de_missing_lower.png': { w: 1024, h: 1024 },
      'extra.png': { w: 1024, h: 1024 }
    }
  );
  const report = audit.auditRadarAssets({ radarDir: dir });
  assert.equal(report.assets.ok, false);
  assert.deepEqual(report.assets.missing, ['de_missing_lower_lower.png']);
  assert.deepEqual(report.assets.unreferenced, ['extra.png']);
  assert.ok(report.errors.some(e => e.code === 'transform_invalid' && e.map === 'de_bad'));
  assert.ok(report.errors.some(e => e.code === 'image_invalid' && e.image === 'de_missing_lower_lower.png'));
  assert.ok(report.warnings.some(w => w.code === 'image_dimension' && w.image === 'de_test_lower.png'));
  assert.ok(report.warnings.some(w => w.code === 'unreferenced_images'));
  // Synthetic room extends below the overview rectangle (y0 = 100 - 2048 = -1948; room y0 = 50 - 1024 = -974 is inside,
  // so use a room far below to assert the overflow warning path).
  const dir2 = tempRadarDir(
    t,
    { de_rooms: { x: 0, y: 100, scale: 1, rooms: { far: { x: 0, y: -2000, scale: 1 } } } },
    { 'de_rooms.png': {}, 'de_rooms_far.png': {} }
  );
  const report2 = audit.auditRadarAssets({ radarDir: dir2 });
  assert.equal(report2.assets.ok, true);
  assert.ok(report2.warnings.some(w => w.code === 'room_outside_overview' && w.room === 'far'));
  const invalid = tempRadarDir(t, {});
  fs.writeFileSync(path.join(invalid, 'maps.json'), '{not json');
  assert.equal(audit.auditRadarAssets({ radarDir: invalid }).assets.ok, false);
});

test('audit script reports demo map resolution, fallbacks and sampled position bounds without demo filenames', t => {
  const dir = tempRadarDir(
    t,
    {
      de_mirage: { x: -3230, y: 1713, scale: 5 },
      de_ancient: { x: -2953, y: 2164, scale: 5 },
      de_nuke: { x: -3453, y: 2887, scale: 7, lowerBelow: -495 }
    },
    {
      'de_mirage.png': {},
      'de_ancient.png': {},
      'de_nuke.png': {},
      'de_nuke_lower.png': {}
    }
  );
  const fakeParser = {
    parseHeader(file) {
      return { map: file };
    },
    parseEvents() {
      return [{ event_name: 'round_end', tick: 3000 }];
    },
    parseTicks(_file, _props, ticks) {
      return ticks.length
        ? [
            { tick: ticks[0], X: -3000, Y: 1500, Z: 0 },
            { tick: ticks[0], X: -5000, Y: 1500, Z: -600 } // outside overview X, on lower level for nuke only
          ]
        : [];
    }
  };
  const report = audit.auditRadars({
    radarDir: dir,
    files: ['de_mirage', 'de_ancient_night', 'de_nuke', 'de_cbble'],
    positions: true,
    sampleStep: 2000,
    parser: fakeParser
  });
  assert.equal(report.ok, false);
  assert.ok(report.errors.some(e => e.code === 'demo_map_missing_radar' && e.map === 'de_cbble'));
  const mirage = report.demos.find(d => d.map === 'de_mirage');
  assert.equal(mirage.resolved, true);
  assert.equal(mirage.key, 'de_mirage');
  assert.equal(mirage.positions.samples, 2);
  assert.equal(mirage.positions.outOfBoundsX, 1);
  const ancient = report.demos.find(d => d.map === 'de_ancient_night');
  assert.equal(ancient.fallback, true);
  assert.equal(ancient.key, 'de_ancient');
  assert.ok(report.warnings.some(w => w.code === 'demo_map_fallback' && w.map === 'de_ancient_night'));
  const nuke = report.demos.find(d => d.map === 'de_nuke');
  assert.equal(nuke.positions.lowerSamples, 1);
  assert.ok(report.warnings.some(w => w.code === 'demo_positions_outside_overview'));
  assert.equal(JSON.stringify(report.demos).includes('demo-01'), true);
  assert.equal(JSON.stringify(report.demos).includes('de_mirage.dem'), false);
});

test('audit script CLI supports help, JSON output and rejects bad flags', t => {
  const script = path.join(root, 'scripts', 'audit-radars.js');
  const { spawnSync } = require('node:child_process');
  const help = spawnSync(process.execPath, [script, '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Usage:/);
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-radar-out-')), 'report.json');
  t.after(() => fs.rmSync(path.dirname(out), { recursive: true, force: true }));
  const cli = spawnSync(process.execPath, [script, '--json', '--out', out], { encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr);
  const parsed = JSON.parse(cli.stdout);
  assert.equal(parsed.audit, 'radar-map-coverage');
  assert.equal(parsed.ok, true);
  assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).mapCount, 18);
  const bad = spawnSync(process.execPath, [script, '--nope'], { encoding: 'utf8' });
  assert.equal(bad.status, 2);
  const badValue = spawnSync(process.execPath, [script, '--radar-dir'], { encoding: 'utf8' });
  assert.equal(badValue.status, 2);
});
