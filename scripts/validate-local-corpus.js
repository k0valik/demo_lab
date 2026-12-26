#!/usr/bin/env node
// Opt-in local-corpus validation/regression harness for the full 12-demo CS2 corpus (or any supplied
// demos). Reads gitignored `.dem` files only; never downloads demos/assets and never commits raw
// demo facts. Produces a sanitized summary report (counts/timings/status; no player names, SteamIDs,
// demo filenames or raw rows) and optional shared cache under a caller-supplied `--cache-dir`.
//
// Phases:
//  - header/radar resolution + position bounds + parseHealth
//  - stats/rating/KAST, rounds/economy/callouts, player meta
//  - snapshots, kill moves, candidates/ranking
//  - recording job/request + camera anchors (same validateRealDemo pipeline)
//  - editor handoff manifest/renderers from top candidates
//  - optional `--aim` (+ `--geometry-dir`): AIM invariants, using cached aim facts when present
//  - optional `--baseline`: local community baseline + review flags (implies --aim)
//  - optional `--track`: track/traversal payload sanity; `--preview`: deterministic SVG preview plan
//
// Usage:
//   node scripts/validate-local-corpus.js --local-demos --cache-dir eval/local-corpus/cache --json
//   node scripts/validate-local-corpus.js --demo-dir /path/demos --geometry-dir /tmp/demolab-geometry --aim --baseline --json --out report.json
const fs = require('fs');
const path = require('path');
const parserAdapter = require('../src/lib/parserAdapter');
const { extractDemo } = require('../src/lib/demo');
const { extractSnapshots, SNAPSHOT_VERSION } = require('../src/lib/highlightSnapshots');
const { extractKillMoves, MOVES_VERSION } = require('../src/lib/killMoves');
const { extractRounds, ROUNDS_VERSION } = require('../src/lib/rounds');
const { extractMeta, META_VERSION } = require('../src/lib/playerMeta');
const { buildDemoCandidatePool, rankForStack, toHighlightView } = require('../src/lib/highlightAnalysis');
const { buildMatchStats } = require('../src/lib/stats');
const {
  buildEditorHandoff,
  renderEditSheetMarkdown,
  renderEditSheetHtml,
  renderClipsCsv,
  renderHandoffJson
} = require('../src/lib/editorHandoff');
const { validateRealDemo } = require('../src/lib/realDemoValidation');
const { validateAimFacts } = require('../src/lib/aimValidation');
const { extractIntegrity } = require('../src/lib/integrity');
const { loadGeometry } = require('../src/lib/geometry');
const { AIM_VERSION } = require('../src/lib/aim');
const { buildBaseline, baselineSummary, deriveReviewEvents, BASELINE_VERSION } = require('../src/lib/communityBaseline');
const { extractTrack, packTrack, unpackTrack } = require('../src/lib/track');
const { buildReplayPayload } = require('../src/lib/replayData');
const { buildRecordingJob } = require('../src/lib/recordingJob');
const { getBuiltinPreset } = require('../src/lib/recordingPresets');
const ClipPreview = require('../src/lib/clipPreview');
const ClipPreviewRender = require('../src/lib/clipPreviewRender');
const RadarMaps = require('../src/lib/radarMaps');
const { resolveDemoPaths } = require('../src/lib/realDemoValidation');

const ROOT = path.join(__dirname, '..');
const USAGE =
  'Usage: node scripts/validate-local-corpus.js [--local-demos] [--demo-dir <dir>] [--demo <file>]...\n' +
  '       [--geometry-dir <dir>] [--require-geometry] [--cache-dir <dir>] [--aim] [--baseline]\n' +
  '       [--track] [--preview] [--json] [--out <file>]\n' +
  'Read-only on demos/assets; optional --out writes a sanitized aggregate report.';

