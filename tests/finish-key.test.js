const test = require('node:test');
const assert = require('node:assert/strict');
const { createFinishKey, FINISH_KEY } = require('../src/lib/finishKey');

function setup({ training = null, watching = null, registerResult = true, stopError = false } = {}) {
  const registered = new Map();
  const logs = [];
  const stopped = [];
  const globalShortcut = {
    isRegistered: key => registered.has(key),
    register: (key, fn) => {
      if (!registerResult) return false;
      registered.set(key, fn);
      return true;
    },
    unregister: key => {
      registered.delete(key);
    }
  };
  const sessions = {
    viewer: { map: null, demo: null },
    isActive: () => !!sessions.viewer.session,
    stop: async () => {
      stopped.push(true);
      if (stopError) throw new Error('stop failed');
    }
  };
  let currentTraining = training;
  let currentWatching = watching;
  const key = createFinishKey({
    globalShortcut,
    sessions,
    getTraining: () => currentTraining,
    getWatching: () => currentWatching,
    log: (...parts) => logs.push(parts.join(' '))
  });
  return {
    key,
    registered,
    logs,
    stopped,
    sessions,
    setTraining: value => {
      currentTraining = value;
    },
    setWatching: value => {
      currentWatching = value;
    }
  };
}

test('F3 is registered only while a training session or practice CS2 is active', () => {
  const { key, registered, setTraining, sessions } = setup();
  key.sync();
  assert.equal(registered.has(FINISH_KEY), false);

  setTraining({ status: {} });
  key.sync();
  assert.equal(registered.has(FINISH_KEY), true);
  key.sync();
  assert.equal(registered.size, 1, 'already registered stays registered');

  setTraining(null);
  key.sync();
  assert.equal(registered.has(FINISH_KEY), false);

  sessions.viewer.map = 'de_mirage';
  sessions.viewer.session = {};
  key.sync();
  assert.equal(registered.has(FINISH_KEY), true);
  sessions.viewer.session = null;
  key.sync();
  assert.equal(registered.has(FINISH_KEY), false);
});

test('a failed F3 registration is logged without throwing', () => {
  const { key, logs, setTraining } = setup({ registerResult: false });
  setTraining({ status: {} });
  key.sync();
  assert.match(logs.join('\n'), /F3: could not take F3/);
});

test('finishNow cancels a training session or a scenario recording', async () => {
  const training = { cancelled: false, status: {} };
  const { key, setTraining } = setup({ training });
  await key.finishNow();
  assert.equal(training.cancelled, true);
  assert.equal('discard' in training, false);

  const recording = { cancelled: false, discard: true, rec: { bots: [] } };
  setTraining(recording);
  await key.finishNow();
  assert.equal(recording.cancelled, true);
  assert.equal(recording.discard, false);
});

test('finishNow closes an active practice session unless a watch request is opening', async () => {
  const { key, sessions, stopped, setWatching, logs } = setup();
  sessions.viewer.map = 'de_mirage';
  sessions.viewer.session = {};
  setWatching(Promise.resolve());
  await key.finishNow();
  assert.deepEqual(stopped, [], 'watch request keeps the session');

  setWatching(null);
  await key.finishNow();
  assert.deepEqual(stopped, [true]);

  const failing = setup({ stopError: true });
  failing.sessions.viewer.map = 'de_mirage';
  failing.sessions.viewer.session = {};
  await failing.key.finishNow();
  assert.match(failing.logs.join('\n'), /F3: closing CS2 failed stop failed/);
});
