#!/usr/bin/env node
// Read-only audit of the bundled 2D radar map metadata/images and the map names used by local
// demos. Never writes radar assets, never fabricates extraction and never downloads anything.
// Optional `--out` writes the JSON report; `--positions` samples player positions from demos to
// check overview bounds and lower-level (`lowerBelow`) usage.
//
// Usage:
//   node scripts/audit-radars.js [--radar-dir <dir>] [--json] [--out <file>]
//   node scripts/audit-radars.js --demo-dir <dir> [--positions] [--json]
//   node scripts/audit-radars.js --local-demos --positions [--json]
const fs = require('fs');
const path = require('path');
const RadarMaps = require('../src/lib/radarMaps');
const { resolveDemoPaths } = require('../src/lib/realDemoValidation');

const ROOT = path.join(__dirname, '..');
const DEFAULT_RADAR_DIR = path.join(ROOT, 'src', 'renderer', 'radar');
const USAGE =
  'Usage: node scripts/audit-radars.js [--radar-dir <dir>] [--demo-dir <dir>] [--demo <file>]... [--local-demos]\n' +
  '       [--positions] [--sample-step <ticks>] [--json] [--out <file>]\n' +
  'Read-only: validates maps.json, radar PNGs, local demo map resolution and optional sampled world positions.';

function parseArgs(argv) {
  const out = {
    radarDir: DEFAULT_RADAR_DIR,
    positions: false,
    sampleStep: 2048,
    json: false,
    out: null,
    help: false,
    demoArgs: []
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--json') out.json = true;
    else if (a === '--positions') out.positions = true;
    else if (a === '--radar-dir' || a === '--out' || a === '--sample-step') {
      const v = argv[++i];
      if (!v || v.startsWith('--')) throw new Error(`Missing value for ${a}`);
      if (a === '--radar-dir') out.radarDir = v;
      else if (a === '--out') out.out = v;
      else out.sampleStep = Math.max(1, Math.trunc(Number(v)) || 2048);
    } else if (a === '--local-demos' || a === '--local' || a === '--demo' || a === '--demo-dir') {
      out.demoArgs.push(a);
      if (a === '--demo' || a === '--demo-dir') {
        const v = argv[++i];
        if (!v || v.startsWith('--')) throw new Error(`Missing value for ${a}`);
        out.demoArgs.push(v);
      }
    } else if (a.startsWith('-')) throw new Error(`Unknown argument: ${a}`);
    else out.demoArgs.push(a);
  }
  return out;
}

function pngInfo(file) {
  try {
    const buf = fs.readFileSync(file);
    if (buf.length < 24 || buf.toString('hex', 0, 8) !== '89504e470d0a1a0a') {
      return { ok: false, error: 'not a PNG file', bytes: buf.length };
    }
    return { ok: true, width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bytes: buf.length };
  } catch (error) {
    return { ok: false, error: error.message, bytes: 0 };
  }
}

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function validTransform(entry) {
  return finiteNumber(entry.x) && finiteNumber(entry.y) && finiteNumber(entry.scale) && entry.scale > 0;
}