function parseArgs(argv) {
  const out = {
    json: false,
    out: null,
    cacheDir: null,
    geometryDir: process.env.DEMOLAB_GEOMETRY_DIR || null,
    requireGeometry: false,
    aim: false,
    baseline: false,
    track: false,
    preview: false,
    help: false,
    demoArgs: []
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--json') out.json = true;
    else if (a === '--aim') out.aim = true;
    else if (a === '--baseline') out.baseline = true;
    else if (a === '--track') out.track = true;
    else if (a === '--preview') out.preview = true;
    else if (a === '--require-geometry') out.requireGeometry = true;
    else if (a === '--out' || a === '--cache-dir' || a === '--geometry-dir') {
      const v = argv[++i];
      if (!v || v.startsWith('--')) throw new Error(`Missing value for ${a}`);
      if (a === '--out') out.out = v;
      else if (a === '--cache-dir') out.cacheDir = v;
      else out.geometryDir = v;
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
  if (out.baseline) out.aim = true;
  if (out.preview) out.track = true;
  return out;
}

function cachePaths(cacheDir, file) {
  if (!cacheDir) return null;
  const st = fs.statSync(file);
  const base = path.join(cacheDir, `${path.basename(file)}.${st.size}.${Math.round(st.mtimeMs)}`);
  return {
    core: `${base}.core.json`,
    snapshots: `${base}.snapshots.json`,
    moves: `${base}.moves.json`,
    rounds: `${base}.rounds.json`,
    meta: `${base}.meta.json`,
    aimGeo: `${base}.aim.geo.json`,
    aimRadar: `${base}.aim.radar.json`,
    track: `${base}.track.bin`
  };
}

function readJsonCached(file, versionKey, version) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return !versionKey || data[versionKey] === version ? data : null;
  } catch {
    return null;
  }
}

function writeJsonCached(file, value) {
  if (!file) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
}

function sanitizeMessage(message, file) {
  let text = String(message || '');
  if (!file) return text;
  for (const needle of [file, path.basename(file), path.dirname(file)]) {
    if (needle) text = text.split(needle).join('<demo>');
  }
  return text;
}

function radarMetaFor(mapName, maps) {
  const info = RadarMaps.resolveInfo(maps, mapName);
  if (!info) return { resolved: false, key: null, fallback: false, lowerBelow: null, rooms: 0 };
  const key = RadarMaps.keyFor(maps, info, mapName);
  return {
    resolved: true,
    key,
    fallback: key !== RadarMaps.normalizeMapName(mapName),
    lowerBelow: info.lowerBelow ?? null,
    rooms: info.rooms ? Object.keys(info.rooms).length : 0
  };
}

function positionCheck(core, events, info) {
  const positions = [];
  const push = pos => {
    if (Array.isArray(pos) && Number.isFinite(pos[0]) && Number.isFinite(pos[1])) positions.push(pos);
  };
  for (const k of core.kills || []) {
    push(k.attackerPos);
    push(k.victimPos);
  }
  for (const d of events.damage || []) {
    push(d.attackerPos);
    push(d.victimPos);
  }
  for (const s of events.shots || []) if (Array.isArray(s)) push([s[3], s[4], s[5]]);
  for (const t of events.throws || []) if (Array.isArray(t)) push([t[3], t[4], t[5]]);
  for (const g of events.grenades || []) push(g.pos);
  for (const b of events.bomb || []) push(b.pos);
  if (!info) return { samples: positions.length, outOfBoundsX: 0, outOfBoundsY: 0, lowerSamples: 0 };
  const x1 = info.x + RadarMaps.RADAR_SIZE * info.scale;
  const y0 = info.y - RadarMaps.RADAR_SIZE * info.scale;
  let outX = 0;
  let outY = 0;
  let lower = 0;
  for (const [x, y, z] of positions) {
    if (x < info.x || x > x1) outX++;
    if (y < y0 || y > info.y) outY++;
    if (RadarMaps.onLower(info, z)) lower++;
  }
  return { samples: positions.length, outOfBoundsX: outX, outOfBoundsY: outY, lowerSamples: lower };
}

function statsSummary(core, events) {
  const stats = buildMatchStats(core, events, core.players[0]?.steamid || null);
  const players = stats.teams.flatMap(team => team.players || []);
  const ratings = players.map(p => p.rating).filter(Number.isFinite);
  const kasts = players.map(p => p.kast).filter(Number.isFinite);
  const adrs = players.map(p => p.adr).filter(Number.isFinite);
  const invalid = players.filter(
    p => !Number.isFinite(p.rating) || !Number.isFinite(p.kast) || !Number.isFinite(p.adr) || p.kast < 0 || p.kast > 100 || p.adr < 0
  ).length;
  return {
    teams: stats.teams.length,
    players: players.length,
    rounds: stats.rounds,
    invalidRows: invalid,
    ratingRange: ratings.length ? [Math.min(...ratings), Math.max(...ratings)].map(v => Math.round(v * 1000) / 1000) : null,
    kastRange: kasts.length ? [Math.min(...kasts), Math.max(...kasts)].map(v => Math.round(v * 100) / 100) : null,
    adrRange: adrs.length ? [Math.min(...adrs), Math.max(...adrs)].map(v => Math.round(v * 100) / 100) : null
  };
}

