const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  RecordingEngineClient,
  buildRecordingRequest,
  resolveEnginePath,
  resolveEnginePathInfo,
  EFFECTS_V2_FEATURE,
  CAMERA_V2_FEATURE,
  HUD_NONE_FEATURE,
  effectsNeedV2,
  requestNeedsEffectsV2,
  assertEffectsV2Supported,
  cameraNeedsV2,
  requestNeedsCameraV2,
  assertCameraV2Supported,
  requestNeedsHudNone,
  assertHudNoneSupported
} = require('../src/lib/recordingEngine');

const fixture = path.join(__dirname, 'fixtures', 'fake-recording-engine.js');
const tempDir = prefix => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

function baseJob(overrides = {}) {
  const job = {
    demoPath: path.join('/demos', 'match one.dem'),
    demoId: 'demo-1',
    demoDate: Date.UTC(2026, 0, 2, 12, 0, 0),
    map: 'de_mirage',
    player: { steamid: '76561197991925227', name: 'KÁZSÉ♿', slot: 3, accountId: 31659499 },
    highlight: {
      id: 'cand-1',
      candidateId: 'cand-1',
      tickrate: 64,
      round: 7,
      side: 'T',
      title: '3K',
      duration: 4.5,
      segments: [{ start: 1000, end: 1300 }],
      kills: [
        { tick: 1100, victim: 'Victim', victimSteamid: '76561198000000000', weapon: 'AK-47', headshot: true },
        { tick: 1600, victim: 'Late', weapon: 'M4A4', headshot: false }
      ]
    },
    ...overrides
  };
  return job;
}

function baseCtx(overrides = {}) {
  return {
    runId: 'run-abc',
    workDir: 'C:\\Temp\\demolab-record-run',
    hlaeDir: 'C:\\DemoLab\\hlae',
    cs2Dir: 'C:\\CS2',
    csgoDir: 'C:\\CS2\\game\\csgo',
    ffmpegPath: 'C:\\DemoLab\\ffmpeg\\ffmpeg.exe',
    ...overrides
  };
}

function baseSettings(overrides = {}) {
  return {
    hlae: { width: 1920, height: 1080, fps: 60 },
    keepRaw: false,
    commands: { setup: ' cl_drawhud 1 ; cl_draw_only_deathnotices 0 ; ' },
    ...overrides
  };
}

