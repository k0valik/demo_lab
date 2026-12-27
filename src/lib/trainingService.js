'use strict';

// Training/scenario lifecycle service (extracted from main.js): training dirs/history/scenarios,
// angle/mesh caches, GSI server, startTraining/startRecorder/finishTraining. Pure/injectable: main
// constructs one instance in app.whenReady; no Electron import here.

const defaultFs = require('fs');
const defaultPath = require('path');
const { Worker: DefaultWorker } = require('worker_threads');
const { DRILLS, anglePairs, angles, buildReps } = require('./drills');
const { Gsi, runTraining, runRecorder, newToken } = require('./training');
const { scoreOf } = require('./drillStats');
const { Scenarios, jigglePoints, aimPoint } = require('./scenarios');
const { loadGeometry } = require('./geometry');
const { geometryDirFor } = require('./runtimePaths');

const TRAINING_DEMOS_KEPT = 30;
// CS2 writes the sessions' demos next to the user's own (csgo/): never list or auto-read them as matches.
const TRAINING_DEMO = /^demolab_training_/i;
const DRILL_PAIRS_VERSION = 1;

function createTrainingService(ctx) {
  const {
    fs = defaultFs,
    path = defaultPath,
    Worker = DefaultWorker,
    getUserData,
    getSettings: s,
    updateSettings,
    getEnv,
    getStore,
    log,
    send,
    mySteamId,
    sessions,
    cs2Ownership,
    hlae,
    hlaeDir,
    syncFinishKey,
    getRecorder,
    getWatching,
    scanDemos,
    parseWorkerPath,
    loadMap,
    sleep = ms => new Promise(r => setTimeout(r, ms)),
    DRILLS: drills = DRILLS,
    anglePairs: pairsOf = anglePairs,
    angles: groupAngles = angles,
    buildReps: buildRepsFn = buildReps,
    Gsi: GsiClass = Gsi,
    runTraining: runTrainingFn = runTraining,
    runRecorder: runRecorderFn = runRecorder,
    newToken: newTokenFn = newToken,
    scoreOf: scoreOfFn = scoreOf,
    Scenarios: ScenariosClass = Scenarios,
    jigglePoints: jigglePointsFn = jigglePoints,
    aimPoint: aimPointFn = aimPoint,
    loadGeometry: loadGeometryFn = loadGeometry,
    geometryDirFor: geometryDirForFn = geometryDirFor
  } = ctx;

  // A session runs in the HLAE CS2 (lib/training.js) while a demo records it; once it ends the demo is
  // moved to <userData>/training/demos and read (lib/drillStats.js), and the result joins history.json
  // (the full engagement and death lists go to sessions/<id>.json).
  let training = null; // the running session: { plan, cancelled, status }
  let gsi = null;

  function trainingDir(...parts) {
    const dir = path.join(getUserData(), 'training');
    for (const d of ['sessions', 'demos']) fs.mkdirSync(path.join(dir, d), { recursive: true });
    return path.join(dir, ...parts);
  }
  let scenariosStore = null;
  const scenarios = () => scenariosStore || (scenariosStore = new ScenariosClass(trainingDir()));
  // Where players stand on a map in the user's demos ([x, y, z]): which floor a spot of the editor is on.
  function standPoints(map) {
    const out = [];
    for (const a of anglesOf(map).list) out.push(a.bot, a.me);
    return out;
  }
  function trainingHistory() {
    try {
      return JSON.parse(fs.readFileSync(trainingDir('history.json'), 'utf8'));
    } catch {
      return [];
    }
  }
  function saveHistory(list) {
    fs.writeFileSync(trainingDir('history.json'), JSON.stringify(list));
  }
  function workshopDir(id) {
    const dir = getEnv().cs2Dir && path.join(getEnv().cs2Dir, '..', '..', 'workshop', 'content', '730', id);
    return dir && fs.existsSync(dir) && fs.readdirSync(dir).some(f => /\.vpk$/i.test(f)) ? dir : null;
  }
  function gsiServer() {
    if (!gsi) {
      let t = s().training;
      if (!t.gsiToken) t = updateSettings({ training: { gsiToken: newTokenFn() } }).training;
      gsi = new GsiClass({ port: t.gsiPort, token: t.gsiToken, log });
    }
    return gsi;
  }

  // The kills of every demo usable as training angles (drills.js), per map. Read once per demo and
  // kept in derived.json; the grouped angles stay in memory until a new demo appears.
  let anglesCache = null;
  function anglePairsAll() {
    const me = mySteamId();
    const demos = scanDemos();
    const key = `${me}|${demos.length}|${demos[0]?.id || ''}`;
    if (anglesCache?.key === key) return anglesCache;
    const store = getStore();
    const byMap = new Map();
    const seen = new Set();
    for (const d of demos) {
      if (seen.has(d.id)) continue;
      seen.add(d.id);
      const k = `drill|${d.id}|${me}`;
      let v = store.derived(k, DRILL_PAIRS_VERSION);
      if (v === undefined) {
        const core = store.readCore(d.id);
        if (!core) continue;
        v = { map: core.map, pairs: pairsOf(core, me) };
        store.setDerived(k, DRILL_PAIRS_VERSION, v);
      }
      const e = byMap.get(v.map) || byMap.set(v.map, { demos: 0, pairs: [] }).get(v.map);
      e.demos++;
      for (const p of v.pairs) e.pairs.push(p);
    }
    anglesCache = { key, byMap, grouped: new Map() };
    return anglesCache;
  }
  function anglesOf(map) {
    const all = anglePairsAll();
    const e = all.byMap.get(map);
    if (!e) return { demos: 0, list: [] };
    if (!all.grouped.has(map)) all.grouped.set(map, groupAngles(e.pairs));
    return { demos: e.demos, list: all.grouped.get(map) };
  }
  function trainingMaps() {
    const out = [];
    for (const [map, e] of anglePairsAll().byMap) {
      if (!/^(de|cs)_/.test(map)) continue;
      out.push({ map, demos: e.demos, kills: e.pairs.length, mine: e.pairs.reduce((n, p) => n + p[6], 0) });
    }
    return out.sort((a, b) => b.demos - a.demos);
  }
  // The map's collision mesh when it's already on disk (Integrity downloads them): hides the start spots.
  let meshCache = null;
  function meshOf(map) {
    if (meshCache?.map !== map || !meshCache.geo) {
      let geo = null;
      try {
        geo = loadGeometryFn(path.join(getUserData(), 'geometry'), map);
      } catch (e) {
        log('training: mesh', e.message);
      }
      meshCache = { map, geo };
    }
    return meshCache.geo;
  }

  async function startTraining(req) {
    if (training) throw new Error('A training session is already running.');
    if (getRecorder()) throw new Error('A recording is running. Wait until it has finished.');
    if (getWatching()) throw new Error('CS2 is still busy with the previous request. Wait a moment.');
    if (!cs2Ownership.canClaim('training')) throw new Error('CS2 is still busy with the previous request. Wait a moment.');
    cs2Ownership.claim('training');
    let handedOff = false;
    try {
      if (!getEnv().csgoDir) throw new Error('CS2 installation not found. Set it in Settings.');
      const missing = hlae.missingFiles(hlaeDir());
      if (missing.length)
        throw new Error(
          `HLAE_MISSING: Training in CS2 needs HLAE, which is not installed or incomplete in ${hlaeDir()} (missing: ${missing.join(', ')}). Install it from Settings → Dependencies (Install / update recording components).`
        );
      const drill = req.drill;
      const def = drills[drill];
      if (!def) throw new Error('Unknown drill.');
      const cfg = s().training;
      const options = {
        weapon: req.weapon || cfg.weapon,
        botWeapon: req.botWeapon || cfg.botWeapon,
        difficulty: req.difficulty ?? cfg.difficulty,
        hsOnly: !!req.hsOnly,
        pistol: req.pistol || cfg.pistol,
        nades: Array.isArray(req.nades) ? req.nades : cfg.nades || [],
        armor: req.armor ?? cfg.armor
      };
      updateSettings({
        training: {
          weapon: options.weapon,
          botWeapon: options.botWeapon,
          difficulty: options.difficulty,
          pistol: options.pistol,
          nades: options.nades,
          armor: options.armor,
          source: req.source || cfg.source
        }
      });
      let map = req.map,
        parts = [],
        scenario = null,
        list = null,
        mix = null;
      if (drill === 'scenario' && req.mixMap) {
        // a map's mix: every scenario of the map, a random one each rep
        map = req.mixMap;
        list = scenarios()
          .list()
          .filter(x => x.map === map);
        if (!list.length) throw new Error(`No scenario on ${map} yet.`);
        mix = {
          reps: Math.max(1, Math.min(50, Math.round(req.reps || 10))),
          firstTo: Math.max(0, Math.min(16, Math.round(req.firstTo || 0))),
          seconds: 45
        };
        scenario = { id: `mix_${map}`, name: `${map.replace(/^de_/, '').replace(/^./, c => c.toUpperCase())} mix` };
      } else if (drill === 'scenario') {
        scenario = scenarios().get(req.scenarioId);
        if (!scenario) throw new Error('This scenario is gone.');
        map = scenario.map;
        if (req.reps) scenario.options.reps = Math.max(1, Math.min(50, Math.round(req.reps)));
      }
      if (drill === 'scenario') {
        const geo = meshOf(map);
        for (const x of list || [scenario]) for (const b of x.bots) b.jiggleAt = jigglePointsFn(geo, b);
        // one rep per scenario for the demo's reading (a rep is found by the start spot I land on)
        // Mix subsets vary at the same start spot: omit targets rather than score bots that weren't there.
        parts = [
          {
            drill,
            reps: (list || [scenario]).map(x => ({ me: x.me.pos, bots: list?.length > 1 ? [] : x.bots.map(b => b.pos), smokes: x.smokes }))
          }
        ];
      } else if (def.free) {
        map = def.map;
        if (!workshopDir(def.workshop))
          throw new Error(`WORKSHOP_MISSING: Subscribe to ${def.mapTitle} on the Steam Workshop first (Steam downloads it), then try again.`);
      } else {
        if (!/^[a-z0-9_]+$/i.test(map || '')) throw new Error('Pick a map.');
        const { list } = anglesOf(map);
        const geo = meshOf(map);
        const source = req.source || 'both';
        parts = [{ drill, reps: buildRepsFn(drill, list, { source, geo, max: Math.max(3, Math.min(30, req.count || 12)) }) }];
        if (!parts.length || !parts.some(p => p.reps.length))
          throw new Error(`Not enough kills on ${map} in your demos yet for this drill. Play or download a few matches on it.`);
      }
      const plan = { drill, map, source: req.source || 'both', options, parts, scenario, ...(list ? { scenarios: list, mix } : {}) };
      const g = gsiServer();
      try {
        await g.start();
      } catch (e) {
        log('training: game state server', e.message);
      }
      let gsiNew = false;
      try {
        gsiNew = g.install(getEnv().csgoDir);
      } catch (e) {
        log('training: could not install the game state config', e.message);
      }
      const run = { plan, cancelled: false, status: { drill, map, phase: 'starting', gsiNew } };
      training = run;
      syncFinishKey();
      const status = st => {
        run.status = { ...run.status, ...st, drill, map };
        send('training:update', run.status);
      };
      status({});
      (async () => {
        try {
          const session = await sessions.session();
          const res = await runTrainingFn(plan, {
            session,
            gsi: g,
            csgoDir: getEnv().csgoDir,
            log,
            status,
            cancelled: () => run.cancelled,
            loadMap: (m, cmd) => loadMap(session, m, cmd, () => run.cancelled)
          });
          // the practice server setup (lineups) has to be applied again after this
          sessions.viewer.map = null;
          sessions.viewer.demo = null;
          syncFinishKey();
          if (!res) return status({ phase: 'cancelled' });
          status({ phase: 'analyzing', message: 'Reading the training demo…' });
          status({ phase: 'done', result: await finishTraining(plan, res) });
        } catch (e) {
          log('training: failed', e.message);
          status({ phase: 'error', error: e.message });
        } finally {
          training = null;
          syncFinishKey();
          cs2Ownership.release('training');
          send('training:update', run.status);
        }
      })();
      handedOff = true;
      return true;
    } catch (error) {
      if (!handedOff) cs2Ownership.release('training');
      throw error;
    }
  }

  // Recording a scenario in CS2 (runRecorder): keys mark the bots and my start, the result is saved as a
  // scenario (or handed to the editor unsaved when it misses something) to fine-tune on the 2D map.
  async function startRecorder(map) {
    if (training) throw new Error('A training session is already running.');
    if (getRecorder()) throw new Error('A recording is running. Wait until it has finished.');
    if (getWatching()) throw new Error('CS2 is still busy with the previous request. Wait a moment.');
    if (!cs2Ownership.canClaim('scenarioRecord')) throw new Error('CS2 is still busy with the previous request. Wait a moment.');
    cs2Ownership.claim('scenarioRecord');
    let handedOff = false;
    try {
      if (!getEnv().csgoDir) throw new Error('CS2 installation not found. Set it in Settings.');
      if (!/^[a-z0-9_]+$/i.test(map || '')) throw new Error('Pick a map.');
      const missing = hlae.missingFiles(hlaeDir());
      if (missing.length)
        throw new Error(
          `HLAE_MISSING: Recording in CS2 needs HLAE, which is not installed or incomplete in ${hlaeDir()} (missing: ${missing.join(', ')}). Install it from Settings → Dependencies (Install / update recording components).`
        );
      const g = gsiServer();
      try {
        await g.start();
      } catch (e) {
        log('recorder: game state server', e.message);
      }
      let gsiNew = false;
      try {
        gsiNew = g.install(getEnv().csgoDir);
      } catch (e) {
        log('recorder: could not install the game state config', e.message);
      }
      const drill = 'record';
      const run = {
        plan: { drill, map },
        cancelled: false,
        discard: false,
        rec: { bots: [], me: null },
        status: { drill, map, phase: 'starting', gsiNew }
      };
      training = run;
      syncFinishKey();
      run.update = st => {
        run.status = { ...run.status, ...st, drill, map, list: run.rec.bots.map(b => ({ crouch: b.crouch, weapon: b.weapon })) };
        send('training:update', run.status);
      };
      run.update({});
      const bindsFile = trainingDir('binds.json');
      (async () => {
        let session;
        try {
          session = await sessions.session();
          const res = await runRecorderFn(run.plan, {
            session,
            gsi: g,
            log,
            status: run.update,
            cancelled: () => run.cancelled,
            rec: run.rec,
            loadMap: (m, cmd) => loadMap(session, m, cmd, () => run.cancelled),
            aim: (eye, pitch, yaw) => aimPointFn(meshOf(map), eye, pitch, yaw),
            binds: {
              pending: () => {
                try {
                  return JSON.parse(fs.readFileSync(bindsFile, 'utf8'));
                } catch {
                  return null;
                }
              },
              save: b => (b ? fs.writeFileSync(bindsFile, JSON.stringify(b)) : fs.rm(bindsFile, { force: true }, () => {}))
            }
          });
          sessions.viewer.map = null;
          sessions.viewer.demo = null;
          syncFinishKey();
          if (!res || run.discard) return run.update({ phase: 'cancelled' });
          if (!res.bots.length) return run.update({ phase: 'recorded', scenario: null });
          const draft = {
            map,
            name: `Recorded ${new Date().toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`,
            me: res.me,
            bots: res.bots,
            smokes: [],
            options: { reps: 10, seconds: 45 }
          };
          let scenario = draft,
            saved = false;
          if (res.me) {
            try {
              scenario = scenarios().save(draft);
              saved = true;
            } catch (e) {
              log('recorder: not saved', e.message);
            }
          }
          log(`recorder: ${res.bots.length} bots on ${map}${res.me ? '' : ', no start spot'}${saved ? ', saved' : ''}`);
          run.update({ phase: 'recorded', scenario, saved });
        } catch (e) {
          log('recorder: failed', e.message);
          run.update({ phase: 'error', error: e.message });
        } finally {
          // runRecorder restores the binds first; save the scenario before closing its CS2 session.
          if (session) {
            try {
              await sessions.stop({ timeoutMs: 1000 });
            } catch (e) {
              log('recorder: closing CS2 failed', e.message);
            }
          }
          training = null;
          syncFinishKey();
          cs2Ownership.release('scenarioRecord');
          // The terminal update was already sent above. Replaying it would reopen the editor.
        }
      })();
      handedOff = true;
      return true;
    } catch (error) {
      if (!handedOff) cs2Ownership.release('scenarioRecord');
      throw error;
    }
  }

  // Moves the session's demo out of csgo/, reads it and adds the result to the history.
  async function finishTraining(plan, res) {
    // GOTV's demo, else the client one; CS2 writes the end of a demo after it stops recording
    const files = [res.demo, res.demoPov].filter(Boolean).map(f => path.join(getEnv().csgoDir, f));
    let size = -1;
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      const now = files.map(f => (fs.existsSync(f) ? fs.statSync(f).size : -1)).join('|');
      if (now !== files.map(() => -1).join('|') && now === size) break;
      size = now;
    }
    const src = files.find(f => fs.existsSync(f) && fs.statSync(f).size > 0);
    if (!src) throw new Error(`CS2 did not save the training demo (${res.demo}). Nothing to read.`);
    log(`training: reading ${path.basename(src)}`);
    const id = Date.now().toString(36);
    const file = trainingDir('demos', `${id}.dem`);
    await fs.promises.copyFile(src, file);
    for (const f of files) fs.rm(f, { force: true }, () => {});
    const geoDir = geometryDirForFn({ userData: getUserData() });
    const data = await new Promise((resolve, reject) => {
      const w = new Worker(parseWorkerPath, {
        workerData: {
          mode: 'drill',
          file,
          me: mySteamId(),
          geometryDir: fs.existsSync(geoDir) ? geoDir : null,
          parts: plan.parts.length
            ? res.parts.map((p, i) => ({
                drill: p.drill,
                from: p.from,
                to: p.to,
                reps: plan.parts[i].reps.map(r => ({ me: r.me, bots: r.bots }))
              }))
            : null
        }
      });
      w.once('message', msg => {
        w.terminate();
        msg.ok ? resolve(msg.data) : reject(new Error(`Could not read the training demo: ${msg.error}`));
      });
      w.once('error', reject);
    });
    const strip = ({ engagements, deathList, ...m }) => m;
    const parts = (data.segments || []).map((m, i) => ({ ...res.parts[i], score: scoreOfFn(m.drill, m), metrics: strip(m) }));
    log(`training: ${data.repsFound} reps found in the demo`);
    const mapScore = res.runs.at(-1)?.score ?? (res.highscore ? Number(res.highscore.last_score) || null : null);
    const entry = {
      id,
      drill: plan.drill,
      map: plan.map,
      date: res.started,
      scenario: plan.scenario ? { id: plan.scenario.id, name: plan.scenario.name } : undefined,
      reps: res.reps?.length ? res.reps : undefined,
      seconds: data.seconds,
      source: plan.source,
      options: plan.options,
      score: scoreOfFn(plan.drill, data.total),
      metrics: strip(data.total),
      parts,
      runs: res.runs,
      mapScore,
      highscore: res.highscore?.scores?.slice(0, 10) || null,
      measured: data.measured
    };
    fs.writeFileSync(
      trainingDir('sessions', `${id}.json`),
      JSON.stringify({ ...entry, engagements: data.total.engagements, deaths: data.total.deathList })
    );
    const list = [...trainingHistory(), entry];
    saveHistory(list);
    // old demos go, their results stay
    const demos = fs
      .readdirSync(trainingDir('demos'))
      .filter(f => f.endsWith('.dem'))
      .sort();
    for (const f of demos.slice(0, Math.max(0, demos.length - TRAINING_DEMOS_KEPT)))
      fs.rm(trainingDir('demos', f), { force: true }, () => {});
    log(`training: ${plan.drill} on ${plan.map} done, score ${entry.score}`);
    return entry;
  }

  return {
    getTraining: () => training,
    trainingDir,
    scenarios,
    standPoints,
    trainingHistory,
    saveHistory,
    workshopDir,
    gsiServer,
    anglePairsAll,
    anglesOf,
    trainingMaps,
    meshOf,
    startTraining,
    startRecorder,
    finishTraining
  };
}

module.exports = { createTrainingService, TRAINING_DEMO, TRAINING_DEMOS_KEPT, DRILL_PAIRS_VERSION };
