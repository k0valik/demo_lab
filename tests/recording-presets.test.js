const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  PRESET_VERSION,
  MAX_CAMERA_PHASES,
  CAMERA_SPEED_DEFAULT,
  DEFAULT_PRESET_ID,
  PRESET_FILENAME,
  BUILTIN_PRESETS,
  EFFECT_FIELDS,
  CAMERA_FIELDS,
  HUD_MODES,
  FLASH_COLORS,
  VOICE_MODES,
  MOTION_BLUR_MODES,
  CAMERA_MODES,
  CAMERA_ANCHORS,
  CAMERA_TARGETS,
  EASINGS,
  normalizeEffects,
  normalizeCamera,
  cameraOfPreset,
  normalizePreset,
  resolvePreset,
  presetRefOf,
  resolveJobPreset,
  getBuiltinPreset,
  listBuiltinPresets,
  presetFilePath,
  readCustomPresets,
  writeCustomPresets,
  listPresets,
  saveCustomPreset,
  deleteCustomPreset
} = require('../src/lib/recordingPresets');
const { loadCatalog, flattenCatalog } = require('../src/lib/i18n');

const tempDir = prefix => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

test('built-in presets cover the default POV-only look, FragLight looks and Slice 4 camera looks', () => {
  assert.equal(PRESET_VERSION, 4);
  assert.equal(DEFAULT_PRESET_ID, 'pov-only');
  assert.equal(PRESET_FILENAME, 'camera-presets.json');
  const ids = BUILTIN_PRESETS.map(preset => preset.id);
  assert.deepEqual(ids, [
    'pov-only',
    'victim-pov',
    'frag-pop',
    'clean-killfeed',
    'clean-plate',
    'match-hud',
    'cinematic-pop',
    'potato-pop',
    'death-orbit',
    'death-pan',
    'kill-zoom',
    'static-angle',
    'killer-chase'
  ]);
  assert.equal(new Set(ids).size, ids.length);
  for (const preset of BUILTIN_PRESETS) {
    assert.equal(preset.version, PRESET_VERSION);
    assert.match(preset.nameKey, /^recordingPresets\./);
    assert.match(preset.descriptionKey, /^recordingPresets\./);
    assert.equal(typeof preset.effects, 'object');
    for (const key of Object.keys(preset.effects)) assert(key in EFFECT_FIELDS, `${preset.id}.${key} is whitelisted`);
    if (preset.camera) {
      assert(preset.camera.mode, `${preset.id} has a camera mode`);
      for (const [key, value] of Object.entries(preset.camera)) {
        assert(key in CAMERA_FIELDS, `${preset.id}.camera.${key} is whitelisted`);
        const spec = CAMERA_FIELDS[key];
        if (spec.type === 'enum') assert(spec.values.includes(value), `${preset.id}.camera.${key}=${value}`);
        else assert(value >= spec.min && value <= spec.max, `${preset.id}.camera.${key} bounded`);
      }
    }
  }
  assert.deepEqual(getBuiltinPreset('pov-only'), {
    id: 'pov-only',
    version: 4,
    nameKey: 'recordingPresets.pov_only_name',
    descriptionKey: 'recordingPresets.pov_only_desc',
    effects: {}
  });
  assert.equal('camera' in getBuiltinPreset('pov-only'), false, 'POV only has no camera bag');
  assert.deepEqual(getBuiltinPreset('victim-pov').effects, { camVictim: true, replayMark: true });
  assert.deepEqual(getBuiltinPreset('frag-pop').effects, {
    slowmo: true,
    killFlash: true,
    flashColor: 'pink',
    hsZoom: true
  });
  assert.deepEqual(getBuiltinPreset('clean-killfeed').effects, { hud: 'killfeed' });
  assert.deepEqual(getBuiltinPreset('clean-plate').effects, { hud: 'none' });
  assert.equal('camera' in getBuiltinPreset('clean-plate'), false, 'clean plate has no camera bag');
  assert.deepEqual(getBuiltinPreset('match-hud').effects, { damage: true, hud: 'match', keys: true });
  assert.deepEqual(getBuiltinPreset('cinematic-pop').effects, {
    slowmo: true,
    killFlash: true,
    motionBlur: 'cinematic',
    viewmodelFov: 60
  });
  assert.deepEqual(getBuiltinPreset('potato-pop').effects, { potato: true });
  assert.equal('camera' in getBuiltinPreset('cinematic-pop'), false, 'Slice 5 look preset has no camera bag');
  assert.equal('camera' in getBuiltinPreset('potato-pop'), false, 'Slice 5 look preset has no camera bag');
  assert.equal(getBuiltinPreset('missing'), null);
  assert.deepEqual(HUD_MODES, ['full', 'killfeed', 'match', 'game', 'none']);
  assert.deepEqual(FLASH_COLORS, ['pink', 'white', 'gold']);
  assert.deepEqual(VOICE_MODES, ['none', 'all', 'team', 'enemy']);
  assert.deepEqual(MOTION_BLUR_MODES, ['off', 'smooth', 'cinematic']);
  assert.deepEqual(CAMERA_MODES, ['orbit', 'pan', 'zoom', 'static', 'chase']);
  assert.deepEqual(CAMERA_ANCHORS, ['last-kill', 'victim-death', 'target-death', 'clip-end', 'round-end', 'respawn']);
  assert.deepEqual(CAMERA_TARGETS, ['victim', 'killer', 'pov-player', 'world']);
  assert.deepEqual(EASINGS, ['linear', 'ease-in', 'ease-out', 'ease-in-out']);
  assert.equal(getBuiltinPreset('death-orbit').camera.mode, 'orbit');
  assert.equal(getBuiltinPreset('death-orbit').camera.anchor, 'victim-death');
  assert.equal(getBuiltinPreset('death-pan').camera.mode, 'pan');
  assert.equal(getBuiltinPreset('kill-zoom').camera.mode, 'zoom');
  assert.equal(getBuiltinPreset('static-angle').camera.mode, 'static');
  assert.equal(getBuiltinPreset('killer-chase').camera.mode, 'chase');
  assert.equal(getBuiltinPreset('killer-chase').camera.target, 'killer');
});