test('buildRecordingRequest maps options, paths, players, segments and kill metadata', () => {
  const multi = baseJob({
    highlight: {
      ...baseJob().highlight,
      segments: [
        { start: 1000, end: 1300 },
        { start: 1400, end: 1750 }
      ],
      kills: [
        { tick: 1100, victim: 'Victim', victimSteamid: '76561198000000000', weapon: 'AK-47', headshot: true },
        { tick: 1500, victim: 'Victim 2', weapon: 'M4A4', headshot: false },
        { tick: 1600, victim: 'Outside', weapon: 'AWP', headshot: false }
      ]
    }
  });
  const single = baseJob({
    demoId: 'demo-2',
    map: 'de_inferno',
    player: { steamid: '76561198000000000', name: ' Second "Player"; ', slot: null, accountId: 39734272 },
    highlight: {
      id: 'cand-2',
      candidateId: 'cand-2',
      round: 4,
      title: 'Clutch',
      duration: 2,
      tickrate: 64,
      segments: [{ start: 200, end: 400 }],
      kills: [{ tick: 300, victim: 'Victim 3', weapon: 'AWP', headshot: false }]
    }
  });

  const request = buildRecordingRequest({
    jobs: [multi, single],
    settings: baseSettings(),
    ctx: { ...baseCtx(), node: { path: 'C:\\node.exe', parserDir: 'C:\\parser' } }
  });

  assert.equal(request.runId, 'run-abc');
  assert.equal(request.workDir, 'C:\\Temp\\demolab-record-run');
  assert.deepEqual(request.hlae, {
    exe: path.join('C:\\DemoLab\\hlae', 'HLAE.exe'),
    dir: 'C:\\DemoLab\\hlae',
    width: 1920,
    height: 1080,
    fps: 60
  });
  assert.deepEqual(request.ffmpeg, { path: 'C:\\DemoLab\\ffmpeg\\ffmpeg.exe' });
  assert.deepEqual(request.cs2, { dir: 'C:\\CS2', csgoDir: 'C:\\CS2\\game\\csgo' });
  assert.deepEqual(request.node, { path: 'C:\\node.exe', parserDir: 'C:\\parser' });
  assert.deepEqual(request.options, {
    autoStart: true,
    closeRunningCs2: true,
    keepRaw: false,
    hud: 'full',
    xray: false,
    fov: 90,
    setupCommands: ['cl_drawhud 1', 'cl_draw_only_deathnotices 0']
  });

  assert.equal(request.jobs.length, 2);
  const [jobA, jobB] = request.jobs;
  assert.equal(jobA.id, 'job-1');
  assert.equal(jobA.demoPath, multi.demoPath);
  assert.equal(jobA.demoId, 'demo-1');
  assert.equal(jobA.map, 'de_mirage');
  assert.equal(jobA.tickrate, 64);
  assert.deepEqual(jobA.player, { steamid: '76561197991925227', name: 'KÁZSÉ♿', slot: 3, accountId: 31659499 });
  assert.equal(jobA.clips.length, 2, 'multi-segment highlights become separate request clips');
  assert.deepEqual(
    jobA.clips.map(c => c.id),
    ['clip-1-1', 'clip-1-2']
  );
  assert.deepEqual(
    jobA.clips.map(c => [c.candidateId, c.round, c.startTick, c.endTick]),
    [
      ['cand-1', 7, 1000, 1300],
      ['cand-1', 7, 1400, 1750]
    ]
  );
  assert.deepEqual(jobA.clips[0].killTicks, [1100]);
  assert.equal(jobA.clips[0].kills.length, 1, 'kills outside the clip window are not included');
  assert.deepEqual(jobA.clips[0].kills[0], {
    tick: 1100,
    victim: 'Victim',
    victimSteamid: '76561198000000000',
    weapon: 'AK-47',
    headshot: true
  });
  assert.deepEqual(jobA.clips[1].killTicks, [1500, 1600]);
  assert.equal(jobA.clips[1].kills[1].victimSteamid, undefined);
  for (const clip of jobA.clips) assert.deepEqual(clip.preset, { id: 'pov-only', effects: {} });

  assert.equal(jobB.id, 'job-2');
  assert.equal(jobB.tickrate, 64);
  assert.deepEqual(jobB.player, {
    steamid: '76561198000000000',
    name: 'Second Player',
    slot: 0,
    accountId: 39734272
  });
  assert.equal(jobB.clips.length, 1);
  assert.equal(jobB.clips[0].id, 'clip-2');
  assert.deepEqual(jobB.clips[0].killTicks, [300]);
});

test('buildRecordingRequest honors explicit keepRaw and omits optional node', () => {
  const request = buildRecordingRequest({
    jobs: [baseJob()],
    settings: baseSettings({ keepRaw: true, commands: { setup: '' } }),
    ctx: baseCtx()
  });
  assert.equal(request.options.keepRaw, true);
  assert.deepEqual(request.options.setupCommands, []);
  assert.equal('node' in request, false);
  assert.equal('fixDemo' in request.options, false);
  assert.equal(request.jobs[0].clips[0].id, 'clip-1');
  assert.deepEqual(request.jobs[0].clips[0].preset, { id: 'pov-only', effects: {} });
});

test('buildRecordingRequest passes resolved per-clip presets and defaults to pov-only', () => {
  const fromJob = baseJob({
    preset: 'victim-pov',
    highlight: {
      ...baseJob().highlight,
      segments: [
        { start: 1000, end: 1300 },
        { start: 1400, end: 1700 }
      ]
    }
  });
  const fromHighlight = baseJob({
    highlight: { ...baseJob().highlight, presetId: 'frag-pop' }
  });
  const resolvedCustom = baseJob({
    preset: { id: 'custom-look', effects: { slowmo: true, flashColor: 'GOLD', hud: 'nope', bogus: 1 } }
  });
  const unknown = baseJob({ preset: 'missing-preset' });
  const customPresets = [{ id: 'stored-look', effects: { keys: true } }];
  const fromStoredId = baseJob({ highlight: { ...baseJob().highlight, preset: 'stored-look' } });

  const request = buildRecordingRequest({
    jobs: [fromJob, fromHighlight, resolvedCustom, unknown, fromStoredId],
    settings: baseSettings(),
    ctx: { ...baseCtx(), customPresets }
  });

  assert.deepEqual(
    request.jobs[0].clips.map(clip => clip.preset),
    [
      { id: 'victim-pov', effects: { camVictim: true, replayMark: true } },
      { id: 'victim-pov', effects: { camVictim: true, replayMark: true } }
    ],
    'all segments inherit the job preset'
  );
  assert.deepEqual(request.jobs[1].clips[0].preset, {
    id: 'frag-pop',
    effects: { slowmo: true, killFlash: true, flashColor: 'pink', hsZoom: true }
  });
  assert.deepEqual(request.jobs[2].clips[0].preset, {
    id: 'custom-look',
    effects: { slowmo: true, flashColor: 'gold' }
  });
  assert.deepEqual(request.jobs[3].clips[0].preset, { id: 'pov-only', effects: {} });
  assert.deepEqual(request.jobs[4].clips[0].preset, { id: 'stored-look', effects: { keys: true } });
});

