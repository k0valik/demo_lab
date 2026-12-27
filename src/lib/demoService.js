'use strict';

// Demo discovery, parsing queue, lazy worker passes, derived digest caches and candidate/analysis
// service (extracted from main.js). Pure/injectable: main constructs one instance once DemoStore and
// Electron primitives exist; no Electron import here. Async jobs and caches live inside the factory.

const { geometryDirFor } = require('./runtimePaths');

function createDemoService(ctx) {
  const {
    fs,
    path,
    app,
    net,
    Worker,
    Notification,
    log,
    send,
    trMain,
    ClipTiming,
    decode,
    buildParserHealthState,
    unpackTrack,
    buildReplayPayload,
    heatPoints,
    matchSummary,
    roundPositions,
    aimTotals,
    reviewDeaths,
    deathTagCounts,
    buildMatchStats,
    utilityStats,
    gameMode,
    decodeCrosshair,
    buildWeapons,
    reactionsOf,
    buildBaseline,
    deriveReviewEvents,
    mergeReviewFlags,
    buildDemoCandidatePool,
    rankForStack,
    toHighlightView,
    matchScore,
    playerStats,
    participantsOf,
    INTEGRITY_VERSION,
    AIM_VERSION,
    ROUNDS_VERSION,
    MOVES_VERSION,
    SNAPSHOT_VERSION,
    META_VERSION,
    PROFILE_VERSION,
    DEATHS_VERSION,
    BASELINE_VERSION,
    REVIEW_FLAGS_VERSION,
    CANDIDATES_VERSION,
    currentCapabilities,
    parserSource,
    parserBuild,
    mySteamId,
    isCs2Running,
    trainingDemo: TRAINING_DEMO,
    parseWorkerPath,
    store,
    getSettings: s,
    getEnv,
    getWin,
    getDownloader,
    getNotificationIcon,
    setImmediate: scheduleImmediate = setImmediate
  } = ctx;

// ---------- Demo discovery & parsing ----------

function demoFolders() {
  const dirs = [];
  if (getEnv().csgoDir) dirs.push(path.join(getEnv().csgoDir, 'replays'), getEnv().csgoDir);
  dirs.push(...s().demoFolders);
  return [...new Set(dirs)].filter(d => fs.existsSync(d));
}

// When the match was played. The file date is only when it was downloaded (or last copied), so
// prefer the match time from CS2's .info file, then from the match list we downloaded it from.
const infoTimes = new Map();
function matchDate(file, st) {
  const info = file + '.info';
  try {
    const ist = fs.statSync(info);
    const key = `${info}|${ist.mtimeMs}`;
    if (!infoTimes.has(key)) {
      let t = null;
      try {
        const v = decode(fs.readFileSync(info))[2]?.[0];
        if (v) t = Number(v) * 1000;
      } catch {}
      infoTimes.set(key, t);
    }
    if (infoTimes.get(key)) return infoTimes.get(key);
  } catch {}
  return getDownloader()?.matchTime(path.basename(file, path.extname(file))) || st.mtimeMs;
}

// Core data of a demo that was already parsed (by any path), or null.
function readCache(file) {
  return store.readCore(store.idOf(file));
}

function failMessage(f) {
  return /^rush/i.test(f.map || '')
    ? `This Rush match (${f.map}) could not be read (${f.error}), so its highlights can't be found.`
    : `Could not read this demo: ${f.error}`;
}

// Low-end PC (setting): the parser's own thread pool gets 2 threads instead of one per core. It is
// sized the first time a demo is read, so a change applies from the next start of DemoLab. Parsing
// jobs also use fewer helper threads then (lowEnd in the track and integrity workers).

// Parses each demo at most once: results (and failures) are stored under the demo's content id.
// Demos are parsed one at a time so a full rescan never runs several parsers at once.
let parseQueue = Promise.resolve();
const parsing = new Map(); // id -> pending job, so two callers share one parse
function parserHealthState() {
  return buildParserHealthState({
    demos: scanDemos(),
    getFailure: id => store.failure(id),
    getHealth: id => store.health(id),
    parser: { source: parserSource(), build: parserBuild() }
  });
}

let parserHealthNotifyAt = 0;
function notifyParserHealth() {
  if (!currentCapabilities().windows) return;
  const now = Date.now();
  if (now - parserHealthNotifyAt < 60000) return;
  parserHealthNotifyAt = now;
  const win = getWin?.();
  if (win && !win.isDestroyed() && !win.isFocused()) win.flashFrame(true);
  if (!win || win.isDestroyed() || win.isFocused() || !Notification.isSupported()) return;
  const n = new Notification({
    title: trMain('Demo parser warning'),
    body: trMain('A demo may not have been read correctly. CS2 may have updated — DemoLab’s parser may need an update.'),
    icon: getNotificationIcon?.() || undefined,
    silent: false
  });
  n.on('click', () => {
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    send('parserHealth:open', {});
  });
  n.show();
}

function emitParserHealth(added = []) {
  const state = parserHealthState();
  send('parserHealth:update', { ...state, added });
  if (added.length) notifyParserHealth();
  return state;
}

function parseDemo(file) {
  const id = store.idOf(file);
  const cached = store.readCore(id);
  if (cached) return Promise.resolve(cached);
  const failed = store.failure(id);
  if (failed) return Promise.reject(new Error(failMessage(failed)));
  if (parsing.has(id)) return parsing.get(id);
  const job = parseQueue
    .then(
      () =>
        new Promise((resolve, reject) => {
          const w = new Worker(parseWorkerPath, { workerData: { file } });
          w.once('message', msg => {
            w.terminate();
            if (!msg.ok) {
              const f = {
                map: msg.map,
                error: msg.error,
                ...(msg.header ? { patchVersion: msg.header.patchVersion, gameDirectory: msg.header.gameDirectory } : {})
              };
              store.setFailure(id, f);
              log('parse failed', path.basename(file), msg.map || '', msg.error);
              emitParserHealth([`failure:${id}`]);
              return reject(new Error(failMessage(f)));
            }
            store.write(id, msg.data);
            const health = msg.data.health;
            if (health?.level === 'warn') {
              log('parse health warning', path.basename(file), (health.issues || []).map(issue => issue.code).join(','));
            }
            emitParserHealth(health?.level === 'warn' ? [`warning:${id}`] : []);
            resolve(msg.data.core);
          });
          w.once('error', err => {
            const f = { map: null, error: String((err && err.message) || err) };
            store.setFailure(id, f);
            log('parse worker error', path.basename(file), f.error);
            emitParserHealth([`failure:${id}`]);
            reject(new Error(failMessage(f)));
          });
        })
    )
    .finally(() => parsing.delete(id));
  parsing.set(id, job);
  parseQueue = job.catch(() => {});
  return job;
}

// Player positions for the 2D replay: built once per demo (in the same one-at-a-time queue as
// parsing), then read from <id>.track.bin.
const tracking = new Map();
async function demoTrack(file) {
  const core = await parseDemo(file);
  const id = store.idOf(file);
  const trackFile = store.trackFile(id);
  try {
    const t = unpackTrack(fs.readFileSync(trackFile));
    if (t) return t;
  } catch {}
  if (!tracking.has(id)) {
    const job = parseQueue
      .then(
        () =>
          new Promise((resolve, reject) => {
            const w = new Worker(parseWorkerPath, {
              workerData: { file, mode: 'track', core, lowEnd: s().lowEnd }
            });
            w.once('message', msg => {
              w.terminate();
              if (!msg.ok) return reject(new Error(`Could not read player positions: ${msg.error}`));
              const buf = Buffer.from(msg.data.buffer, msg.data.byteOffset, msg.data.byteLength);
              fs.writeFileSync(trackFile, buf);
              resolve(unpackTrack(buf));
            });
            w.once('error', reject);
          })
      )
      .finally(() => tracking.delete(id));
    tracking.set(id, job);
    parseQueue = job.catch(() => {});
  }
  return tracking.get(id);
}

// Map collision meshes for line of sight (see lib/geometry.js). Analysis never downloads geometry:
// only an existing local cache (<userData>/geometry/<map>.mesh, including caches installed from the
// pinned awpy-data release through the Dependency Center) is used. Without it (not installed,
// declined, offline, unknown map) the check falls back on radar spotting.
function localGeometryDir() {
  return geometryDirFor({ userData: app.getPath('userData') });
}

async function geometryDir(map) {
  const dir = localGeometryDir();
  return meshFor(dir, map) ? dir : null;
}
const meshFor = (dir, map) => { try { return !!(dir && fs.existsSync(path.join(dir, `${map}.mesh`))); } catch { return false; } };

// Aim and visibility facts for the Integrity and Aim tabs: one pass over every tick, built once per
// demo (same queue), then read from <id>.integrity.json and <id>.aim.json. Progress goes to the
// renderer as integrity:progress. Facts made without map geometry are rebuilt once the geometry is there.
const checking = new Map();
async function demoIntegrity(file, { gentle = false } = {}) {
  const core = await parseDemo(file);
  const id = store.idOf(file);
  const out = store.integrityFile(id);
  const cached = store.readExtra(out, INTEGRITY_VERSION);
  const cachedAim = store.readExtra(store.aimFile(id), AIM_VERSION);
  if (cached?.los && cachedAim) return { core, facts: cached, aim: cachedAim };
  if (!checking.has(id)) {
    const job = (async () => {
      if (!meshFor(localGeometryDir(), core.map))
        send('integrity:progress', { id, progress: 0, phase: 'radar' });
      const dir = await geometryDir(core.map);
      if (cached && cachedAim && !meshFor(dir, core.map)) return { facts: cached, aim: cachedAim };
      const run = parseQueue.then(
        () =>
          new Promise((resolve, reject) => {
            const w = new Worker(parseWorkerPath, {
              workerData: { file, mode: 'integrity', core, geometryDir: dir, lowEnd: s().lowEnd || gentle }
            });
            w.on('message', msg => {
              if (msg.progress != null) return send('integrity:progress', { id, progress: msg.progress, phase: 'demo' });
              w.terminate();
              if (!msg.ok) return reject(new Error(`Could not check this demo: ${msg.error}`));
              fs.writeFileSync(out, JSON.stringify(msg.data));
              fs.writeFileSync(store.aimFile(id), JSON.stringify(msg.aim));
              resolve({ facts: msg.data, aim: msg.aim });
            });
            w.once('error', reject);
          })
      );
      parseQueue = run.catch(() => {});
      return run;
    })().finally(() => checking.delete(id));
    checking.set(id, job);
  }
  return { core, ...(await checking.get(id)) };
}

// Money, loadouts and callouts per round (lib/rounds.js). New demos get them with the first parse;
// demos read before that get them here, in the same one-at-a-time queue (about a second each).
const roundsJobs = new Map();
async function demoRounds(file) {
  const core = await parseDemo(file);
  const id = store.idOf(file);
  const cached = store.readExtra(store.roundsFile(id), ROUNDS_VERSION);
  if (cached) return cached;
  if (!roundsJobs.has(id)) {
    const job = parseQueue
      .then(
        () =>
          new Promise((resolve, reject) => {
            const w = new Worker(parseWorkerPath, { workerData: { file, mode: 'rounds', core } });
            w.once('message', msg => {
              w.terminate();
              if (!msg.ok) return reject(new Error(`Could not read the money and positions: ${msg.error}`));
              fs.writeFileSync(store.roundsFile(id), JSON.stringify(msg.data));
              resolve(msg.data);
            });
            w.once('error', reject);
          })
      )
      .finally(() => roundsJobs.delete(id));
    roundsJobs.set(id, job);
    parseQueue = job.catch(() => {});
  }
  return roundsJobs.get(id);
}

// The killers' crosshair before each kill (lib/killMoves.js, the Flick and Lucky tags). New demos get it with
// the first parse; demos read before that get it here, in the same queue (well under a second each).
const movesJobs = new Map();
async function demoMoves(file) {
  const core = await parseDemo(file);
  const id = store.idOf(file);
  const cached = store.readExtra(store.movesFile(id), MOVES_VERSION);
  if (cached) return cached;
  if (!movesJobs.has(id)) {
    const job = parseQueue
      .then(
        () =>
          new Promise((resolve, reject) => {
            const w = new Worker(parseWorkerPath, {
              workerData: { file, mode: 'moves', core, shots: store.readEvents(id)?.shots || null }
            });
            w.once('message', msg => {
              w.terminate();
              if (!msg.ok) return reject(new Error(`Could not read the kills' crosshair moves: ${msg.error}`));
              fs.writeFileSync(store.movesFile(id), JSON.stringify(msg.data));
              resolve(msg.data);
            });
            w.once('error', reject);
          })
      )
      .finally(() => movesJobs.delete(id));
    movesJobs.set(id, job);
    parseQueue = job.catch(() => {});
  }
  return movesJobs.get(id);
}

// Raw player state at the ticks before each kill (highlight candidates). New demos get it with the
// first parse; demos read before that get it here, in the same one-at-a-time queue.
const snapshotJobs = new Map();
async function demoSnapshots(file) {
  const core = await parseDemo(file);
  const id = store.idOf(file);
  const cached = store.readExtra(store.snapshotsFile(id), SNAPSHOT_VERSION);
  if (cached) return cached;
  if (!snapshotJobs.has(id)) {
    const job = parseQueue
      .then(
        () =>
          new Promise((resolve, reject) => {
            const w = new Worker(parseWorkerPath, { workerData: { file, mode: 'snapshots', core } });
            w.once('message', msg => {
              w.terminate();
              if (!msg.ok) return reject(new Error(`Could not read the round state: ${msg.error}`));
              fs.writeFileSync(store.snapshotsFile(id), JSON.stringify(msg.data));
              resolve(msg.data);
            });
            w.once('error', reject);
          })
      )
      .finally(() => snapshotJobs.delete(id));
    snapshotJobs.set(id, job);
    parseQueue = job.catch(() => {});
  }
  return snapshotJobs.get(id);
}

// Ranks and crosshair codes of the players (lib/playerMeta.js). New demos get them with the first parse; demos
// read before that get them here, in the same queue (a fraction of a second each).
const metaJobs = new Map();
async function demoMeta(file) {
  const core = await parseDemo(file);
  const id = store.idOf(file);
  const cached = store.readExtra(store.metaFile(id), META_VERSION);
  if (cached) return cached;
  if (!metaJobs.has(id)) {
    const job = parseQueue
      .then(
        () =>
          new Promise((resolve, reject) => {
            const w = new Worker(parseWorkerPath, { workerData: { file, mode: 'meta', core } });
            w.once('message', msg => {
              w.terminate();
              if (!msg.ok) return reject(new Error(`Could not read the ranks: ${msg.error}`));
              fs.writeFileSync(store.metaFile(id), JSON.stringify(msg.data));
              resolve(msg.data);
            });
            w.once('error', reject);
          })
      )
      .finally(() => metaJobs.delete(id));
    metaJobs.set(id, job);
    parseQueue = job.catch(() => {});
  }
  return metaJobs.get(id);
}

// Per demo, the kills' crosshair (moves file) and reaction (aim facts) for the Flick, Lucky and Fast reaction tags.
// Kept in memory while neither file changes; a demo without them just gets neither tag.
const killFacts = new Map();
function killFactsOf(id, core) {
  const mtime = f => {
    try {
      return fs.statSync(f).mtimeMs;
    } catch {
      return 0;
    }
  };
  const movesF = store.movesFile(id),
    aimF = store.aimFile(id),
    key = `${mtime(movesF)}|${mtime(aimF)}`;
  const hit = killFacts.get(id);
  if (hit?.key === key && hit.core === core) return hit;
  const moves = store.readExtra(movesF, MOVES_VERSION);
  const aim = aimFactsOf(id);
  let reactions = null;
  try {
    reactions = aim ? reactionsOf(aim, core) : null;
  } catch {}
  const v = { key, core, moves: moves?.sweep?.length === core.kills.length ? moves : null, reactions };
  killFacts.set(id, v);
  return v;
}

// Watch/Practice command builders and the session manager live in lib/hlaeSession.js.

async function demoData(file) {
  let core = await parseDemo(file);
  let events = store.readEvents(store.idOf(file));
  if (!events) {
    // Only the events file is gone (deleted by hand?): read the demo again.
    store.forget(store.idOf(file));
    core = await parseDemo(file);
    events = store.readEvents(store.idOf(file));
  }
  return { core, events };
}

// Cached replay/preview payload: parsed facts + events + packed position track.
async function replayPayload(file) {
  const { core, events } = await demoData(file);
  const track = await demoTrack(file);
  return buildReplayPayload({ core, events, track });
}

// Heatmap points per demo and player (null = everyone), kept in memory: the "all matches on this map"
// view and the Maps page reuse them.
const heatCache = new Map();
function heatOf(id, steamid) {
  const key = id + '|' + (steamid || 'all');
  if (heatCache.has(key)) return heatCache.get(key);
  const core = store.readCore(id),
    events = store.readEvents(id);
  if (!core || !events) return null;
  const pts = heatPoints(core, events, steamid);
  heatCache.set(key, pts);
  if (heatCache.size > 200) heatCache.delete(heatCache.keys().next().value);
  return pts;
}

// Every .dem in the demo folders, with its content id (one entry per file, so a copied demo appears twice).
function scanDemos() {
  const out = [];
  const seen = new Set();
  for (const dir of demoFolders()) {
    for (const name of fs.readdirSync(dir)) {
      if (!/\.dem$/i.test(name) || TRAINING_DEMO.test(name)) continue;
      const file = path.join(dir, name);
      if (seen.has(file.toLowerCase())) continue;
      seen.add(file.toLowerCase());
      let st;
      try {
        st = fs.statSync(file);
      } catch {
        continue;
      }
      if (!st.isFile()) continue;
      let id;
      try {
        id = store.idOf(file, st);
      } catch {
        continue;
      }
      out.push({
        id,
        path: file,
        name,
        folder: dir,
        size: st.size,
        mtime: st.mtimeMs,
        date: matchDate(file, st),
        customName: store.name(id)
      });
    }
  }
  return out.sort((a, b) => b.date - a.date);
}

// My numbers in one demo, computed once from the stored facts and kept in derived.json.
function summaryOf(id, steamid) {
  const key = id + '|' + steamid;
  const cached = store.derived(key, PROFILE_VERSION);
  if (cached !== undefined) return cached;
  const core = store.readCore(id),
    events = core && store.readEvents(id);
  if (!core || !events) return undefined; // not parsed yet
  const value = matchSummary(core, events, steamid);
  store.setDerived(key, PROFILE_VERSION, value);
  return value;
}

// Where I played each round (Maps page) and my aim counts (overview): also computed once per demo and
// kept in derived.json, but only once the extra facts they come from exist. The aim summary version
// includes AIM_VERSION so a changed aim definition never reuses a stale derived aggregate.
const POS_VERSION = 1,
  AIM_SUM_VERSION = 3,
  aimDerivedVersion = `${AIM_SUM_VERSION}.${AIM_VERSION}`;
function positionsOf(id, steamid) {
  const key = `pos|${id}|${steamid}`;
  const cached = store.derived(key, POS_VERSION);
  if (cached !== undefined) return cached;
  const facts = store.readExtra(store.roundsFile(id), ROUNDS_VERSION);
  const core = facts && store.readCore(id),
    events = core && store.readEvents(id);
  if (!events) return undefined;
  const value = roundPositions(core, events, facts, steamid);
  store.setDerived(key, POS_VERSION, value);
  return value;
}
function aimSummaryOf(id, steamid) {
  const key = `aim|${id}|${steamid}`;
  const cached = store.derived(key, aimDerivedVersion);
  if (cached !== undefined) return cached;
  const facts = store.readExtra(store.aimFile(id), AIM_VERSION);
  if (!facts) return undefined;
  const value = aimTotals(facts, steamid);
  store.setDerived(key, aimDerivedVersion, value);
  return value;
}

// A player's death review in one demo (lib/deaths.js), kept in derived.json. undefined while the round
// facts it needs (positions and grenades at each kill) don't exist yet; redone once the match is measured,
// as the aim facts add who saw whom.
function deathsOf(id, steamid) {
  const key = `dth|${id}|${steamid}`;
  const aim = store.readExtra(store.aimFile(id), AIM_VERSION);
  const hasAim = !!aim;
  const version = `${DEATHS_VERSION}.${AIM_VERSION}`;
  const cached = store.derived(key, version);
  if (cached !== undefined && (cached === null || !!cached.measured === hasAim)) return cached;
  const facts = store.readExtra(store.roundsFile(id), ROUNDS_VERSION);
  const core = facts && store.readCore(id),
    events = core && store.readEvents(id);
  if (!events) return undefined;
  const value = reviewDeaths(core, events, facts, aim, steamid);
  store.setDerived(key, version, value);
  return value;
}
// Everyone's numbers in one demo, for the Compare page's "your lobbies" benchmark (percentiles over every
// player of every demo you have). One row per player:
//   [steamid, rounds, rating, kills, deaths, assists, damage, kastRounds, hsKills, firstKills, firstDeaths,
//    tradeKills, utilityDamage, enemiesFlashed, multi-kill rounds, clutches won, clutches played, won (1/0),
//    death tags {tag: n} or null when the round facts aren't there yet, utility (UTIL_FIELDS of
//    lib/utilityStats.js) or null, rank type (11 Premier, 12 Competitive, 7 Wingman, 0 none), rank]
const LOBBY_VERSION = 3;
function lobbyOf(id) {
  const key = `lob|${id}`;
  const hasFacts = !!store.readExtra(store.roundsFile(id), ROUNDS_VERSION);
  const meta = store.readExtra(store.metaFile(id), META_VERSION);
  const cached = store.derived(key, LOBBY_VERSION);
  if (cached !== undefined && (cached === null || ((cached.deaths || !hasFacts) && (cached.ranks || !meta)))) return cached;
  const core = store.readCore(id),
    events = core && store.readEvents(id);
  if (!events) return undefined;
  const st = buildMatchStats(core, events, null);
  const util = utilityStats(core, events);
  const facts = hasFacts ? store.readExtra(store.roundsFile(id), ROUNDS_VERSION) : null;
  // All players' death tags in one pass instead of rebuilding each round's kill/damage maps per player.
  const allTagCounts = facts && deathTagCounts ? deathTagCounts(core, events, facts, null) : null;
  const rows = [];
  for (const t of st.teams) {
    for (const p of t.players) {
      let tags = null;
      if (facts) {
        tags = allTagCounts ? { ...(allTagCounts.get(p.steamid)?.tags || {}) } : {};
        if (!allTagCounts)
          for (const d of reviewDeaths(core, events, facts, null, p.steamid)?.deaths || [])
            for (const g of d.tags) tags[g] = (tags[g] || 0) + 1;
      }
      const other = st.teams.find(x => x !== t);
      rows.push([
        p.steamid,
        p.rounds,
        p.rating == null ? null : Math.round(p.rating * 1000) / 1000,
        p.kills,
        p.deaths,
        p.assists,
        p.damage,
        p.kastRounds,
        p.hsKills,
        p.firstKills,
        p.firstDeaths,
        p.tradeKills,
        p.utilityDamage,
        p.enemiesFlashed,
        Object.values(p.multi).reduce((a, b) => a + b, 0),
        p.clutches.won,
        p.clutches.played,
        t.score > (other?.score ?? 0) ? 1 : 0,
        tags,
        util[p.steamid] || null,
        meta?.players[p.steamid]?.rankType || 0,
        meta?.players[p.steamid]?.rank || 0
      ]);
    }
  }
  const value = { map: core.map, mode: gameMode(core), deaths: !!facts, ranks: !!meta, rows };
  store.setDerived(key, LOBBY_VERSION, value);
  return value;
}

// A player's rank and crosshair in one demo: { rankType, rank, wins, ifWin, ifLoss, crosshair: code,
// xhair: decoded (lib/crosshair.js) } or null when the demo's meta pass hasn't run.
const metaCache = new Map();
function metaOf(id, steamid) {
  const f = store.metaFile(id);
  let m = metaCache.get(id);
  if (m === undefined) {
    m = store.readExtra(f, META_VERSION);
    if (m) metaCache.set(id, m);
  }
  const p = m?.players[steamid];
  if (!p) return null;
  return { ...p, xhair: decodeCrosshair(p.crosshair) };
}

// Per tag, how many of the deaths have it (for the overview, which adds matches up).
function deathCounts(v) {
  if (!v) return null;
  const tags = {};
  for (const d of v.deaths) for (const t of d.tags) tags[t] = (tags[t] || 0) + 1;
  return { n: v.deaths.length, measured: v.measured, tags };
}

// A player's weapon numbers in one demo for the Aim page, per side and weapon (from the Weapons tab rows),
// also kept in derived.json. null when they didn't play in it, undefined when it isn't parsed yet.
//   rows: [side, weapon, kills, hs, wall, smoke, noscope, blind, air, distSum, distN, dmg, hits, bodyHits,
//          headHits, shotHits, shots, groups {hitgroup: [hits, dmg]}]
const WEAPON_SUM_VERSION = 1;
function weaponTotalsOf(id, steamid) {
  const key = `wpn|${id}|${steamid}`;
  const cached = store.derived(key, WEAPON_SUM_VERSION);
  if (cached !== undefined) return cached;
  const core = store.readCore(id),
    events = core && store.readEvents(id);
  if (!events) return undefined;
  let value = null;
  if (core.players.some(p => p.steamid === steamid)) {
    const v = buildWeapons(core, events);
    const by = new Map();
    const row = (side, w) =>
      by.get(`${side}|${w}`) || by.set(`${side}|${w}`, [side, w, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, {}]).get(`${side}|${w}`);
    for (const [, id2, side, w, flags, dist] of v.kills) {
      if (id2 !== steamid) continue;
      const r = row(side, w);
      r[2]++;
      for (let b = 0; b < 6; b++) if (flags & (1 << b)) r[3 + b]++;
      if (dist != null) {
        r[9] += dist;
        r[10]++;
      }
    }
    for (const [, id2, side, w, group, dmg, , first] of v.hits) {
      if (id2 !== steamid) continue;
      const r = row(side, w);
      r[11] += dmg;
      r[12]++;
      if (group !== 'generic') {
        r[13]++;
        r[15] += first;
        if (group === 'head') r[14]++;
        const g = (r[17][group] ||= [0, 0]);
        g[0]++;
        g[1] += dmg;
      }
    }
    for (const [, id2, side, w, n] of v.shots) if (id2 === steamid) row(side, w)[16] += n;
    for (const r of by.values()) r[9] = Math.round(r[9] * 10) / 10;
    value = { map: core.map, rows: [...by.values()] };
  }
  store.setDerived(key, WEAPON_SUM_VERSION, value);
  return value;
}

// Demos read before the round facts existed get them in the background; the renderer reloads the
// profile once they are done.
let roundsFill = null;
const roundsFailed = new Set(); // demo ids whose round facts could not be read (not retried until restart)
const movesFailed = new Set(); // same, for the kills' crosshair moves
const needsMoves = id => !movesFailed.has(id) && !store.readExtra(store.movesFile(id), MOVES_VERSION);
const metaFailed = new Set(); // same, for the ranks and crosshair codes
const needsMeta = id => !metaFailed.has(id) && !store.readExtra(store.metaFile(id), META_VERSION);
function fillRounds(files) {
  files = files.filter(f => !roundsFailed.has(store.idOf(f)) || needsMoves(store.idOf(f)) || needsMeta(store.idOf(f)));
  if (roundsFill || !files.length) return;
  let added = 0;
  roundsFill = (async () => {
    for (const f of files) {
      if (!roundsFailed.has(store.idOf(f)))
        try {
          await demoRounds(f);
          added++;
        } catch (e) {
          roundsFailed.add(store.idOf(f));
          log('rounds failed', path.basename(f), e.message);
        }
      try {
        if (needsMoves(store.idOf(f))) {
          await demoMoves(f);
          added++;
        }
      } catch (e) {
        movesFailed.add(store.idOf(f));
        log('moves failed', path.basename(f), e.message);
      }
      try {
        if (needsMeta(store.idOf(f))) {
          await demoMeta(f);
          added++;
        }
      } catch (e) {
        metaFailed.add(store.idOf(f));
        log('meta failed', path.basename(f), e.message);
      }
    }
  })().finally(() => {
    roundsFill = null;
    if (added) send('profile:changed', {});
  });
}

// "Analyze aim" on the overview: the tick pass for every match of the shown player (me by default) that
// doesn't have it yet, one by one.
let aimBatch = null;
function getAimBatch() {
  return aimBatch;
}
function aimBatchStatus() {
  return aimBatch
    ? {
        running: true,
        total: aimBatch.total,
        done: aimBatch.done,
        current: aimBatch.current,
        steamid: aimBatch.steamid,
        stopping: aimBatch.cancelled
      }
    : { running: false };
}
async function runAimBatch(steamid) {
  const me = steamid || mySteamId();
  const seen = new Set();
  const todo = scanDemos().filter(d => {
    if (seen.has(d.id)) return false;
    seen.add(d.id);
    return summaryOf(d.id, me) && !store.readExtra(store.aimFile(d.id), AIM_VERSION);
  });
  aimBatch = { total: todo.length, done: 0, current: null, cancelled: false, steamid: me };
  send('aim:batch', aimBatchStatus());
  try {
    for (const d of todo) {
      if (aimBatch.cancelled) break;
      aimBatch.current = d.id;
      send('aim:batch', aimBatchStatus());
      try {
        await demoIntegrity(d.path);
      } catch (e) {
        log('aim batch:', path.basename(d.path), e.message);
      }
      aimBatch.done++;
      send('aim:batch', aimBatchStatus());
    }
  } finally {
    const { cancelled, done, total } = aimBatch;
    aimBatch = null;
    send('aim:batch', { running: false, finished: true, stopped: cancelled && done < total, done, total });
  }
}


// Local-corpus baseline (lib/communityBaseline.js): pooled geometry-backed aim facts from every
// parsed local demo, cached in derived.json with a signature of the demo/aim-fact set. Local-only:
// no network or uploads. Review flags are derived from it at read time and merged into the same
// candidate pool as normal highlights.
const baselineCache = { key: null, baseline: null };
const aimFactsCache = new Map();
function aimFactsOf(id) {
  const file = store.aimFile(id);
  let stamp = 0;
  try {
    const st = fs.statSync(file);
    stamp = `${st.mtimeMs}:${st.size}`;
  } catch {}
  const hit = aimFactsCache.get(id);
  if (hit && hit.stamp === stamp) return hit.aim;
  const aim = stamp ? store.readExtra(file, AIM_VERSION) : null;
  aimFactsCache.set(id, { stamp, aim });
  return aim;
}
function coreNameOf(steamid) {
  for (const d of scanDemos()) {
    const core = store.readCore(d.id);
    const p = core?.players?.find(x => x.steamid === steamid);
    if (p?.name) return p.name;
  }
  return null;
}
function baselineSync() {
  const seen = new Set();
  const demos = [];
  const stamps = [];
  for (const d of scanDemos()) {
    if (seen.has(d.id)) continue;
    seen.add(d.id);
    const core = store.readCore(d.id);
    if (!core) continue;
    const aim = aimFactsOf(d.id);
    const aimStamp = aim ? aimFactsCache.get(d.id)?.stamp || 'a' : '-';
    demos.push({ id: d.id, core, aim });
    stamps.push(`${d.id}:${aimStamp}:${core.version || 0}`);
  }
  stamps.sort();
  const hash = require('crypto').createHash('sha1').update(stamps.join('|')).digest('hex').slice(0, 16);
  const version = `${BASELINE_VERSION}.${AIM_VERSION}.${hash}`;
  if (baselineCache.key === version) return baselineCache.baseline;
  let baseline = store.derived('community-baseline', version);
  if (!baseline) {
    baseline = buildBaseline({ demos });
    store.setDerived('community-baseline', version, baseline);
  }
  baselineCache.key = version;
  baselineCache.baseline = baseline;
  return baseline;
}

// One raw candidate pool per demo, built from the cached raw facts and kept in memory. Ranking is
// applied per selected player/stack at read time, so weight/threshold edits never reparse a demo.
const candidatePools = new Map();
// Snapshot file metadata (stamp + schema version) so cache-hit checks don't re-read/parse the large
// <id>.snapshots.json on every demos:list/queue call. The parsed payload is only read when building a pool.
const snapshotMeta = new Map();
const fileStamp = file => {
  try {
    const st = fs.statSync(file);
    return `${st.mtimeMs}|${st.size}`;
  } catch {
    return null;
  }
};
function snapshotMetaOf(id) {
  const file = store.snapshotsFile(id);
  const stamp = fileStamp(file);
  if (!stamp) return null;
  const hit = snapshotMeta.get(id);
  if (hit && hit.stamp === stamp) return hit;
  let version = 0;
  // The snapshots file is large; its version is the first JSON field, so read only the head.
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const buf = Buffer.alloc(64);
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      const m = /"version":(\d+)/.exec(buf.toString('utf8', 0, n));
      if (m) version = Number(m[1]);
      else version = (JSON.parse(fs.readFileSync(file, 'utf8')).version || 0);
    } finally {
      fs.closeSync(fd);
    }
  } catch {}
  const meta = { stamp, version };
  snapshotMeta.set(id, meta);
  return meta;
}
function readSnapshots(id) {
  const file = store.snapshotsFile(id);
  const stamp = fileStamp(file);
  if (!stamp) return null;
  const data = store.readExtra(file, SNAPSHOT_VERSION);
  if (data) snapshotMeta.set(id, { stamp, version: data.version });
  return data;
}
function candidatePoolKey(id, core) {
  const meta = snapshotMetaOf(id);
  if (!meta || meta.version !== SNAPSHOT_VERSION) return null;
  const facts = killFactsOf(id, core);
  return { key: `${CANDIDATES_VERSION}|${core.version || 0}|${facts.key}|${meta.stamp}|${meta.version}`, facts };
}
function candidatePoolSync(id, core) {
  if (!core) return null;
  const info = candidatePoolKey(id, core);
  if (!info) return null;
  const aim = aimFactsOf(id);
  const baseline = aim ? baselineSync() : null;
  // Keep the perf-friendly base key for cached list lookups, but include community-baseline/aim
  // review inputs so flag merges invalidate correctly when those derived facts change. Without aim
  // facts no baseline flags are merged, so building the baseline cache elsewhere (Match tab) must
  // not invalidate every already-built candidate pool.
  const baselineKey = aim && baseline ? baselineCache.key || '-' : '-';
  const key = `${info.key}|${REVIEW_FLAGS_VERSION}|${BASELINE_VERSION}|${baselineKey}|${aim ? 'a' : '-'}`;
  const hit = candidatePools.get(id);
  if (hit?.key === key) return hit.pool;
  const events = store.readEvents(id);
  const snapshots = readSnapshots(id);
  if (!events || !snapshots) return null;
  let pool = buildDemoCandidatePool({
    demoId: id,
    core,
    events,
    snapshots,
    moves: info.facts.moves,
    reactions: info.facts.reactions
  });
  if (aim && baseline) {
    const flags = deriveReviewEvents({ baseline, demoId: id, core, aim });
    if (flags.length) pool = mergeReviewFlags(pool, flags, { core, demoId: id, tickrate: core.tickrate || 64 });
  }
  candidatePools.set(id, { key, baseKey: info.key, pool });
  return pool;
}
// Fast path for list/refresh callers: reuse an already-built pool, never block on building one.
function candidatePoolCached(id, core) {
  if (!core) return null;
  const hit = candidatePools.get(id);
  if (!hit) return null;
  const info = candidatePoolKey(id, core);
  return info && hit.baseKey === info.key ? hit.pool : null;
}

