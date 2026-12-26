const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runRecording, RecordingRun, Cancelled, finalizeJob, safeName } = require('../src/lib/recordingRun');

const fixture = path.join(__dirname, 'fixtures', 'fake-recording-engine.js');

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function fakeFfmpeg({
  encodeError = false,
  concatFailOn = null,
  probeResult = { duration: 12.5, width: 1280, height: 720, fps: 30 }
} = {}) {
  const calls = { concat: [], encode: [], thumb: [], probe: [] };
  return {
    calls,
    path: 'fake-ffmpeg',
    async concat(inputs, output) {
      calls.concat.push({ inputs: [...inputs], output });
      if (typeof concatFailOn === 'function' && concatFailOn(inputs)) throw new Error('concat failed');
      fs.writeFileSync(
        output,
        inputs.map(file => fs.readFileSync(file, 'utf8')).join('+')
      );
    },
    async encodeClip(input, output, opts) {
      calls.encode.push({ input, output, opts });
      if (encodeError) throw new Error('encode failed');
      fs.copyFileSync(input, output);
      return { width: 1280, height: 720, fps: 30, videoKbps: 5000, bytes: 123456, kept: false };
    },
    async probe(file) {
      calls.probe.push(file);
      return probeResult;
    },
    async thumbnail(input, output, at) {
      calls.thumb.push({ input, output, at });
      fs.mkdirSync(path.dirname(output), { recursive: true });
      fs.writeFileSync(output, 'thumb');
    }
  };
}

function makeJob(overrides = {}) {
  return {
    demoPath: path.join('/demos', 'match one.dem'),
    demoId: 'demo-1',
    demoDate: Date.UTC(2026, 0, 2, 12, 0, 0),
    map: 'de_mirage',
    player: { steamid: '76561197991925227', name: 'KÁZSÉ♿', slot: 3, accountId: 31659499 },
    highlight: {
      id: 'cand-1',
      candidateId: 'cand-1',
      title: '3K',
      round: 7,
      side: 'T',
      score: 80,
      duration: 4.5,
      tags: [{ label: '3K' }, { label: 'headshot' }],
      weapons: ['AK-47'],
      segments: [
        { start: 1000, end: 1300 },
        { start: 1400, end: 1700 }
      ],
      kills: [
        { tick: 1100, victim: 'Victim', weapon: 'AK-47', headshot: true },
        { tick: 1500, victim: 'Victim 2', weapon: 'M4A4', headshot: false }
      ]
    },
    ...overrides
  };
}

function setupEnv(scenario, extra = {}) {
  const root = tempDir('demolab-run-');
  const outputDir = path.join(root, 'clips');
  const workRoot = path.join(root, 'work');
  const dumpFile = path.join(root, 'request.json');
  const ffmpeg = extra.ffmpeg || fakeFfmpeg(extra.ffmpegOpts);
  const settings = {
    outputDir,
    hlae: { width: 1920, height: 1080, fps: 60, path: '/hlae' },
    commands: { setup: 'cl_drawhud 1; cl_draw_only_deathnotices 0' },
    keepRaw: false,
    targetMB: 0,
    videoSize: { minHeight: 360, minFps: 30 },
    ...(extra.settings || {})
  };
  const env = { cs2Dir: '/CS2', csgoDir: '/CS2/game/csgo' };
  const paths = {
    ffmpegPath: '/ffmpeg/ffmpeg',
    hlaeDir: '/hlae',
    workRoot,
    enginePath: process.execPath,
    engineArgs: [fixture, scenario],
    engineEnv: { FAKE_ENGINE_DUMP: dumpFile },
    ...(extra.paths || {})
  };
  const cleanup = () => fs.rmSync(root, { recursive: true, force: true });
  return { root, outputDir, workRoot, dumpFile, ffmpeg, settings, env, paths, cleanup };
}