function roundsSummary(rounds) {
  const roundList = rounds.rounds || [];
  const ecoEntries = roundList.reduce((sum, r) => sum + Object.keys(r.eco || {}).length, 0);
  const posPlayers = roundList.reduce((sum, r) => sum + Object.keys(r.pos || {}).length, 0);
  return {
    rounds: roundList.length,
    places: rounds.places?.length || 0,
    killPlaces: rounds.killPlaces?.length || 0,
    killState: rounds.killState?.length || 0,
    ecoEntries,
    posPlayers
  };
}

function metaSummary(meta) {
  const players = Object.values(meta.players || {});
  return {
    players: players.length,
    withRank: players.filter(p => p.rank > 0).length,
    withCrosshair: players.filter(p => !!p.crosshair).length
  };
}

function handoffCheck({ ranked, core, label }) {
  const picks = (ranked || []).slice(0, 3);
  const clips = picks.map((candidate, index) => {
    const view = toHighlightView(candidate, { tickrate: core.tickrate || 64 });
    const segments = Array.isArray(view.segments) && view.segments.length ? view.segments : [];
    const first = segments[0];
    const durationSec = first ? Math.max(0, (first.end - first.start) / (core.tickrate || 64)) : null;
    return {
      id: `${label}-clip-${index + 1}`,
      candidateId: String(candidate.id || ''),
      title: candidate.summary || 'Moment',
      file: `clips/${label}-${index + 1}.mp4`,
      durationSec,
      demoId: label,
      demoFile: `${label}.dem`,
      map: core.map,
      matchDate: null,
      playerName: view.player?.name || 'player',
      playerSteamid: view.player?.steamid || '0',
      team: view.team || null,
      round: view.round ?? null,
      tick: view.tick ?? null,
      score: view.score ?? null,
      confidence: view.confidence || null,
      primary: view.primary || null,
      lane: view.lane || null,
      tags: Array.isArray(view.tags) ? view.tags.map(t => (typeof t === 'string' ? t : t?.label || t?.key || '')).filter(Boolean) : [],
      presetId: 'pov-only',
      presetVersion: 4,
      kills: Array.isArray(view.kills)
        ? view.kills.map(k => ({ tick: k.tick, victim: k.victim || null, weapon: k.weapon || null, headshot: !!k.headshot }))
        : [],
      segments
    };
  });
  const model = buildEditorHandoff(clips, { title: 'Corpus validation' });
  const markdown = renderEditSheetMarkdown(model);
  const html = renderEditSheetHtml(model);
  const csv = renderClipsCsv(model);
  const json = renderHandoffJson(model);
  const csvRows = csv.trim().split(/\r?\n/).length - 1;
  return {
    clips: model.clips.length,
    acts: model.editPlan.acts.length,
    duplicateFlags: model.editPlan.duplicates.length,
    overlapFlags: model.editPlan.overlaps.length,
    unknownCount: model.summary.unknownMetadataCount,
    csvRows,
    markdownBytes: markdown.length,
    htmlBytes: html.length,
    jsonBytes: json.length,
    valid:
      model.schema === 'demolab.editor-handoff' &&
      model.clips.length === clips.length &&
      markdown.includes('Corpus validation') &&
      html.includes('<html') &&
      csvRows === clips.length &&
      json.includes('demolab.editor-handoff')
  };
}