test('buildRecordingRequest maps Slice 5 preset effects into clip.preset.effects and keeps defaults absent', () => {
  const cinematic = baseJob({ preset: 'cinematic-pop' });
  const potato = baseJob({
    demoId: 'demo-2',
    highlight: { ...baseJob().highlight, id: 'cand-2', candidateId: 'cand-2', preset: 'potato-pop' }
  });
  const custom = baseJob({
    preset: {
      id: 'custom-slice5',
      effects: {
        potato: false,
        motionBlur: ' SMOOTH ',
        viewmodelFov: 68.6,
        unknown: true
      }
    }
  });
  const invalid = baseJob({
    preset: {
      id: 'invalid-slice5',
      effects: { potato: 'yes', motionBlur: 'ultra', viewmodelFov: true }
    }
  });
  const pov = baseJob();
  const request = buildRecordingRequest({
    jobs: [cinematic, potato, custom, invalid, pov],
    settings: baseSettings(),
    ctx: baseCtx()
  });
  assert.deepEqual(request.jobs[0].clips[0].preset, {
    id: 'cinematic-pop',
    effects: { slowmo: true, killFlash: true, motionBlur: 'cinematic', viewmodelFov: 60 }
  });
  assert.deepEqual(request.jobs[1].clips[0].preset, { id: 'potato-pop', effects: { potato: true } });
  assert.deepEqual(request.jobs[2].clips[0].preset, {
    id: 'custom-slice5',
    effects: { potato: false, motionBlur: 'smooth', viewmodelFov: 68 }
  });
  assert.deepEqual(request.jobs[3].clips[0].preset, { id: 'invalid-slice5', effects: {} });
  assert.deepEqual(request.jobs[4].clips[0].preset, { id: 'pov-only', effects: {} });
  // Old/effects-only clips keep the exact request shape without new metadata.
  assert.deepEqual(Object.keys(request.jobs[4].clips[0]), [
    'id',
    'candidateId',
    'round',
    'startTick',
    'endTick',
    'killTicks',
    'kills',
    'preset'
  ]);
});

test('Slice 5 effects capability check requires effects.v2 only for active new fields', () => {
  assert.equal(EFFECTS_V2_FEATURE, 'effects.v2');
  assert.equal(effectsNeedV2(null), false);
  assert.equal(effectsNeedV2({}), false);
  assert.equal(effectsNeedV2({ potato: false, motionBlur: 'off' }), false);
  assert.equal(effectsNeedV2({ potato: true }), true);
  assert.equal(effectsNeedV2({ motionBlur: 'smooth' }), true);
  assert.equal(effectsNeedV2({ motionBlur: 'cinematic' }), true);
  assert.equal(effectsNeedV2({ viewmodelFov: 54 }), true);
  assert.equal(effectsNeedV2({ viewmodelFov: 68 }), true);
  assert.equal(effectsNeedV2({ viewmodelFov: '60' }), false);
  const request = {
    jobs: [
      { clips: [{ preset: { id: 'pov-only', effects: {} } }] },
      { clips: [{ preset: { id: 'custom', effects: { motionBlur: 'cinematic' } } }] }
    ]
  };
  assert.equal(requestNeedsEffectsV2(request), true);
  assert.equal(requestNeedsEffectsV2({ jobs: [{ clips: [{ preset: { effects: { potato: false } } }] }] }), false);
  assert.doesNotThrow(() => assertEffectsV2Supported(request, { features: ['record', 'effects.v2'] }));
  assert.throws(
    () => assertEffectsV2Supported(request, { features: ['record', 'assets'] }),
    error => {
      assert.equal(error.code, 'EFFECTS_V2_UNSUPPORTED');
      assert.equal(error.requiredFeature, 'effects.v2');
      assert.match(error.message, /does not support Slice 5 effects/);
      assert.match(error.message, /features: record, assets/);
      return true;
    }
  );
  assert.throws(
    () => assertEffectsV2Supported(request, { features: undefined }),
    error => error.code === 'EFFECTS_V2_UNSUPPORTED' && /features: none/.test(error.message)
  );
  const oldOnly = { jobs: [{ clips: [{ preset: { id: 'pov-only', effects: {} } }] }] };
  assert.doesNotThrow(() => assertEffectsV2Supported(oldOnly, { features: ['record'] }));
});