async function candidatePoolOf(file, core) {
  const data = core || (await parseDemo(file));
  const id = store.idOf(file);
  const snap = snapshotMetaOf(id);
  if (!snap || snap.version !== SNAPSHOT_VERSION) {
    try {
      await demoSnapshots(file);
    } catch (e) {
      log('snapshots failed', path.basename(file), e.message);
    }
  }
  if (!store.readExtra(store.movesFile(id), MOVES_VERSION)) {
    try {
      await demoMoves(file);
    } catch (e) {
      log('moves failed', path.basename(file), e.message);
    }
  }
  const ready = candidatePoolSync(id, data);
  if (ready) return ready;
  const events = store.readEvents(id);
  if (!events) return [];
  const facts = killFactsOf(id, data);
  return buildDemoCandidatePool({
    demoId: id,
    core: data,
    events,
    snapshots: { version: 0, rows: [] },
    moves: facts.moves,
    reactions: facts.reactions
  });
}

function analysisFromPool(file, data, pool, steamid) {
  const id = steamid && (data.players.some(p => p.steamid === steamid) || data.rounds.some(r => r.roster?.[steamid])) ? steamid : null;
  const result = {
    path: file,
    map: data.map,
    server: data.server,
    rounds: data.rounds.length,
    players: data.players,
    playerFound: false
  };
  if (!id) return result;
  const ranked = pool ? rankForStack(pool, [id]) : [];
  const info = playerStats(data, id);
  const participant = participantsOf(data).find(p => p.steamid === id);
  return {
    ...result,
    playerFound: true,
    player: info.player || { steamid: id, name: participant?.name || id },
    stats: info.stats,
    score: matchScore(data, id),
    highlights: ranked.map(c => toHighlightView(c, { tickrate: data.tickrate || 64, clipTiming: ClipTiming.normalize(s().clipTiming) }))
  };
}

