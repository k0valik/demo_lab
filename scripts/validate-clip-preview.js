#!/usr/bin/env node
// Opt-in real-demo validation for the local clip-preview look-ahead. Reads user-provided demos only;
// never commits/downloads demos or map assets and never launches CS2/HLAE/recording. Exercises the
// same parsed facts/track/recordingJob/anchor path as the app and verifies deterministic multi-frame
// plans + rendered SVG frames for representative presets.
//
// Usage:
//   node scripts/validate-clip-preview.js --local-demos
//   node scripts/validate-clip-preview.js demos/m1.dem
//   DEMOLAB_REAL_DEMOS=local node scripts/validate-clip-preview.js
const fs = require('fs');
const path = require('path');
const { extractDemo } = require('../src/lib/demo');
const { extractSnapshots, SNAPSHOT_VERSION } = require('../src/lib/highlightSnapshots');
const { extractKillMoves, MOVES_VERSION } = require('../src/lib/killMoves');
const { buildDemoCandidatePool, rankForStack } = require('../src/lib/highlightAnalysis');
const { buildRecordingJob } = require('../src/lib/recordingJob');
const { extractTrack, packTrack, unpackTrack } = require('../src/lib/track');
const { buildReplayPayload } = require('../src/lib/replayData');
const { getBuiltinPreset } = require('../src/lib/recordingPresets');
const ClipPreview = require('../src/lib/clipPreview');
const ClipPreviewRender = require('../src/lib/clipPreviewRender');
const { resolveDemoPaths } = require('../src/lib/realDemoValidation');

const USAGE =
  'Usage: node scripts/validate-clip-preview.js [--local-demos] [--cache-dir <dir>] [--json] [files...]\n' +
  'Env: DEMOLAB_REAL_DEMO=<file> | DEMOLAB_REAL_DEMOS=local|<files separated by ,/newline/path delimiter>';
const PRESETS = ['pov-only', 'death-orbit', 'death-pan', 'kill-zoom', 'static-angle', 'killer-chase'];

function cachePaths(cacheDir, file) {
  if (!cacheDir) return null;
  const st = fs.statSync(file);
  const base = path.join(cacheDir, `${path.basename(file)}.${st.size}.${Math.round(st.mtimeMs)}`);
  return {
    core: `${base}.core.json`,
    snapshots: `${base}.snapshots.json`,
    moves: `${base}.moves.json`,
    track: `${base}.track.bin`
  };
}
function readJson(file, versionKey, version) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return !versionKey || data[versionKey] === version ? data : null;
  } catch {
    return null;
  }
}
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
}
function loadTrack(file, core, trackPath) {
  if (trackPath) {
    try {
      const cached = unpackTrack(fs.readFileSync(trackPath));
      if (cached && cached.header?.players?.length === core.players.length) return cached;
    } catch {}
  }
  const track = extractTrack(file, core);
  if (trackPath) {
    fs.mkdirSync(path.dirname(trackPath), { recursive: true });
    try {
      fs.writeFileSync(trackPath, packTrack(track));
    } catch {}
  }
  return track;
}