function auditRadarAssets({ radarDir = DEFAULT_RADAR_DIR } = {}) {
  const errors = [];
  const warnings = [];
  const mapsPath = path.join(radarDir, 'maps.json');
  let maps = null;
  try {
    maps = JSON.parse(fs.readFileSync(mapsPath, 'utf8'));
  } catch (error) {
    errors.push({ code: 'maps_json_unreadable', message: error.message });
    return { radarDir, maps: {}, entries: [], assets: { ok: false, missing: [], unreferenced: [], dimensions: [] }, errors, warnings };
  }
  if (!maps || typeof maps !== 'object' || Array.isArray(maps)) {
    errors.push({ code: 'maps_json_invalid', message: 'maps.json must be an object keyed by map name' });
    maps = {};
  }
  const pngFiles = new Set(
    fs.existsSync(radarDir)
      ? fs
          .readdirSync(radarDir)
          .filter(name => name.toLowerCase().endsWith('.png'))
          .sort()
      : []
  );
  const referenced = new Set();
  const missing = [];
  const dimensions = [];
  const entries = [];
  const checkImage = (rel, kind, mapName) => {
    referenced.add(rel);
    const info = pngInfo(path.join(radarDir, rel));
    if (!info.ok) {
      missing.push(rel);
      errors.push({ code: 'image_invalid', map: mapName, image: rel, kind, message: info.error });
      return null;
    }
    if (info.width !== RadarMaps.RADAR_SIZE || info.height !== RadarMaps.RADAR_SIZE) {
      dimensions.push({ map: mapName, image: rel, kind, width: info.width, height: info.height });
      warnings.push({
        code: 'image_dimension',
        map: mapName,
        image: rel,
        width: info.width,
        height: info.height,
        message: `${rel} is ${info.width}x${info.height}, expected ${RadarMaps.RADAR_SIZE}x${RadarMaps.RADAR_SIZE}`
      });
    }
    return info;
  };

  for (const [name, entry] of Object.entries(maps)) {
    const entryErrors = [];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      entryErrors.push('entry is not an object');
      errors.push({ code: 'entry_invalid', map: name });
      continue;
    }
    if (!validTransform(entry)) {
      entryErrors.push('x/y/scale must be finite and scale > 0');
      errors.push({ code: 'transform_invalid', map: name });
    }
    if (entry.lowerBelow !== undefined && !finiteNumber(entry.lowerBelow)) {
      entryErrors.push('lowerBelow must be finite');
      errors.push({ code: 'lower_below_invalid', map: name });
    }
    const images = { upper: checkImage(`${name}.png`, 'upper', name), lower: null, rooms: {} };
    if (entry.lowerBelow !== undefined) {
      images.lower = checkImage(`${name}_lower.png`, 'lower', name);
    }
    const rooms = [];
    if (entry.rooms !== undefined) {
      if (!entry.rooms || typeof entry.rooms !== 'object' || Array.isArray(entry.rooms)) {
        entryErrors.push('rooms must be an object');
        errors.push({ code: 'rooms_invalid', map: name });
      } else {
        for (const [room, transform] of Object.entries(entry.rooms)) {
          if (!transform || typeof transform !== 'object' || !validTransform(transform)) {
            entryErrors.push(`room ${room} transform invalid`);
            errors.push({ code: 'room_transform_invalid', map: name, room });
            continue;
          }
          images.rooms[room] = checkImage(`${name}_${room}.png`, 'room', name);
          const inside = RadarMaps.inBounds(entry, transform.x, transform.y);
          const x1 = transform.x + RadarMaps.RADAR_SIZE * transform.scale;
          const y0 = transform.y - RadarMaps.RADAR_SIZE * transform.scale;
          const overviewX1 = entry.x + RadarMaps.RADAR_SIZE * entry.scale;
          const overviewY0 = entry.y - RadarMaps.RADAR_SIZE * entry.scale;
          const withinOverview =
            inside &&
            x1 <= overviewX1 &&
            y0 >= overviewY0 &&
            transform.y <= entry.y;
          const roomInfo = { name: room, ...transform, inside, withinOverview };
          if (!withinOverview) {
            const overflow = {
              left: Math.max(0, entry.x - transform.x),
              right: Math.max(0, x1 - overviewX1),
              top: Math.max(0, transform.y - entry.y),
              bottom: Math.max(0, overviewY0 - y0)
            };
            warnings.push({
              code: 'room_outside_overview',
              map: name,
              room,
              overflow,
              message: `${name} room ${room} extends outside the overview image bounds`
            });
          }
          rooms.push(roomInfo);
        }
      }
    }
    entries.push({
      name,
      x: entry.x,
      y: entry.y,
      scale: entry.scale,
      ...(entry.lowerBelow !== undefined ? { lowerBelow: entry.lowerBelow } : {}),
      roomCount: rooms.length,
      rooms,
      errors: entryErrors
    });
  }
  const unreferenced = [...pngFiles].filter(file => !referenced.has(file));
  if (unreferenced.length) {
    warnings.push({ code: 'unreferenced_images', images: unreferenced, message: 'PNG files not referenced by maps.json' });
  }
  return {
    radarDir,
    maps,
    entries,
    assets: {
      ok: missing.length === 0 && errors.length === 0,
      pngCount: pngFiles.size,
      referencedCount: referenced.size,
      missing,
      unreferenced,
      dimensions
    },
    errors,
    warnings
  };
}