function validateLocalCorpus({ files = [], ...rawOptions } = {}) {
  const options = {
    geometryDir: null,
    requireGeometry: false,
    cacheDir: null,
    aim: false,
    baseline: false,
    track: false,
    preview: false,
    maps: JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'radar', 'maps.json'), 'utf8')),
    ...rawOptions
  };
  const started = Date.now();
  const results = [];
  const errors = [];
  const warnings = [];
  const geometryCache = new Map();
  const baselineDemos = [];
  const maps = options.maps;

  files.forEach((file, index) => {
    const label = `demo-${String(index + 1).padStart(2, '0')}`;
    const demoStart = Date.now();
    const timings = {};
    const timed = (name, fn) => {
      const t = Date.now();
      try {
        return fn();
      } finally {
        timings[name] = Date.now() - t;
      }
    };
    try {
      const paths = cachePaths(options.cacheDir, file);
      let header;
      let core;
      let events;
      let health;
      let snapshots;
      let moves;
      let rounds;
      let meta;
      let pool;
      let ranked;
      let aimResult = null;
      let aimFacts = null;
      try {
        header = timed('header', () => parserAdapter.parseHeader(file));
        const radar = radarMetaFor(header.map, maps);
        let extracted = paths && readJsonCached(paths.core, 'cacheVersion', 1);
        if (!extracted || !extracted.health) {
          const demo = timed('extract', () => extractDemo(file));
          extracted = { core: demo.core, events: demo.events, health: demo.health };
          if (paths) writeJsonCached(paths.core, { cacheVersion: 1, core: demo.core, events: demo.events, health: demo.health });
        }
        core = extracted.core;
        events = extracted.events;
        health = extracted.health;
        if (health.level !== 'ok') {
          warnings.push({ demo: label, code: 'parse_health_warn', issues: (health.issues || []).map(i => i.code) });
        }
        const radarInfo = RadarMaps.resolveInfo(maps, core.map);
        const positionStats = radarInfo ? positionCheck(core, events, radarInfo) : null;
        if (positionStats && (positionStats.outOfBoundsX || positionStats.outOfBoundsY)) {
          warnings.push({
            demo: label,
            code: 'radar_positions_outside_overview',
            outOfBoundsX: positionStats.outOfBoundsX,
            outOfBoundsY: positionStats.outOfBoundsY
          });
        }
        const stats = timed('stats', () => statsSummary(core, events));
        if (stats.invalidRows) errors.push({ demo: label, code: 'stats_invalid_rows', rows: stats.invalidRows });
        const headerComp = { map: core.map, radarResolved: radar.resolved, radarFallback: radar.fallback };
        snapshots = paths && readJsonCached(paths.snapshots, 'version', SNAPSHOT_VERSION);
        if (!snapshots) {
          snapshots = timed('snapshots', () => extractSnapshots(file, core));
          if (paths) writeJsonCached(paths.snapshots, snapshots);
        }
        moves = paths && readJsonCached(paths.moves, 'version', MOVES_VERSION);
        if (!moves) {
          moves = timed('moves', () => extractKillMoves(file, core, events.shots));
          if (paths) writeJsonCached(paths.moves, moves);
        }
        pool = timed('candidates', () =>
          buildDemoCandidatePool({ demoId: label, demoFile: label, core, events, snapshots, moves })
        );
        ranked = timed('ranking', () => rankForStack(pool, null));
        if (!ranked.length) errors.push({ demo: label, code: 'no_ranked_candidates' });
        const top = ranked[0];
        rounds = paths && readJsonCached(paths.rounds, 'version', ROUNDS_VERSION);
        if (!rounds) {
          rounds = timed('rounds', () => extractRounds(file, core));
          if (paths) writeJsonCached(paths.rounds, rounds);
        }
        if ((rounds.rounds || []).length !== core.rounds.length) {
          errors.push({ demo: label, code: 'rounds_count_mismatch', expected: core.rounds.length, actual: rounds.rounds?.length });
        }
        meta = paths && readJsonCached(paths.meta, 'version', META_VERSION);
        if (!meta) {
          meta = timed('meta', () => extractMeta(file, core));
          if (paths) writeJsonCached(paths.meta, meta);
        }
        // Recording handoff pipeline via the existing validateRealDemo assertions, using cached facts.
        const rec = timed('recordingPipeline', () =>
          validateRealDemo(file, {
            demoId: label,
            deps: {
              parser: { ...parserAdapter, parseHeader: () => header, info: () => parserAdapter.info() },
              extractDemo: () => ({ core, events, health }),
              extractSnapshots: () => snapshots,
              extractKillMoves: () => moves,
              buildDemoCandidatePool: () => pool,
              rankForStack: () => ranked
            }
          })
        );
        const recording = {
          health: rec.health,
          core: rec.core,
          events: rec.events,
          snapshots: rec.snapshots,
          killMoves: rec.killMoves,
          candidates: {
            pool: rec.candidates.pool,
            ranked: rec.candidates.ranked,
            topScore: rec.candidates.top.score,
            topRound: rec.candidates.top.round
          },
          pov: rec.pov,
          camera: {
            mode: rec.camera.mode,
            anchorTick: rec.camera.anchorTick,
            killIndex: rec.camera.killIndex,
            roles: rec.camera.roles,
            sampleCounts: rec.camera.sampleCounts,
            gameTimeOffset: rec.camera.gameTimeOffset
          },
          timings: rec.timings,
          totalMs: rec.totalMs
        };
        const handoff = timed('handoff', () => handoffCheck({ ranked, core, label }));
        if (!handoff.valid) errors.push({ demo: label, code: 'handoff_invalid' });
        if (options.aim) {
          const geometry =
            options.geometryDir && fs.existsSync(path.join(options.geometryDir, `${core.map}.mesh`))
              ? geometryCache.get(core.map) ||
                (geometryCache.set(core.map, loadGeometry(options.geometryDir, core.map)), geometryCache.get(core.map))
              : null;
          if (options.requireGeometry && !geometry) throw new Error(`No map geometry mesh for ${core.map}`);
          const aimPaths = paths && (geometry ? paths.aimGeo : paths.aimRadar);
          let cachedAim = aimPaths && readJsonCached(aimPaths, 'cacheVersion', 1)?.aim;
          if (!cachedAim || cachedAim.version !== AIM_VERSION) {
            const facts = timed('aimExtract', () => extractIntegrity(file, core, { geometry, lowEnd: false }));
            cachedAim = facts.aim;
            if (aimPaths) writeJsonCached(aimPaths, { cacheVersion: 1, aim: cachedAim });
          }
          aimFacts = cachedAim;
          aimResult = timed('aimValidate', () => validateAimFacts({ file: label, core, aim: aimFacts }));
          if (!aimResult.ok) errors.push({ demo: label, code: 'aim_invalid', issues: aimResult.issues.length });
          if (options.baseline) baselineDemos.push({ id: label, file, core, aim: aimFacts });
        }
        let trackSummary = null;
        if (options.track) {
          let track = null;
          if (paths?.track) {
            try {
              const cached = unpackTrack(fs.readFileSync(paths.track, 'utf8'));
              if (cached && cached.header?.players?.length === core.players.length) track = cached;
            } catch {}
          }
          if (!track) {
            track = timed('track', () => extractTrack(file, core));
            if (paths?.track) {
              fs.mkdirSync(path.dirname(paths.track), { recursive: true });
              fs.writeFileSync(paths.track, packTrack(track));
            }
          }
          const expectedBytes = track.header.samples * track.header.players.length * track.header.rec;
          const replay = buildReplayPayload({ core, events, track });
          trackSummary = {
            version: track.header.version,
            samples: track.header.samples,
            players: track.header.players.length,
            weapons: track.header.weapons?.length || 0,
            shotSamples: track.header.extra?.shots?.length || 0,
            nadePaths: replay.nades?.length || 0,
            bombEvents: replay.bomb?.length || 0,
            bytesValid: replay.track.data.byteLength === expectedBytes
          };
          if (!trackSummary.bytesValid) errors.push({ demo: label, code: 'track_bytes_mismatch' });
          if (options.preview && ranked.length) {
            const preset = getBuiltinPreset('pov-only');
            const job = timed('previewJob', () =>
              buildRecordingJob({
                item: { demoPath: file, demoId: label, demoDate: null, preset: 'pov-only' },
                data: core,
                events,
                raw: ranked[0],
                preset: 'pov-only',
                demoId: label,
                demoDate: null,
                customPresets: [],
                geometryDir: options.geometryDir
              })
            );
            const plan = timed('previewPlan', () =>
              ClipPreview.buildPreviewPlan({
                replay,
                highlight: job.highlight,
                player: job.player,
                recordingMetadata: job.recordingMetadata,
                preset
              })
            );
            const again = ClipPreview.buildPreviewPlan({
              replay,
              highlight: job.highlight,
              player: job.player,
              recordingMetadata: job.recordingMetadata,
              preset
            });
            const frames = ClipPreviewRender.renderFrames(plan, { width: 480, height: 270 });
            const deterministic = JSON.stringify(plan) === JSON.stringify(again);
            trackSummary.preview = {
              deterministic,
              frames: frames.length,
              svgBytes: frames.reduce((sum, f) => sum + f.svg.length, 0),
              notices: plan.notices.map(n => n.code)
            };
            if (!deterministic || frames.length !== plan.frames.length || frames.length < ClipPreview.MIN_FRAMES) {
              errors.push({ demo: label, code: 'preview_invalid' });
            }
          }
        }
        results.push({
          label,
          map: core.map,
          radar,
          header: headerComp,
          health: { level: health.level, issues: (health.issues || []).length },
          core: { players: core.players.length, rounds: core.rounds.length, kills: core.kills.length },
          events: {
            damage: events.damage.length,
            shots: events.shots.length,
            throws: events.throws.length,
            blinds: events.blinds.length,
            grenades: events.grenades.length,
            bomb: events.bomb.length,
            bulletDamage: events.bulletDamage.length,
            fireBullets: events.fireBullets.length
          },
          snapshots: { ticks: snapshots.ticks.length, rows: snapshots.rows.length },
          killMoves: { sweep: moves.sweep.length, aim: moves.aim.filter(Boolean).length },
          candidates: {
            pool: pool.length,
            ranked: ranked.length,
            topScore: top?.score ?? null,
            topRound: top?.round?.num ?? top?.round ?? null
          },
          recording,
          stats,
          rounds: roundsSummary(rounds),
          meta: metaSummary(meta),
          handoff,
          positions: positionStats,
          ...(aimResult
            ? {
                aim: {
                  visibility: aimResult.visibility,
                  ok: aimResult.ok,
                  issues: aimResult.issues.length,
                  shots: aimResult.pooled.shots,
                  hits: aimResult.pooled.hits,
                  reactionMedian: aimResult.pooled.reaction.median,
                  reactionN: aimResult.pooled.reaction.n,
                  ttdMedian: aimResult.pooled.timeToDamage.median,
                  ttdN: aimResult.pooled.timeToDamage.n,
                  crosshairMedian: aimResult.pooled.crosshair.median,
                  crosshairN: aimResult.pooled.crosshair.n
                }
              }
            : {}),
          ...(trackSummary ? { track: trackSummary } : {}),
          timings,
          totalMs: Date.now() - demoStart
        });
      } catch (error) {
        errors.push({ demo: label, code: 'demo_failed', message: sanitizeMessage(error?.message || error, file) });
        results.push({ label, error: sanitizeMessage(error?.message || error, file), totalMs: Date.now() - demoStart });
      }
    } catch (error) {
      errors.push({ demo: label, code: 'demo_failed', message: sanitizeMessage(error?.message || error, file) });
      results.push({ label, error: sanitizeMessage(error?.message || error, file), totalMs: Date.now() - demoStart });
    }
  });

  let baseline = null;
  if (options.baseline && baselineDemos.length) {
    const baselineStart = Date.now();
    const built = buildBaseline({ demos: baselineDemos.map(d => ({ id: d.id, core: d.core, aim: d.aim })) });
    const summary = baselineSummary(built);
    let flagCount = 0;
    for (const d of baselineDemos) {
      flagCount += deriveReviewEvents({ baseline: built, demoId: d.id, core: d.core, aim: d.aim }).length;
    }
    baseline = {
      version: BASELINE_VERSION,
      aimVersion: AIM_VERSION,
      demos: summary.demos,
      playerMatches: summary.playerMatches,
      sampleCounts: summary.sampleCounts,
      geometryOnly: summary.geometryOnly,
      localOnly: summary.localOnly,
      reviewFlags: flagCount,
      elapsedMs: Date.now() - baselineStart
    };
  }

  const report = {
    validation: 'local-corpus',
    generatedAt: new Date().toISOString(),
    aimVersion: options.aim ? AIM_VERSION : null,
    baselineVersion: options.baseline ? BASELINE_VERSION : null,
    cacheDir: options.cacheDir ? '<cache>' : null,
    geometryDir: options.geometryDir ? '<geometry>' : null,
    options: {
      aim: !!options.aim,
      baseline: !!options.baseline,
      track: !!options.track,
      preview: !!options.preview
    },
    demos: results,
    maps: [...new Set(results.map(r => r.map).filter(Boolean))].sort(),
    baseline,
    totals: {
      demos: results.length,
      failed: results.filter(r => r.error).length,
      healthWarnings: results.filter(r => r.health && r.health.level !== 'ok').length,
      candidates: results.reduce((sum, r) => sum + (r.candidates?.pool || 0), 0),
      ranked: results.reduce((sum, r) => sum + (r.candidates?.ranked || 0), 0),
      aimOk: results.filter(r => r.aim?.ok).length,
      trackOk: results.filter(r => r.track?.bytesValid).length,
      previewOk: results.filter(r => r.track?.preview?.deterministic).length
    },
    errors,
    warnings,
    elapsedMs: Date.now() - started,
    ok: errors.length === 0
  };
  return report;
}

