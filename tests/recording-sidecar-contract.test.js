const test = require('node:test');
const assert = require('node:assert/strict');
const { EFFECT_FIELDS, HUD_MODES, FLASH_COLORS, VOICE_MODES, BUILTIN_PRESETS } = require('../src/lib/recordingPresets');

// Mirrors the Slice 3B sidecar contract at FragLight commit 19da4b1:
// sidecar/src/preset.rs `PresetEffects` + `parse_effects` and sidecar/README.md clip-presets table.
const SIDECAR_EFFECT_FIELDS = {
  slowmo: { type: 'boolean' },
  damage: { type: 'boolean' },
  xray: { type: 'boolean' },
  hud: { type: 'enum', values: ['full', 'killfeed', 'match', 'game'] },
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
  fov: { type: 'number', min: 60, max: 120, integer: true }
};

test('DemoLab preset effect whitelist and enums match the FragLight Slice 3B sidecar contract', () => {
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