function auditReplayConsistency({ radarMaps, root = ROOT } = {}) {
  const warnings = [];
  const errors = [];
  let launcherMaps = null;
  try {
    const { MAPS } = require(path.join(root, 'src', 'lib', 'replay3d.js'));
    launcherMaps = Array.isArray(MAPS) ? [...MAPS] : null;
    if (launcherMaps) {
      const expected = Object.keys(radarMaps || {}).sort();
      const actual = [...launcherMaps].sort();
      if (JSON.stringify(expected) !== JSON.stringify(actual)) {
        warnings.push({
          code: 'replay3d_maps_drift',
          message: 'src/lib/replay3d.js MAPS differs from maps.json',
          onlyRadar: expected.filter(m => !actual.includes(m)),
          onlyLauncher: actual.filter(m => !expected.includes(m))
        });
      }
    }
  } catch (error) {
    warnings.push({ code: 'replay3d_maps_unreadable', message: error.message });
  }
  const rustPath = path.join(root, 'replay', 'src', 'map.rs');
  const rust = new Map();
  if (fs.existsSync(rustPath)) {
    const source = fs.readFileSync(rustPath, 'utf8');
    const descriptor = /MapDescriptor\s*\{\s*name:\s*"([^"]+)",\s*title:\s*"[^"]*",\s*radar:\s*radar(_lower)?\(([^)]*)\),/g;
    for (const match of source.matchAll(descriptor)) {
      const args = match[3].split(',').map(part => Number(part.trim()));
      rust.set(match[1], {
        x: args[0],
        y: args[1],
        scale: args[2],
        ...(match[2] ? { lowerBelow: args[3] } : {})
      });
    }
    for (const [name, entry] of Object.entries(radarMaps || {})) {
      const desc = rust.get(name);
      if (!desc) {
        warnings.push({ code: 'replay_descriptor_missing', map: name, message: `replay/src/map.rs has no descriptor for ${name}` });
        continue;
      }
      const expected = { x: entry.x, y: entry.y, scale: entry.scale, ...(entry.lowerBelow !== undefined ? { lowerBelow: entry.lowerBelow } : {}) };
      const actual = { x: desc.x, y: desc.y, scale: desc.scale, ...(desc.lowerBelow !== undefined ? { lowerBelow: desc.lowerBelow } : {}) };
      if (JSON.stringify(expected) !== JSON.stringify(actual)) {
        warnings.push({
          code: 'replay_descriptor_transform_drift',
          map: name,
          expected,
          actual,
          message: `replay/src/map.rs overview transform differs from maps.json for ${name}`
        });
      }
    }
    for (const name of rust.keys()) {
      if (!radarMaps || !Object.prototype.hasOwnProperty.call(radarMaps, name)) {
        warnings.push({ code: 'replay_descriptor_extra', map: name, message: `replay/src/map.rs has a descriptor not in maps.json: ${name}` });
      }
    }
  } else {
    warnings.push({ code: 'replay_descriptor_unreadable', message: 'replay/src/map.rs is not present' });
  }
  return { launcherMaps, rustDescriptorCount: rust.size, warnings, errors };
}

