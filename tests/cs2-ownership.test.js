const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { OWNER_MODES, ACTIVE_MODES, createCs2Ownership } = require('../src/lib/cs2Ownership');
const { createAssetBridge } = require('../src/lib/recordingAssetBridge');

test('CS2 ownership exposes the single-owner lifecycle modes and starts idle', () => {
  assert.deepEqual(OWNER_MODES, ['idle', 'watch', 'practice', 'training', 'scenarioRecord', 'recording', 'assetUpdate']);
  assert.deepEqual(ACTIVE_MODES, ['watch', 'practice', 'training', 'scenarioRecord', 'recording', 'assetUpdate']);
  const ownership = createCs2Ownership();
  assert.equal(ownership.mode, 'idle');
  assert.equal(ownership.current(), 'idle');
  assert.equal(ownership.isIdle(), true);
  assert.equal(ownership.isBusy(), false);
  assert.equal(ownership.canClaim('idle'), false);
  assert.equal(ownership.canClaim('recording'), true);
  assert.throws(() => ownership.claim('idle'), /Cannot claim idle/);
  assert.throws(() => ownership.claim('bogus'), /Unknown CS2 owner mode/);
  assert.throws(() => ownership.release('watch'), /CS2 is idle/);
  assert.equal(ownership.release(), 'idle');
});

test('every mode claims from idle and releases cleanly', () => {
  for (const mode of ACTIVE_MODES) {
    const ownership = createCs2Ownership();
    assert.equal(ownership.claim(mode), mode);
    assert.equal(ownership.mode, mode);
    assert.equal(ownership.is(mode), true);
    assert.equal(ownership.isIdle(), false);
    assert.equal(ownership.isBusy(), true);
    assert.equal(ownership.canClaim(mode), false);
    assert.equal(ownership.assert(mode), mode);
    assert.throws(() => ownership.assertIdle(), error => error.code === 'CS2_OWNER_BUSY' && error.owner === mode);
    assert.equal(ownership.release(mode), mode);
    assert.equal(ownership.isIdle(), true);
    assert.equal(ownership.assertIdle(), true);
  }
});

test('ownership matrix: no two owners can claim at the same time', () => {
  for (const ownerMode of ACTIVE_MODES) {
    for (const requested of ACTIVE_MODES) {
      const ownership = createCs2Ownership();
      ownership.claim(ownerMode);
      assert.throws(
        () => ownership.claim(requested),
        error => {
          assert.equal(error.code, 'CS2_OWNER_CONFLICT');
          assert.equal(error.owner, ownerMode);
          assert.equal(error.requested, requested);
          return true;
        },
        `${requested} must not claim while ${ownerMode} owns CS2`
      );
      assert.equal(ownership.canClaim(requested), false);
      assert.throws(() => ownership.assertCanClaim(requested), error => error.code === 'CS2_OWNER_CONFLICT');
      assert.equal(ownership.mode, ownerMode, 'failed claims leave the current owner unchanged');
      if (requested !== ownerMode) {
        assert.throws(() => ownership.release(requested), /Cannot release/);
        assert.equal(ownership.mode, ownerMode);
      }
      assert.equal(ownership.release(), ownerMode);
      assert.equal(ownership.mode, 'idle');
      assert.equal(ownership.canClaim(requested), true);
    }
  }
});

test('record vs training/watch/practice/scenarioRecord/assetUpdate conflicts follow the guard rules', () => {
  for (const other of ['training', 'watch', 'practice', 'scenarioRecord', 'assetUpdate']) {
    const ownership = createCs2Ownership();
    ownership.claim(other);
    assert.throws(() => ownership.claim('recording'), error => error.code === 'CS2_OWNER_CONFLICT' && error.owner === other);
    ownership.assert(other);
    ownership.release(other);
    assert.equal(ownership.claim('recording'), 'recording');
    assert.equal(ownership.is('recording'), true);
    assert.throws(
      () => ownership.claim(other),
      error => error.code === 'CS2_OWNER_CONFLICT' && error.owner === 'recording',
      `${other} must be rejected while recording`
    );
    ownership.release('recording');
  }
  // training and scenarioRecord are mutually exclusive and both reject any other active owner.
  for (const active of ACTIVE_MODES) {
    for (const target of ['training', 'scenarioRecord']) {
      const ownership = createCs2Ownership();
      if (active !== target) {
        ownership.claim(active);
        assert.throws(() => ownership.claim(target), error => error.code === 'CS2_OWNER_CONFLICT');
        ownership.release(active);
      }
    }
  }
});