function validateDemo(file, { presets = PRESETS, cacheDir = null } = {}) {
  const started = Date.now();
  const paths = cachePaths(cacheDir, file);
  let extracted = paths && readJson(paths.core, 'cacheVersion', 1);
  if (!extracted) {
    const demo = extractDemo(file);
    extracted = { core: demo.core, events: demo.events };
    if (paths) writeJson(paths.core, { cacheVersion: 1, ...extracted });
  }
  const { core, events } = extracted;
  let snapshots = paths && readJson(paths.snapshots, 'version', SNAPSHOT_VERSION);
  if (!snapshots) {
    snapshots = extractSnapshots(file, core);
    if (paths) writeJson(paths.snapshots, snapshots);
  }
  let moves = paths && readJson(paths.moves, 'version', MOVES_VERSION);
  if (!moves) {
    moves = extractKillMoves(file, core, events.shots);
    if (paths) writeJson(paths.moves, moves);
  }
  const pool = buildDemoCandidatePool({ demoId: file, demoFile: file, core, events, snapshots, moves });
  const ranked = rankForStack(pool, null);
  if (!ranked.length) throw new Error('No ranked candidates produced');
  const top = ranked[0];
  const track = loadTrack(file, core, paths?.track || null);
  const replay = buildReplayPayload({ core, events, track });
  const results = [];
  for (const presetId of presets) {
    const preset = getBuiltinPreset(presetId);
    if (!preset) throw new Error(`Unknown builtin preset: ${presetId}`);
    const { player, highlight, recordingMetadata } = buildRecordingJob({
      item: { demoPath: file, demoId: file, demoDate: null, preset: presetId },
      data: core,
      events,
      raw: top,
      preset: presetId,
      demoId: file,
      demoDate: null,
      customPresets: [],
      geometryDir: null
    });
    const plan = ClipPreview.buildPreviewPlan({
      replay,
      highlight,
      player,
      recordingMetadata,
      preset
    });
    const again = ClipPreview.buildPreviewPlan({
      replay,
      highlight,
      player,
      recordingMetadata,
      preset
    });
    if (JSON.stringify(plan) !== JSON.stringify(again)) throw new Error(`${presetId}: preview plan is not deterministic`);
    const frames = ClipPreviewRender.renderFrames(plan, { width: 480, height: 270 });
    if (frames.length !== plan.frames.length) throw new Error(`${presetId}: frame count mismatch`);
    if (frames.length < ClipPreview.MIN_FRAMES) throw new Error(`${presetId}: too few frames (${frames.length})`);
    if (plan.frames[0].tick !== plan.clip.startTick || plan.frames.at(-1).tick !== plan.clip.endTick) {
      throw new Error(`${presetId}: frames do not span the clip window`);
    }
    if (!frames.every(frame => frame.svg.startsWith('<svg ') && frame.svg.includes('</svg>'))) {
      throw new Error(`${presetId}: invalid SVG frame output`);
    }
    if (new Set(frames.map(frame => frame.svg)).size < 2) throw new Error(`${presetId}: preview frames are not animated`);
    results.push({
      preset: presetId,
      frames: frames.length,
      cameraMode: plan.cameraPlan.mode,
      cameraUsed: !!plan.cameraPlan.used,
      cameraFallback: !!plan.cameraPlan.fallback,
      warnings: plan.warnings.map(w => w.code),
      notices: plan.notices.map(n => n.code),
      kills: plan.summary.kills,
      shots: plan.summary.shots,
      nades: plan.summary.nades,
      svgBytes: frames.reduce((sum, frame) => sum + frame.svg.length, 0)
    });
  }
  return {
    file,
    map: core.map,
    candidates: {
      pool: pool.length,
      ranked: ranked.length,
      top: { id: top.id, player: top.player.name || top.player.steamid, score: top.score }
    },
    presets: results,
    elapsedMs: Date.now() - started
  };
}

function formatSummary(result) {
  const presets = result.presets
    .map(p => `${p.preset}:${p.frames}f/${p.cameraMode}${p.cameraFallback ? '(pov-fallback)' : ''}`)
    .join(' ');
  const elapsed = (result.elapsedMs / 1000).toFixed(1);
  return `${path.basename(result.file)}: ${result.map} · top ${result.candidates?.top?.id || '?'} · ${presets} · ${elapsed}s`;
}

function parseArgs(argv) {
  const out = { files: [], json: false, cacheDir: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') out.help = true;
    else if (arg === '--json') out.json = true;
    else if (arg === '--cache-dir') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error('Missing value for --cache-dir');
      out.cacheDir = value;
    } else out.files.push(arg);
  }
  return out;
}

function main(argv = process.argv.slice(2), env = process.env) {
  let options;
  try {
    options = parseArgs(argv);
    if (options.help) {
      console.log(USAGE);
      return 0;
    }
    options.files = resolveDemoPaths({ argv: options.files, env });
  } catch (error) {
    console.error(error.message);
    return 2;
  }
  if (!options.files.length) {
    if (options.json)
      console.log(JSON.stringify({ demos: [], failed: 0, skipped: true }, null, 2));
    else
      console.log(
        'No real demos supplied; skipping. Pass --local-demos, --demo/--demo-dir or set DEMOLAB_REAL_DEMO/DEMOLAB_REAL_DEMOS=local.'
      );
    return 0;
  }
  if (!options.json)
    console.log(`Validating clip preview on ${options.files.length} real demo(s): ${options.files.map(file => path.basename(file)).join(', ')}`);
  const results = [];
  let failed = 0;
  for (const file of options.files) {
    try {
      const result = validateDemo(file, { cacheDir: options.cacheDir });
      results.push(result);
      if (!options.json) console.log(formatSummary(result));
    } catch (error) {
      failed++;
      if (options.json) results.push({ file, error: error.message });
      else console.error(`FAIL ${path.basename(file)}: ${error.message}`);
    }
  }
  if (options.json) console.log(JSON.stringify({ demos: results, failed }, null, 2));
  else console.log(`${options.files.length - failed}/${options.files.length} demo(s) passed`);
  return failed ? 1 : 0;
}

if (require.main === module) process.exit(main());

module.exports = { main, parseArgs, validateDemo, PRESETS, cachePaths };
