const test = require('node:test');
const assert = require('node:assert/strict');
const {
  EFFECT_FIELDS,
  HUD_MODES,
  FLASH_COLORS,
  VOICE_MODES,
  MOTION_BLUR_MODES,
  CAMERA_FIELDS,
  CAMERA_MODES,
  CAMERA_ANCHORS,
  CAMERA_TARGETS,
  EASINGS,
  MAX_CAMERA_PHASES,
  CAMERA_SPEED_DEFAULT,
  BUILTIN_PRESETS
} = require('../src/lib/recordingPresets');

// Mirrors the FragLight sidecar contract at pinned main 8de9990 (same source as 2eea2c4; Slice 3B effects + Slice 5
// `effects.v2` look effects + Slice 6 `camera.v2`/`hud.none`): sidecar/src/preset.rs `PresetEffects`
// + `parse_effects`, sidecar/src/camera.rs camera/phase parser and sidecar/README.md tables.
const SIDECAR_EFFECT_FIELDS = {
  slowmo: { type: 'boolean' },
  damage: { type: 'boolean' },
  xray: { type: 'boolean' },
  hud: { type: 'enum', values: ['full', 'killfeed', 'match', 'game', 'none'] },
  keys: { type: 'boolean' },
  camVictim: { type: 'boolean' },
  replayMark: { type: 'boolean' },
  replayVoice: { type: 'boolean' },
  voiceTail: { type: 'boolean' },
  killFlash: { type: 'boolean' },
  flashColor: { type: 'enum', values: ['pink', 'white', 'gold'] },
  hsZoom: { type: 'boolean' },
  editFx: { type: 'boolean' },
  voice: { type: 'enum', values: ['none', 'all', 'team', 'enemy'] },
  fov: { type: 'number', min: 60, max: 120, integer: true },
  potato: { type: 'boolean' },
  motionBlur: { type: 'enum', values: ['off', 'smooth', 'cinematic'] },
  viewmodelFov: { type: 'number', min: 54, max: 68, integer: true }
};

test('DemoLab preset effect whitelist and enums match the FragLight sidecar contract', () => {
  assert.deepEqual(Object.keys(EFFECT_FIELDS), Object.keys(SIDECAR_EFFECT_FIELDS));
  for (const [key, expected] of Object.entries(SIDECAR_EFFECT_FIELDS)) {
    const actual = EFFECT_FIELDS[key];
    assert.equal(actual.type, expected.type, `${key}.type`);
    if (expected.type === 'enum') {
      assert.deepEqual(actual.values, expected.values, `${key}.values`);
      assert.equal(actual.values.includes(''), false, `${key} has no empty enum value`);
    }
    if (expected.type === 'number') {
      assert.equal(actual.min, expected.min, `${key}.min`);
      assert.equal(actual.max, expected.max, `${key}.max`);
      assert.equal(actual.integer, expected.integer, `${key}.integer`);
    }
  }
  assert.deepEqual(HUD_MODES, SIDECAR_EFFECT_FIELDS.hud.values);
  assert.deepEqual(FLASH_COLORS, SIDECAR_EFFECT_FIELDS.flashColor.values);
  assert.deepEqual(VOICE_MODES, SIDECAR_EFFECT_FIELDS.voice.values);
  assert.deepEqual(MOTION_BLUR_MODES, SIDECAR_EFFECT_FIELDS.motionBlur.values);
});

test('built-in preset effects stay inside the sidecar whitelist', () => {
  for (const preset of BUILTIN_PRESETS) {
    for (const [key, value] of Object.entries(preset.effects)) {
      const spec = EFFECT_FIELDS[key];
      assert(spec, `${preset.id}.${key} is whitelisted`);
      if (spec.type === 'boolean') assert.equal(typeof value, 'boolean', `${preset.id}.${key}`);
      else if (spec.type === 'enum') assert(spec.values.includes(value), `${preset.id}.${key}=${value}`);
      else if (spec.type === 'number') {
        assert.equal(typeof value, 'number', `${preset.id}.${key}`);
        if (spec.integer) assert(Number.isInteger(value), `${preset.id}.${key} integer`);
        assert(value >= spec.min && value <= spec.max, `${preset.id}.${key} bounded`);
      }
    }
  }
});