test('every built-in preset name and description key exists in the bilingual catalog', () => {
  const entries = flattenCatalog(loadCatalog());
  for (const preset of BUILTIN_PRESETS) {
    for (const key of [preset.nameKey, preset.descriptionKey]) {
      assert(entries[key], `${preset.id} localization key ${key} exists`);
      assert(entries[key].en.trim().length > 0, `${key} has English`);
      assert(entries[key].hu.trim().length > 0, `${key} has Hungarian`);
    }
  }
});

test('normalizeEffects strips unknown/invalid fields and clamps bounded values', () => {
  assert.deepEqual(normalizeEffects(null), {});
  assert.deepEqual(normalizeEffects([]), {});
  assert.deepEqual(
    normalizeEffects({
      slowmo: true,
      damage: 'yes',
      xray: 1,
      hud: ' KILLFEED ',
      keys: false,
      flashColor: 'GOLD',
      voice: 'team',
      fov: '75',
      killFlash: null,
      hsZoom: undefined,
      consoleCommands: ['quit'],
      host_NewGame: true
    }),
    { slowmo: true, hud: 'killfeed', keys: false, flashColor: 'gold', voice: 'team', fov: 75 }
  );
  assert.deepEqual(normalizeEffects({ hud: 'invalid', flashColor: 'blue', voice: 'nobody' }), {});
  assert.deepEqual(normalizeEffects({ fov: 1 }), { fov: 60 });
  assert.deepEqual(normalizeEffects({ fov: 999 }), { fov: 120 });
  assert.deepEqual(normalizeEffects({ fov: 91.6 }), { fov: 92 });
  assert.deepEqual(normalizeEffects({ fov: 'not a number' }), {});
  assert.deepEqual(normalizeEffects({ fov: Infinity }), {});
});