test('asset update claim/release uses the same ownership state and keeps CS2 pid safety', async () => {
  const ownership = createCs2Ownership();
  let pids = [];
  let duringUpdate = null;
  const bridge = createAssetBridge({
    getSettings: () => ({}),
    getEnv: () => ({}),
    getUserData: () => '/userdata',
    getResourcesPath: () => '/resources',
    getPlatform: () => 'win32',
    repoRoot: '/repo',
    hlae: {},
    getHlaeDir: () => '/hlae',
    getFfmpegFound: () => '/ffmpeg',
    refreshFfmpeg: () => {},
    getRecordingActive: () => ownership.is('recording'),
    getCs2Running: () => ownership.isBusy() || pids.length > 0,
    claimUpdate: () => {
      if (!ownership.canClaim('assetUpdate')) throw new Error('Close CS2 before updating recording assets.');
      ownership.claim('assetUpdate');
      return () => ownership.release('assetUpdate');
    },
    assetOps: {
      async status() {
        return { assetsDir: '/userdata', hlae: {}, ffmpeg: {}, pov: {} };
      },
      async update() {
        duringUpdate = ownership.mode;
        assert.equal(ownership.canClaim('watch'), false);
        assert.equal(ownership.canClaim('recording'), false);
        assert.equal(ownership.canClaim('training'), false);
        return { assetsDir: '/userdata', hlae: {}, ffmpeg: {}, pov: {}, updated: ['ffmpeg'], skipped: [] };
      }
    }
  });

  await bridge.update({ asset: 'ffmpeg' });
  assert.equal(duringUpdate, 'assetUpdate');
  assert.equal(ownership.mode, 'idle', 'ownership is released after the update');

  pids = [77];
  await assert.rejects(() => bridge.update({ asset: 'ffmpeg' }), /Close CS2 before updating recording assets/);
  assert.equal(ownership.mode, 'idle');
  pids = [];

  ownership.claim('recording');
  await assert.rejects(() => bridge.update({ asset: 'hlae' }), /Wait until the recording is finished/);
  ownership.release('recording');

  ownership.claim('training');
  await assert.rejects(() => bridge.update({ asset: 'hlae' }), /Close CS2 before updating recording assets/);
  ownership.release('training');
});

