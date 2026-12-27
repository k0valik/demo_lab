// Repeatable opt-in validation of the local analysis/recording handoff against real `.dem` files.
// Demos are user-provided and gitignored: nothing here commits or downloads them, and the CLI/tests
// only run when a path is explicitly supplied. The parser/analysis chain matches the app (extract →
// snapshots → kill moves → candidates → recording jobs/requests → camera anchors).
const fs = require('fs');
const path = require('path');
const parserAdapter = require('./parserAdapter');
const { extractDemo } = require('./demo');
const { extractSnapshots, SNAPSHOT_VERSION } = require('./highlightSnapshots');
const { extractKillMoves, MOVES_VERSION } = require('./killMoves');
const { buildDemoCandidatePool, rankForStack } = require('./highlightAnalysis');
const { buildRecordingJob } = require('./recordingJob');
const { buildRecordingRequest } = require('./recordingEngine');
const { normalizeCameraAnchors, ANCHORS_VERSION } = require('./recordingAnchors');

const SNAPSHOTS = { SNAPSHOT_VERSION };
const MOVES = { MOVES_VERSION };
const ANCHORS = { ANCHORS_VERSION };

const DEFAULT_SETTINGS = Object.freeze({
  hlae: Object.freeze({ width: 1920, height: 1080, fps: 60 }),
  keepRaw: false,
  commands: Object.freeze({ setup: '' })
});
const DEFAULT_CTX = Object.freeze({
  runId: 'real-demo-validation',
  workDir: path.join('/tmp', 'demolab-real-demo-validation'),
  hlaeDir: path.join('/hlae'),
  cs2Dir: path.join('/CS2'),
  csgoDir: path.join('/CS2', 'game', 'csgo'),
  ffmpegPath: path.join('/ffmpeg')
});

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function splitDemoEnv(value) {
  const raw = String(value || '').trim();
  if (!raw) return [];
  if (raw === 'local' || raw === 'demos') return [raw];
  if (fs.existsSync(raw)) return [raw];
  const delimiters = [',', '\n', path.delimiter].filter(Boolean);
  const pattern = new RegExp(`[${delimiters.map(d => d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('')}]+`);
  return raw
    .split(pattern)
    .map(part => part.trim())
    .filter(Boolean);
}

function demoFilesIn(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter(entry => entry.isFile() && /\.dem$/i.test(entry.name))
    .map(entry => path.join(dir, entry.name))
    .sort();
}

