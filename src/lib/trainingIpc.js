'use strict';

// Training/scenario IPC handlers (extracted from main.js). Thin registrar with injected services;
// channel names, payloads, capability gates and localized errors unchanged.

const crypto = require('crypto');
const { DRILLS, WARMUP, buildReps } = require('./drills');
const { SCORE_HOW } = require('./drillStats');
const scenarioCodes = require('./scenarios');
const { pickFloor } = scenarioCodes;
const { geometryDirFor } = require('./runtimePaths');

function registerTrainingIpc(ctx) {
  const {
    handle,
    fs,
    path,
    net,
    shell,
    log,
    requireCapability,
    trainingService,
    gallery,
    utility,
    getUserData
  } = ctx;
  const {
    trainingDir,
    scenarios,
    standPoints,
    trainingHistory,
    saveHistory,
    workshopDir,
    anglesOf,
    trainingMaps,
    meshOf,
    startTraining,
    startRecorder,
    getTraining
  } = trainingService;

  // ---- Training (lib/drills.js, lib/training.js, lib/drillStats.js)
  handle('training:info', () => ({
    drills: DRILLS,
    warmup: WARMUP,
    how: SCORE_HOW,
    maps: trainingMaps(),
    history: trainingHistory(),
    workshop: Object.fromEntries(
      Object.entries(DRILLS)
        .filter(([, d]) => d.workshop)
        .map(([id, d]) => [id, !!workshopDir(d.workshop)])
    ),
    status: getTraining()?.status || null
  }));
  handle('training:preview', ({ drill, map, source }) => {
    const { list, demos } = anglesOf(map);
    const reps = buildReps(drill, list, { source });
    return { demos, reps: reps.length, mine: reps.filter(r => r.tag === 'mine').length, bots: reps.reduce((n, r) => n + r.bots.length, 0) };
  });
  handle('training:start', plan => {
    requireCapability('recording', 'Training in CS2 is only supported on Windows.');
    return startTraining(plan);
  });
  handle('training:stop', () => {
    const training = getTraining();
    if (training) training.cancelled = true;
    return !!training;
  });
  handle('training:session', id => {
    if (!/^[a-z0-9]+$/.test(id)) throw new Error('Unknown training session.');
    try {
      return JSON.parse(fs.readFileSync(trainingDir('sessions', `${id}.json`), 'utf8'));
    } catch {
      throw new Error("This training session's details are gone.");
    }
  });
  handle('training:delete', id => {
    saveHistory(trainingHistory().filter(e => e.id !== id));
    for (const f of [trainingDir('sessions', `${id}.json`), trainingDir('demos', `${id}.dem`)]) fs.rm(f, { force: true }, () => {});
    return true;
  });
  // Scenarios made on the 2D map (lib/scenarios.js)
  handle('scenario:list', () => {
    const geoDir = geometryDirFor({ userData: getUserData() });
    return {
      items: scenarios().list(),
      meshes: fs.existsSync(geoDir)
        ? fs
            .readdirSync(geoDir)
            .filter(f => f.endsWith('.mesh'))
            .map(f => f.slice(0, -5))
        : []
    };
  });
  const scenarioKey = s => JSON.stringify(scenarioCodes.pack([s])[0]);
  handle('scenario:code', async ids => {
    const list = scenarios()
      .list()
      .filter(s => ids.includes(s.id))
      .slice(0, 100);
    if (!list.length) throw new Error('No scenario to share.');
    try {
      return await scenarioCodes.shortCode(list, {
        upload: file => gallery.upload(file, {}),
        cacheFile: path.join(utility.dir, 'scenario-codes.json')
      });
    } catch (e) {
      log('scenario: short code failed', e.message);
      return scenarioCodes.shareCode(list);
    }
  });
  handle('scenario:readCode', async text => {
    const keys = new Set(scenarios().list().map(scenarioKey));
    return (
      await scenarioCodes.readCodes(text, {
        fetchShort: async id => {
          const res = await net.fetch(`https://files.catbox.moe/${id}.json`, { signal: AbortSignal.timeout(20000) });
          if (!res.ok) throw new Error(`catbox.moe returned HTTP ${res.status}.`);
          const text = await res.text();
          if (text.length > 4 * 1048576) throw new Error('Scenario code is too big.');
          return JSON.parse(text);
        }
      })
    ).map(s => ({ ...s, dupe: keys.has(scenarioKey(s)) }));
  });
  handle('scenario:import', list => {
    const store = scenarios(),
      keys = new Set(store.list().map(scenarioKey));
    let n = 0;
    for (const input of (Array.isArray(list) ? list : []).slice(0, 100)) {
      const s = scenarioCodes.clean({ ...input, id: crypto.randomBytes(16).toString('hex'), created: Date.now() });
      const key = scenarioKey(s);
      if (keys.has(key)) continue;
      store.save(s);
      keys.add(key);
      n++;
    }
    return n;
  });
  handle('scenario:save', sc => scenarios().save(sc));
  handle('scenario:delete', id => scenarios().remove(id));
  handle('scenario:record', map => {
    requireCapability('recording', 'Recording a scenario in CS2 is only supported on Windows.');
    return startRecorder(map);
  });
  handle('scenario:recordStop', save => {
    const training = getTraining();
    if (training?.rec) {
      training.discard = !save;
      training.cancelled = true;
    }
    return !!training;
  });
  handle('scenario:recordRemove', i => {
    const training = getTraining();
    if (training?.rec) {
      training.rec.bots.splice(i, 1);
      training.update({});
    }
    return !!training;
  }); // The floor height at a point of the radar: { z, floors } (z null when neither the mesh nor the demos know).
  handle('scenario:floor', ({ map, x, y, near = null, lower = false, lowerBelow }) => {
    if (!/^[a-z0-9_]+$/i.test(map || '')) throw new Error('Unknown map.');
    return pickFloor(meshOf(map), x, y, { near, lower, lowerBelow, points: near == null ? standPoints(map) : [] });
  });
  handle('training:workshop', id => shell.openExternal(`steam://url/CommunityFilePage/${(DRILLS[id] || DRILLS.procedural).workshop}`));
}

module.exports = { registerTrainingIpc };
