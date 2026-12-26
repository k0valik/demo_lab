const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createCs2Ownership } = require('../src/lib/cs2Ownership');
const { createTrainingService } = require('../src/lib/trainingService');
const { createFinishKey } = require('../src/lib/finishKey');

async function record({ me = { pos: [0, 0, 0], yaw: 0 }, bots = [{}], discard = false, error = false, quitError = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-recorder-'));
  const events = [];
  const updates = [];
  let finish;
  const finished = new Promise(resolve => {
    finish = resolve;
  });
  const session = {
    quit: async options => {
      events.push('quit');
      assert.equal(options.timeoutMs, 1000);
      assert(service.getTraining(), 'keep the session busy until shutdown completes');
      setImmediate(() => finish(updates.at(-1)));
      if (quitError) throw new Error('quit failed');
    }
  };
  const viewer = { session, demo: null, map: null };
  const sessions = {
    viewer,
    session: async () => session,
    stop: async options => {
      viewer.session = null;
      await session.quit(options);
      return true;
    },
    isActive: () => !!viewer.session
  };
  const registered = new Map();
  const globalShortcut = {
    isRegistered: key => registered.has(key),
    register: (key, fn) => {
      registered.set(key, fn);
      return true;
    },
    unregister: key => {
      registered.delete(key);
    }
  };
  const settings = {
    get: () => ({ training: { gsiToken: 'tok', gsiPort: 3792 } }),
    update: patch => ({ ...settings.get(), ...patch })
  };
  class FakeGsi {
    async start() {}
    install() {
      return false;
    }
  }
  class FakeScenarios {
    save(draft) {
      events.push('save');
      return draft;
    }
    list() {
      return [];
    }
    get() {
      return null;
    }
    remove() {}
  }
  let service;
  let finishKey;
  service = createTrainingService({
    getUserData: () => dir,
    getSettings: () => settings.get(),
    updateSettings: patch => settings.update(patch),
    getEnv: () => ({ csgoDir: 'csgo' }),
    getStore: () => ({}),
    log: () => {},
    send: (_name, status) => {
      updates.push(status);
    },
    mySteamId: () => 'me',
    sessions,
    cs2Ownership: createCs2Ownership(),
    hlae: { missingFiles: () => [] },
    hlaeDir: () => 'hlae',
    syncFinishKey: () => finishKey.sync(),
    getRecorder: () => null,
    getWatching: () => false,
    scanDemos: () => [],
    parseWorkerPath: '/fake/parseWorker.js',
    loadMap: async () => {},
    sleep: async () => {},
    Gsi: FakeGsi,
    Scenarios: FakeScenarios,
    runRecorder: async (_plan, io) => {
      const training = service.getTraining();
      training.rec = { me, bots };
      finishKey.finishNow();
      assert.equal(io.cancelled(), true, 'F3 finishes the active recording');
      training.discard = discard;
      events.push('restore binds');
      if (error) throw new Error('recording failed');
      return { me, bots };
    }
  });
  finishKey = createFinishKey({
    globalShortcut,
    sessions,
    getTraining: () => service.getTraining(),
    getWatching: () => false,
    log: () => {}
  });
  try {
    await service.startRecorder('de_mirage');
    const status = await finished;
    assert.equal(
      updates.filter(st => ['recorded', 'cancelled', 'error'].includes(st.phase)).length,
      1,
      'send the result once when finishing, without replaying it after CS2 closes'
    );
    assert.equal(service.getTraining(), null);
    assert.equal(sessions.viewer.session, null, 'release the closed viewer session');
    return { events, status };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('F3 saves the scenario after restoring binds, then closes CS2', async () => {
  const { events, status } = await record();
  assert.deepEqual(events, ['restore binds', 'save', 'quit']);
  assert.equal(status.phase, 'recorded');
  assert.equal(status.saved, true);
});

test('incomplete and discarded recordings also close CS2', async () => {
  for (const options of [{ me: null }, { bots: [] }, { discard: true }]) {
    const { events } = await record(options);
    assert.deepEqual(events, ['restore binds', 'quit']);
  }
});

test('recorder errors still close CS2', async () => {
  const { events, status } = await record({ error: true });
  assert.deepEqual(events, ['restore binds', 'quit']);
  assert.equal(status.phase, 'error');
});

test('a shutdown failure preserves the saved scenario and releases the session', async () => {
  const { status } = await record({ quitError: true });
  assert.equal(status.phase, 'recorded');
  assert.equal(status.saved, true);
});