// Resolves explicit CLI/env demo paths or directories. `local`/`demos` scans `<repoRoot>/demos`.
function resolveDemoPaths({ argv = [], env = {}, repoRoot = path.join(__dirname, '..', '..'), platform = process.platform } = {}) {
  const out = [];
  const seen = new Set();
  const addFile = file => {
    const resolved = path.resolve(file);
    if (!seen.has(resolved)) {
      seen.add(resolved);
      out.push(resolved);
    }
  };
  const addEntry = entry => {
    const text = String(entry || '').trim();
    if (!text) return;
    if (text === 'local' || text === 'demos') {
      const dir = path.join(repoRoot, 'demos');
      if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) for (const file of demoFilesIn(dir)) addFile(file);
      return;
    }
    const resolved = path.resolve(text);
    if (!fs.existsSync(resolved)) throw new Error(`Demo path not found: ${text}`);
    if (fs.statSync(resolved).isDirectory()) {
      for (const file of demoFilesIn(resolved)) addFile(file);
    } else {
      addFile(resolved);
    }
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--local' || arg === '--local-demos') {
      addEntry('local');
    } else if (arg === '--demo') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error('Missing value for --demo');
      addEntry(value);
    } else if (arg === '--demo-dir') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error('Missing value for --demo-dir');
      addEntry(value);
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown argument: ${arg}`);
    } else {
      addEntry(arg);
    }
  }
  if (env.DEMOLAB_REAL_DEMO) for (const entry of splitDemoEnv(env.DEMOLAB_REAL_DEMO)) addEntry(entry);
  if (env.DEMOLAB_REAL_DEMOS) for (const entry of splitDemoEnv(env.DEMOLAB_REAL_DEMOS)) addEntry(entry);
  void platform;
  return out;
}

function now() {
  return Number(process.hrtime.bigint() / 1000n) / 1000;
}

function durationSince(start) {
  return Math.round((now() - start) * 10) / 10;
}

function defaultDeps() {
  return {
    parser: parserAdapter,
    extractDemo,
    extractSnapshots,
    extractKillMoves,
    buildDemoCandidatePool,
    rankForStack,
    buildRecordingJob,
    buildRecordingRequest,
    normalizeCameraAnchors,
    SNAPSHOT_VERSION,
    MOVES_VERSION,
    ANCHORS_VERSION
  };
}

function validateRealDemo(file, { deps = {}, demoId = null } = {}) {
  const d = { ...defaultDeps(), ...deps };
  const resolved = path.resolve(file);
  check(fs.existsSync(resolved) && fs.statSync(resolved).isFile(), `Demo file not found: ${resolved}`);
  const id = demoId || resolved;
  const totalStart = now();
  const timings = {};
  const timed = (name, fn) => {
    const start = now();
    try {
      return fn();
    } finally {
      timings[name] = durationSince(start);
    }
  };

  const header = timed('header', () => d.parser.parseHeader(resolved));
  check(header && typeof header.map === 'string' && header.map, 'missing map in normalized header');

  const extracted = timed('extract', () => d.extractDemo(resolved));
  check(extracted && typeof extracted === 'object', 'extractDemo returned no result');
  const { core, events, health } = extracted;
  check(core && typeof core === 'object', 'extractDemo returned no core facts');
  check(core.map === header.map, `core map ${core.map} does not match header map ${header.map}`);
  check(health && health.level === 'ok' && Array.isArray(health.issues) && !health.issues.length,
    `parseHealth is not ok: ${JSON.stringify(health?.issues ?? health?.level ?? null)}`);
  check(Array.isArray(core.players) && core.players.length > 0, 'no players extracted');
  check(Array.isArray(core.rounds) && core.rounds.length > 0, 'no rounds extracted');
  check(Array.isArray(core.kills) && core.kills.length > 0, 'no kills extracted');
  check(events && typeof events === 'object', 'no events extracted');
  for (const key of ['damage', 'shots', 'throws', 'blinds', 'grenades', 'bomb', 'bulletDamage', 'fireBullets']) {
    check(Array.isArray(events[key]), `events.${key} is not an array`);
  }
  check(events.damage.length > 0, 'no damage events extracted');
  check(events.shots.length > 0, 'no shots extracted');

  const snapshots = timed('snapshots', () => d.extractSnapshots(resolved, core));
  check(snapshots && snapshots.version === d.SNAPSHOT_VERSION, 'unexpected snapshots version');
  check(Array.isArray(snapshots.ticks) && snapshots.ticks.length > 0, 'no snapshot ticks');
  check(Array.isArray(snapshots.rows) && snapshots.rows.length > 0, 'no snapshot rows');

  const moves = timed('moves', () => d.extractKillMoves(resolved, core, events.shots));
  check(moves && moves.version === d.MOVES_VERSION, 'unexpected kill moves version');
  check(Array.isArray(moves.sweep) && moves.sweep.length === core.kills.length, 'kill sweep count mismatch');
  check(Array.isArray(moves.aim) && moves.aim.length === core.kills.length, 'kill aim count mismatch');
  check(moves.aim.some(Boolean), 'no kill aim facts extracted');

  const poolResult = timed('candidates', () => {
    const pool = d.buildDemoCandidatePool({
      demoId: id,
      demoFile: resolved,
      core,
      events,
      snapshots,
      moves
    });
    const ranked = d.rankForStack(pool, null);
    return { pool, ranked };
  });
  const { pool, ranked } = poolResult;
  check(Array.isArray(pool) && pool.length > 0, 'candidate pool is empty');
  check(Array.isArray(ranked) && ranked.length > 0, 'ranked candidate pool is empty');
  const top = ranked[0];
  check(top && top.id && top.player && top.player.steamid, 'top candidate is missing id/player');
  check(Number.isFinite(top.score), 'top candidate has no finite score');

  const baseItem = { demoPath: resolved, demoId: id, demoDate: null };
  const povResult = timed('povJob', () =>
    d.buildRecordingJob({
      item: { ...baseItem, preset: 'pov-only' },
      data: core,
      events,
      raw: top,
      preset: 'pov-only',
      demoId: id,
      demoDate: null,
      customPresets: [],
      geometryDir: null
    })
  );
  const povJob = povResult?.job;
  check(povJob && Array.isArray(povJob.highlight?.segments) && povJob.highlight.segments.length > 0, 'POV job has no segments');
  check(povJob.recordingMetadata && typeof povJob.recordingMetadata === 'object', 'POV job has no recordingMetadata');
  const povRequest = timed('povRequest', () =>
    d.buildRecordingRequest({ jobs: [povJob], settings: { ...DEFAULT_SETTINGS }, ctx: { ...DEFAULT_CTX } })
  );
  check(povRequest?.jobs?.length === 1 && povRequest.jobs[0].clips?.length > 0, 'POV request has no clips');
  const povClip = povRequest.jobs[0].clips[0];
  check(povClip.preset?.id === 'pov-only' && !povClip.preset.camera, 'POV request unexpectedly carries a camera');
  check(!povClip.cameraAnchors, 'POV request unexpectedly carries cameraAnchors');

  const cameraResult = timed('cameraJob', () =>
    d.buildRecordingJob({
      item: { ...baseItem, preset: 'death-orbit' },
      data: core,
      events,
      raw: top,
      preset: 'death-orbit',
      demoId: id,
      demoDate: null,
      customPresets: [],
      geometryDir: null
    })
  );
  const cameraJob = cameraResult?.job;
  const anchors = cameraJob?.recordingMetadata?.clips?.[0]?.cameraAnchors;
  check(anchors && typeof anchors === 'object', 'camera job has no cameraAnchors');
  check(Number.isFinite(anchors.gameTimeOffset), 'cameraAnchors has no finite gameTimeOffset');
  const normalizedAnchors = d.normalizeCameraAnchors(anchors);
  check(normalizedAnchors, 'cameraAnchors do not normalize to the sidecar schema');
  const roles = normalizedAnchors.players.map(player => player.role);
  check(roles.includes('pov') && roles.includes('victim'), `death-orbit anchors missing required roles: ${roles.join(',')}`);
  for (const player of normalizedAnchors.players) {
    check(player.samples.length > 0, `${player.role} has no camera samples`);
    for (const sample of player.samples) {
      check(Array.isArray(sample) && sample.length === 8 && sample.every(Number.isFinite), `${player.role} sample shape is invalid`);
    }
  }
  const cameraRequest = timed('cameraRequest', () =>
    d.buildRecordingRequest({ jobs: [cameraJob], settings: { ...DEFAULT_SETTINGS }, ctx: { ...DEFAULT_CTX } })
  );
  const cameraClip = cameraRequest?.jobs?.[0]?.clips?.[0];
  check(cameraClip?.preset?.camera?.mode === 'orbit', 'camera request clip has no orbit preset');
  check(cameraClip.cameraAnchors && cameraClip.cameraAnchors.anchor?.killTick === anchors.anchor.killTick,
    'camera request clip lost cameraAnchors');

  const metrics = {
    file: resolved,
    fileSize: fs.statSync(resolved).size,
    parser: typeof d.parser.info === 'function' ? d.parser.info() : null,
    header: {
      map: header.map,
      patchVersion: header.patchVersion ?? null,
      gameDirectory: header.gameDirectory ?? null,
      demoVersion: header.demoVersion ?? null
    },
    health: { level: health.level, issues: health.issues.length },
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
      top: {
        id: top.id,
        player: top.player.name || top.player.steamid,
        round: top.round?.num ?? top.round ?? null,
        score: top.score
      }
    },
    pov: {
      slot: povJob.player?.slot ?? null,
      kills: povJob.highlight.kills?.length ?? 0,
      segments: povJob.highlight.segments.length,
      roster: povJob.recordingMetadata.roster?.length ?? 0,
      hits: povJob.recordingMetadata.clips?.[0]?.hits?.length ?? 0,
      shotTicks: povJob.recordingMetadata.clips?.[0]?.shotTicks?.length ?? 0
    },
    camera: {
      preset: 'death-orbit',
      mode: normalizedAnchors.anchor && cameraClip.preset.camera.mode,
      anchorTick: normalizedAnchors.anchor.killTick,
      killIndex: normalizedAnchors.anchor.killIndex,
      roles,
      sampleCounts: Object.fromEntries(normalizedAnchors.players.map(player => [player.role, player.samples.length])),
      gameTimeOffset: anchors.gameTimeOffset,
      geometryPath: normalizedAnchors.geometryPath || null
    },
    timings,
    totalMs: durationSince(totalStart)
  };
  return { ...metrics, summary: formatSummary({ metrics: metrics, file: resolved }) };
}

function formatSummary(result) {
  const m = result.metrics || result;
  const name = path.basename(result.file || m.file);
  const top = m.candidates.top;
  const roles = m.camera.roles.join('+');
  const samples = m.camera.roles.map(role => m.camera.sampleCounts[role]).join('/');
  const secs = (m.totalMs / 1000).toFixed(1);
  return (
    `${name}: ${m.header.map} · ${m.core.rounds}R/${m.core.kills}K · health ${m.health.level} (${m.health.issues}) · ` +
    `snap ${m.snapshots.ticks}/${m.snapshots.rows} · moves ${m.killMoves.aim}/${m.killMoves.sweep} · ` +
    `cand ${m.candidates.pool} top ${top.score} ${top.player} R${top.round} · ` +
    `pov slot ${m.pov.slot} kills ${m.pov.kills} · orbit t${m.camera.anchorTick} ${roles} ${samples} ` +
    `gameTimeOffset ${m.camera.gameTimeOffset} · fire_bullets ${m.events.fireBullets} blinds ${m.events.blinds} · ${secs}s`
  );
}

module.exports = {
  resolveDemoPaths,
  validateRealDemo,
  formatSummary,
  splitDemoEnv,
  DEFAULT_SETTINGS,
  DEFAULT_CTX,
  SNAPSHOTS,
  MOVES,
  ANCHORS
};
