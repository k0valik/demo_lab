// Shared 2D radar metadata/geometry helpers. Loaded as a classic renderer script (global
// `RadarMaps`) before radar-images.js and exported as a CommonJS module for Node/audit/tests.
//
// `maps.json` (written by scripts/extract-radars.js) maps a map name to the overview transform:
//   { x, y, scale }           upper-left world corner and world units per 1024px radar image
//   { lowerBelow }            optional altitude below which the `_lower.png` image is shown
//   { rooms: { name: {x,y,scale} } } Rush room close-ups (same transform convention)
// Keep every resolution/transform/fallback rule here so the renderer and the read-only audit
// script cannot drift apart.
'use strict';

const RadarMaps = (() => {
  const RADAR_SIZE = 1024;
  const VARIANT_SUFFIX = /_(night|v\d+)$/;
  const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
  const finite = value => typeof value === 'number' && Number.isFinite(value);

  function normalizeMapName(map) {
    return String(map == null ? '' : map)
      .trim()
      .toLowerCase();
  }

  function baseMapName(map) {
    return normalizeMapName(map).replace(VARIANT_SUFFIX, '');
  }

  // Resolve a demo header map name against maps.json. Exact (normalized) entries win; known variants
  // such as de_ancient_night fall back to their base map when no dedicated entry exists.
  function resolveInfo(maps, map) {
    if (!isObject(maps)) return null;
    const name = normalizeMapName(map);
    if (!name) return null;
    if (Object.prototype.hasOwnProperty.call(maps, name)) return maps[name];
    const base = baseMapName(name);
    if (base !== name && Object.prototype.hasOwnProperty.call(maps, base)) return maps[base];
    return null;
  }

  // Canonical key for the radar image filename: prefer the exact entry key, then base fallback.
  function keyFor(maps, info, map) {
    const name = normalizeMapName(map);
    if (isObject(maps)) {
      if (info && isObject(info)) {
        for (const [key, value] of Object.entries(maps)) if (value === info) return key;
      }
      if (Object.prototype.hasOwnProperty.call(maps, name)) return name;
      const base = baseMapName(name);
      if (base !== name && Object.prototype.hasOwnProperty.call(maps, base)) return base;
    }
    return name;
  }

  function toPixel(info, x, y) {
    if (!isObject(info) || !finite(info.x) || !finite(info.y) || !finite(info.scale) || info.scale <= 0) {
      return [NaN, NaN];
    }
    return [(x - info.x) / info.scale, (info.y - y) / info.scale];
  }

  function inBounds(info, x, y) {
    if (!isObject(info) || !finite(x) || !finite(y)) return false;
    if (!finite(info.x) || !finite(info.y) || !finite(info.scale) || info.scale <= 0) return false;
    const x1 = info.x + RADAR_SIZE * info.scale;
    const y0 = info.y - RADAR_SIZE * info.scale;
    return x >= info.x && x <= x1 && y >= y0 && y <= info.y;
  }

  // What one canvas shows: the whole map (optionally its lower floor) or a Rush room close-up.
  // Requesting the lower floor on a map without `lowerBelow` falls back to the upper image rather
  // than pointing at a missing `_lower.png`.
  function frame(info, base, { room = null, lower = false } = {}) {
    if (!isObject(info)) return null;
    const key = normalizeMapName(base);
    if (room && isObject(info.rooms) && isObject(info.rooms[room])) {
      const roomInfo = info.rooms[room];
      return { x: roomInfo.x, y: roomInfo.y, scale: roomInfo.scale, src: `radar/${key}_${room}.png` };
    }
    const useLower = !!lower && info.lowerBelow !== undefined && finite(info.lowerBelow);
    return {
      x: info.x,
      y: info.y,
      scale: info.scale,
      lowerBelow: info.lowerBelow,
      src: `radar/${key}${useLower ? '_lower' : ''}.png`
    };
  }

  function onLower(info, z) {
    return isObject(info) && info.lowerBelow !== undefined && finite(info.lowerBelow) && finite(z) && z < info.lowerBelow;
  }

  // Number of points ([x, y] world pairs) covered by each room rectangle.
  function roomCounts(info, xy) {
    const counts = {};
    if (!isObject(info) || !isObject(info.rooms)) return counts;
    const points = Array.isArray(xy) ? xy.filter(p => Array.isArray(p) && finite(p[0]) && finite(p[1])) : [];
    for (const [name, v] of Object.entries(info.rooms)) {
      if (!isObject(v) || !finite(v.x) || !finite(v.y) || !finite(v.scale) || v.scale <= 0) continue;
      let n = 0;
      for (const [x, y] of points) if (inBounds(v, x, y)) n++;
      counts[name] = n;
    }
    return counts;
  }

  // The Rush room whose image covers the most of these world positions.
  function bestRoom(info, xy) {
    const counts = roomCounts(info, xy);
    let best = null;
    let most = 0;
    for (const [name, n] of Object.entries(counts)) {
      if (n > most) {
        most = n;
        best = name;
      }
    }
    return best || null;
  }

  function roomLabel(room) {
    return room === 'roomparty' ? 'Party room' : room === 'convoy' ? 'Convoy' : String(room || '').replace(/^room/, 'Room ');
  }

  return {
    RADAR_SIZE,
    normalizeMapName,
    baseMapName,
    resolveInfo,
    keyFor,
    toPixel,
    inBounds,
    frame,
    onLower,
    roomCounts,
    bestRoom,
    roomLabel
  };
})();

if (typeof globalThis !== 'undefined') globalThis.RadarMaps = RadarMaps;
if (typeof module !== 'undefined' && module.exports) module.exports = RadarMaps;