test('normalizeEffects sanitizes Slice 5 potato/motionBlur/viewmodelFov fields', () => {
  assert.deepEqual(
    normalizeEffects({
      potato: true,
      motionBlur: ' CINEMATIC ',
      viewmodelFov: 60,
      unknown: true
    }),
    { potato: true, motionBlur: 'cinematic', viewmodelFov: 60 }
  );
  assert.deepEqual(normalizeEffects({ potato: false, motionBlur: 'OFF', viewmodelFov: 68 }), {
    potato: false,
    motionBlur: 'off',
    viewmodelFov: 68
  });
  assert.deepEqual(normalizeEffects({ potato: true, motionBlur: 'smooth', viewmodelFov: '59' }), {
    potato: true,
    motionBlur: 'smooth',
    viewmodelFov: 59
  });
  assert.deepEqual(normalizeEffects({ viewmodelFov: 10 }), { viewmodelFov: 54 });
  assert.deepEqual(normalizeEffects({ viewmodelFov: 100 }), { viewmodelFov: 68 });
  assert.deepEqual(normalizeEffects({ viewmodelFov: 60.5 }), { viewmodelFov: 61 });
  assert.deepEqual(normalizeEffects({ viewmodelFov: 54.4 }), { viewmodelFov: 54 });
  assert.deepEqual(normalizeEffects({ viewmodelFov: 'not a number' }), {});
  assert.deepEqual(normalizeEffects({ viewmodelFov: Infinity }), {});
  assert.deepEqual(normalizeEffects({ potato: 'yes', motionBlur: 'ultra', viewmodelFov: true }), {});
  assert.deepEqual(normalizeEffects({ potato: null, motionBlur: 3, viewmodelFov: null }), {});
});

test('normalizeCamera validates modes, clamps bounds, lowercases enums and strips raw commands/XML', () => {
  assert.deepEqual(normalizeCamera(null), {});
  assert.deepEqual(normalizeCamera([]), {});
  assert.deepEqual(normalizeCamera({}), {});
  assert.deepEqual(normalizeCamera({ anchor: 'last-kill' }), {}, 'missing mode drops the camera bag');
  assert.deepEqual(normalizeCamera({ mode: 'dolly' }), {}, 'unknown mode drops the camera bag');
  assert.deepEqual(
    normalizeCamera({
      mode: ' ORBIT ',
      anchor: ' VICTIM-DEATH ',
      target: 'VICTIM',
      easing: 'EASE-OUT',
      startDelaySec: 9,
      durationSec: '0.1',
      distance: 999,
      height: -5,
      orbitDeg: -400,
      yawOffsetDeg: 400,
      panDeg: 5,
      fovStart: 10,
      fovEnd: 500,
      speed: 0,
      pushIn: 2,
      xml: '<point x="1"/>',
      commands: ['mirv_cmd'],
      unknown: true
    }),
    {
      mode: 'orbit',
      anchor: 'victim-death',
      target: 'victim',
      startDelaySec: 1,
      durationSec: 0.4,
      distance: 250,
      height: 0,
      orbitDeg: -180,
      yawOffsetDeg: 90,
      panDeg: 30,
      fovStart: 40,
      fovEnd: 110,
      easing: 'ease-out',
      speed: 0.25,
      pushIn: 1
    }
  );
  assert.deepEqual(normalizeCamera({ mode: 'post-zoom', anchor: 'bogus', fovStart: 80, fovEnd: 80 }), {}, 'removed post-zoom mode drops the camera bag');
  assert.deepEqual(cameraOfPreset({ camera: { mode: 'pan', panDeg: 90, bad: 1 } }), { mode: 'pan', panDeg: 90 });
  assert.equal(cameraOfPreset({ camera: { mode: 'nope' } }), null);
  assert.equal(cameraOfPreset({ effects: {} }), null);
});