test('Slice 6 camera.v2 capability check gates phases and non-default per-insert speed', () => {
  assert.equal(CAMERA_V2_FEATURE, 'camera.v2');
  assert.equal(HUD_NONE_FEATURE, 'hud.none');
  assert.equal(cameraNeedsV2(null), false);
  assert.equal(cameraNeedsV2({ mode: 'orbit' }), false);
  assert.equal(cameraNeedsV2({ mode: 'orbit', speed: 0.4 }), false);
  assert.equal(cameraNeedsV2({ mode: 'orbit', speed: 0.4000000001 }), false);
  assert.equal(cameraNeedsV2({ mode: 'orbit', speed: 0.4000001 }), true);
  assert.equal(cameraNeedsV2({ mode: 'orbit', speed: 0.7 }), true);
  assert.equal(cameraNeedsV2({ mode: 'orbit', speed: 1 }), true);
  assert.equal(cameraNeedsV2({ phases: [{ mode: 'orbit', speed: 0.4 }] }), true);
  assert.equal(cameraNeedsV2({ phases: [] }), false);
  const phasesRequest = {
    jobs: [{ clips: [{ preset: { camera: { phases: [{ mode: 'orbit' }, { mode: 'static' }] } } }] }]
  };
  const defaultRequest = { jobs: [{ clips: [{ preset: { camera: { mode: 'orbit' } } }] }] };
  assert.equal(requestNeedsCameraV2(phasesRequest), true);
  assert.equal(requestNeedsCameraV2(defaultRequest), false);
  assert.equal(
    requestNeedsCameraV2({ jobs: [{ clips: [{ preset: { camera: { mode: 'chase', speed: 0.8 } } }] }] }),
    true
  );
  assert.doesNotThrow(() => assertCameraV2Supported(phasesRequest, { features: ['record', 'camera.v2'] }));
  assert.doesNotThrow(() => assertCameraV2Supported(defaultRequest, { features: ['record'] }));
  assert.throws(
    () => assertCameraV2Supported(phasesRequest, { features: ['record', 'effects.v2'] }),
    error => {
      assert.equal(error.code, 'CAMERA_V2_UNSUPPORTED');
      assert.equal(error.requiredFeature, 'camera.v2');
      assert.match(error.message, /does not support Slice 6 camera playback/);
      assert.match(error.message, /features: record, effects\.v2/);
      return true;
    }
  );
});

test('Slice 6 hud.none capability check gates clean-plate clips and job options', () => {
  const clipRequest = { jobs: [{ clips: [{ preset: { effects: { hud: 'none' } } }] }] };
  const optionsRequest = { options: { hud: 'none' }, jobs: [{ clips: [{ preset: { effects: {} } }] }] };
  const legacyRequest = { jobs: [{ clips: [{ preset: { effects: { hud: 'killfeed' } } }] }] };
  assert.equal(requestNeedsHudNone(clipRequest), true);
  assert.equal(requestNeedsHudNone(optionsRequest), true);
  assert.equal(requestNeedsHudNone(legacyRequest), false);
  assert.doesNotThrow(() => assertHudNoneSupported(clipRequest, { features: ['record', 'hud.none'] }));
  assert.doesNotThrow(() => assertHudNoneSupported(legacyRequest, { features: ['record'] }));
  assert.throws(
    () => assertHudNoneSupported(clipRequest, { features: ['record', 'effects.v2'] }),
    error => {
      assert.equal(error.code, 'HUD_NONE_UNSUPPORTED');
      assert.equal(error.requiredFeature, 'hud.none');
      assert.match(error.message, /does not support the Slice 6 clean-plate HUD mode/);
      assert.match(error.message, /features: record, effects\.v2/);
      return true;
    }
  );
  assert.throws(
    () => assertHudNoneSupported(optionsRequest, { features: null }),
    error => error.code === 'HUD_NONE_UNSUPPORTED' && /features: none/.test(error.message)
  );
});