test('runRecording maps request, forwards events and finalizes multi-segment clips', async () => {
  const setup = setupEnv('happy');
  const emits = [];
  try {
    const jobs = [
      makeJob({ video: { height: 720, fps: 30 } }),
      makeJob({
        demoPath: path.join('/demos', 'match two.dem'),
        demoId: 'demo-2',
        map: 'de_inferno',
        player: { steamid: '76561198000000000', name: 'Second "Player";', slot: null, accountId: 39734272 },
        highlight: {
          id: 'cand-2',
          candidateId: 'cand-2',
          title: 'Clutch',
          round: 4,
          side: 'CT',
          score: 60,
          duration: 2,
          tags: [{ label: 'clutch' }],
          weapons: ['AWP'],
          segments: [{ start: 200, end: 400 }],
          kills: [{ tick: 300, victim: 'Victim 3', weapon: 'AWP', headshot: false }]
        }
      })
    ];
    const controller = runRecording({
      jobs,
      settings: setup.settings,
      env: setup.env,
      emit: update => emits.push(update),
      paths: setup.paths,
      ffmpegImpl: setup.ffmpeg
    });
    const clips = await controller.done;

    const request = JSON.parse(fs.readFileSync(setup.dumpFile, 'utf8'));
    assert.equal(request.options.autoStart, true);
    assert.deepEqual(request.options.setupCommands, ['cl_drawhud 1', 'cl_draw_only_deathnotices 0']);
    assert.equal(request.hlae.width, 1920);
    assert.equal(request.jobs[0].player.slot, 3);
    assert.equal(request.jobs[1].player.slot, 0);
    assert.equal(request.jobs[0].clips.length, 2);
    assert.equal(request.jobs[1].clips.length, 1);
    assert.deepEqual(request.jobs[0].clips[0].preset, { id: 'pov-only', effects: {} });
    assert.deepEqual(request.jobs[1].clips[0].preset, { id: 'pov-only', effects: {} });

    assert.equal(clips.length, 2);
    for (const clip of clips) {
      assert.equal(clip.kind, 'clip');
      assert(fs.existsSync(clip.file));
      assert(fs.existsSync(clip.thumb));
      assert.equal(clip.width, 1280);
      assert.equal(clip.height, 720);
      assert.equal(clip.fps, 30);
      assert.equal(clip.presetId, 'pov-only');
      assert.equal(clip.presetVersion, 4);
      assert.deepEqual(clip.presetEffects, {});
    }
    assert.equal(fs.readFileSync(clips[0].file, 'utf8'), 'part:job-1:clip-1-1+part:job-1:clip-1-2');
    assert.equal(fs.readFileSync(clips[1].file, 'utf8'), 'part:job-2:clip-2');
    assert.match(path.basename(clips[0].file), /^2026-01-02 mirage R7 3K\.mp4$/);
    assert.equal(clips[0].candidateId, 'cand-1');
    assert.equal(clips[0].player, 'KÁZSÉ♿');
    assert.equal(clips[0].demo, 'match one.dem');
    assert.deepEqual(clips[0].tags, ['3K', 'headshot']);
    assert.deepEqual(clips[0].killWeapons, ['AK-47', 'M4A4']);
    assert.equal(clips[0].kills.length, 2);
    assert.deepEqual(clips[0].kills[0], { t: 1.56, victim: 'Victim', weapon: 'AK-47', headshot: true });
    assert.equal(clips[1].player, 'Second "Player";'); // metadata preserves the job player, no request mutation

    assert.equal(setup.ffmpeg.calls.concat.length, 2);
    assert.equal(setup.ffmpeg.calls.concat[0].inputs.length, 2);
    assert.equal(setup.ffmpeg.calls.concat[1].inputs.length, 1);
    assert.equal(setup.ffmpeg.calls.encode.length, 1, 'only the job with a manual video override encodes');
    assert.equal(setup.ffmpeg.calls.encode[0].opts.height, 720);
    assert.equal(setup.ffmpeg.calls.thumb.length, 2);

    assert(emits.some(u => u.step && /Recording 1\/1/.test(u.step)));
    assert(emits.some(u => u.progress === 0.4 && u.clipIndex === 0 && /Recording 1\/1/.test(u.step)));
    assert(emits.some(u => u.log === 'POV target: test'));
    assert(emits.some(u => u.log === 'Warning: test warning'));
    assert(emits.some(u => u.step === 'Processing clip 1/2…'));
    assert(emits.some(u => u.step && u.step.startsWith('Encoding "3K"')));
    assert(emits.some(u => u.log && /^All done in/.test(u.log)));

    assert.equal(fs.existsSync(setup.workRoot) && fs.readdirSync(setup.workRoot).length > 0, false);
  } finally {
    setup.cleanup();
  }
});

test('runRecording passes presets to the sidecar request and keeps them in clip metadata', async () => {
  const setup = setupEnv('happy');
  try {
    const jobs = [
      makeJob({ preset: 'frag-pop' }),
      makeJob({
        demoId: 'demo-2',
        highlight: {
          ...makeJob().highlight,
          id: 'cand-2',
          candidateId: 'cand-2',
          preset: { id: 'my-look', effects: { slowmo: true, flashColor: 'gold', unknown: true } }
        }
      })
    ];
    const controller = runRecording({
      jobs,
      settings: setup.settings,
      env: setup.env,
      emit: () => {},
      paths: setup.paths,
      ffmpegImpl: setup.ffmpeg
    });
    const clips = await controller.done;
    const request = JSON.parse(fs.readFileSync(setup.dumpFile, 'utf8'));
    assert.deepEqual(
      request.jobs[0].clips.map(clip => clip.preset),
      [
        { id: 'frag-pop', effects: { slowmo: true, killFlash: true, flashColor: 'pink', hsZoom: true } },
        { id: 'frag-pop', effects: { slowmo: true, killFlash: true, flashColor: 'pink', hsZoom: true } }
      ]
    );
    assert.deepEqual(request.jobs[1].clips[0].preset, {
      id: 'my-look',
      effects: { slowmo: true, flashColor: 'gold' }
    });
    assert.equal(clips[0].presetId, 'frag-pop');
    assert.equal(clips[0].presetVersion, 4);
    assert.deepEqual(clips[0].presetEffects, { slowmo: true, killFlash: true, flashColor: 'pink', hsZoom: true });
    assert.equal(clips[1].presetId, 'my-look');
    assert.deepEqual(clips[1].presetEffects, { slowmo: true, flashColor: 'gold' });
  } finally {
    setup.cleanup();
  }
});

test('runRecording forwards Slice 5 preset effects and keeps presetVersion 4 in clip metadata', async () => {
  const setup = setupEnv('happy');
  try {
    const jobs = [
      makeJob({ preset: 'cinematic-pop' }),
      makeJob({
        demoId: 'demo-2',
        highlight: { ...makeJob().highlight, id: 'cand-2', candidateId: 'cand-2', preset: 'potato-pop' }
      })
    ];
    const controller = runRecording({
      jobs,
      settings: setup.settings,
      env: setup.env,
      emit: () => {},
      paths: setup.paths,
      ffmpegImpl: setup.ffmpeg
    });
    const clips = await controller.done;
    const request = JSON.parse(fs.readFileSync(setup.dumpFile, 'utf8'));
    const cinematicEffects = { slowmo: true, killFlash: true, motionBlur: 'cinematic', viewmodelFov: 60 };
    assert.deepEqual(
      request.jobs[0].clips.map(clip => clip.preset),
      [
        { id: 'cinematic-pop', effects: cinematicEffects },
        { id: 'cinematic-pop', effects: cinematicEffects }
      ]
    );
    assert.deepEqual(request.jobs[1].clips[0].preset, { id: 'potato-pop', effects: { potato: true } });
    assert.equal(clips[0].presetId, 'cinematic-pop');
    assert.equal(clips[0].presetVersion, 4);
    assert.deepEqual(clips[0].presetEffects, cinematicEffects);
    assert.equal(clips[1].presetId, 'potato-pop');
    assert.equal(clips[1].presetVersion, 4);
    assert.deepEqual(clips[1].presetEffects, { potato: true });
  } finally {
    setup.cleanup();
  }
});

