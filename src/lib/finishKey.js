'use strict';

// F3 global shortcut (extracted from main.js): finishes what runs in CS2 without switching to
// DemoLab. A training session ends like its Finish / Stop button, a scenario recording like
// "Finish and edit", the lineup practice closes its CS2. Event-driven: registered only while one of
// them runs (F3 stays free for everything else meanwhile). Electron primitives are injected.

const FINISH_KEY = 'F3';

function createFinishKey({ globalShortcut, sessions, getTraining, getWatching, log = () => {} }) {
  async function finishNow() {
    const training = getTraining();
    if (training?.rec) {
      training.discard = false;
      training.cancelled = true;
      log('F3: recording finished');
    } else if (training) {
      training.cancelled = true;
      log('F3: training finished');
    } else if (sessions.viewer.map && sessions.isActive() && !getWatching()) {
      log('F3: practice closed');
      try {
        await sessions.stop();
      } catch (e) {
        log('F3: closing CS2 failed', e.message);
      }
    }
  }

  function sync() {
    const want = !!getTraining() || !!(sessions.viewer.map && sessions.isActive());
    const has = globalShortcut.isRegistered(FINISH_KEY);
    if (want && !has && !globalShortcut.register(FINISH_KEY, finishNow))
      log(`F3: could not take ${FINISH_KEY} (another app holds it)`);
    else if (!want && has) globalShortcut.unregister(FINISH_KEY);
  }

  return { FINISH_KEY, finishNow, sync };
}

module.exports = { createFinishKey, FINISH_KEY };
