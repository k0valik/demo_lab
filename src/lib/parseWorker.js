const { parentPort, workerData } = require('worker_threads');
const { extractDemo } = require('./demo');
const parser = require('./parserAdapter');
const { extractRounds } = require('./rounds');
const { extractKillMoves } = require('./killMoves');
const { extractSnapshots } = require('./highlightSnapshots');
const { extractTrack, packTrack, flightsHelper } = require('./track');
const { extractIntegrity, tickHelper } = require('./integrity');
const { loadGeometry } = require('./geometry');
const { analyzeSession } = require('./drillStats');
const { extractMeta } = require('./playerMeta');

// mode 'track': sample player positions for the 2D replay (needs the demo's core data).
// mode 'integrity': aim and visibility facts for the Integrity and Aim tabs (needs the core data too).
// mode 'rounds': money, loadouts and callouts per round (for demos read before that existed).
// mode 'moves': the killers' crosshair before each kill (killMoves.js, for demos read before that existed).
// mode 'snapshots': raw player state at kill ticks for highlight candidates, cached once per demo.
// mode 'ticks': helper of 'integrity', reads part of the ticks into shared memory (see integrity.js).
// mode 'flights': helper of 'track', reads the grenade flights (see track.js).
// mode 'meta': ranks and crosshair codes of the players (playerMeta.js, for demos read before that existed).
// mode 'drill': what happened in a training session's demo (drillStats.js).
// default: everything the app reads from every demo (core, events, rounds, moves).
if (workerData.mode === 'ticks') {
  tickHelper(workerData);
} else if (workerData.mode === 'flights') {
  flightsHelper(workerData);
} else if (workerData.mode === 'integrity') {
  try {
    const geometry = workerData.geometryDir ? loadGeometry(workerData.geometryDir, workerData.core.map) : null;
    const { aim, ...data } = extractIntegrity(workerData.file, workerData.core, {
      geometry,
      lowEnd: !!workerData.lowEnd,
      onProgress: p => parentPort.postMessage({ progress: p })
    });
    parentPort.postMessage({ ok: true, data, aim });
  } catch (err) {
    parentPort.postMessage({ ok: false, error: String((err && err.message) || err) });
  }
} else if (workerData.mode === 'track') {
  try {
    const buf = packTrack(extractTrack(workerData.file, workerData.core, { lowEnd: !!workerData.lowEnd }));
    parentPort.postMessage({ ok: true, data: buf });
  } catch (err) {
    parentPort.postMessage({ ok: false, error: String((err && err.message) || err) });
  }
} else if (workerData.mode === 'drill') {
  try {
    const map = parser.parseHeader(workerData.file).map;
    const geometry = workerData.geometryDir ? loadGeometry(workerData.geometryDir, map) : null;
    parentPort.postMessage({ ok: true, data: analyzeSession(workerData.file, { me: workerData.me, geometry, parts: workerData.parts }) });
  } catch (err) {
    parentPort.postMessage({ ok: false, error: String((err && err.message) || err) });
  }
} else if (workerData.mode === 'moves') {
  try {
    parentPort.postMessage({ ok: true, data: extractKillMoves(workerData.file, workerData.core, workerData.shots) });
  } catch (err) {
    parentPort.postMessage({ ok: false, error: String((err && err.message) || err) });
  }
} else if (workerData.mode === 'snapshots') {
  try {
    parentPort.postMessage({ ok: true, data: extractSnapshots(workerData.file, workerData.core) });
  } catch (err) {
    parentPort.postMessage({ ok: false, error: String((err && err.message) || err) });
  }
} else if (workerData.mode === 'meta') {
  try {
    parentPort.postMessage({ ok: true, data: extractMeta(workerData.file, workerData.core) });
  } catch (err) {
    parentPort.postMessage({ ok: false, error: String((err && err.message) || err) });
  }
} else if (workerData.mode === 'rounds') {
  try {
    parentPort.postMessage({ ok: true, data: extractRounds(workerData.file, workerData.core) });
  } catch (err) {
    parentPort.postMessage({ ok: false, error: String((err && err.message) || err) });
  }
} else {
  try {
    const data = extractDemo(workerData.file);
    // The round facts are extras: a demo whose money or callouts can't be read still gets its stats.
    try {
      data.rounds = extractRounds(workerData.file, data.core);
    } catch {}
    try {
      data.moves = extractKillMoves(workerData.file, data.core, data.events.shots);
    } catch {}
    try {
      data.snapshots = extractSnapshots(workerData.file, data.core);
    } catch {}
    try {
      data.meta = extractMeta(workerData.file, data.core);
    } catch {}
    parentPort.postMessage({ ok: true, data });
  } catch (err) {
    // The header usually still reads fine and tells us which map/mode broke the parser.
    let map = null;
    let header = null;
    try {
      const h = parser.parseHeader(workerData.file);
      map = h.map;
      header = { map: h.map, patchVersion: h.patchVersion, gameDirectory: h.gameDirectory, demoVersion: h.demoVersion };
    } catch {}
    parentPort.postMessage({ ok: false, error: String((err && err.message) || err), map, header });
  }
}
