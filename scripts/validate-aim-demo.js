#!/usr/bin/env node
// Opt-in real-demo validation for the Aim metrics pipeline (extractDemo -> extractIntegrity/aim ->
// summarizeAim/aimTotals + invariant checks). Reads user-provided demos only; never commits or
// downloads demos. Geometry is optional: pass --geometry-dir/--geometry (or DEMOLAB_GEOMETRY_DIR)
// with awpy .mesh files to validate geometry-backed visibility; without it the radar fallback is
// validated and reported as such.
//
// Usage:
//   node scripts/validate-aim-demo.js --local-demos --geometry-dir /path/to/geometry
//   node scripts/validate-aim-demo.js demos/m1.dem demos/m2.dem --json
//   DEMOLAB_REAL_DEMOS=local DEMOLAB_GEOMETRY_DIR=/path/to/geometry node scripts/validate-aim-demo.js
const fs = require('fs');
const path = require('path');
const { extractDemo } = require('../src/lib/demo');
const { extractIntegrity } = require('../src/lib/integrity');
const { loadGeometry } = require('../src/lib/geometry');
const { validateAimFacts } = require('../src/lib/aimValidation');
const { resolveDemoPaths } = require('../src/lib/realDemoValidation');

const USAGE =
  'Usage: node scripts/validate-aim-demo.js [--demo <file>]... [--demo-dir <dir>] [--local-demos] [--geometry-dir <dir>] [--cache-dir <dir>] [--require-geometry] [--json] [files...]\n' +
  'Env: DEMOLAB_REAL_DEMO=<file> | DEMOLAB_REAL_DEMOS=local|<list> ; DEMOLAB_GEOMETRY_DIR=<dir>';

function parseArgs(argv) {
  const out = { files: [], geometryDir: process.env.DEMOLAB_GEOMETRY_DIR || null, cacheDir: null, json: false, requireGeometry: false, help: false };
  const pass = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--json') out.json = true;
    else if (a === '--require-geometry') out.requireGeometry = true;
    else if (a === '--local-demos' || a === '--local') pass.push(a);
    else if (a === '--demo' || a === '--demo-dir' || a === '--geometry-dir' || a === '--cache-dir') {
      const v = argv[++i];
      if (!v || v.startsWith('--')) throw new Error(`Missing value for ${a}`);
      if (a === '--geometry-dir') out.geometryDir = v;
      else if (a === '--cache-dir') out.cacheDir = v;
      else pass.push(a, v);
    } else if (a.startsWith('-')) throw new Error(`Unknown argument: ${a}`);
    else pass.push(a);
  }
  out.files = pass;
  return out;
}

function cachePaths(cacheDir, file, mode = 'core') {
  if (!cacheDir) return null;
  const st = fs.statSync(file);
  const base = path.join(cacheDir, `${path.basename(file)}.${st.size}.${Math.round(st.mtimeMs)}`);
  return { core: `${base}.core.json`, aim: `${base}.aim.${mode}.json` };
}

function readJson(file, versionKey, version) {
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    return !versionKey || d[versionKey] === version ? d : null;
  } catch {
    return null;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
}

function summarizeRow(result) {
  const p = result.pooled;
  const rx = p.reaction;
  const ttd = p.timeToDamage;
  const xh = p.crosshair;
  return (
    `${path.basename(result.file)}: ${result.map} · ${result.visibility}` +
    `${result.lineOfSight ? '' : ' (fallback)'} · ${p.players}p · shots ${p.shots} hits ${p.hits} · ` +
    `reaction ${rx.n} (med ${rx.median ?? '—'} ms, ${rx.min ?? '—'}–${rx.max ?? '—'}) · ` +
    `TTD ${ttd.n} (med ${ttd.median ?? '—'} ms, ${ttd.min ?? '—'}–${ttd.max ?? '—'}) · ` +
    `xhair ${xh.n} (med ${xh.median ?? '—'}°, ${xh.min ?? '—'}–${xh.max ?? '—'}) · ` +
    `${result.ok ? 'OK' : `ISSUES ${result.issues.length}`}`
  );
}

function main(argv = process.argv.slice(2), env = process.env) {
  let options;
  try {
    options = parseArgs(argv);
    if (options.help) {
      console.log(USAGE);
      return 0;
    }
    options.files = resolveDemoPaths({ argv: options.files, env, repoRoot: path.resolve(__dirname, '..') });
  } catch (e) {
    console.error(e.message);
    return 2;
  }
  if (!options.files.length) {
    console.log('No real demos supplied; skipping. Pass --local-demos, --demo/--demo-dir or set DEMOLAB_REAL_DEMO/DEMOLAB_REAL_DEMOS=local.');
    return 0;
  }
  const geomCache = new Map();
  const results = [];
  let failed = 0;
  const started = Date.now();
  if (!options.json) console.log(`Validating aim metrics on ${options.files.length} real demo(s) (geometry: ${options.geometryDir || 'none → radar fallback'}):`);
  for (const file of options.files) {
    try {
      const corePaths = cachePaths(options.cacheDir, file);
      let extracted = corePaths && readJson(corePaths.core, 'cacheVersion', 1);
      if (!extracted) {
        const demo = extractDemo(file);
        extracted = { core: demo.core, events: demo.events };
        if (corePaths) writeJson(corePaths.core, { cacheVersion: 1, ...extracted });
      }
      const { core } = extracted;
      const geometry =
        options.geometryDir && fs.existsSync(path.join(options.geometryDir, `${core.map}.mesh`))
          ? geomCache.get(core.map) || (geomCache.set(core.map, loadGeometry(options.geometryDir, core.map)), geomCache.get(core.map))
          : null;
      if (options.requireGeometry && !geometry) throw new Error(`No map geometry mesh for ${core.map}`);
      const aimPaths = cachePaths(options.cacheDir, file, geometry ? 'geo' : 'radar');
      let aim = (aimPaths && readJson(aimPaths.aim, 'cacheVersion', 1)?.aim) || null;
      if (!aim) {
        const facts = extractIntegrity(file, core, { geometry, lowEnd: false });
        aim = facts.aim;
        if (aimPaths) writeJson(aimPaths.aim, { cacheVersion: 1, aim });
      }
      const result = validateAimFacts({ file, core, aim });
      results.push(result);
      if (!result.ok) failed++;
      if (!options.json) console.log(`${result.ok ? 'PASS' : 'FAIL'} ${summarizeRow(result)}${result.issues.length ? `\n  ${result.issues.join('\n  ')}` : ''}`);
    } catch (e) {
      failed++;
      results.push({ file, error: e.message });
      if (!options.json) console.error(`FAIL ${path.basename(file)}: ${e.message}`);
    }
  }
  const elapsedMs = Date.now() - started;
  if (options.json) {
    console.log(JSON.stringify({ validation: 'aim-metrics', generatedAt: new Date().toISOString(), geometryDir: options.geometryDir || null, demos: results, failed, elapsedMs }, null, 2));
  } else {
    console.log(`${results.length - failed}/${results.length} real demo(s) passed in ${elapsedMs}ms`);
  }
  return failed ? 1 : 0;
}

if (require.main === module) process.exit(main());

module.exports = { main, parseArgs, summarizeRow };