function formatSummary(report) {
  const lines = [
    `Local corpus validation: ${report.totals.demos} demo(s), ${report.totals.failed} failed, ` +
      `${report.errors.length} error(s), ${report.warnings.length} warning(s), ${report.elapsedMs}ms`
  ];
  for (const demo of report.demos) {
    if (demo.error) {
      lines.push(`  ${demo.label}: ERROR ${demo.error}`);
      continue;
    }
    const parts = [
      demo.map,
      `health${demo.health.level === 'ok' ? ' ok' : ` ${demo.health.level}(${demo.health.issues})`}`,
      `${demo.core.rounds}R/${demo.core.kills}K`,
      `cand ${demo.candidates.pool}`,
      `stats ${demo.stats.players}p`,
      `rounds ${demo.rounds.rounds}R`,
      `handoff ${demo.handoff.clips}c`
    ];
    if (demo.aim) parts.push(`aim ${demo.aim.visibility} ${demo.aim.ok ? 'ok' : 'FAIL'}`);
    if (demo.track) parts.push(`track ${demo.track.samples}s`);
    if (demo.track?.preview) parts.push(`preview ${demo.track.preview.frames}f`);
    lines.push(`  ${demo.label}: ${parts.join(' · ')} · ${demo.totalMs}ms`);
  }
  if (report.baseline) {
    lines.push(
      `  baseline: ${report.baseline.demos.geometry}/${report.baseline.demos.total} geometry, ` +
        `${report.baseline.playerMatches} player-matches, flags=${report.baseline.reviewFlags}`
    );
  }
  for (const warning of report.warnings) lines.push(`  warning ${warning.code}${warning.demo ? ` [${warning.demo}]` : ''}`);
  for (const error of report.errors) lines.push(`  ERROR ${error.code}${error.demo ? ` [${error.demo}]` : ''}${error.message ? `: ${error.message}` : ''}`);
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
    options.files = resolveDemoPaths({ argv: options.demoArgs, env, repoRoot: ROOT });
  } catch (error) {
    console.error(error.message);
    console.error(USAGE);
    return 2;
  }
  if (!options.files.length) {
    if (options.json) console.log(JSON.stringify({ validation: 'local-corpus', demos: [], ok: true, skipped: true }, null, 2));
    else console.log('No real demos supplied; skipping. Pass --local-demos, --demo/--demo-dir or set DEMOLAB_REAL_DEMO/DEMOLAB_REAL_DEMOS=local.');
    return 0;
  }
  const report = validateLocalCorpus({
    files: options.files,
    geometryDir: options.geometryDir ? path.resolve(options.geometryDir) : null,
    requireGeometry: options.requireGeometry,
    cacheDir: options.cacheDir ? path.resolve(options.cacheDir) : null,
    aim: options.aim,
    baseline: options.baseline,
    track: options.track,
    preview: options.preview
  });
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

module.exports = {
  main,
  parseArgs,
  validateLocalCorpus,
  handoffCheck,
  radarMetaFor,
  positionCheck,
  statsSummary,
  roundsSummary,
  metaSummary,
  cachePaths,
  sanitizeMessage,
  formatSummary
};