test('buildRecordingRequest maps slice 6 clean HUD, camera phases and preserves legacy shapes', () => {
  const anchors = sampleAnchors();
  const phased = baseJob({
    preset: {
      id: 'phase-look',
      effects: { hud: 'none' },
      camera: {
        phases: [
          { mode: ' ORBIT ', anchor: 'last-kill', target: 'victim', speed: 0.6, rawXml: '<x/>' },
          { mode: 'static', anchor: 'clip-end', target: 'victim', durationSec: 2 }
        ],
        outputXml: '<ignored/>'
      }
    },
    recordingMetadata: { clips: [{ cameraAnchors: anchors }] }
  });
  const cleanPlate = baseJob({
    demoId: 'demo-2',
    preset: 'clean-plate',
    highlight: { ...baseJob().highlight, id: 'cand-2', candidateId: 'cand-2' }
  });
  const legacy = baseJob({ preset: 'death-orbit', demoId: 'demo-3' });
  const request = buildRecordingRequest({
    jobs: [phased, cleanPlate, legacy],
    settings: baseSettings(),
    ctx: baseCtx()
  });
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
  assert.deepEqual(request.jobs[1].clips[0].preset, { id: 'clean-plate', effects: { hud: 'none' } });
  assert.deepEqual(request.jobs[2].clips[0].preset, {
    id: 'death-orbit',
    effects: {},
    camera: {
      mode: 'orbit',
      anchor: 'victim-death',
      target: 'victim',
      startDelaySec: 0.15,
      durationSec: 1.4,
      distance: 140,
      height: 50,
      orbitDeg: 120,
      fovStart: 90,
      fovEnd: 70,
      easing: 'ease-out'
    }
  });
  assert.equal('cameraAnchors' in request.jobs[2].clips[0], false);
  // Legacy single-camera request shape stays compatible (no phases key).
  assert.equal('phases' in request.jobs[2].clips[0].preset.camera, false);
  assert.equal(request.options.hud, 'full');
});

function sampleAnchors(overrides = {}) {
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
      {
        steamid: '76561197991925227',
        slot: 3,
        role: 'pov',
        samples: [[1100, 1.2, 3.4, 64, 90.5, -2.5, 1, 0]]
      },
      {
        steamid: '76561198000000000',
        slot: 7,
        role: 'victim',
        samples: [[1100, 10.2, 13.4, 64, 180.5, 2.5, 1, 0.5]]
      }
    ],
    geometryPath: '/userdata/geometry/de_mirage.mesh',
    ...overrides
  };
}

