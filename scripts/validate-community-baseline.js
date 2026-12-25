#!/usr/bin/env node
// Opt-in real-demo validation for the local community baseline and review flags.
// Reads user-provided demos only; never commits/downloads demos or assets. Geometry is optional:
// pass --geometry-dir with awpy .mesh files to validate geometry-backed visibility; without it the
// radar fallback is reported and excluded from the baseline.
//
// Usage:
//   node scripts/validate-community-baseline.js --local-demos --geometry-dir /path/to/geometry --cache-dir eval/community-baseline/cache --json
const fs = require('fs');
const path = require('path');
const { extractDemo } = require('../src/lib/demo');
const { extractIntegrity } = require('../src/lib/integrity');
const { loadGeometry } = require('../src/lib/geometry');
const { resolveDemoPaths } = require('../src/lib/realDemoValidation');
const { AIM_VERSION } = require('../src/lib/aim');
const {
  BASELINE_VERSION,
  buildBaseline,
  baselineSummary,
  deriveReviewEvents,
  mergeReviewFlags,
  playerAimSamples
} = require('../src/lib/communityBaseline');
const { extractSnapshots, SNAPSHOT_VERSION } = require('../src/lib/highlightSnapshots');
const { extractKillMoves, MOVES_VERSION } = require('../src/lib/killMoves');
const { buildDemoCandidatePool, rankForStack, toHighlightView } = require('../src/lib/highlightAnalysis');

const USAGE =
  'Usage: node scripts/validate-community-baseline.js [--demo <file>]... [--demo-dir <dir>] [--local-demos] [--geometry-dir <dir>] [--cache-dir <dir>] [--json] [--out <file>] [files...]\n' +
  'Env: DEMOLAB_REAL_DEMO=<file> | DEMOLAB_REAL_DEMOS=local|<list> ; DEMOLAB_GEOMETRY_DIR=<dir>';

