const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const radarMapsSource = fs.readFileSync(path.join(root, 'src', 'lib', 'radarMaps.js'), 'utf8');
const radarSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'radar-images.js'), 'utf8');
const zoomSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'zoom-pan.js'), 'utf8');
const mapArtSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'map-art.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'src', 'renderer', 'index.html'), 'utf8');

function loadRadar(maps) {
  const ctx = vm.createContext({
    api: { radarMaps: async () => ({}) },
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
  vm.runInContext(`${radarMapsSource}\n${radarSource}\nthis.__radar = { RADAR_SIZE, radarInfo, radarImage, radarName, toPx, radarFrame, bestRoom, roomLabel, roomSelect, onLower };`, ctx);
  if (maps) vm.runInContext(`radarMaps = ${JSON.stringify(maps)};`, ctx);
  return ctx;
}

test('radar/map/zoom modules load before app.js and expose pure geometry helpers', () => {
  for (const f of ['map-art.js', '../lib/radarMaps.js', 'radar-images.js', 'zoom-pan.js']) {
    const at = html.indexOf(`src="${f}"`);
    assert.ok(at > 0 && at < html.indexOf('src="app.js"'), `${f} loads before app.js`);
  }
  assert.ok(html.indexOf('../lib/radarMaps.js') < html.indexOf('radar-images.js'), 'radarMaps.js loads before radar-images.js');
  const ctx = loadRadar({
    de_mirage: { x: -3230, y: 1713, scale: 4.4, rooms: { roomparty: { x: 100, y: 200, scale: 2 } } }
  });
  const { RADAR_SIZE, radarInfo, toPx, radarFrame, bestRoom, roomLabel, onLower, radarName } = ctx.__radar;
  assert.equal(RADAR_SIZE, 1024);
  const info = radarInfo('de_mirage');
  assert.equal(info.x, -3230);
  assert.equal(radarName(info, 'de_mirage'), 'de_mirage');
  const px = Array.from(toPx(info, -3230 + 440, 1713 - 220));
  assert.ok(Math.abs(px[0] - 100) < 1e-6 && Math.abs(px[1] - 50) < 1e-6);
  assert.deepEqual({ ...radarFrame(info, 'de_mirage') }, { x: -3230, y: 1713, scale: 4.4, lowerBelow: undefined, src: 'radar/de_mirage.png' });
  assert.equal(radarFrame(info, 'de_mirage', { room: 'roomparty' }).src, 'radar/de_mirage_roomparty.png');
  assert.equal(bestRoom(info, [[150, 150], [160, 160], [9999, 9999]]), 'roomparty');
  assert.equal(roomLabel('roomparty'), 'Party room');
  assert.equal(roomLabel('room3'), 'Room 3');
  assert.equal(onLower({ lowerBelow: 0 }, -1), true);
  assert.equal(onLower({}, -1), false);
  assert.equal(typeof ctx.__radar.roomSelect(info, 'auto', () => {}, { roomparty: 2 }), 'object');
});

test('zoom/pan view math clamps zoom and keeps the cursor radar pixel fixed', () => {
  const ctx = vm.createContext({ RADAR_SIZE: 1024, clamp: (v, lo, hi) => Math.max(lo, Math.min(hi, v)) });
  vm.runInContext(
    `${zoomSource}\nthis.__zoom = { MAX_ZOOM, newView, resetZoom, clampView, zoomAt, viewScale, viewPt, applyView };`,
    ctx
  );
  const { MAX_ZOOM, newView, resetZoom, clampView, zoomAt, viewScale, viewPt, applyView } = ctx.__zoom;
  const RADAR_SIZE = 1024;
  const v = newView();
  assert.deepEqual({ ...v }, { k: 1, x: 0, y: 0 });
  zoomAt(v, 512, 512, 2);
  assert.equal(v.k, 2);
  assert.equal(v.x, 256);
  assert.equal(v.y, 256);
  clampView(v);
  assert.equal(v.x + RADAR_SIZE / v.k <= RADAR_SIZE, true);
  v.k = MAX_ZOOM * 10;
  clampView(v);
  assert.equal(v.k, MAX_ZOOM);
  resetZoom(v);
  assert.deepEqual({ ...v }, { k: 1, x: 0, y: 0 });
  assert.equal(viewScale({ width: 2048 }, { k: 2 }), 4);
  assert.deepEqual(Array.from(viewPt({ width: 1024 }, { k: 2, x: 10, y: 20 }, 30, 40)), [40, 40]);
  const calls = [];
  applyView({ setTransform: (...args) => calls.push(args) }, { width: 1024 }, { k: 2, x: 10, y: 20 });
  assert.deepEqual(calls, [[2, 0, 0, 2, -20, -40]]);
});

test('map-art exposes thumb/emblem/shot helpers lazily', () => {
  const ctx = vm.createContext({
    state: { settings: { themeShots: { dust2: 'shot-b.png' } } },
    THEMES: [{ id: 'dust2', map: 'de_dust2' }],
    Scene: {
      list: async () => ({ maps: { de_dust2: ['shot-a.png', 'shot-b.png'] }, icons: [] }),
      shotUrl: (shot, thumb) => `${thumb ? 'thumb:' : ''}${shot}`,
      mapIconUrl: () => Promise.resolve(null)
    },
    h: (tag, attrs = {}, ...children) => ({ tag, attrs, children, classList: { add() {} }, remove() {} }),
    hL: (tag, attrs = {}, ...children) => ({ tag, attrs, children, classList: { add() {} }, remove() {} }),
    mapColor: () => '#123456',
    mapName: m => m,
    Image: class {}
  });
  vm.runInContext(
    `${mapArtSource}\nthis.__mapArt = { mapShot, mapShotUrl, mapIconUrl, artImg, mapEmblem, mapThumb };`,
    ctx
  );
  const { mapThumb, mapShot } = ctx.__mapArt;
  const thumb = mapThumb('de_dust2', 'DU');
  assert.equal(thumb.tag, 'div');
  assert.equal(thumb.attrs.class, 'map-thumb');
  assert.equal(typeof mapShot('de_dust2').then, 'function');
});
