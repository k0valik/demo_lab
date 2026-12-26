/* global api, rerender, select, pickSvg, PICK_ICONS, RadarMaps */
'use strict';

// Radar image metadata/cache helpers (extracted from app.js; loaded after it): map radar positions,
// frame/room geometry and room picker shared by heatmaps, Maps and the 2D replay.

// ---------- Radar images (shared by the heatmaps, the Maps page and the 2D replay) ----------
// Bundled in radar/ by scripts/extract-radars.js: 1024 px images plus, per map, the world position of
// the image's upper-left corner and the world units per pixel. Two-floor maps have a _lower image.
// Resolution/transform/fallback rules live in lib/radarMaps.js (global RadarMaps, loaded before this).
const RADAR_SIZE = RadarMaps.RADAR_SIZE;
let radarMaps = null;
const radarImages = new Map();
function radarInfo(map) {
  if (!radarMaps) {
    radarMaps = {};
    api
      .radarMaps()
      .then(m => {
        radarMaps = m;
        rerender();
      })
      .catch(() => {});
    return undefined; // still loading
  }
  return RadarMaps.resolveInfo(radarMaps, map);
}
function radarImage(src) {
  if (!radarImages.has(src)) {
    const img = new Image();
    radarImages.set(
      src,
      new Promise(r => {
        img.onload = () => r(img);
        img.onerror = () => r(null);
      })
    );
    img.src = src;
  }
  return radarImages.get(src);
}
const radarName = (info, map) => RadarMaps.keyFor(radarMaps, info, map);
const toPx = (info, x, y) => RadarMaps.toPixel(info, x, y);
// What one canvas shows: the whole map (optionally its lower floor) or, on Rush, one room's close-up.
function radarFrame(info, map, { room = null, lower = false } = {}) {
  const base = radarName(info, map);
  return RadarMaps.frame(info, base, { room, lower });
}
// The Rush room whose image covers the most of these world positions ([x, y] pairs).
function bestRoom(info, xy) {
  return RadarMaps.bestRoom(info, xy);
}
const roomLabel = r => RadarMaps.roomLabel(r);
function roomSelect(info, value, onchange, counts) {
  if (!info.rooms) return null;
  const rooms = Object.keys(info.rooms)
    .filter(r => !counts || counts[r])
    .sort();
  return select(
    value,
    [['auto', 'Room: automatic'], ['overview', 'Whole hotel'], ...rooms.map(r => [r, roomLabel(r) + (counts ? ` (${counts[r]})` : '')])],
    onchange,
    { seg: false, icon: () => pickSvg(PICK_ICONS.layers), noun: 'rooms' }
  );
}
const onLower = (info, z) => RadarMaps.onLower(info, z);