function parseArgs(argv) {
  const out = {
    files: [],
    geometryDir: process.env.DEMOLAB_GEOMETRY_DIR || null,
    cacheDir: null,
    json: false,
    out: null,
    help: false
  };
  const pass = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--json') out.json = true;
    else if (a === '--local-demos' || a === '--local') pass.push(a);
    else if (a === '--demo' || a === '--demo-dir' || a === '--geometry-dir' || a === '--cache-dir' || a === '--out') {
      const v = argv[++i];
      if (!v || v.startsWith('--')) throw new Error(`Missing value for ${a}`);
      if (a === '--geometry-dir') out.geometryDir = v;
      else if (a === '--cache-dir') out.cacheDir = v;
      else if (a === '--out') out.out = v;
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
  return {
    core: `${base}.core.json`,
    aim: `${base}.aim.${mode}.json`,
    snapshots: `${base}.snapshots.json`,
    moves: `${base}.moves.json`
  };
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
  const started = Date.now();
  const geomCache = new Map();
  const demos = [];
  const perDemo = [];
  for (const file of options.files) {
    const corePaths = cachePaths(options.cacheDir, file);
    let extracted = corePaths && readJson(corePaths.core, 'cacheVersion', 1);
    if (!extracted) {
      const demo = extractDemo(file);
      extracted = { core: demo.core, events: demo.events };
      if (corePaths) writeJson(corePaths.core, { cacheVersion: 1, ...extracted });
    }
    const { core, events } = extracted;
    const geometry =
      options.geometryDir && fs.existsSync(path.join(options.geometryDir, `${core.map}.mesh`))
        ? geomCache.get(core.map) || (geomCache.set(core.map, loadGeometry(options.geometryDir, core.map)), geomCache.get(core.map))
        : null;
    const aimPaths = cachePaths(options.cacheDir, file, geometry ? 'geo' : 'radar');
    let aim = (aimPaths && readJson(aimPaths.aim, 'cacheVersion', 1)?.aim) || null;
    if (!aim || aim.version !== AIM_VERSION) {
      const facts = extractIntegrity(file, core, { geometry, lowEnd: false });
      aim = facts.aim;
      if (aimPaths) writeJson(aimPaths.aim, { cacheVersion: 1, aim });
    }
    const id = path.basename(file);
    demos.push({ id, file, core, events, aim, geometry: !!geometry });
  }
  const baseline = buildBaseline({ demos: demos.map(d => ({ id: d.id, core: d.core, aim: d.aim })) });
  const summary = baselineSummary(baseline);
  let totalFlags = 0;
  let mergedFlags = 0;
  for (const d of demos) {
    const flags = deriveReviewEvents({ baseline, demoId: d.id, core: d.core, aim: d.aim });
    totalFlags += flags.length;
    // Candidate merge + presentation/recording-shape check on the real demo.
    let merged = 0;
    let candidateCount = 0;
    let topFlag = null;
    try {
      const paths = cachePaths(options.cacheDir, d.file);
      let snapshots = paths && readJson(paths.snapshots, 'version', SNAPSHOT_VERSION);
      if (!snapshots) {
        snapshots = extractSnapshots(d.file, d.core);
        if (paths) writeJson(paths.snapshots, snapshots);
      }
      let moves = paths && readJson(paths.moves, 'version', MOVES_VERSION);
      if (!moves) {
        moves = extractKillMoves(d.file, d.core, d.events.shots);
        if (paths) writeJson(paths.moves, moves);
      }
      const pool = buildDemoCandidatePool({
        demoId: d.id,
        demoFile: d.file,
        core: d.core,
        events: d.events,
        snapshots,
        moves
      });
      const mergedPool = mergeReviewFlags(pool, flags, { core: d.core, demoId: d.id, demoFile: d.file, tickrate: d.core.tickrate || 64 });
      const ranked = rankForStack(mergedPool, null);
      const flaggedViews = ranked.filter(c => c.reviewFlags?.length).map(c => toHighlightView(c, { tickrate: d.core.tickrate || 64 }));
      merged = flaggedViews.length;
      mergedFlags += merged;
      candidateCount = ranked.length;
      if (flaggedViews[0]) {
        const v = flaggedViews[0];
        topFlag = {
          id: v.id,
          player: v.kills?.[0]?.attackerName || null,
          round: v.round,
          flagged: v.flagged,
          tags: v.tags.map(t => t.label),
          segments: v.segments,
          reviewSummary: v.reviewFlag?.summary || null,
          signals: (v.reviewFlag?.signals || []).map(s => s.key)
        };
      }
    } catch (e) {
      topFlag = { error: e.message };
    }
    const players = (d.core.players || []).map(p => {
      const sample = playerAimSamples(d.aim, d.core, p.steamid);
      return {
        steamid: p.steamid,
        name: p.name,
        reactionN: sample.reaction.length,
        ttdN: sample.ttd.length,
        crosshairN: sample.crosshair.length,
        kinN: sample.kinRows.length
      };
    });
    perDemo.push({
      file: d.file,
      map: d.core.map,
      visibility: d.aim.los === true ? 'geometry' : 'radar',
      aimVersion: d.aim.version,
      players: players.length,
      flags: flags.length,
      mergedCandidates: merged,
      candidatePool: candidateCount,
      topFlag,
      flagDetails: flags.map(f => ({
        id: f.id,
        player: f.playerName,
        round: f.round,
        appearanceTick: f.appearanceTick,
        shotTick: f.shotTick,
        reactionMs: f.reactionMs,
        shotHeadErrDeg: f.shotHeadErrDeg,
        signals: f.signals.map(s => ({ key: s.key, value: s.value, unit: s.unit, percentile: s.percentile, refN: s.refN })),
        summary: f.summary,
        confidence: f.confidence,
        clipLimits: f.clipLimits
      }))
    });
  }
  const report = {
    validation: 'community-baseline',
    generatedAt: new Date().toISOString(),
    baselineVersion: BASELINE_VERSION,
    aimVersion: AIM_VERSION,
    geometryDir: options.geometryDir || null,
    elapsedMs: Date.now() - started,
    baseline: summary,
    demos: perDemo,
    totals: { demos: demos.length, flags: totalFlags, mergedFlags }
  };
  if (options.out) writeJson(options.out, report);
  if (options.json) console.log(JSON.stringify(report, null, 2));
  else {
    console.log(
      `Baseline v${BASELINE_VERSION} (AIM v${AIM_VERSION}): ${baseline.demos.geometry}/${baseline.demos.total} geometry demos, ` +
        `${baseline.playerMatches} player-matches, reaction n=${baseline.sampleCounts.reaction}, TTD n=${baseline.sampleCounts.timeToDamage}, ` +
        `crosshair n=${baseline.sampleCounts.crosshair}, flags=${totalFlags}, merged=${mergedFlags} in ${report.elapsedMs}ms`
    );
    for (const d of perDemo) {
      console.log(
        `  ${path.basename(d.file)}: ${d.map} · ${d.visibility} · players ${d.players} · flags ${d.flags} · merged ${d.mergedCandidates}/${d.candidatePool}`
      );
      for (const f of d.flagDetails) console.log(`    - ${f.player} R${f.round} t${f.appearanceTick}: ${f.summary} [${f.signals.map(s => s.key).join(', ')}]`);
    }
  }
  return 0;
}

if (require.main === module) process.exit(main());
module.exports = { main, parseArgs };