test('normalizePreset and resolvePreset are deterministic, serializable and clone-safe', () => {
  const a = normalizePreset({
    id: ' My Look! ',
    version: 4,
    name: ' My Look ',
    description: 'Custom',
    effects: { killFlash: true, flashColor: 'white', unknown: 'x' }
  });
  const b = normalizePreset({
    effects: { unknown: 'x', flashColor: 'WHITE', killFlash: true },
    description: 'Custom',
    name: ' My Look ',
    version: 4,
    id: 'my look'
  });
  assert.deepEqual(a, b);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.deepEqual(a, {
    id: 'my-look',
    version: 4,
    name: 'My Look',
    description: 'Custom',
    effects: { killFlash: true, flashColor: 'white' }
  });
  assert.deepEqual(normalizePreset({ id: 'old-v1', version: 1, effects: { slowmo: true } }), {
    id: 'old-v1',
    version: 4,
    effects: { slowmo: true }
  });
  // Stored v2 presets normalize to v4 with missing Slice 5 fields left absent (defaults apply).
  assert.deepEqual(normalizePreset({ id: 'old-v2', version: 2, effects: { hud: 'match' } }), {
    id: 'old-v2',
    version: 4,
    effects: { hud: 'match' }
  });
  assert.equal('camera' in normalizePreset({ id: 'old-v1', version: 1, effects: { slowmo: true } }), false);
  assert.deepEqual(normalizePreset({ id: 'cam', version: 1, effects: {}, camera: { mode: 'STATIC', fovEnd: 500, xml: '<x/>' } }), {
    id: 'cam',
    version: 4,
    effects: {},
    camera: { mode: 'static', fovEnd: 110 }
  });

  assert.deepEqual(resolvePreset(), getBuiltinPreset('pov-only'));
  assert.deepEqual(resolvePreset('victim-pov'), getBuiltinPreset('victim-pov'));
  assert.deepEqual(resolvePreset(' VICTIM-POV '), getBuiltinPreset('victim-pov'));
  assert.deepEqual(resolvePreset('not-a-real-preset'), getBuiltinPreset('pov-only'));
  assert.deepEqual(resolvePreset({ id: 'frag-pop' }), getBuiltinPreset('frag-pop'));
  assert.deepEqual(resolvePreset({ id: 'unknown-without-effects' }), getBuiltinPreset('pov-only'));
  assert.deepEqual(
    resolvePreset({ id: 'custom-look', effects: { slowmo: true, hud: 'bogus' } }),
    normalizePreset({ id: 'custom-look', effects: { slowmo: true } })
  );
  // Mutating a resolved preset must not leak into built-in definitions.
  const resolved = resolvePreset('frag-pop');
  resolved.effects.slowmo = false;
  resolved.effects.injected = true;
  assert.equal(getBuiltinPreset('frag-pop').effects.slowmo, true);
  assert.equal('injected' in getBuiltinPreset('frag-pop').effects, false);
  assert.deepEqual(
    listBuiltinPresets().map(preset => preset.id),
    BUILTIN_PRESETS.map(preset => preset.id)
  );
});

test('preset references resolve from job or highlight views with a default fallback', () => {
  assert.equal(presetRefOf({ preset: 'victim-pov' }), 'victim-pov');
  assert.equal(presetRefOf({ presetId: 'frag-pop' }), 'frag-pop');
  assert.deepEqual(presetRefOf({ preset: { id: 'x', effects: {} } }), { id: 'x', effects: {} });
  assert.equal(presetRefOf({ preset: '', presetId: ' clean-killfeed ' }), ' clean-killfeed ');
  assert.equal(presetRefOf({}), undefined);

  assert.deepEqual(resolveJobPreset({}), getBuiltinPreset('pov-only'));
  assert.deepEqual(resolveJobPreset({ preset: 'frag-pop' }), getBuiltinPreset('frag-pop'));
  assert.deepEqual(resolveJobPreset({ highlight: { presetId: 'clean-killfeed' } }), getBuiltinPreset('clean-killfeed'));
  const custom = { id: 'my-custom', effects: { slowmo: true, hsZoom: true } };
  assert.deepEqual(resolveJobPreset({ preset: custom }), normalizePreset(custom));
  assert.deepEqual(
    resolveJobPreset({ preset: 'my-custom' }, { customPresets: [normalizePreset(custom)] }).effects,
    { slowmo: true, hsZoom: true }
  );
});