// Expected Slice 4 camera contract from fork_docs/clip-camera-presets.md and the pinned sidecar
// `camera.rs` at FragLight 727a0b1. `post-zoom` is intentionally removed/deferred until an actual
// ffmpeg post effect exists on both sides (removed from both sidecar and DemoLab whitelists at 727a0b1).
const SLICE_4_CAMERA_FIELDS = {
  mode: { type: 'enum', values: ['orbit', 'pan', 'zoom', 'static', 'chase'] },
  anchor: { type: 'enum', values: ['last-kill', 'victim-death', 'target-death', 'clip-end', 'round-end', 'respawn'] },
  target: { type: 'enum', values: ['victim', 'killer', 'pov-player', 'world'] },
  startDelaySec: { type: 'number', min: 0, max: 1 },
  durationSec: { type: 'number', min: 0.4, max: 3 },
  distance: { type: 'number', min: 40, max: 250 },
  height: { type: 'number', min: 0, max: 150 },
  orbitDeg: { type: 'number', min: -180, max: 180 },
  yawOffsetDeg: { type: 'number', min: -90, max: 90 },
  panDeg: { type: 'number', min: 30, max: 180 },
  fovStart: { type: 'number', min: 40, max: 110 },
  fovEnd: { type: 'number', min: 40, max: 110 },
  easing: { type: 'enum', values: ['linear', 'ease-in', 'ease-out', 'ease-in-out'] },
  speed: { type: 'number', min: 0.25, max: 1 },
  pushIn: { type: 'number', min: 0.7, max: 1 }
};

test('DemoLab camera preset whitelist and enums match the refined Slice 4 camera contract', () => {
  assert.deepEqual(Object.keys(CAMERA_FIELDS), Object.keys(SLICE_4_CAMERA_FIELDS));
  for (const [key, expected] of Object.entries(SLICE_4_CAMERA_FIELDS)) {
    const actual = CAMERA_FIELDS[key];
    assert.equal(actual.type, expected.type, `${key}.type`);
    if (expected.type === 'enum') {
      assert.deepEqual(actual.values, expected.values, `${key}.values`);
      assert.equal(actual.values.includes(''), false, `${key} has no empty enum value`);
    }
    if (expected.type === 'number') {
      assert.equal(actual.min, expected.min, `${key}.min`);
      assert.equal(actual.max, expected.max, `${key}.max`);
    }
  }
  assert.deepEqual(CAMERA_MODES, SLICE_4_CAMERA_FIELDS.mode.values);
  assert.deepEqual(CAMERA_ANCHORS, SLICE_4_CAMERA_FIELDS.anchor.values);
  assert.deepEqual(CAMERA_TARGETS, SLICE_4_CAMERA_FIELDS.target.values);
  assert.deepEqual(EASINGS, SLICE_4_CAMERA_FIELDS.easing.values);
});

test('DemoLab camera phase/speed contract matches the Slice 6 sidecar caps', () => {
  assert.equal(MAX_CAMERA_PHASES, 3);
  assert.equal(CAMERA_SPEED_DEFAULT, 0.4);
  assert.equal(CAMERA_FIELDS.speed.min, 0.25);
  assert.equal(CAMERA_FIELDS.speed.max, 1);
});

test('built-in camera presets stay inside the camera whitelist', () => {
  for (const preset of BUILTIN_PRESETS) {
    if (!preset.camera) continue;
    const phases = Array.isArray(preset.camera.phases) ? preset.camera.phases : [preset.camera];
    assert(phases.length >= 1 && phases.length <= MAX_CAMERA_PHASES, `${preset.id} phase count`);
    for (const phase of phases) {
      assert(CAMERA_MODES.includes(phase.mode), `${preset.id}.camera.mode`);
      for (const [key, value] of Object.entries(phase)) {
        const spec = CAMERA_FIELDS[key];
        assert(spec, `${preset.id}.camera.${key} is whitelisted`);
        if (spec.type === 'enum') assert(spec.values.includes(value), `${preset.id}.camera.${key}=${value}`);
        else if (spec.type === 'number') assert(value >= spec.min && value <= spec.max, `${preset.id}.camera.${key} bounded`);
      }
    }
  }
});