test('buildRecordingRequest maps camera presets and cameraAnchors with the exact camelCase schema', () => {
  const anchors = sampleAnchors();
  const cameraJob = baseJob({
    preset: 'death-orbit',
    recordingMetadata: { clips: [{ cameraAnchors: anchors }] }
  });
  const customCamera = baseJob({
    preset: {
      id: 'custom-cam',
      effects: { slowmo: true },
      camera: { mode: ' PAN ', anchor: 'victim-death', target: 'victim', panDeg: 999, rawXml: '<x/>' }
    },
    recordingMetadata: { clips: [{ cameraAnchors: anchors }] }
  });
  const removedPostZoom = baseJob({
    preset: { id: 'post-cam', camera: { mode: 'post-zoom', fovStart: 90, fovEnd: 70 } },
    recordingMetadata: { clips: [{ cameraAnchors: anchors }] }
  });
  const noAnchors = baseJob({ preset: 'kill-zoom' });
  const malformed = baseJob({
    preset: 'killer-chase',
    recordingMetadata: { clips: [{ cameraAnchors: { anchor: {}, round: {}, players: [] } }] }
  });
  const request = buildRecordingRequest({
    jobs: [cameraJob, customCamera, removedPostZoom, noAnchors, malformed],
    settings: baseSettings(),
    ctx: baseCtx()
  });

  const clipCamera = request.jobs[0].clips[0];
  assert.equal(clipCamera.preset.id, 'death-orbit');
  assert.deepEqual(clipCamera.preset.effects, {});
  assert.equal(clipCamera.preset.camera.mode, 'orbit');
  assert.equal(clipCamera.preset.camera.anchor, 'victim-death');
  assert.deepEqual(clipCamera.cameraAnchors, anchors);
  assert.deepEqual(Object.keys(clipCamera.cameraAnchors), [
    'version',
    'anchor',
    'round',
    'gameTimeOffset',
    'stepTicks',
    'players',
    'geometryPath'
  ]);
  assert.deepEqual(Object.keys(clipCamera.cameraAnchors.anchor), [
    'killTick',
    'attackerSteamid',
    'victimSteamid',
    'attackerSlot',
    'victimSlot',
    'killIndex'
  ]);
  assert.deepEqual(Object.keys(clipCamera.cameraAnchors.round), [
    'startTick',
    'freezeEndTick',
    'endTick',
    'nextStartTick'
  ]);
  assert.deepEqual(Object.keys(clipCamera.cameraAnchors.players[0]), ['steamid', 'slot', 'role', 'samples']);

  const clipCustom = request.jobs[1].clips[0];
  assert.deepEqual(clipCustom.preset, {
    id: 'custom-cam',
    effects: { slowmo: true },
    camera: { mode: 'pan', anchor: 'victim-death', target: 'victim', panDeg: 180 }
  });
  assert.deepEqual(clipCustom.cameraAnchors, anchors);

  const clipPost = request.jobs[2].clips[0];
  assert.deepEqual(clipPost.preset, { id: 'post-cam', effects: {} }, 'removed post-zoom mode is stripped');
  assert.equal('camera' in clipPost.preset, false);
  assert.equal('cameraAnchors' in clipPost, false, 'removed post-zoom needs no anchors');

  const clipNoAnchors = request.jobs[3].clips[0];
  assert.equal(clipNoAnchors.preset.camera.mode, 'zoom');
  assert.equal('cameraAnchors' in clipNoAnchors, false, 'missing anchors stays absent for sidecar fallback');
  const clipMalformed = request.jobs[4].clips[0];
  assert.equal(clipMalformed.preset.camera.mode, 'chase');
  assert.equal('cameraAnchors' in clipMalformed, false, 'malformed anchors are stripped');
});

test('buildRecordingRequest keeps POV-only/effects-only clips free of camera and anchor fields', () => {
  const anchors = sampleAnchors();
  const pov = baseJob({ recordingMetadata: { clips: [{ cameraAnchors: anchors }] } });
  const effects = baseJob({
    preset: 'frag-pop',
    recordingMetadata: { clips: [{ cameraAnchors: anchors }] }
  });
  const request = buildRecordingRequest({ jobs: [pov, effects], settings: baseSettings(), ctx: baseCtx() });
  for (const clip of [request.jobs[0].clips[0], request.jobs[1].clips[0]]) {
    assert.equal('cameraAnchors' in clip, false);
    assert.equal('camera' in clip.preset, false);
    assert.deepEqual(Object.keys(clip), [
      'id',
      'candidateId',
      'round',
      'startTick',
      'endTick',
      'killTicks',
      'kills',
      'preset'
    ]);
  }
  assert.deepEqual(request.jobs[0].clips[0].preset, { id: 'pov-only', effects: {} });
});

test('buildRecordingRequest rejects missing segments and invalid timing', () => {
  const job = baseJob();
  job.highlight = { ...job.highlight, segments: [] };
  assert.throws(
    () => buildRecordingRequest({ jobs: [job], settings: baseSettings(), ctx: baseCtx() }),
    /no recording segment/
  );
  const bad = baseJob();
  bad.highlight = { ...bad.highlight, segments: [{ start: 100, end: 100 }] };
  assert.throws(() => buildRecordingRequest({ jobs: [bad], settings: baseSettings(), ctx: baseCtx() }), /ends before/);
  assert.throws(
    () => buildRecordingRequest({ jobs: [], settings: baseSettings(), ctx: baseCtx() }),
    /Nothing to record/
  );
});