test('runRecording fails early for Slice 5 effects when the sidecar lacks effects.v2', async () => {
  const setup = setupEnv('happy');
  setup.paths.engineEnv = { ...setup.paths.engineEnv, FAKE_ENGINE_NO_EFFECTS_V2: '1' };
  try {
    const jobs = [
      makeJob({
        preset: {
          id: 'slice5-custom',
          effects: { potato: true, motionBlur: 'smooth', viewmodelFov: 54 }
        }
      })
    ];
    const controller = runRecording({
      jobs,
      settings: setup.settings,
      env: setup.env,
      emit: () => {},
      paths: setup.paths,
      ffmpegImpl: setup.ffmpeg
    });
    await assert.rejects(controller.done, error => {
      assert.equal(error.code, 'EFFECTS_V2_UNSUPPORTED');
      assert.match(error.message, /does not support Slice 5 effects/);
      assert.match(error.message, /potato, motionBlur, viewmodelFov/);
      assert.match(error.message, /features: record, autoStart, pov-target, assets/);
      assert.match(error.message, /Update the FragLight sidecar/);
      return true;
    });
    assert.equal(fs.existsSync(setup.dumpFile), false, 'record.start is not sent to an incompatible sidecar');
    assert.equal(fs.existsSync(setup.workRoot) && fs.readdirSync(setup.workRoot).length > 0, false);
  } finally {
    setup.cleanup();
  }
});

test('runRecording keeps basic and default/off Slice 5 presets working without effects.v2', async () => {
  const setup = setupEnv('happy');
  setup.paths.engineEnv = { ...setup.paths.engineEnv, FAKE_ENGINE_NO_EFFECTS_V2: '1' };
  try {
    const jobs = [
      makeJob({ preset: 'frag-pop' }),
      makeJob({
        demoId: 'demo-2',
        preset: { id: 'default-slice5', effects: { potato: false, motionBlur: 'off' } }
      })
    ];
    const controller = runRecording({
      jobs,
      settings: setup.settings,
      env: setup.env,
      emit: () => {},
      paths: setup.paths,
      ffmpegImpl: setup.ffmpeg
    });
    const clips = await controller.done;
    assert.equal(clips.length, 2);
    assert.equal(clips[0].presetVersion, 4);
    assert.deepEqual(clips[1].presetEffects, { potato: false, motionBlur: 'off' });
    const request = JSON.parse(fs.readFileSync(setup.dumpFile, 'utf8'));
    assert.deepEqual(request.jobs[1].clips[0].preset, {
      id: 'default-slice5',
      effects: { potato: false, motionBlur: 'off' }
    });
  } finally {
    setup.cleanup();
  }
});

test('runRecording persists presetCamera and sidecar camera metadata as cameraPlan', async () => {
  const setup = setupEnv('happy');
  const cameraPlan = {
    mode: 'orbit',
    anchorTick: 1100,
    target: 'victim',
    window: { startTick: 1000, endTick: 1300 },
    fov: { start: 90, end: 70 },
    distance: 140,
    height: 50,
    orbitDeg: 120,
    easing: 'ease-out',
    speed: 1,
    takeMode: 'insert',
    fallback: false,
    geometryUsed: false,
    planHash: 'abc123',
    warnings: []
  };
  setup.paths.engineEnv = { ...setup.paths.engineEnv, FAKE_ENGINE_CAMERA: JSON.stringify(cameraPlan) };
  try {
    const job = makeJob({
      preset: 'death-orbit',
      highlight: { ...makeJob().highlight, segments: [{ start: 1000, end: 1300 }] }
    });
    const controller = runRecording({
      jobs: [job],
      settings: setup.settings,
      env: setup.env,
      emit: () => {},
      paths: setup.paths,
      ffmpegImpl: setup.ffmpeg
    });
    const clips = await controller.done;
    const request = JSON.parse(fs.readFileSync(setup.dumpFile, 'utf8'));
    assert.equal(request.jobs[0].clips[0].preset.camera.mode, 'orbit');
    assert.equal('cameraAnchors' in request.jobs[0].clips[0], false);
    assert.equal(clips.length, 1);
    assert.equal(clips[0].presetId, 'death-orbit');
    assert.equal(clips[0].presetVersion, 4);
    assert.equal(clips[0].presetCamera.mode, 'orbit');
    assert.equal(clips[0].presetCamera.anchor, 'victim-death');
    assert.deepEqual(clips[0].cameraPlan, cameraPlan);
  } finally {
    setup.cleanup();
  }
});