function auditDemoMaps({ files, maps, parser = require('../src/lib/parser'), radarDir = DEFAULT_RADAR_DIR, positions = false, sampleStep = 2048 } = {}) {
  const errors = [];
  const warnings = [];
  const demos = [];
  const byMap = new Map();
  const filesList = Array.isArray(files) ? files : [];
  filesList.forEach((file, index) => {
    const label = `demo-${String(index + 1).padStart(2, '0')}`;
    let header;
    try {
      header = parser.parseHeader(file);
    } catch (error) {
      errors.push({ code: 'demo_header_failed', demo: label, message: error.message });
      demos.push({ label, map: null, resolved: false, error: error.message });
      return;
    }
    const map = RadarMaps.normalizeMapName(header?.map ?? header?.map_name);
    const info = RadarMaps.resolveInfo(maps, map);
    const key = info ? RadarMaps.keyFor(maps, info, map) : null;
    const fallback = !!info && key !== map;
    const lowerImage = info && info.lowerBelow !== undefined ? fs.existsSync(path.join(radarDir, `${key}_lower.png`)) : null;
    const entry = {
      label,
      map,
      resolved: !!info,
      key,
      fallback,
      upperImage: !!info && fs.existsSync(path.join(radarDir, `${key}.png`)),
      lowerImage,
      rooms: info && info.rooms ? Object.keys(info.rooms).length : 0,
      positions: null
    };
    if (!info) {
      errors.push({ code: 'demo_map_missing_radar', demo: label, map });
    } else {
      if (fallback) warnings.push({ code: 'demo_map_fallback', demo: label, map, key });
      if (lowerImage === false) errors.push({ code: 'demo_map_missing_lower_image', demo: label, map, key });
      if (info.rooms && info.lowerBelow === undefined) {
        // Rush overview rooms are only exercised by Rush demos; no requirement for standard maps.
      }
    }
    if (positions && info) {
      try {
        let maxTick = 200000;
        try {
          const ends = parser.parseEvents(file, ['round_end'], [], []);
          if (Array.isArray(ends) && ends.length) maxTick = Math.max(...ends.map(e => (Number.isFinite(e.tick) ? e.tick : 0)));
        } catch {}
        const ticks = [];
        for (let t = 0; t <= maxTick; t += sampleStep) ticks.push(t);
        const rows = parser.parseTicks(file, ['X', 'Y', 'Z'], ticks);
        let samples = 0;
        let outX = 0;
        let outY = 0;
        let lower = 0;
        let minZ = Infinity;
        let maxZ = -Infinity;
        const x1 = info.x + RadarMaps.RADAR_SIZE * info.scale;
        const y0 = info.y - RadarMaps.RADAR_SIZE * info.scale;
        for (const row of rows || []) {
          if (!finiteNumber(row.X) || !finiteNumber(row.Y)) continue;
          samples++;
          if (row.X < info.x || row.X > x1) outX++;
          if (row.Y < y0 || row.Y > info.y) outY++;
          if (finiteNumber(row.Z)) {
            if (row.Z < minZ) minZ = row.Z;
            if (row.Z > maxZ) maxZ = row.Z;
            if (RadarMaps.onLower(info, row.Z)) lower++;
          }
        }
        entry.positions = {
          samples,
          outOfBoundsX: outX,
          outOfBoundsY: outY,
          lowerSamples: lower,
          minZ: Number.isFinite(minZ) ? Math.round(minZ * 10) / 10 : null,
          maxZ: Number.isFinite(maxZ) ? Math.round(maxZ * 10) / 10 : null
        };
        if (samples && (outX || outY)) {
          warnings.push({ code: 'demo_positions_outside_overview', demo: label, map, outOfBoundsX: outX, outOfBoundsY: outY, samples });
        }
        if (info.lowerBelow !== undefined && samples && lower === 0) {
          warnings.push({ code: 'demo_lower_level_not_exercised', demo: label, map, lowerBelow: info.lowerBelow, samples });
        }
      } catch (error) {
        warnings.push({ code: 'demo_positions_failed', demo: label, map, message: error.message });
      }
    }
    demos.push(entry);
    if (!byMap.has(map)) byMap.set(map, { map, demos: 0, resolved: !!info, key, lowerBelow: info?.lowerBelow ?? null, lowerImage, rooms: info?.rooms ? Object.keys(info.rooms).length : 0 });
    byMap.get(map).demos++;
  });
  const demoMaps = [...byMap.values()].sort((a, b) => a.map.localeCompare(b.map));
  return { demos, demoMaps, errors, warnings };
}

