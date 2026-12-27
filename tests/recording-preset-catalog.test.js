const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const presetCatalog = require('../src/lib/presetCatalog');
const presets = require('../src/lib/recordingPresets');

const root = path.join(__dirname, '..');
const mainSource = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');
const recordingIpcSource = fs.readFileSync(path.join(root, 'src', 'lib', 'recordingIpc.js'), 'utf8');
const preloadSource = fs.readFileSync(path.join(root, 'src', 'preload.js'), 'utf8');

const tempDir = prefix => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

test('preset catalog lists normalized built-ins, custom ids and whitelist metadata', () => {
  const dir = tempDir('demolab-catalog-');
  try {
    const catalog = presetCatalog.listCatalog({ dir });
    assert.deepEqual(
      catalog.presets.map(preset => preset.id),
      presets.BUILTIN_PRESETS.map(preset => preset.id)
    );
    assert.deepEqual(
      catalog.builtinIds,
      [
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
      ]
    );
    assert.deepEqual(catalog.customIds, []);
    assert.equal(catalog.defaultPresetId, 'pov-only');
    assert.deepEqual(Object.keys(catalog.effectFields), Object.keys(presets.EFFECT_FIELDS));
    assert.deepEqual(Object.keys(catalog.cameraFields), Object.keys(presets.CAMERA_FIELDS));
    assert.deepEqual(catalog.effectFields.hud.values, presets.HUD_MODES);
    assert.deepEqual(catalog.effectFields.motionBlur.values, presets.MOTION_BLUR_MODES);
    assert.deepEqual(catalog.effectFields.viewmodelFov, { type: 'number', min: 54, max: 68, integer: true });
    assert.deepEqual(catalog.cameraFields.mode.values, presets.CAMERA_MODES);
    assert.deepEqual(catalog.cameraFields.anchor.values, presets.CAMERA_ANCHORS);
    assert.deepEqual(catalog.cameraFields.target.values, presets.CAMERA_TARGETS);
    assert.deepEqual(catalog.cameraFields.easing.values, presets.EASINGS);
    assert.deepEqual(catalog.cameraFields.durationSec, { type: 'number', min: 0.4, max: 3 });
    // The returned metadata is a copy suitable for IPC structured cloning.
    catalog.effectFields.fov.min = 1;
    catalog.cameraFields.durationSec.max = 99;
    assert.equal(presets.EFFECT_FIELDS.fov.min, 60);
    assert.equal(presets.CAMERA_FIELDS.durationSec.max, 3);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('preset catalog saves, updates, lists and deletes custom presets with clamping', () => {
  const dir = tempDir('demolab-catalog-crud-');
  try {
    const saved = presetCatalog.savePreset(
      {
        id: ' My Look! ',
        name: ' My Look ',
        description: ' Custom description ',
        effects: {
          slowmo: true,
          flashColor: 'GOLD',
          fov: 999,
          potato: true,
          motionBlur: ' CINEMATIC ',
          viewmodelFov: 999,
          unknown: 'ignored',
          consoleCommands: ['quit']
        },
        camera: { mode: 'ORBIT', anchor: 'victim-death', target: 'victim', distance: 999, rawXml: '<x/>' }
      },
      { dir }
    );
    assert.deepEqual(saved, {
      id: 'my-look',
      version: 4,
      name: 'My Look',
      description: 'Custom description',
      effects: { slowmo: true, flashColor: 'gold', fov: 120, potato: true, motionBlur: 'cinematic', viewmodelFov: 68 },
      camera: { mode: 'orbit', anchor: 'victim-death', target: 'victim', distance: 250 }
    });
    assert.deepEqual(presets.readCustomPresets({ dir }), [saved]);

    const phased = presetCatalog.savePreset(
      {
        id: 'phase-look',
        name: 'Phase look',
        effects: { hud: 'none' },
        camera: {
          phases: [
            { mode: 'orbit', anchor: 'last-kill', target: 'victim', speed: 0.6, rawXml: '<x/>' },
            { mode: 'static', anchor: 'clip-end', target: 'victim', durationSec: 2 }
          ]
        }
      },
      { dir }
    );
    assert.deepEqual(phased, {
      id: 'phase-look',
      version: 4,
      name: 'Phase look',
      effects: { hud: 'none' },
      camera: {
        phases: [
          { mode: 'orbit', anchor: 'last-kill', target: 'victim', speed: 0.6 },
          { mode: 'static', anchor: 'clip-end', target: 'victim', durationSec: 2 }
        ]
      }
    });
    assert.equal(JSON.stringify(phased).includes('rawXml'), false);

    let catalog = presetCatalog.listCatalog({ dir });
    assert.deepEqual(catalog.customIds, ['my-look', 'phase-look']);
    assert.equal(catalog.presets.at(-1).id, 'phase-look');

    const updated = presetCatalog.savePreset(
      { id: 'my-look', name: 'Renamed', effects: { hud: 'KILLFEED', fov: 1, slowmo: false } },
      { dir }
    );
    assert.deepEqual(updated, {
      id: 'my-look',
      version: 4,
      name: 'Renamed',
      effects: { slowmo: false, hud: 'killfeed', fov: 60 }
    });
    catalog = presetCatalog.listCatalog({ dir });
    assert.deepEqual(catalog.customIds, ['my-look', 'phase-look']);
    assert.deepEqual(catalog.presets.find(preset => preset.id === 'my-look'), updated);

    assert.equal(presetCatalog.deletePreset(' my-look ', { dir }), true);
    assert.equal(presetCatalog.deletePreset('my-look', { dir }), false);
    assert.equal(presetCatalog.deletePreset('phase-look', { dir }), true);
    catalog = presetCatalog.listCatalog({ dir });
    assert.deepEqual(catalog.customIds, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('preset catalog rejects built-in overwrite/delete and invalid input with clear errors', () => {
  const dir = tempDir('demolab-catalog-errors-');
  try {
    assert.throws(
      () => presetCatalog.savePreset({ id: 'pov-only', name: 'Nope', effects: {} }, { dir }),
      error => error.code === 'builtin_preset_id' && /Built-in presets cannot be overwritten/.test(error.message)
    );
    assert.throws(
      () => presetCatalog.savePreset({ id: '   ', name: 'Nope', effects: {} }, { dir }),
      error => error.code === 'preset_id_invalid' && /preset ID/.test(error.message)
    );
    assert.throws(
      () => presetCatalog.savePreset({ id: 'new-look', name: '   ', effects: {} }, { dir }),
      error => error.code === 'preset_name_required' && /name/.test(error.message)
    );
    assert.throws(
      () => presetCatalog.savePreset(null, { dir }),
      error => error.code === 'preset_invalid'
    );
    assert.throws(
      () => presetCatalog.deletePreset('pov-only', { dir }),
      error => error.code === 'builtin_preset_delete' && /Built-in presets cannot be deleted/.test(error.message)
    );
    assert.throws(
      () => presetCatalog.deletePreset('', { dir }),
      error => error.code === 'preset_id_invalid'
    );
    assert.throws(
      () => presetCatalog.listCatalog({}),
      error => error.code === 'preset_storage_path'
    );
    // Nothing invalid was written.
    assert.deepEqual(presets.readCustomPresets({ dir }), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

async function loadMainPresetHandlers(dir) {
  const ipc = {};
  const context = vm.createContext({
    ipcMain: {
      handle: (name, wrapper) => {
        ipc[name] = wrapper;
      }
    },
    trMain: text => text,
    presetCatalog,
    app: {
      getPath: name => {
        assert.equal(name, 'userData');
        return dir;
      }
    },
    console
  });
  const handleStart = mainSource.indexOf('function handle(name, fn) {');
  const handleEnd = mainSource.indexOf('function registerIpc()');
  assert.ok(handleStart >= 0 && handleEnd > handleStart, 'main handle wrapper is present');
  vm.runInContext(mainSource.slice(handleStart, handleEnd), context);

  const start = recordingIpcSource.indexOf("  handle('presets:list'");
  const deleteStart = recordingIpcSource.indexOf("  handle('presets:delete'");
  const end = recordingIpcSource.indexOf('\n', deleteStart);
  assert.ok(start >= 0 && deleteStart > start && end > deleteStart, 'preset IPC handlers are registered in recordingIpc');
  vm.runInContext(recordingIpcSource.slice(start, end), context);
  return ipc;
}

test('main registers presets IPC against app.getPath(userData) and returns ok envelopes', async () => {
  const dir = tempDir('demolab-catalog-ipc-');
  try {
    assert.match(mainSource, /const presetCatalog = require\('\.\/lib\/presetCatalog'\)/);
    const handlers = recordingIpcSource.slice(
      recordingIpcSource.indexOf("  handle('presets:list'"),
      recordingIpcSource.indexOf('\n', recordingIpcSource.indexOf("  handle('presets:delete'"))
    );
    assert.match(handlers, /presetCatalog\.listCatalog\(\{ dir: app\.getPath\('userData'\) \}\)/);
    assert.match(handlers, /presetCatalog\.savePreset\(preset, \{ dir: app\.getPath\('userData'\) \}\)/);
    assert.match(handlers, /presetCatalog\.deletePreset\(id, \{ dir: app\.getPath\('userData'\) \}\)/);

    const ipc = await loadMainPresetHandlers(dir);
    assert.equal(typeof ipc['presets:list'], 'function');
    assert.equal(typeof ipc['presets:save'], 'function');
    assert.equal(typeof ipc['presets:delete'], 'function');

    const listed = await ipc['presets:list'](null);
    assert.equal(listed.ok, true);
    assert.deepEqual(listed.value.builtinIds, [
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
    assert.deepEqual(Object.keys(listed.value.cameraFields), Object.keys(presets.CAMERA_FIELDS));

    const saved = await ipc['presets:save'](null, {
      id: 'ipc-look',
      name: 'IPC Look',
      effects: { damage: true, hud: 'match', fov: 200, motionBlur: 'SMOOTH', viewmodelFov: 1 }
    });
    assert.equal(saved.ok, true);
    assert.deepEqual(saved.value, {
      id: 'ipc-look',
      version: 4,
      name: 'IPC Look',
      effects: { damage: true, hud: 'match', fov: 120, motionBlur: 'smooth', viewmodelFov: 54 }
    });

    const rejected = await ipc['presets:save'](null, { id: 'pov-only', name: 'Nope', effects: {} });
    assert.equal(rejected.ok, false);
    assert.match(rejected.error, /Built-in presets cannot be overwritten/);

    const rejectedDelete = await ipc['presets:delete'](null, 'frag-pop');
    assert.equal(rejectedDelete.ok, false);
    assert.match(rejectedDelete.error, /Built-in presets cannot be deleted/);

    const deleted = await ipc['presets:delete'](null, 'ipc-look');
    assert.equal(deleted.ok, true);
    assert.equal(deleted.value, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function loadPreloadApi(ipcInvoke) {
  const calls = [];
  let exposed;
  const context = vm.createContext({
    require: id => {
      assert.equal(id, 'electron');
      return {
        contextBridge: {
          exposeInMainWorld: (name, api) => {
            assert.equal(name, 'api');
            exposed = api;
          }
        },
        ipcRenderer: {
          invoke: async (channel, ...args) => {
            calls.push([channel, ...args]);
            return ipcInvoke(channel, args);
          },
          on: () => {},
          removeListener: () => {}
        },
        webFrame: {
          getZoomFactor: () => 1,
          setZoomFactor: () => {}
        }
      };
    },
    console
  });
  vm.runInContext(preloadSource, context);
  assert.ok(exposed, 'preload exposes the api bridge');
  return { api: exposed, calls };
}

test('preload exposes presetsList/presetsSave/presetsDelete over the preset channels', async () => {
  assert.match(preloadSource, /presetsList: \(\) => call\('presets:list'\)/);
  assert.match(preloadSource, /presetsSave: preset => call\('presets:save', preset\)/);
  assert.match(preloadSource, /presetsDelete: id => call\('presets:delete', id\)/);

  const { api, calls } = loadPreloadApi((channel, args) => {
    if (channel === 'presets:save') return { ok: true, value: { id: args[0].id } };
    if (channel === 'presets:delete') return { ok: true, value: true };
    return { ok: true, value: { presets: [], builtinIds: [], effectFields: {} } };
  });
  assert.deepEqual(await api.presetsList(), { presets: [], builtinIds: [], effectFields: {} });
  assert.deepEqual(await api.presetsSave({ id: 'my-look', name: 'My Look', effects: {} }), { id: 'my-look' });
  assert.equal(await api.presetsDelete('my-look'), true);
  assert.deepEqual(
    calls.map(call => call[0]),
    ['presets:list', 'presets:save', 'presets:delete']
  );
  assert.deepEqual(calls[1][1], { id: 'my-look', name: 'My Look', effects: {} });
  assert.deepEqual(calls[2], ['presets:delete', 'my-look']);

  const failing = loadPreloadApi(() => ({ ok: false, error: 'Built-in presets cannot be deleted.' }));
  await assert.rejects(failing.api.presetsDelete('pov-only'), /Built-in presets cannot be deleted/);
});