test('main wires the single-owner guard, awaited viewer stop and consistent CS2-running checks', () => {
  const main = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');
  const appIpc = fs.readFileSync(path.join(__dirname, '../src/lib/appIpc.js'), 'utf8');
  const recIpc = fs.readFileSync(path.join(__dirname, '../src/lib/recordingIpc.js'), 'utf8');
  const sessionIpc = fs.readFileSync(path.join(__dirname, '../src/lib/sessionIpc.js'), 'utf8');
  const trainingService = fs.readFileSync(path.join(__dirname, '../src/lib/trainingService.js'), 'utf8');
  const finishKey = fs.readFileSync(path.join(__dirname, '../src/lib/finishKey.js'), 'utf8');
  const record = recIpc.slice(recIpc.indexOf("handle('record:start'"), recIpc.indexOf("handle('record:cancel'"));
  assert.match(record, /cs2Ownership\.is\('training'\)/);
  assert.match(record, /cs2Ownership\.is\('scenarioRecord'\)/);
  assert.match(record, /cs2Ownership\.claim\('recording'\)/);
  assert.match(record, /await sessions\.stop\(\{ timeoutMs: 1500 \}\)/);
  assert.ok(record.indexOf('await sessions.stop') < record.indexOf('runRecording('), 'viewer session stops before sidecar start');
  assert.match(record, /cs2Ownership\.release\('recording'\)/);
  assert.doesNotMatch(record, /viewer\?\.session\.sock\?\.destroy\(\)/);
  assert.doesNotMatch(record, /viewer = null/);

  const watch = sessionIpc.slice(sessionIpc.indexOf("handle('demo:watch'"), sessionIpc.indexOf("handle('practice:goto'"));
  assert.match(watch, /cs2Ownership\.is\('practice'\)/);
  assert.match(watch, /cs2Ownership\.claim\('watch'\)/);
  assert.match(watch, /setWatching\(open\)/);
  assert.match(watch, /prepareWatchCommands\(/);
  assert.match(watch, /sessions\.session\(\)/);

  const practice = sessionIpc.slice(sessionIpc.indexOf("handle('practice:goto'"), sessionIpc.indexOf('\n}\n\nmodule.exports'));
  assert.match(practice, /cs2Ownership\.canClaim\('practice'\)/);
  assert.match(practice, /cs2Ownership\.claim\('practice'\)/);
  assert.match(practice, /setWatching\(open\)/);
  assert.match(practice, /preparePracticeLoadCommands\(\)/);
  assert.match(practice, /preparePracticeServerCommands\(side\)/);
  assert.match(practice, /preparePracticeGotoCommands\(/);

  const training = trainingService.slice(
    trainingService.indexOf('async function startTraining('),
    trainingService.indexOf('async function startRecorder(')
  );
  assert.match(training, /cs2Ownership\.canClaim\('training'\)/);
  assert.match(training, /cs2Ownership\.claim\('training'\)/);
  assert.match(training, /sessions\.session\(\)/);
  assert.match(training, /cs2Ownership\.release\('training'\)/);
  // Claim is synchronous immediately after canClaim, before any await/GSI work; sync errors release.
  const trainingClaim = training.indexOf("cs2Ownership.claim('training')");
  const trainingCan = training.indexOf("cs2Ownership.canClaim('training')");
  assert(trainingCan >= 0 && trainingClaim > trainingCan, 'training claims after canClaim');
  assert.equal(/\bawait\b/.test(training.slice(trainingCan, trainingClaim)), false, 'no await between canClaim and claim');
  assert(trainingClaim < training.indexOf('gsiServer()'), 'training claims before gsiServer start');
  assert(trainingClaim < training.indexOf('await g.start()'), 'training claims before GSI start await');
  assert(trainingClaim < training.indexOf('g.install('), 'training claims before GSI install');
  assert.match(training, /catch \(error\) \{[\s\S]*?cs2Ownership\.release\('training'\);[\s\S]*?throw error;/);

  const recorder = trainingService.slice(
    trainingService.indexOf('async function startRecorder('),
    trainingService.indexOf('// Moves the session')
  );
  assert.match(recorder, /cs2Ownership\.canClaim\('scenarioRecord'\)/);
  assert.match(recorder, /cs2Ownership\.claim\('scenarioRecord'\)/);
  assert.match(recorder, /await sessions\.stop\(\{ timeoutMs: 1000 \}\)/);
  assert.match(recorder, /cs2Ownership\.release\('scenarioRecord'\)/);
  const recorderClaim = recorder.indexOf("cs2Ownership.claim('scenarioRecord')");
  const recorderCan = recorder.indexOf("cs2Ownership.canClaim('scenarioRecord')");
  assert(recorderCan >= 0 && recorderClaim > recorderCan, 'scenario record claims after canClaim');
  assert.equal(/\bawait\b/.test(recorder.slice(recorderCan, recorderClaim)), false, 'no await between canClaim and claim');
  assert(recorderClaim < recorder.indexOf('gsiServer()'), 'scenario record claims before gsiServer start');
  assert(recorderClaim < recorder.indexOf('await g.start()'), 'scenario record claims before GSI start await');
  assert(recorderClaim < recorder.indexOf('g.install('), 'scenario record claims before GSI install');
  assert.match(recorder, /catch \(error\) \{[\s\S]*?cs2Ownership\.release\('scenarioRecord'\);[\s\S]*?throw error;/);

  assert.match(main, /function isCs2Running\(\) \{\s*return cs2Ownership\.isBusy\(\) \|\| sessions\.isActive\(\) \|\| hlae\.cs2Pids\(\)\.length > 0;/);
  assert.match(appIpc, /cs2Running: isCs2Running\(\)/);
  assert.match(main, /isGameRunning: \(\) => isCs2Running\(\)/);
  assert.match(main, /getCs2Running: \(\) => isCs2Running\(\)/);
  assert.match(main, /claimUpdate: \(\) => \{/);
  assert.match(main, /app\.on\('window-all-closed', async \(\) => \{[\s\S]*?await sessions\.stop\(\{ timeoutMs: 1500 \}\)/);
  const finish = finishKey.slice(finishKey.indexOf('async function finishNow('), finishKey.indexOf('function sync('));
  assert.match(finish, /await sessions\.stop\(\)/);
  assert.match(finish, /sessions\.isActive\(\)/);
  assert.match(main, /createTrainingService\(/);
  assert.match(main, /createFinishKey\(/);
});