test('custom preset storage saves, lists and deletes validated presets in camera-presets.json', () => {
  const dir = tempDir('demolab-presets-');
  try {
    assert.equal(presetFilePath({ dir }), path.join(dir, 'camera-presets.json'));
    assert.equal(presetFilePath({ file: '/tmp/custom.json' }), '/tmp/custom.json');
    assert.equal(presetFilePath({}), null);
    assert.deepEqual(readCustomPresets({ dir }), []);
    assert.deepEqual(
      listPresets({ dir }).map(preset => preset.id),
      BUILTIN_PRESETS.map(preset => preset.id)
    );

    const saved = saveCustomPreset(
      { id: 'My Custom', name: 'My Custom', effects: { slowmo: true, flashColor: 'gold', bogus: 1, fov: 999 } },
      { dir }
    );
    assert.deepEqual(saved, {
      id: 'my-custom',
      version: 4,
      name: 'My Custom',
      effects: { slowmo: true, flashColor: 'gold', fov: 120 }
    });
    const file = path.join(dir, PRESET_FILENAME);
    assert(fs.existsSync(file));
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(raw, { version: 4, presets: [saved] });

    saveCustomPreset({ id: 'alpha', name: 'Alpha', effects: { hud: 'game' } }, { file });
    assert.deepEqual(
      listPresets({ dir }).map(preset => preset.id),
      [...BUILTIN_PRESETS.map(preset => preset.id), 'alpha', 'my-custom']
    );
    assert.deepEqual(readCustomPresets({ dir }), [
      { id: 'alpha', version: 4, name: 'Alpha', effects: { hud: 'game' } },
      saved
    ]);

    // Saving the same id replaces the stored custom preset.
    const updated = saveCustomPreset({ id: 'my-custom', name: 'New name', effects: { xray: true } }, { dir });
    assert.equal(updated.name, 'New name');
    assert.deepEqual(readCustomPresets({ dir }).find(preset => preset.id === 'my-custom').effects, { xray: true });

    assert.equal(deleteCustomPreset('alpha', { dir }), true);
    assert.equal(deleteCustomPreset('alpha', { dir }), false);
    assert.equal(deleteCustomPreset('pov-only', { dir }), false);
    assert.deepEqual(
      readCustomPresets({ dir }).map(preset => preset.id),
      ['my-custom']
    );

    assert.throws(
      () => saveCustomPreset({ id: 'pov-only', effects: {} }, { dir }),
      error => error.code === 'builtin_preset_id'
    );
    assert.throws(
      () => saveCustomPreset({ id: 'x', effects: {} }, {}),
      error => error.code === 'preset_storage_path'
    );
    // Custom id strings resolve when the caller supplies the stored custom list.
    assert.deepEqual(resolvePreset('my-custom', { customPresets: readCustomPresets({ dir }) }), updated);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('custom preset storage ignores corrupt files and filters invalid/built-in entries', () => {
  const dir = tempDir('demolab-presets-corrupt-');
  try {
    const file = path.join(dir, PRESET_FILENAME);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, '{not json');
    assert.deepEqual(readCustomPresets({ dir }), []);
    assert.deepEqual(
      listPresets({ dir }).map(preset => preset.id),
      BUILTIN_PRESETS.map(preset => preset.id)
    );

    fs.writeFileSync(
      file,
      JSON.stringify({
        presets: [
          null,
          'nope',
          { id: 'pov-only', effects: { slowmo: true } },
          { id: 'dup', effects: { hud: 'killfeed' } },
          { id: 'dup', effects: { hud: 'game', unknown: true } },
          { id: 'clean', name: ' Clean ', effects: { hud: 'full', flashColor: 'nope' } }
        ]
      })
    );
    assert.deepEqual(readCustomPresets({ dir }), [
      { id: 'clean', version: 4, name: 'Clean', effects: { hud: 'full' } },
      { id: 'dup', version: 4, effects: { hud: 'game' } }
    ]);
    // A write through the normal helper repairs the file to validated presets.
    const repaired = writeCustomPresets(
      [{ id: 'only', effects: { slowmo: true } }, { id: 'pov-only', effects: {} }],
      { dir }
    );
    assert.deepEqual(repaired, [{ id: 'only', version: 4, effects: { slowmo: true } }]);
    assert.deepEqual(readCustomPresets({ dir }), repaired);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('custom preset storage round-trips sanitized camera bags and v1 effects-only documents', () => {
  const dir = tempDir('demolab-presets-camera-');
  try {
    const saved = saveCustomPreset(
      {
        id: 'my-orbit',
        name: 'My orbit',
        effects: { slowmo: true },
        camera: {
          mode: 'ORBIT',
          anchor: 'victim-death',
          target: 'victim',
          durationSec: 9,
          fovStart: 20,
          fovEnd: 70,
          easing: 'ease-out',
          rawXml: '<mirv_campath/>',
          command: 'mirv_cmd addAtTick 1 quit'
        }
      },
      { dir }
    );
    assert.deepEqual(saved, {
      id: 'my-orbit',
      version: 4,
      name: 'My orbit',
      effects: { slowmo: true },
      camera: {
        mode: 'orbit',
        anchor: 'victim-death',
        target: 'victim',
        durationSec: 3,
        fovStart: 40,
        fovEnd: 70,
        easing: 'ease-out'
      }
    });
    assert.deepEqual(readCustomPresets({ dir }), [saved]);
    assert.deepEqual(resolvePreset('my-orbit', { customPresets: readCustomPresets({ dir }) }), saved);
    const raw = JSON.parse(fs.readFileSync(path.join(dir, PRESET_FILENAME), 'utf8'));
    assert.equal(raw.version, 4);
    assert.equal(JSON.stringify(raw).includes('rawXml'), false);

    // A stored legacy v1 effects-only document loads as version 4 with no camera.
    fs.writeFileSync(
      path.join(dir, PRESET_FILENAME),
      JSON.stringify({
        version: 1,
        presets: [{ id: 'legacy', version: 1, name: 'Legacy', effects: { slowmo: true } }]
      })
    );
    assert.deepEqual(readCustomPresets({ dir }), [
      { id: 'legacy', version: 4, name: 'Legacy', effects: { slowmo: true } }
    ]);

    // A camera bag without a valid mode is discarded (POV-only).
    const noCamera = saveCustomPreset(
      { id: 'no-camera', name: 'No camera', effects: {}, camera: { mode: 'bogus', distance: 100 } },
      { dir }
    );
    assert.equal('camera' in noCamera, false);
    assert.deepEqual(noCamera, { id: 'no-camera', version: 4, name: 'No camera', effects: {} });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test('Slice 6 hud none clean plate normalizes and stays inside the enum', () => {
  assert.deepEqual(normalizeEffects({ hud: ' NONE ' }), { hud: 'none' });
  assert.deepEqual(normalizeEffects({ hud: 'clean' }), {});
  const preset = normalizePreset({ id: 'plate', name: 'Plate', effects: { hud: 'none' } });
  assert.deepEqual(preset, { id: 'plate', version: 4, name: 'Plate', effects: { hud: 'none' } });
});

test('Slice 6 camera.phases normalizes bounded independent phase bags and keeps legacy shape', () => {
  assert.equal(MAX_CAMERA_PHASES, 3);
  assert.equal(CAMERA_SPEED_DEFAULT, 0.4);
  const phases = normalizeCamera({
    phases: [
      { mode: ' ORBIT ', anchor: 'last-kill', target: 'victim', speed: 0.7, rawXml: '<x/>', commands: ['quit'] },
      { anchor: 'victim-death' },
      'nope',
      { mode: ' static ', anchor: 'clip-end', target: 'victim', durationSec: 99 },
      { mode: 'zoom', anchor: 'last-kill', target: 'victim' }
    ],
    mode: 'pan',
    rawXml: '<ignored/>'
  });
  // The cap applies to raw phase indexes like the sidecar (entries at index >= 3 are ignored).
  assert.deepEqual(phases, {
    phases: [{ mode: 'orbit', anchor: 'last-kill', target: 'victim', speed: 0.7 }]
  });
  assert.deepEqual(
    normalizeCamera({
      phases: [
        { mode: ' ORBIT ', anchor: 'last-kill', target: 'victim', speed: 0.7, rawXml: '<x/>', commands: ['quit'] },
        { anchor: 'victim-death' },
        { mode: ' static ', anchor: 'clip-end', target: 'victim', durationSec: 99 },
        { mode: 'zoom', anchor: 'last-kill', target: 'victim' }
      ],
      mode: 'pan',
      rawXml: '<ignored/>'
    }),
    {
      phases: [
        { mode: 'orbit', anchor: 'last-kill', target: 'victim', speed: 0.7 },
        { mode: 'static', anchor: 'clip-end', target: 'victim', durationSec: 3 }
      ]
    }
  );
  assert.equal(JSON.stringify(phases).includes('rawXml'), false);
  assert.equal(JSON.stringify(phases).includes('commands'), false);

  // Missing/unknown modes are dropped; when every phase is invalid the legacy top-level bag is used.
  assert.deepEqual(
    normalizeCamera({
      phases: [{ mode: 'bogus' }, { mode: 'post-zoom' }, {}],
      mode: 'PAN',
      panDeg: 999,
      rawXml: '<x/>'
    }),
    { mode: 'pan', panDeg: 180 }
  );
  assert.deepEqual(normalizeCamera({ phases: [], mode: 'orbit' }), { mode: 'orbit' });
  assert.deepEqual(normalizeCamera({ phases: [{ mode: 'bogus' }] }), {});
  // Legacy single-bag shape is untouched when phases is absent.
  assert.deepEqual(normalizeCamera({ mode: 'ORBIT', speed: 0.8 }), { mode: 'orbit', speed: 0.8 });
  assert.equal(cameraOfPreset({ camera: { phases: [{ mode: 'orbit' }, { mode: 'static' }] } }).phases.length, 2);
  // Cap is deterministic at MAX_CAMERA_PHASES entries in request order.
  const capped = normalizeCamera({
    phases: [
      { mode: 'orbit' },
      { mode: 'pan' },
      { mode: 'zoom' },
      { mode: 'static' }
    ]
  });
  assert.deepEqual(capped.phases.map(phase => phase.mode), ['orbit', 'pan', 'zoom']);
});

test('Slice 6 presets round-trip phases and drop raw XML/commands', () => {
  const directed = normalizePreset({
    id: 'phase-look',
    name: 'Phase look',
    effects: { hud: 'none' },
    camera: {
      phases: [
        { mode: 'orbit', anchor: 'last-kill', target: 'victim', speed: 0.6, xml: '<bad/>' },
        { mode: 'static', anchor: 'clip-end', target: 'pov-player', durationSec: 2 }
      ]
    }
  });
  assert.deepEqual(directed, {
    id: 'phase-look',
    version: 4,
    name: 'Phase look',
    effects: { hud: 'none' },
    camera: {
      phases: [
        { mode: 'orbit', anchor: 'last-kill', target: 'victim', speed: 0.6 },
        { mode: 'static', anchor: 'clip-end', target: 'pov-player', durationSec: 2 }
      ]
    }
  });
  assert.equal(JSON.stringify(directed).includes('xml'), false);
  const dir = tempDir('demolab-presets-phases-');
  try {
    const saved = saveCustomPreset(directed, { dir });
    assert.deepEqual(saved, directed);
    assert.deepEqual(readCustomPresets({ dir }), [directed]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