function auditRadars({ radarDir = DEFAULT_RADAR_DIR, files = [], positions = false, sampleStep = 2048, parser } = {}) {
  const assets = auditRadarAssets({ radarDir });
  const consistency = auditReplayConsistency({ radarMaps: assets.maps });
  const demos = auditDemoMaps({ files, maps: assets.maps, parser, radarDir, positions, sampleStep });
  const warnings = [...assets.warnings, ...consistency.warnings, ...demos.warnings];
  const errors = [...assets.errors, ...demos.errors];
  return {
    audit: 'radar-map-coverage',
    generatedAt: new Date().toISOString(),
    radarDir,
    mapCount: Object.keys(assets.maps).length,
    entries: assets.entries,
    assets: assets.assets,
    demoMaps: demos.demoMaps,
    demos: demos.demos,
    consistency: { launcherMaps: consistency.launcherMaps, rustDescriptorCount: consistency.rustDescriptorCount },
    warnings,
    errors,
    ok: errors.length === 0
  };
}

function formatSummary(report) {
  const lines = [];
  lines.push(
    `Radar audit: ${report.mapCount} maps, ${report.assets.pngCount} PNGs, ${report.demoMaps.length} demo map(s), ` +
      `${report.errors.length} error(s), ${report.warnings.length} warning(s)`
  );
  for (const m of report.demoMaps) {
    const flags = [];
    if (!m.resolved) flags.push('MISSING RADAR');
    if (m.lowerBelow !== null) flags.push(`lowerBelow=${m.lowerBelow}${m.lowerImage ? '' : ' missing-image'}`);
    if (m.rooms) flags.push(`${m.rooms} rooms`);
    lines.push(`  ${m.map}: ${m.demos} demo(s) -> ${m.key || '?'}${flags.length ? ` (${flags.join(', ')})` : ''}`);
  }
  for (const warning of report.warnings) lines.push(`  warning ${warning.code}: ${warning.message}${warning.map ? ` [${warning.map}]` : ''}`);
  for (const error of report.errors) lines.push(`  ERROR ${error.code}: ${error.message || error.map || error.image || ''}`);
  return lines.join('\n');
}

function main(argv = process.argv.slice(2), env = process.env) {
  let options;
  try {
    options = parseArgs(argv);
    if (options.help) {
      console.log(USAGE);
      return 0;
    }
  } catch (error) {
    console.error(error.message);
    console.error(USAGE);
    return 2;
  }
  let files = [];
  if (options.demoArgs.length || env.DEMOLAB_REAL_DEMO || env.DEMOLAB_REAL_DEMOS) {
    try {
      files = resolveDemoPaths({ argv: options.demoArgs, env, repoRoot: ROOT });
    } catch (error) {
      console.error(error.message);
      return 2;
    }
  }
  const report = auditRadars({ radarDir: path.resolve(options.radarDir), files, positions: options.positions, sampleStep: options.sampleStep });
  if (options.out) {
    const outPath = path.resolve(options.out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n');
  }
  if (options.json) console.log(JSON.stringify(report, null, 2));
  else console.log(formatSummary(report));
  return report.ok ? 0 : 1;
}

if (require.main === module) process.exit(main());

module.exports = { main, parseArgs, auditRadars, auditRadarAssets, auditDemoMaps, auditReplayConsistency, pngInfo, formatSummary };
