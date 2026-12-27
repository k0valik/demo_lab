#!/usr/bin/env node
// Read-only local check for a cached clip-preview map.bin. Validates
// <userData>/maps3d/<map>/map.bin with src/lib/clipPreviewMap.js; never downloads, launches CS2/HLAE
// or converts game assets. See fork_docs/clip-preview-map-export.md for the explicit local export flow.
//
// Usage:
//   node scripts/check-clip-preview-map.js --map de_mirage --userdata <userData> [--json]
//   node scripts/check-clip-preview-map.js --map de_mirage --maps-root <dir> [--json]
// Defaults: DEMOLAB_USERDATA when set; otherwise --userdata/--maps-root is required.
const path = require('path');
const ClipPreviewMap = require('../src/lib/clipPreviewMap');

const USAGE =
  'Usage: node scripts/check-clip-preview-map.js --map <name> (--userdata <dir> | --maps-root <dir>) [--json]\n' +
  'Read-only: validates cached <mapsRoot>/<map>/map.bin; no downloads/conversion/game launch.';

function parseArgs(argv) {
  const out = { map: null, userdata: null, mapsRoot: null, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') out.help = true;
    else if (arg === '--json') out.json = true;
    else if (arg === '--map' || arg === '--userdata' || arg === '--maps-root') {
      const value = argv[++i];
      if (value === undefined) throw new Error(`Missing value for ${arg}`);
      if (arg === '--map') out.map = value;
      else if (arg === '--userdata') out.userdata = value;
      else out.mapsRoot = value;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return out;
}

function main(argv = process.argv.slice(2), env = process.env) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    console.error(error.message);
    console.error(USAGE);
    return 2;
  }
  if (args.help) {
    console.log(USAGE);
    return 0;
  }
  if (!args.map) {
    console.error('Missing --map <name>.');
    console.error(USAGE);
    return 2;
  }
  const userdata = args.userdata || env.DEMOLAB_USERDATA || null;
  const mapsRoot = args.mapsRoot || (userdata ? path.join(userdata, 'maps3d') : null);
  if (!mapsRoot) {
    console.error('Missing --userdata/--maps-root (or set DEMOLAB_USERDATA).');
    console.error(USAGE);
    return 2;
  }
  const result = ClipPreviewMap.loadLocalMapBlockout({ mapName: args.map, mapsRoot });
  const summary = {
    ok: result.ok,
    status: result.status,
    map: result.mapName,
    code: result.code,
    format: result.format || null,
    stats: result.stats || null,
    message: result.message || ''
  };
  if (args.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else if (result.ok) {
    const stats = result.stats || {};
    console.log(
      `OK ${result.mapName}: ${result.format}, ${stats.vertices} vertices, ${stats.triangles} triangles ` +
        `(${stats.renderedTriangles} sampled for preview), ${stats.bytes} bytes`
    );
  } else {
    console.error(`${result.status.toUpperCase()} ${result.mapName || args.map} (${result.code}): ${result.message}`);
    if (result.status === 'missing') {
      console.error('Export locally from installed CS2 per fork_docs/clip-preview-map-export.md.');
    }
  }
  return result.ok ? 0 : 1;
}

if (require.main === module) process.exit(main());

module.exports = { main, parseArgs, USAGE };