test('runRecording tolerates a sidecar result without camera metadata', async () => {
  const setup = setupEnv('happy');
  try {
    const job = makeJob({
      preset: 'death-orbit',
      highlight: { ...makeJob().highlight, segments: [{ start: 1000, end: 1300 }] }
    });
    const controller = runRecording({
      jobs: [job],
      settings: setup.settings,
      env: setup.env,
      emit: () => {},
      paths: setup.paths,
      ffmpegImpl: setup.ffmpeg
    });
    const clips = await controller.done;
    assert.equal(clips.length, 1);
    assert.equal(clips[0].presetCamera.mode, 'orbit');
    assert.equal(clips[0].cameraPlan, null);
    // POV-only/effects-only library entries keep null camera metadata without failing finalize.
    const part = path.join(setup.root, 'pov-part.mp4');
    fs.writeFileSync(part, 'pov-part');
    const clip = await finalizeJob({
      job: makeJob({ highlight: { ...makeJob().highlight, segments: [{ start: 1000, end: 1300 }] } }),
      partFiles: [part],
      settings: setup.settings,
      emit: () => {},
      ffmpeg: setup.ffmpeg
    });
    assert.equal(clip.presetCamera, null);
    assert.equal(clip.cameraPlan, null);
  } finally {
    setup.cleanup();
  }
});

test('runRecording resolves custom preset ids from the injected preset directory', async () => {
  const setup = setupEnv('happy');
  try {
    const presetDir = path.join(setup.root, 'userdata');
    const { saveCustomPreset } = require('../src/lib/recordingPresets');
    saveCustomPreset({ id: 'saved-look', name: 'Saved', effects: { hud: 'match', keys: true } }, { dir: presetDir });
    const controller = runRecording({
      jobs: [makeJob({ preset: 'saved-look' })],
      settings: setup.settings,
      env: setup.env,
      emit: () => {},
      paths: { ...setup.paths, presetDir },
      ffmpegImpl: setup.ffmpeg
    });
    const clips = await controller.done;
    const request = JSON.parse(fs.readFileSync(setup.dumpFile, 'utf8'));
    assert.deepEqual(request.jobs[0].clips[0].preset, {
      id: 'saved-look',
      effects: { hud: 'match', keys: true }
    });
    assert.equal(clips[0].presetId, 'saved-look');
    assert.deepEqual(clips[0].presetEffects, { hud: 'match', keys: true });
  } finally {
    setup.cleanup();
  }
});

test('runRecording forwards done warnings to the record:update log', async () => {
  const setup = setupEnv('done-warning');
  try {
    const emits = [];
    const controller = runRecording({
      jobs: [makeJob()],
      settings: setup.settings,
      env: setup.env,
      emit: update => emits.push(update),
      paths: setup.paths,
      ffmpegImpl: setup.ffmpeg
    });
    const clips = await controller.done;
    assert.equal(clips.length, 1);
    assert(emits.some(u => u.log === 'Warning: tail skipped'));
    assert(emits.some(u => u.log === 'Warning: hud fallback'));
  } finally {
    setup.cleanup();
  }
});

test('runRecording keeps raw files when keepRaw is enabled and cleans workDir otherwise', async () => {
  const setup = setupEnv('happy', { settings: { keepRaw: true } });
  try {
    const controller = runRecording({
      jobs: [makeJob()],
      settings: setup.settings,
      env: setup.env,
      emit: () => {},
      paths: setup.paths,
      ffmpegImpl: setup.ffmpeg
    });
    const clips = await controller.done;
    assert.equal(clips.length, 1);
    const request = JSON.parse(fs.readFileSync(setup.dumpFile, 'utf8'));
    assert.equal(request.options.keepRaw, true);
    const retained = path.join(setup.outputDir, '_raw', request.runId, 'take_00', 'take.txt');
    assert.equal(fs.readFileSync(retained, 'utf8'), 'raw take');
    assert.equal(fs.existsSync(request.workDir), false);
  } finally {
    setup.cleanup();
  }
});

test('runRecording maps sidecar errors and cancelled terminals and cleans full-failure workDir', async () => {
  for (const [scenario, check] of [
    ['error', error => !(error instanceof Cancelled) && /render failed/.test(error.message)],
    ['cancelled-error', error => error instanceof Cancelled],
    ['start-error', error => !(error instanceof Cancelled) && /bad request/.test(error.message)],
    ['exit-after-start', error => /Recording engine exited before finishing/.test(error.message)]
  ]) {
    const setup = setupEnv(scenario);
    try {
      const controller = runRecording({
        jobs: [makeJob()],
        settings: setup.settings,
        env: setup.env,
        emit: () => {},
        paths: setup.paths,
        ffmpegImpl: setup.ffmpeg
      });
      await assert.rejects(controller.done, error => {
        assert(check(error), `${scenario}: ${error.message}`);
        return true;
      });
      if (fs.existsSync(setup.dumpFile)) {
        const request = JSON.parse(fs.readFileSync(setup.dumpFile, 'utf8'));
        assert.equal(fs.existsSync(request.workDir), false, `${scenario} cleans workDir`);
      }
    } finally {
      setup.cleanup();
    }
  }
});

test('runRecording preserves workDir when every clip output is missing and explicit discard removes it', async () => {
  const setup = setupEnv('missing-file');
  try {
    const controller = runRecording({
      jobs: [makeJob({ highlight: { ...makeJob().highlight, segments: [{ start: 1000, end: 1300 }] } })],
      settings: setup.settings,
      env: setup.env,
      emit: () => {},
      paths: setup.paths,
      ffmpegImpl: setup.ffmpeg
    });
    await assert.rejects(controller.done, error => {
      assert.match(error.message, /missing file|produced no file/);
      assert.equal(error.failures.length, 1);
      assert.equal(error.failures[0].jobId, 'job-1');
      assert.equal(error.failures[0].clipId, 'clip-1');
      return true;
    });
    const request = JSON.parse(fs.readFileSync(setup.dumpFile, 'utf8'));
    assert.equal(fs.existsSync(request.workDir), true, 'failed output keeps workDir for inspection/retry');
    assert.equal(controller.preservedWorkDir, request.workDir);
    assert.equal(controller.discard(), true);
    assert.equal(fs.existsSync(request.workDir), false);
    assert.equal(controller.preservedWorkDir, null);
  } finally {
    setup.cleanup();
  }
});