test('resolveEnginePath checks settings, env, packaged resources and dev fallback before missing', () => {
  const root = tempDir('demolab-engine-resolve-');
  try {
    const repo = path.join(root, 'repo');
    const dev = path.join(repo, 'build', 'recording-engine');
    fs.mkdirSync(dev, { recursive: true });
    fs.writeFileSync(path.join(dev, 'fraglight-engine.exe'), 'bin');

    assert.equal(
      resolveEnginePath({ settings: {}, env: {}, resourcesPath: path.join(root, 'none'), repoRoot: repo, platform: 'win32' }),
      path.join(dev, 'fraglight-engine.exe')
    );

    const packaged = path.join(root, 'resources', 'recording-engine', 'fraglight-engine');
    fs.mkdirSync(path.dirname(packaged), { recursive: true });
    fs.writeFileSync(packaged, 'bin');
    assert.equal(
      resolveEnginePath({ settings: {}, env: {}, resourcesPath: path.join(root, 'resources'), repoRoot: repo, platform: 'linux' }),
      packaged
    );

    const explicit = path.join(root, 'custom-engine');
    fs.writeFileSync(explicit, 'bin');
    // Explicit env override wins over legacy settings/packaged resources (and is warned in the probe).
    assert.equal(
      resolveEnginePath({
        settings: { recordingEnginePath: explicit },
        env: { DEMOLAB_RECORDING_ENGINE: packaged },
        resourcesPath: path.join(root, 'resources'),
        repoRoot: repo,
        platform: 'linux'
      }),
      packaged
    );
    assert.equal(
      resolveEnginePath({
        settings: { recordingEnginePath: explicit },
        env: {},
        resourcesPath: path.join(root, 'resources'),
        repoRoot: repo,
        platform: 'linux'
      }),
      explicit,
      'legacy settings dev override applies when no env override exists'
    );
    assert.equal(
      resolveEnginePath({
        settings: { recordingEnginePath: path.join(root, 'missing') },
        env: { DEMOLAB_RECORDING_ENGINE: explicit },
        resourcesPath: path.join(root, 'resources'),
        repoRoot: repo,
        platform: 'linux'
      }),
      explicit
    );
    const missing = resolveEnginePathInfo({
      settings: {},
      env: {},
      resourcesPath: path.join(root, 'none'),
      repoRoot: path.join(root, 'empty-repo'),
      platform: 'linux'
    });
    assert.equal(missing.path, null);
    assert.match(missing.error, /Recording engine \(fraglight-engine\) was not found/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function spawnClient(scenario, opts = {}) {
  const logs = [];
  const client = new RecordingEngineClient(process.execPath, {
    args: [fixture, scenario],
    log: message => logs.push(message),
    env: opts.env,
    ...(opts.clientOptions || {})
  });
  return { client, logs };
}

function waitForEvent(client, event, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    let timer;
    const off = client.onEvent(message => {
      if (message.event === event) {
        clearTimeout(timer);
        off();
        resolve(message);
      }
    });
    timer = setTimeout(() => {
      off();
      reject(new Error(`Timed out waiting for ${event}`));
    }, timeoutMs);
  });
}

test('client handshake, events, progress/log/warning forwarding, stderr and shutdown', async () => {
  const { client, logs } = spawnClient('happy', { env: { FAKE_ENGINE_STDERR: '1' } });
  try {
    const hello = await client.hello();
    assert.equal(hello.protocol, 1);
    assert.equal(hello.engine, 'fraglight-sidecar');
    assert(hello.features.includes('assets'));
    assert(hello.features.includes('effects.v2'));
    assert(hello.features.includes('camera.v2'));
    assert(hello.features.includes('hud.none'));
    const events = [];
    const terminal = waitForEvent(client, 'record.done');
    client.onEvent(message => events.push(message));
    const started = await client.recordStart({ runId: 'r1', jobs: [] });
    assert.equal(started.runId, 'r1');
    const done = await terminal;
    assert.equal(done.params.runId, 'r1');
    assert(events.some(m => m.event === 'record.progress'));
    assert(events.some(m => m.event === 'record.log'));
    assert(events.some(m => m.event === 'record.warning'));
    assert(logs.some(line => line.includes('fake engine stderr line')));
    await client.shutdown();
    client.close();
    await client.closed;
  } finally {
    client.close();
  }
});

test('client rejects unknown methods and ignores malformed stdout lines', async () => {
  const { client, logs } = spawnClient('malformed');
  try {
    const hello = await client.hello();
    assert.equal(hello.protocol, 1);
    assert(logs.some(line => /malformed stdout line/.test(line)));
    await assert.rejects(client.request('bogus', {}), error => {
      assert.match(error.message, /Unknown method/);
      assert.equal(error.code, 'unknown_method');
      return true;
    });
    await client.shutdown().catch(() => {});
  } finally {
    client.close();
  }
});

test('client buffers stdout lines split across chunks', async () => {
  const { client } = spawnClient('chunked');
  try {
    assert.equal((await client.hello()).protocol, 1);
    await client.shutdown().catch(() => {});
  } finally {
    client.close();
  }
});

test('client handles cancel and cancelled error terminals', async () => {
  const cancel = spawnClient('cancel');
  try {
    const cancelled = waitForEvent(cancel.client, 'record.cancelled');
    await cancel.client.hello();
    await cancel.client.recordStart({ runId: 'r-cancel', jobs: [] });
    await cancel.client.cancel('r-cancel');
    const event = await cancelled;
    assert.equal(event.params.runId, 'r-cancel');
    await cancel.client.shutdown().catch(() => {});
  } finally {
    cancel.client.close();
  }

  const cancelledError = spawnClient('cancelled-error');
  try {
    const terminal = waitForEvent(cancelledError.client, 'record.error');
    await cancelledError.client.hello();
    await cancelledError.client.recordStart({ runId: 'r-err', jobs: [] });
    const event = await terminal;
    assert.equal(event.params.cancelled, true);
    await cancelledError.client.shutdown().catch(() => {});
  } finally {
    cancelledError.client.close();
  }
});

test('client rejects pending requests when the sidecar exits', async () => {
  const hello = spawnClient('exit-on-hello');
  try {
    await assert.rejects(hello.client.hello(), /Recording engine exited.*while waiting for hello/);
    await assert.rejects(hello.client.hello(), /has exited/);
  } finally {
    hello.client.close();
  }
  const record = spawnClient('exit-on-record');
  try {
    await record.client.hello();
    await assert.rejects(
      record.client.recordStart({ runId: 'r-exit', jobs: [] }),
      /Recording engine exited.*while waiting for record\.start/
    );
  } finally {
    record.client.close();
  }
});

test('client times out a silent sidecar request, aborts pending requests and kills the hung process', async () => {
  const { client } = spawnClient('silent', { clientOptions: { requestTimeoutMs: 80 } });
  try {
    await assert.rejects(client.hello(), error => {
      assert.match(error.message, /Recording engine request "hello" timed out after 80 ms/);
      assert.equal(error.code, 'REQUEST_TIMEOUT');
      assert.equal(error.method, 'hello');
      return true;
    });
    await assert.rejects(client.request('hello', {}), /stopped after request timeout|has exited/);
    await client.closed;
    assert.equal(client.exited, true);
  } finally {
    client.close();
  }
});

test('client times out record.start after hello and rejects all pending requests', async () => {
  const { client } = spawnClient('silent-after-hello', {
    clientOptions: { requestTimeouts: { 'record.start': 80, 'assets.status': 5000 } }
  });
  try {
    assert.equal((await client.hello()).protocol, 1);
    const start = client.recordStart({ runId: 'r-hang', jobs: [] });
    const status = client.assetsStatus({});
    await assert.rejects(start, error => {
      assert.match(error.message, /request "record\.start" timed out after 80 ms/);
      assert.equal(error.code, 'REQUEST_TIMEOUT');
      return true;
    });
    await assert.rejects(status, error => {
      assert.match(error.message, /Aborted pending assets\.status request/);
      assert.equal(error.code, 'REQUEST_TIMEOUT');
      return true;
    });
    await client.closed;
    assert.equal(client.exited, true);
  } finally {
    client.close();
  }
});

test('client shutdown timeout also terminates an unresponsive sidecar', async () => {
  const { client } = spawnClient('silent-after-hello', {
    clientOptions: { requestTimeouts: { shutdown: 60 } }
  });
  try {
    await client.hello();
    await assert.rejects(client.shutdown(), /request "shutdown" timed out after 60 ms/);
    await client.closed;
  } finally {
    client.close();
  }
});