async function analysis(file, data, steamid) {
  const pool = steamid ? await candidatePoolOf(file, data) : [];
  return analysisFromPool(file, data, pool, steamid);
}

// Resolve a stored candidate id back to its presentation/recording view. Used by queue recording
// and by clip context/kill-time export instead of re-running the retired legacy detector.
async function candidateViewOf(file, data, candidateId) {
  const pool = await candidatePoolOf(file, data);
  const raw = pool.find(c => c.id === candidateId);
  if (!raw) return null;
  const ranked = rankForStack([raw], null);
  return toHighlightView(ranked[0], { tickrate: data.tickrate || 64, clipTiming: ClipTiming.normalize(s().clipTiming) });
}


// First-launch derived aggregates (profile/lobby/weapons) are computed from the stored demo facts
// and cached in derived.json. Warm them one demo per tick while the renderer loads its scripts so
// the first renderer requests hit the caches instead of blocking main on a cold multi-demo scan.
// Yields between demos so startup IPC stays responsive; fully idempotent with the handlers' caches.
function warmColdAggregates({ perf } = {}) {
  let list = [];
  const seen = new Set();
  try {
    for (const d of scanDemos()) {
      if (seen.has(d.id)) continue;
      seen.add(d.id);
      list.push(d);
    }
  } catch (e) {
    log('warmup: scan failed', e.message);
    return;
  }
  if (!list.length) return;
  const me = mySteamId();
  let phase = 0;
  let i = 0;
  const step = () => {
    try {
      if (phase === 0) {
        if (i >= list.length) {
          phase = 1;
          i = 0;
        } else {
          const d = list[i++];
          if (me) summaryOf(d.id, me);
        }
      } else if (phase === 1) {
        if (i >= list.length) {
          phase = 2;
          i = 0;
        } else {
          lobbyOf(list[i++].id);
        }
      } else if (phase === 2) {
        if (i >= list.length) {
          perf?.mark?.('main:warmup-done');
          return;
        }
        const d = list[i++];
        if (me) weaponTotalsOf(d.id, me);
      }
    } catch (e) {
      log('warmup:', e.message);
    }
    scheduleImmediate(step);
  };
  scheduleImmediate(step);
}

  return {
    demoFolders,
    matchDate,
    readCache,
    failMessage,
    parserHealthState,
    notifyParserHealth,
    emitParserHealth,
    parseDemo,
    demoTrack,
    geometryDir,
    meshFor,
    demoIntegrity,
    demoRounds,
    demoMoves,
    demoSnapshots,
    demoMeta,
    killFactsOf,
    demoData,
    replayPayload,
    heatOf,
    scanDemos,
    summaryOf,
    positionsOf,
    aimSummaryOf,
    deathsOf,
    lobbyOf,
    metaOf,
    deathCounts,
    weaponTotalsOf,
    fillRounds,
    aimBatchStatus,
    getAimBatch,
    runAimBatch,
    aimFactsOf,
    coreNameOf,
    roundsFailed,
    needsMoves,
    needsMeta,
    baselineSync,
    snapshotMetaOf,
    readSnapshots,
    candidatePoolKey,
    candidatePoolSync,
    candidatePoolCached,
    candidatePoolOf,
    analysisFromPool,
    analysis,
    candidateViewOf,
    warmColdAggregates
  };
}

module.exports = { createDemoService };