test('runRecording finalizes valid clips and reports distinct failures on partial missing multi-clip output', async () => {
  for (const scenario of ['partial-missing', 'partial-missing-path']) {
    const setup = setupEnv(scenario);
    try {
      const emits = [];
      const job2 = makeJob({
        demoPath: path.join('/demos', 'match two.dem'),
        demoId: 'demo-2',
        map: 'de_inferno',
        highlight: {
          ...makeJob().highlight,
          id: 'cand-2',
          candidateId: 'cand-2',
          title: 'Clutch',
          round: 4,
          segments: [{ start: 200, end: 400 }],
          kills: [{ tick: 300, victim: 'Victim 2', weapon: 'AWP', headshot: false }]
        }
      });
      const job1 = makeJob({ highlight: { ...makeJob().highlight, segments: [{ start: 1000, end: 1300 }] } });
      const controller = runRecording({
        jobs: [job1, job2],
        settings: setup.settings,
        env: setup.env,
        emit: update => emits.push(update),
        paths: setup.paths,
        ffmpegImpl: setup.ffmpeg
      });
      const clips = await controller.done;
      assert.equal(clips.length, 1, `${scenario}: valid second job still finalizes`);
      assert.equal(clips[0].demoId, 'demo-2');
      assert.match(path.basename(clips[0].file), /^2026-01-02 inferno R4 Clutch\.mp4$/);
      assert.equal(controller.failures.length, 1);
      assert.equal(controller.failures[0].jobId, 'job-1');
      assert.equal(controller.failures[0].clipId, 'clip-1');
      assert.match(controller.failures[0].reason, /missing file|produced no file/);
      assert(emits.some(u => u.log && /Failed clip job-1\/clip-1/.test(u.log)), `${scenario}: distinct failure log`);
      const request = JSON.parse(fs.readFileSync(setup.dumpFile, 'utf8'));
      assert.equal(fs.existsSync(request.workDir), true, `${scenario}: workDir preserved on partial failure`);
      assert(fs.existsSync(path.join(request.workDir, 'parts', 'part_1.mp4')), `${scenario}: valid raw/part kept`);
      assert.equal(controller.discard(), true);
      assert.equal(fs.existsSync(request.workDir), false);
    } finally {
      setup.cleanup();
    }
  }
});

test('runRecording keeps valid finalized clips and preserves workDir on finalization failure', async () => {
  const setup = setupEnv('happy', {
    ffmpeg: fakeFfmpeg({
      concatFailOn: inputs => inputs.some(file => fs.readFileSync(file, 'utf8').includes('job-2'))
    })
  });
  try {
    const emits = [];
    const job1 = makeJob({ highlight: { ...makeJob().highlight, segments: [{ start: 1000, end: 1300 }] } });
    const job2 = makeJob({
      demoPath: path.join('/demos', 'match two.dem'),
      demoId: 'demo-2',
      map: 'de_inferno',
      highlight: {
        ...makeJob().highlight,
        id: 'cand-2',
        candidateId: 'cand-2',
        title: 'Clutch',
        round: 4,
        segments: [{ start: 200, end: 400 }],
        kills: [{ tick: 300, victim: 'Victim 2', weapon: 'AWP', headshot: false }]
      }
    });
    const controller = runRecording({
      jobs: [job1, job2],
      settings: setup.settings,
      env: setup.env,
      emit: update => emits.push(update),
      paths: setup.paths,
      ffmpegImpl: setup.ffmpeg
    });
    const clips = await controller.done;
    assert.equal(clips.length, 1, 'first job finalizes despite second finalization failure');
    assert.equal(clips[0].demoId, 'demo-1');
    assert.equal(controller.failures.length, 1);
    assert.equal(controller.failures[0].jobId, 'job-2');
    assert.match(controller.failures[0].reason, /concat failed/);
    assert(emits.some(u => u.log && /Failed clip job-2\/clip-2/.test(u.log)));
    const request = JSON.parse(fs.readFileSync(setup.dumpFile, 'utf8'));
    assert.equal(fs.existsSync(request.workDir), true, 'finalization failure preserves workDir/raw parts');
    assert(fs.existsSync(path.join(request.workDir, 'parts', 'part_0.mp4')));
    assert(fs.existsSync(path.join(request.workDir, 'parts', 'part_1.mp4')));
    assert.equal(controller.discard(), true);
    assert.equal(fs.existsSync(request.workDir), false);
  } finally {
    setup.cleanup();
  }
});

test('runRecording deduplicates warnings emitted both as record.warning and record.done warnings', async () => {
  const setup = setupEnv('duplicate-warning');
  try {
    const emits = [];
    const controller = runRecording({
      jobs: [makeJob({ highlight: { ...makeJob().highlight, segments: [{ start: 1000, end: 1300 }] } })],
      settings: setup.settings,
      env: setup.env,
      emit: update => emits.push(update),
      paths: setup.paths,
      ffmpegImpl: setup.ffmpeg
    });
    const clips = await controller.done;
    assert.equal(clips.length, 1);
    const warnings = emits.filter(u => u.log && u.log.startsWith('Warning:')).map(u => u.log);
    assert.equal(warnings.filter(line => line === 'Warning: duplicate warning').length, 1);
    assert.equal(warnings.filter(line => line === 'Warning: test warning').length, 1);
    assert.equal(warnings.filter(line => line === 'Warning: tail skipped').length, 1);
    assert.equal(warnings.filter(line => line === 'Warning: hud fallback').length, 1);
  } finally {
    setup.cleanup();
  }
});

test('runRecording cancel calls the sidecar and rejects with Cancelled', async () => {
  const setup = setupEnv('cancel');
  try {
    let cancelCalled = false;
    const controller = runRecording({
      jobs: [makeJob()],
      settings: setup.settings,
      env: setup.env,
      emit: update => {
        if (!cancelCalled && update.step && update.step.startsWith('Recording')) {
          cancelCalled = true;
          controller.cancel();
        }
      },
      paths: setup.paths,
      ffmpegImpl: setup.ffmpeg
    });
    await assert.rejects(controller.done, error => error instanceof Cancelled);
    assert.equal(cancelCalled, true);
    const request = JSON.parse(fs.readFileSync(setup.dumpFile, 'utf8'));
    assert.equal(fs.existsSync(request.workDir), false);
  } finally {
    setup.cleanup();
  }
});

test('runRecording reports a missing recording engine clearly', async () => {
  const setup = setupEnv('happy');
  const saved = process.env.DEMOLAB_RECORDING_ENGINE;
  delete process.env.DEMOLAB_RECORDING_ENGINE;
  try {
    const empty = path.join(setup.root, 'empty');
    fs.mkdirSync(empty, { recursive: true });
    const controller = runRecording({
      jobs: [makeJob()],
      settings: { ...setup.settings, recordingEnginePath: '' },
      env: setup.env,
      emit: () => {},
      paths: {
        ffmpegPath: '/ffmpeg/ffmpeg',
        hlaeDir: '/hlae',
        workRoot: setup.workRoot,
        resourcesPath: empty,
        repoRoot: empty
      },
      ffmpegImpl: setup.ffmpeg
    });
    await assert.rejects(controller.done, /Recording engine \(fraglight-engine(?:\.exe)?\) was not found/);
    assert.equal(fs.existsSync(setup.workRoot) && fs.readdirSync(setup.workRoot).length > 0, false);
  } finally {
    if (saved !== undefined) process.env.DEMOLAB_RECORDING_ENGINE = saved;
    setup.cleanup();
  }
});

test('runRecording can reuse an injected client without closing it', async () => {
  const { RecordingEngineClient } = require('../src/lib/recordingEngine');
  const setup = setupEnv('happy');
  const client = new RecordingEngineClient(process.execPath, {
    args: [fixture, 'happy'],
    env: { FAKE_ENGINE_DUMP: setup.dumpFile }
  });
  try {
    const controller = runRecording({
      jobs: [makeJob({ highlight: { ...makeJob().highlight, segments: [{ start: 1000, end: 1300 }] } })],
      settings: setup.settings,
      env: setup.env,
      emit: () => {},
      paths: setup.paths,
      client,
      ffmpegImpl: setup.ffmpeg
    });
    const clips = await controller.done;
    assert.equal(clips.length, 1);
    assert.equal(client.exited, false, 'injected client stays alive for reuse');
    await client.shutdown().catch(() => {});
  } finally {
    client.close();
    setup.cleanup();
  }
});

test('finalizeJob fits into target MB, falls back to settings dimensions and survives encode failure', async () => {
  const root = tempDir('demolab-finalize-');
  try {
    const part = path.join(root, 'part.mp4');
    fs.writeFileSync(part, 'part');
    const settings = {
      outputDir: path.join(root, 'clips'),
      hlae: { width: 1920, height: 1080, fps: 60 },
      targetMB: 5,
      videoSize: { minHeight: 360, minFps: 30 }
    };
    const job = makeJob({
      highlight: {
        ...makeJob().highlight,
        segments: [{ start: 1000, end: 1300 }],
        duration: 2,
        kills: [makeJob().highlight.kills[0]]
      }
    });
    const ffmpeg = fakeFfmpeg({ probeResult: { duration: 2.5 } });
    const emits = [];
    const clip = await finalizeJob({
      job,
      partFiles: [part],
      settings,
      emit: update => emits.push(update),
      ffmpeg
    });
    assert.equal(ffmpeg.calls.encode.length, 1);
    assert.equal(ffmpeg.calls.encode[0].opts.mb, 5);
    assert.equal(ffmpeg.calls.encode[0].opts.height, undefined);
    assert.equal(clip.width, 1280);
    assert.equal(clip.height, 720);
    assert.equal(clip.fps, 30);
    assert.equal(clip.duration, 2.5);
    assert(emits.some(u => u.step === 'Fitting "3K" into 5 MB…'));

    const failing = fakeFfmpeg({ encodeError: true, probeResult: { duration: 2 } });
    const fallbackClip = await finalizeJob({
      job,
      partFiles: [part],
      settings: { ...settings, targetMB: 5, hlae: { width: 1600, height: 900, fps: 50 } },
      emit: update => emits.push(update),
      ffmpeg: failing
    });
    assert(fallbackClip.width === 1600 && fallbackClip.height === 900 && fallbackClip.fps === 50);
    assert(emits.some(u => u.log && /kept full quality: encode failed/.test(u.log)));
    assert.equal(safeName('a/b:c*?"<>|'), 'abc');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('main record:start uses the sidecar orchestrator and demoRef helper', () => {
  const main = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');
  assert.match(main, /require\('\.\/lib\/recordingRun'\)/);
  assert.match(main, /require\('\.\/lib\/demoRef'\)/);
  assert.doesNotMatch(main, /require\('\.\/lib\/recorder'\)/);
  assert.match(main, /require\('\.\/lib\/recordingHelper'\)/);
  const recIpc = fs.readFileSync(path.join(__dirname, '../src/lib/recordingIpc.js'), 'utf8');
  const start = recIpc.slice(recIpc.indexOf("handle('record:start'"), recIpc.indexOf("handle('record:cancel'"));
  assert.match(start, /runRecording\(/);
  assert.doesNotMatch(start, /new Recorder/);
  assert.doesNotMatch(start, /r\.s\./);
  assert.match(start, /it\.preset/);
  assert.match(start, /it\.presetId/);
  assert.match(start, /it\.highlight\?\.preset/);
  assert.match(start, /presetDir: app\.getPath\('userData'\)/);
  assert.match(start, /resolveRecordingHelperInfo\(/);
  assert.match(start, /recording helper not found; hud:"match"\/keys will warn and fall back/);
  assert.match(
    start,
    /node: recordingHelper \? \{ path: recordingHelper\.nodePath, parserDir: recordingHelper\.parserDir \} : undefined/
  );
  assert.doesNotMatch(start, /fixDemo/);
  const cancel = recIpc.slice(recIpc.indexOf("handle('record:cancel'"), recIpc.indexOf('// Declarative camera/effect preset catalog'));
  assert.match(cancel, /getRecorder\(\)\?\.cancel\(\)/);
  assert.equal(fs.existsSync(path.join(__dirname, '../src/lib/recorder.js')), false);
});

test('runRecording forwards resolved helper node paths and omits node when the helper is missing', async () => {
  const withHelper = setupEnv('happy');
  try {
    const controller = runRecording({
      jobs: [makeJob()],
      settings: withHelper.settings,
      env: withHelper.env,
      emit: () => {},
      paths: { ...withHelper.paths, node: { path: '/helper/node.exe', parserDir: '/helper' } },
      ffmpegImpl: withHelper.ffmpeg
    });
    await controller.done;
    const request = JSON.parse(fs.readFileSync(withHelper.dumpFile, 'utf8'));
    assert.deepEqual(request.node, { path: '/helper/node.exe', parserDir: '/helper' });
    assert.equal('fixDemo' in request.options, false);
  } finally {
    withHelper.cleanup();
  }

  const withoutHelper = setupEnv('happy');
  try {
    const controller = runRecording({
      jobs: [makeJob()],
      settings: withoutHelper.settings,
      env: withoutHelper.env,
      emit: () => {},
      paths: withoutHelper.paths,
      ffmpegImpl: withoutHelper.ffmpeg
    });
    await controller.done;
    const request = JSON.parse(fs.readFileSync(withoutHelper.dumpFile, 'utf8'));
    assert.equal('node' in request, false);
    assert.equal('fixDemo' in request.options, false);
  } finally {
    withoutHelper.cleanup();
  }
});


function sampleAnchors() {
  return {
    version: 1,
    anchor: {
      killTick: 1100,
      attackerSteamid: '76561197991925227',
      victimSteamid: '76561198000000000',
      attackerSlot: 3,
      victimSlot: 7,
      killIndex: 0
    },
    round: { startTick: 640, freezeEndTick: 1280, endTick: 2600, nextStartTick: 3000 },
    gameTimeOffset: 0.125,
    stepTicks: 2,
    players: [
      { steamid: '76561197991925227', slot: 3, role: 'pov', samples: [[1100, 1.2, 3.4, 64, 90.5, -2.5, 1, 0]] },
      { steamid: '76561198000000000', slot: 7, role: 'victim', samples: [[1100, 10.2, 13.4, 64, 180.5, 2.5, 1, 0.5]] },
      { steamid: '76561197991925227', slot: 3, role: 'killer', samples: [[1100, 1.2, 3.4, 64, 90.5, -2.5, 1, 0]] }
    ]
  };
}

test('runRecording maps Slice 6 multi-phase camera, clean HUD and persists phase metadata', async () => {
  const setup = setupEnv('happy');
  const cameraPlan = {
    used: true,
    fallback: false,
    take: 'insert',
    mode: 'orbit',
    planHash: 'combined12345678',
    warnings: ['camera phase 2: overlapping window skipped'],
    phases: [
      {
        used: true,
        fallback: false,
        take: 'insert',
        mode: 'orbit',
        window: { startTick: 1100, endTick: 1132 },
        speed: 0.6,
        planHash: 'phase1hash',
        warnings: []
      },
      {
        used: false,
        fallback: true,
        take: 'pov',
        mode: 'static',
        window: null,
        speed: 0.4,
        planHash: 'phase2hash',
        warnings: ['camera phase 2: overlapping window skipped']
      }
    ]
  };
  setup.paths.engineEnv = { ...setup.paths.engineEnv, FAKE_ENGINE_CAMERA: JSON.stringify(cameraPlan) };
  try {
    const job = makeJob({
      preset: {
        id: 'phase-look',
        name: 'Phase look',
        effects: { hud: 'none' },
        camera: {
          phases: [
            { mode: 'orbit', anchor: 'last-kill', target: 'victim', speed: 0.6 },
            { mode: 'static', anchor: 'clip-end', target: 'victim', durationSec: 2 }
          ]
        }
      },
      highlight: { ...makeJob().highlight, segments: [{ start: 1000, end: 1300 }] },
      recordingMetadata: { clips: [{ cameraAnchors: sampleAnchors() }] }
    });
    const controller = runRecording({
      jobs: [job],
      settings: setup.settings,
      env: setup.env,
      emit: () => {},
      paths: setup.paths,
      ffmpegImpl: setup.ffmpeg
    });
    const clips = await controller.done;
    const request = JSON.parse(fs.readFileSync(setup.dumpFile, 'utf8'));
    assert.deepEqual(request.jobs[0].clips[0].preset, {
      id: 'phase-look',
      effects: { hud: 'none' },
      camera: {
        phases: [
          { mode: 'orbit', anchor: 'last-kill', target: 'victim', speed: 0.6 },
          { mode: 'static', anchor: 'clip-end', target: 'victim', durationSec: 2 }
        ]
      }
    });
    assert.equal(JSON.stringify(request.jobs[0].clips[0].preset).includes('xml'), false);
    assert.equal(request.jobs[0].clips[0].cameraAnchors.version, 1);
    assert.equal(request.jobs[0].clips[0].cameraAnchors.anchor.killTick, 1100);
    assert.equal(clips.length, 1);
    assert.equal(clips[0].presetVersion, 4);
    assert.deepEqual(clips[0].presetEffects, { hud: 'none' });
    assert.deepEqual(clips[0].presetCamera.phases.map(phase => phase.mode), ['orbit', 'static']);
    assert.deepEqual(clips[0].cameraPlan.phases.map(phase => [phase.used, phase.speed]), [
      [true, 0.6],
      [false, 0.4]
    ]);
    assert.equal(clips[0].cameraPlan.planHash, 'combined12345678');
    assert.deepEqual(clips[0].cameraPlan.warnings, ['camera phase 2: overlapping window skipped']);
  } finally {
    setup.cleanup();
  }
});

test('runRecording fails early when camera.v2 is missing for phases or non-default speed', async () => {
  for (const camera of [
    { phases: [{ mode: 'orbit' }, { mode: 'static' }] },
    { mode: 'orbit', speed: 0.7 }
  ]) {
    const setup = setupEnv('happy');
    setup.paths.engineEnv = { ...setup.paths.engineEnv, FAKE_ENGINE_NO_CAMERA_V2: '1' };
    try {
      const job = makeJob({
        preset: { id: 'slice6-cam', effects: {}, camera },
        highlight: { ...makeJob().highlight, segments: [{ start: 1000, end: 1300 }] }
      });
      const controller = runRecording({
        jobs: [job],
        settings: setup.settings,
        env: setup.env,
        emit: () => {},
        paths: setup.paths,
        ffmpegImpl: setup.ffmpeg
      });
      await assert.rejects(controller.done, error => {
        assert.equal(error.code, 'CAMERA_V2_UNSUPPORTED');
        assert.equal(error.requiredFeature, 'camera.v2');
        assert.match(error.message, /Slice 6 camera playback/);
        assert.match(error.message, /features: record, autoStart, pov-target, assets, effects\.v2, hud\.none/);
        return true;
      });
      assert.equal(fs.existsSync(setup.dumpFile), false, 'record.start is not sent to an incompatible sidecar');
      assert.equal(fs.existsSync(setup.workRoot) && fs.readdirSync(setup.workRoot).length > 0, false);
    } finally {
      setup.cleanup();
    }
  }
});

test('runRecording fails early when hud.none is missing for clean-plate presets or options', async () => {
  for (const [preset, options] of [
    [{ id: 'clean', effects: { hud: 'none' } }, undefined],
    [undefined, { hud: 'none' }]
  ]) {
    const setup = setupEnv('happy');
    setup.paths.engineEnv = { ...setup.paths.engineEnv, FAKE_ENGINE_NO_HUD_NONE: '1' };
    try {
      const jobs = [makeJob(preset ? { preset } : {})];
      const controller = runRecording({
        jobs,
        settings: setup.settings,
        env: setup.env,
        emit: () => {},
        paths: options ? { ...setup.paths, options } : setup.paths,
        ffmpegImpl: setup.ffmpeg
      });
      await assert.rejects(controller.done, error => {
        assert.equal(error.code, 'HUD_NONE_UNSUPPORTED');
        assert.equal(error.requiredFeature, 'hud.none');
        assert.match(error.message, /Slice 6 clean-plate HUD mode/);
        assert.match(error.message, /features: record, autoStart, pov-target, assets, effects\.v2, camera\.v2/);
        return true;
      });
      assert.equal(fs.existsSync(setup.dumpFile), false, 'record.start is not sent to an incompatible sidecar');
    } finally {
      setup.cleanup();
    }
  }
});

test('runRecording keeps old/default camera and HUD presets working without Slice 6 features', async () => {
  const setup = setupEnv('happy');
  setup.paths.engineEnv = {
    ...setup.paths.engineEnv,
    FAKE_ENGINE_NO_CAMERA_V2: '1',
    FAKE_ENGINE_NO_HUD_NONE: '1'
  };
  try {
    const jobs = [
      makeJob({ preset: 'pov-only' }),
      makeJob({
        demoId: 'demo-2',
        preset: 'death-orbit',
        highlight: { ...makeJob().highlight, id: 'cand-2', candidateId: 'cand-2', segments: [{ start: 1000, end: 1300 }] }
      }),
      makeJob({
        demoId: 'demo-3',
        preset: { id: 'legacy-hud', effects: { hud: 'killfeed' } },
        highlight: { ...makeJob().highlight, id: 'cand-3', candidateId: 'cand-3', segments: [{ start: 1000, end: 1300 }] }
      })
    ];
    const controller = runRecording({
      jobs,
      settings: setup.settings,
      env: setup.env,
      emit: () => {},
      paths: setup.paths,
      ffmpegImpl: setup.ffmpeg
    });
    const clips = await controller.done;
    assert.equal(clips.length, 3);
    assert.equal(clips[1].presetVersion, 4);
    assert.equal(clips[1].presetCamera.mode, 'orbit');
  } finally {
    setup.cleanup();
  }
});
