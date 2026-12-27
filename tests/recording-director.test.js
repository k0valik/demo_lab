const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const RecordingDirector = require('../src/renderer/recording-director');
const presets = require('../src/lib/recordingPresets');
const { loadCatalog, flattenCatalog, createTranslator } = require('../src/lib/i18n');

const root = path.join(__dirname, '..');
const directorSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'recording-director.js'), 'utf8');
const highlightsSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'highlights.js'), 'utf8');
const entries = flattenCatalog(loadCatalog());

test('rendered effect whitelist mirrors the main-process EFFECT_FIELDS', () => {
  assert.deepEqual(Object.keys(RecordingDirector.FALLBACK_EFFECT_FIELDS), Object.keys(presets.EFFECT_FIELDS));
  for (const [key, spec] of Object.entries(presets.EFFECT_FIELDS)) {
    const rendered = RecordingDirector.FALLBACK_EFFECT_FIELDS[key];
    assert.equal(rendered.type, spec.type, `${key}.type`);
    assert.deepEqual(rendered.values, spec.values, `${key}.values`);
    assert.equal(rendered.min, spec.min, `${key}.min`);
    assert.equal(rendered.max, spec.max, `${key}.max`);
    assert.equal(rendered.integer, spec.integer, `${key}.integer`);
  }
});

test('rendered camera whitelist mirrors the main-process CAMERA_FIELDS', () => {
  assert.deepEqual(Object.keys(RecordingDirector.FALLBACK_CAMERA_FIELDS), Object.keys(presets.CAMERA_FIELDS));
  for (const [key, spec] of Object.entries(presets.CAMERA_FIELDS)) {
    const rendered = RecordingDirector.FALLBACK_CAMERA_FIELDS[key];
    assert.equal(rendered.type, spec.type, `${key}.type`);
    assert.deepEqual(rendered.values, spec.values, `${key}.values`);
    assert.equal(rendered.min, spec.min, `${key}.min`);
    assert.equal(rendered.max, spec.max, `${key}.max`);
    assert.equal(rendered.integer, spec.integer, `${key}.integer`);
  }
});

test('all recordingDirector keys used by the renderer exist with EN and HU text', () => {
  for (const source of [directorSource, highlightsSource]) {
    for (const match of source.matchAll(/'(recordingDirector\.[A-Za-z0-9_]+)'/g)) {
      const entry = entries[match[1]];
      assert.ok(entry, `locale key ${match[1]} exists`);
      assert(entry.en.trim().length > 0, `${match[1]} has English`);
      assert(entry.hu.trim().length > 0, `${match[1]} has Hungarian`);
    }
  }
  for (const key of Object.values(RecordingDirector.EFFECT_LABEL_KEYS)) {
    assert.ok(entries[key], `effect label key ${key} exists`);
  }
  for (const values of Object.values(RecordingDirector.EFFECT_VALUE_KEYS)) {
    for (const key of Object.values(values)) assert.ok(entries[key], `effect value key ${key} exists`);
  }
  for (const key of Object.keys(presets.EFFECT_FIELDS)) {
    assert.ok(RecordingDirector.EFFECT_LABEL_KEYS[key], `effect ${key} has a label key`);
  }
  for (const key of Object.keys(presets.CAMERA_FIELDS)) {
    assert.ok(RecordingDirector.CAMERA_LABEL_KEYS[key], `camera ${key} has a label key`);
  }
  for (const values of Object.values(RecordingDirector.CAMERA_VALUE_KEYS)) {
    for (const key of Object.values(values)) assert.ok(entries[key], `camera value key ${key} exists`);
  }
  for (const key of Object.values(RecordingDirector.EFFECT_HINT_KEYS)) {
    assert.ok(entries[key], `effect hint key ${key} exists`);
  }
});

test('preset names, descriptions and effect summaries are localized', () => {
  const tr = (key, vars) => {
    const text = entries[key] ? entries[key].en : key;
    return vars ? text.replace(/\{(\w+)\}/g, (match, name) => (name in vars ? String(vars[name]) : match)) : text;
  };
  assert.equal(RecordingDirector.presetName(presets.getBuiltinPreset('pov-only'), tr), 'POV only');
  assert.equal(
    RecordingDirector.presetDescription(presets.getBuiltinPreset('pov-only'), tr),
    "The current recording: the highlighted player's POV with no extra look."
  );
  assert.equal(RecordingDirector.presetName({ id: 'mine', name: 'My look' }, tr), 'My look');
  assert.equal(RecordingDirector.presetName({ id: 'no-name' }, tr), 'no-name');
  assert.equal(RecordingDirector.presetDescription({ id: 'mine', description: 'Desc' }, tr), 'Desc');
  assert.equal(RecordingDirector.presetDescription({ id: 'mine' }, tr), '');

  assert.deepEqual(RecordingDirector.effectSummary(presets.getBuiltinPreset('pov-only'), presets.EFFECT_FIELDS, tr), []);
  assert.deepEqual(RecordingDirector.effectSummary(presets.getBuiltinPreset('frag-pop'), presets.EFFECT_FIELDS, tr), [
    'Slow motion',
    'Kill flash',
    'Kill flash colour: Pink',
    'Headshot zoom'
  ]);
  assert.deepEqual(
    RecordingDirector.effectSummary(presets.getBuiltinPreset('cinematic-pop'), presets.EFFECT_FIELDS, tr),
    ['Slow motion', 'Kill flash', 'Motion blur: Cinematic', 'Viewmodel FOV: 60']
  );
  assert.deepEqual(
    RecordingDirector.effectSummary(presets.getBuiltinPreset('potato-pop'), presets.EFFECT_FIELDS, tr),
    ['Potato look']
  );
  assert.deepEqual(
    RecordingDirector.effectSummary(
      {
        id: 'custom',
        effects: {
          slowmo: false,
          damage: true,
          hud: 'killfeed',
          voice: 'team',
          fov: 100,
          potato: true,
          motionBlur: 'smooth',
          viewmodelFov: 60,
          unknown: true
        }
      },
      presets.EFFECT_FIELDS,
      tr
    ),
    [
      'Damage numbers',
      'HUD: Killfeed only',
      'Voice: Team only',
      'Field of view: 100',
      'Potato look',
      'Motion blur: Smooth',
      'Viewmodel FOV: 60'
    ]
  );
  assert.deepEqual(RecordingDirector.cameraSummary(presets.getBuiltinPreset('pov-only'), presets.CAMERA_FIELDS, tr), []);
  assert.deepEqual(
    RecordingDirector.cameraSummary(presets.getBuiltinPreset('death-orbit'), presets.CAMERA_FIELDS, tr),
    ['Camera mode: Orbit', 'Camera anchor: Victim death', 'Camera target: Victim', 'Duration (s): 1.4 s', 'FOV: 90 → 70', 'Easing: Ease out']
  );
  assert.deepEqual(
    RecordingDirector.cameraSummary(
      {
        id: 'custom-cam',
        camera: { mode: 'PAN', panDeg: 999, fovStart: 80, xml: '<x/>' }
      },
      presets.CAMERA_FIELDS,
      tr
    ),
    ['Camera mode: Pan', 'FOV: 80 → —']
  );
});

test('queue keys, preset selection and catalog reconciliation keep custom selections valid', () => {
  const itemA = { demo: { id: 'demo-1' }, player: { steamid: 'p1' }, highlight: { id: 'cand-1' } };
  const itemB = { demo: { id: 'demo-1' }, player: { steamid: 'p2' }, highlight: { id: 'cand-2' } };
  assert.equal(RecordingDirector.queueKey(itemA), '["demo-1","p1","cand-1"]');
  assert.notEqual(RecordingDirector.queueKey(itemA), RecordingDirector.queueKey(itemB));

  const catalog = {
    presets: [
      { id: 'pov-only', nameKey: 'recordingPresets.pov_only_name', effects: {} },
      { id: 'frag-pop', nameKey: 'recordingPresets.frag_pop_name', effects: { slowmo: true } },
      { id: 'my-look', name: 'My Look', effects: { slowmo: true } }
    ],
    builtinIds: ['pov-only', 'frag-pop'],
    defaultPresetId: 'pov-only',
    effectFields: presets.EFFECT_FIELDS
  };
  const hlState = {
    presetCatalog: catalog,
    defaultPresetId: 'victim-pov', // stale, not in this catalog -> fallback pov-only
    presetByKey: new Map([[RecordingDirector.queueKey(itemA), 'my-look']])
  };
  const reconciled = RecordingDirector.reconcileSelections(
    { defaultPresetId: hlState.defaultPresetId, assignments: hlState.presetByKey },
    catalog
  );
  assert.equal(reconciled.defaultPresetId, 'pov-only');
  assert.deepEqual([...reconciled.assignments.entries()], [['["demo-1","p1","cand-1"]', 'my-look']]);
  hlState.defaultPresetId = reconciled.defaultPresetId;
  hlState.presetByKey = reconciled.assignments;

  assert.equal(RecordingDirector.presetIdFor(hlState, itemA), 'my-look');
  assert.equal(RecordingDirector.presetIdFor(hlState, itemB), 'pov-only');

  // A deleted custom preset falls back to the default; an invalid default falls back to pov-only.
  hlState.presetByKey.set(RecordingDirector.queueKey(itemA), 'deleted-look');
  hlState.defaultPresetId = 'deleted-look';
  assert.equal(RecordingDirector.presetIdFor(hlState, itemA), 'pov-only');
  hlState.presetByKey.set(RecordingDirector.queueKey(itemA), 'frag-pop');
  assert.equal(RecordingDirector.presetIdFor(hlState, itemA), 'frag-pop');
});

test('validateDraft normalizes ids, clamps effects, strips unknown fields and rejects invalid drafts', () => {
  const catalog = {
    builtinIds: ['pov-only', 'frag-pop'],
    effectFields: presets.EFFECT_FIELDS
  };
  const valid = RecordingDirector.validateDraft(
    {
      id: ' My Custom Look! ',
      name: ' My Custom Look ',
      description: ' A nice look ',
      effects: {
        slowmo: true,
        damage: false,
        hud: 'KILLFEED',
        flashColor: 'gold',
        voice: 'nobody',
        fov: 999,
        potato: true,
        motionBlur: ' CINEMATIC ',
        viewmodelFov: 999,
        consoleCommands: ['quit'],
        injected: true
      }
    },
    { catalog }
  );
  assert.deepEqual(valid, {
    ok: true,
    payload: {
      id: 'my-custom-look',
      name: 'My Custom Look',
      description: 'A nice look',
      effects: {
        slowmo: true,
        hud: 'killfeed',
        flashColor: 'gold',
        fov: 120,
        potato: true,
        motionBlur: 'cinematic',
        viewmodelFov: 68
      }
    }
  });

  const clamped = RecordingDirector.validateDraft(
    { id: 'low-fov', name: 'Low', effects: { fov: 1 } },
    { catalog }
  );
  assert.equal(clamped.ok, true);
  assert.deepEqual(clamped.payload.effects, { fov: 60 });
  assert.equal('description' in clamped.payload, false);

  const slice5 = RecordingDirector.validateDraft(
    {
      id: 'low-vm',
      name: 'Low VM',
      effects: { potato: false, motionBlur: 'off', viewmodelFov: 10, unknown: 1 }
    },
    { catalog }
  );
  assert.equal(slice5.ok, true);
  assert.deepEqual(slice5.payload.effects, { motionBlur: 'off', viewmodelFov: 54 });
  const invalidSlice5 = RecordingDirector.validateDraft(
    { id: 'bad-slice5', name: 'Bad', effects: { potato: 'yes', motionBlur: 'ultra', viewmodelFov: '60' } },
    { catalog }
  );
  assert.equal(invalidSlice5.ok, true);
  assert.deepEqual(invalidSlice5.payload.effects, { viewmodelFov: 60 });

  const edited = RecordingDirector.validateDraft(
    { id: 'changed-id-ignored', name: 'Edited', effects: { fov: '75' } },
    { catalog, editingOriginalId: 'my-custom-look' }
  );
  assert.equal(edited.ok, true);
  assert.equal(edited.payload.id, 'my-custom-look');
  assert.deepEqual(edited.payload.effects, { fov: 75 });

  assert.deepEqual(
    RecordingDirector.validateDraft({ id: 'missing-name', name: '   ', effects: {} }, { catalog }),
    { ok: false, errorKey: 'recordingDirector.preset_name_required' }
  );
  assert.deepEqual(
    RecordingDirector.validateDraft({ id: '   ', name: 'No id', effects: {} }, { catalog }),
    { ok: false, errorKey: 'recordingDirector.preset_id_invalid' }
  );
  assert.deepEqual(
    RecordingDirector.validateDraft({ id: 'pov-only', name: 'Built-in', effects: {} }, { catalog }),
    { ok: false, errorKey: 'recordingDirector.builtin_readonly' }
  );
  assert.deepEqual(
    RecordingDirector.validateDraft(
      { id: 'whatever', name: 'Built-in edit', effects: {} },
      { catalog, editingOriginalId: 'frag-pop' }
    ),
    { ok: false, errorKey: 'recordingDirector.builtin_readonly' }
  );
});

test('validateDraft normalizes camera drafts, strips unknown keys and omits empty cameras', () => {
  const catalog = { builtinIds: ['pov-only', 'frag-pop'], effectFields: presets.EFFECT_FIELDS, cameraFields: presets.CAMERA_FIELDS };
  const valid = RecordingDirector.validateDraft(
    {
      id: 'cam-look',
      name: 'Cam Look',
      effects: {},
      camera: {
        mode: 'ORBIT',
        anchor: 'victim-death',
        target: 'victim',
        durationSec: 99,
        fovStart: '70',
        easing: 'EASE-IN-OUT',
        rawXml: '<point/>',
        commands: 'quit'
      }
    },
    { catalog }
  );
  assert.deepEqual(valid, {
    ok: true,
    payload: {
      id: 'cam-look',
      name: 'Cam Look',
      effects: {},
      camera: {
        mode: 'orbit',
        anchor: 'victim-death',
        target: 'victim',
        durationSec: 3,
        fovStart: 70,
        easing: 'ease-in-out'
      }
    }
  });
  const none = RecordingDirector.validateDraft(
    { id: 'no-cam', name: 'No cam', effects: {}, camera: { mode: '', distance: 100 } },
    { catalog }
  );
  assert.equal(none.ok, true);
  assert.equal('camera' in none.payload, false);
  assert.deepEqual(none.payload, { id: 'no-cam', name: 'No cam', effects: {} });
  const invalidMode = RecordingDirector.validateDraft(
    { id: 'bad-cam', name: 'Bad cam', camera: { mode: 'dolly', distance: 100 } },
    { catalog }
  );
  assert.equal(invalidMode.ok, true);
  assert.equal('camera' in invalidMode.payload, false);
});

function fakeH(tag, attrs = {}, ...children) {
  const node = {
    tag,
    attrs: { ...(attrs || {}) },
    children: children.flat(Infinity).filter(child => child != null && child !== false)
  };
  node.getAttribute = name => (name in node.attrs ? String(node.attrs[name]) : null);
  node.setAttribute = (name, value) => {
    node.attrs[name] = String(value);
  };
  node.classList = {
    toggle: (name, force) => {
      const classes = new Set(String(node.attrs.class || '').split(/\s+/).filter(Boolean));
      const add = force === undefined ? !classes.has(name) : !!force;
      if (add) classes.add(name);
      else classes.delete(name);
      node.attrs.class = [...classes].join(' ');
      return add;
    }
  };
  return node;
}

function renderWithContext(mutate) {
  const catalogData = loadCatalog();
  const translator = createTranslator({ catalog: catalogData, language: 'hu' });
  const state = {
    view: 'highlights',
    hl: {
      queue: new Map(),
      presetByKey: new Map(),
      defaultPresetId: 'pov-only',
      presetCatalog: {
        presets: [
          ...presets.listBuiltinPresets(),
          {
            id: 'my-look',
            version: 1,
            name: 'My Look',
            description: 'Custom description',
            effects: { slowmo: true, fov: 100 }
          }
        ],
        builtinIds: presets.BUILTIN_PRESETS.map(preset => preset.id),
        defaultPresetId: 'pov-only',
        effectFields: presets.EFFECT_FIELDS,
        cameraFields: presets.CAMERA_FIELDS
      },
      presetsLoading: false,
      presetsError: null,
      director: true,
      directorEditing: null,
      directorEditorError: '',
      directorSaving: false
    }
  };
  mutate?.(state);
  const context = vm.createContext({
    state,
    h: fakeH,
    hL: fakeH,
    loc: (key, vars) => translator.t(key, vars),
    locFn: fn => fn(),
    icon: svg => fakeH('svg', { svg }),
    ICONS: { x: 'x', trash: 'trash', film: 'film', check: 'check', rec: 'rec' },
    toast: () => {},
    spinner: px => fakeH('span', { class: 'spinner', size: px }),
    modal: content => {
      context.lastModal = content;
      return content;
    },
    closeModal: () => {},
    mapThumb: map => fakeH('img', { class: 'map-thumb', map }),
    avatar: (name, steamid) => fakeH('span', { class: 'avatar', name, steamid }),
    mapName: map => map,
    fmtShort: ms => `date-${ms}`,
    fmtDate: ms => `date-${ms}`,
    trKey: (key, vars) => translator.t(key, vars),
    trText: (text, vars) => translator.tr(text, vars),
    renderHighlights: () => {},
    navBatch: fn => fn(),
    api: {
      presetsList: async () => state.hl.presetCatalog,
      presetsSave: async payload => payload,
      presetsDelete: async () => true
    },
    console
  });
  vm.runInContext(`${directorSource}\nthis.__director = RecordingDirector;`, context);
  return { context, state, translator, tree: context.__director.render() };
}

const allNodes = node => {
  if (!node || typeof node !== 'object') return [];
  return [node, ...(node.children || []).filter(child => typeof child === 'object').flatMap(allNodes)];
};
const allText = node =>
  typeof node === 'string'
    ? [node]
    : node && typeof node === 'object'
      ? (node.children || []).flatMap(allText)
      : [];
const findBy = (tree, predicate) => allNodes(tree).filter(predicate);

test('director page renders localized queue rows, built-in cards and custom actions', () => {
  const item = {
    demo: { id: 'demo-1', date: 1767225600000, customName: null },
    map: 'de_mirage',
    score: { mine: 13, enemy: 9 },
    player: { steamid: 'p1', name: 'KÁZSÉ' },
    highlight: { id: 'cand-1', round: 7 }
  };
  const { state, translator, tree } = renderWithContext(st => {
    st.hl.queue.set(RecordingDirector.queueKey(item), item);
    st.hl.presetByKey.set(RecordingDirector.queueKey(item), 'my-look');
  });
  const text = allText(tree).join('\n');
  assert.match(text, new RegExp(translator.t('recordingDirector.open')));
  assert.match(text, new RegExp(translator.t('recordingDirector.queue_title')));
  assert.match(text, new RegExp(translator.t('recordingPresets.pov_only_name')));
  assert.match(text, new RegExp(translator.t('recordingPresets.pov_only_desc')));
  assert.match(text, /My Look/);
  assert.match(text, /Custom description/);
  assert.match(text, new RegExp(translator.t('recordingDirector.effect_slowmo')));
  assert.match(text, /Látómező: 100/);
  assert.match(text, /de_mirage · R7 · KÁZSÉ/);
  assert.match(text, new RegExp(translator.t('recordingDirector.queue_count', { n: 1 })));

  const selects = findBy(tree, node => node.tag === 'select');
  assert(selects.length >= 2, 'default and per-clip preset selects render');
  const queueSelect = selects.find(select => select.attrs['aria-label'] === translator.t('recordingDirector.clip_preset_title'));
  assert(queueSelect, 'queue row has a preset selector');
  assert.deepEqual(
    queueSelect.children.map(option => option.attrs.value),
    [...presets.BUILTIN_PRESETS.map(preset => preset.id), 'my-look']
  );
  assert.match(
    text,
    new RegExp(`${translator.t('recordingDirector.camera_mode')}: ${translator.t('recordingDirector.value_camera_mode_orbit')}`)
  );
  assert.match(
    text,
    new RegExp(
      `${translator.t('recordingDirector.camera_anchor')}: ${translator.t('recordingDirector.value_camera_anchor_victim_death')}`
    )
  );

  const buttons = findBy(tree, node => node.tag === 'button');
  const editButtons = buttons.filter(button => allText(button).join('').includes(translator.t('common.edit')));
  const deleteButtons = buttons.filter(button => allText(button).join('').includes(translator.t('common.delete')));
  assert.equal(editButtons.length, 1, 'only the custom preset has an Edit action');
  assert.equal(deleteButtons.length, 1, 'only the custom preset has a Delete action');
  assert.equal(
    buttons.filter(button => allText(button).join('').includes(translator.t('recordingDirector.read_only'))).length,
    0,
    'read-only badge is not a button'
  );
  assert.equal(
    allText(tree).filter(value => value === translator.t('recordingDirector.read_only')).length,
    presets.BUILTIN_PRESETS.length
  );

  // Built-ins have no Edit/Delete buttons; deleting asks via modal.
  const customCard = findBy(tree, node => node.tag === 'article' && allText(node).join(' ').includes('My Look'))[0];
  const customButtons = findBy(customCard, node => node.tag === 'button');
  customButtons.find(button => allText(button).join('').includes(translator.t('common.delete'))).attrs.onclick();
  assert.equal(state.hl.queue.size, 1);
  assert.equal(state.hl.presetByKey.get(RecordingDirector.queueKey(item)), 'my-look');
});

test('director page renders loading/error/empty states and the custom preset editor', () => {
  const loading = renderWithContext(st => {
    st.hl.presetCatalog = null;
    st.hl.presetsLoading = true;
  });
  assert.match(allText(loading.tree).join('\n'), new RegExp(loading.translator.t('recordingDirector.loading')));

  const error = renderWithContext(st => {
    st.hl.presetCatalog = null;
    st.hl.presetsLoading = false;
    st.hl.presetsError = 'disk failed';
  });
  const errorText = allText(error.tree).join('\n');
  assert.match(errorText, /disk failed/);
  assert.match(errorText, new RegExp(error.translator.t('common.try_again')));

  const empty = renderWithContext(st => {
    st.hl.presetCatalog.presets = presets.listBuiltinPresets();
  });
  assert.match(allText(empty.tree).join('\n'), new RegExp(empty.translator.t('recordingDirector.queue_empty_title')));
  assert.match(allText(empty.tree).join('\n'), new RegExp(empty.translator.t('recordingDirector.custom_empty')));

  const editing = renderWithContext(st => {
    st.hl.directorEditing = {
      mode: 'edit',
      originalId: 'my-look',
      id: 'my-look',
      name: 'My Look',
      description: 'Custom description',
      effects: { slowmo: true, fov: 100 }
    };
  });
  const editor = findBy(editing.tree, node => node.tag === 'section' && String(node.attrs.class).includes('director-editor'))[0];
  assert(editor, 'editor section renders');
  const inputs = findBy(editor, node => node.tag === 'input');
  const idInput = inputs.find(input => input.attrs.id === 'directorPresetId');
  assert.equal(idInput.attrs.disabled, true, 'existing custom preset id is locked');
  assert.equal(idInput.attrs.value, 'my-look');
  const nameInput = inputs.find(input => input.attrs.id === 'directorPresetName');
  assert.equal(nameInput.attrs.value, 'My Look');
  const fovInput = inputs.find(input => input.attrs.min === 60 && input.attrs.max === 120);
  assert.ok(fovInput, 'fov input is bounded 60..120');
  assert.equal(fovInput.attrs.value, 100);
  const textarea = findBy(editor, node => node.tag === 'textarea')[0];
  assert.equal(textarea.value, 'Custom description');
  const editorText = allText(editor).join('\n');
  assert.match(editorText, new RegExp(editing.translator.t('recordingDirector.editor_effects_hint')));
  assert.match(editorText, new RegExp(editing.translator.t('recordingDirector.editor_fov_hint')));
  for (const labelKey of Object.values(RecordingDirector.EFFECT_LABEL_KEYS)) {
    assert.match(editorText, new RegExp(editing.translator.t(labelKey).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.equal(
    findBy(editor, node => node.tag === 'input' && String(node.attrs.class || '').includes('console')).length,
    0,
    'no raw console command field is exposed'
  );
  // Custom preset without a camera shows only the POV-only/none camera mode selector.
  const cameraSection = findBy(editor, node => node.tag === 'div' && node.attrs.class === 'director-camera-section')[0];
  assert.ok(cameraSection, 'camera section renders');
  const cameraModeSelect = findBy(cameraSection, node => node.tag === 'select' && node.attrs.id === 'directorCameraMode')[0];
  assert.ok(cameraModeSelect, 'camera mode select renders');
  assert.equal(cameraModeSelect.value, '');
  assert.equal(cameraModeSelect.children[0].attrs.value, '');
  assert.match(allText(cameraSection).join(' '), new RegExp(editing.translator.t('recordingDirector.editor_camera_hint')));
  assert.equal(
    findBy(cameraSection, node => node.tag === 'input').length,
    0,
    'no camera numeric inputs render until a camera mode is chosen'
  );
});

test('custom preset editor renders Slice 5 effect controls, defaults and performance hints', () => {
  const editing = renderWithContext(st => {
    st.hl.directorEditing = {
      mode: 'edit',
      originalId: 'my-look',
      id: 'my-look',
      name: 'My Look',
      description: '',
      effects: { potato: true, motionBlur: 'cinematic', viewmodelFov: 60 }
    };
  });
  const translator = editing.translator;
  const editor = findBy(editing.tree, node => node.tag === 'section' && String(node.attrs.class).includes('director-editor'))[0];
  assert.ok(editor, 'editor section renders');
  const motionSelect = findBy(
    editor,
    node => node.tag === 'select' && node.attrs['aria-label'] === translator.t('recordingDirector.effect_motionBlur')
  )[0];
  assert.ok(motionSelect, 'motionBlur enum select renders');
  assert.deepEqual(
    motionSelect.children.map(option => option.attrs.value),
    ['', 'off', 'smooth', 'cinematic']
  );
  assert.equal(motionSelect.value, 'cinematic');
  assert.equal(
    allText(motionSelect.children[0]).join(''),
    translator.t('recordingDirector.option_default_off'),
    'default motion blur option explains it is off'
  );
  const vmInput = findBy(
    editor,
    node => node.tag === 'input' && node.attrs['aria-label'] === translator.t('recordingDirector.effect_viewmodelFov')
  )[0];
  assert.ok(vmInput, 'viewmodelFov numeric input renders');
  assert.equal(vmInput.attrs.min, 54);
  assert.equal(vmInput.attrs.max, 68);
  assert.equal(vmInput.attrs.step, 1);
  assert.equal(vmInput.attrs.value, 60);
  assert.equal(vmInput.attrs.placeholder, translator.t('recordingDirector.editor_viewmodelFov_placeholder'));
  const potatoBtn = findBy(
    editor,
    node => node.tag === 'button' && allText(node).join('').includes(translator.t('recordingDirector.effect_potato'))
  )[0];
  assert.ok(potatoBtn, 'potato boolean toggle renders');
  assert.equal(potatoBtn.attrs['aria-pressed'], 'true');
  assert.match(potatoBtn.attrs.title, new RegExp(translator.t('recordingDirector.editor_potato_hint')));
  const editorText = allText(editor).join('\n');
  assert.ok(editorText.includes(translator.t('recordingDirector.editor_motionBlur_hint')));
  assert.ok(editorText.includes(translator.t('recordingDirector.editor_viewmodelFov_hint')));
  for (const value of ['off', 'smooth', 'cinematic']) {
    assert.ok(editorText.includes(translator.t(`recordingDirector.value_motionBlur_${value}`)));
  }

  // Editing clamps/clears fields through the same whitelist as the main model.
  const vmTarget = { value: '999' };
  vmInput.attrs.onchange({ target: vmTarget });
  assert.equal(editing.state.hl.directorEditing.effects.viewmodelFov, 68);
  assert.equal(vmTarget.value, '68');
  motionSelect.attrs.onchange({ target: { value: '' } });
  assert.equal('motionBlur' in editing.state.hl.directorEditing.effects, false);
  potatoBtn.attrs.onclick();
  assert.equal('potato' in editing.state.hl.directorEditing.effects, false);
});

test('camera editor exposes bounded controls and POV-only/none handling', () => {
  const editing = renderWithContext(st => {
    st.hl.directorEditing = {
      mode: 'edit',
      originalId: 'my-look',
      id: 'my-look',
      name: 'My Look',
      description: '',
      effects: { slowmo: true },
      camera: { mode: 'orbit', anchor: 'victim-death', target: 'victim', durationSec: 1.4, fovStart: 90, fovEnd: 70, easing: 'ease-out' }
    };
  });
  const editor = findBy(editing.tree, node => node.tag === 'section' && String(node.attrs.class).includes('director-editor'))[0];
  const cameraSection = findBy(editor, node => node.tag === 'div' && node.attrs.class === 'director-camera-section')[0];
  const selects = findBy(cameraSection, node => node.tag === 'select');
  const modeSelect = selects.find(select => select.attrs.id === 'directorCameraMode');
  assert.equal(modeSelect.value, 'orbit');
  assert.deepEqual(
    modeSelect.children.map(option => option.attrs.value),
    ['', 'orbit', 'pan', 'zoom', 'static', 'chase']
  );
  assert.equal(selects.filter(select => select.attrs.id !== 'directorCameraMode').length, 3, 'anchor, target and easing selects render');
  const numericInputs = findBy(cameraSection, node => node.tag === 'input' && node.attrs.type === 'number');
  assert.equal(numericInputs.length, 11, 'all numeric camera fields render');
  const duration = numericInputs.find(input => input.attrs['aria-label'] === editing.translator.t('recordingDirector.camera_durationSec'));
  assert.equal(duration.attrs.min, 0.4);
  assert.equal(duration.attrs.max, 3);
  assert.equal(duration.attrs.step, 0.05);
  assert.equal(duration.attrs.value, 1.4);
  const fovStart = numericInputs.find(input => input.attrs['aria-label'] === editing.translator.t('recordingDirector.camera_fovStart'));
  assert.equal(fovStart.attrs.min, 40);
  assert.equal(fovStart.attrs.max, 110);
  assert.equal(fovStart.attrs.value, 90);
  // Editing a numeric value clamps into bounds on change.
  const orbit = numericInputs.find(input => input.attrs['aria-label'] === editing.translator.t('recordingDirector.camera_orbitDeg'));
  orbit.attrs.onchange({ target: { value: '999' } });
  assert.equal(editing.state.hl.directorEditing.camera.orbitDeg, 180);
  // Selecting the empty mode clears the camera bag (POV only/none).
  modeSelect.attrs.onchange({ target: { value: '' } });
  assert.equal(editing.state.hl.directorEditing.camera, null);
  // Selecting a mode again creates a fresh camera draft with that mode.
  modeSelect.attrs.onchange({ target: { value: 'pan' } });
  assert.equal(editing.state.hl.directorEditing.camera.mode, 'pan');
  assert.equal(Object.keys(editing.state.hl.directorEditing.camera).length, 1);
});

test('Slice 6 clean-plate HUD and multi-phase camera normalize, summarize and localize', () => {
  const tr = (key, vars) => {
    const text = entries[key] ? entries[key].en : key;
    return vars ? text.replace(/\{(\w+)\}/g, (match, name) => (name in vars ? String(vars[name]) : match)) : text;
  };
  assert.deepEqual(RecordingDirector.FALLBACK_EFFECT_FIELDS.hud.values, ['full', 'killfeed', 'match', 'game', 'none']);
  assert.equal(RecordingDirector.EFFECT_VALUE_KEYS.hud.none, 'recordingDirector.value_hud_none');
  assert.deepEqual(
    RecordingDirector.effectSummary(presets.getBuiltinPreset('clean-plate'), presets.EFFECT_FIELDS, tr),
    ['HUD: No HUD (clean plate)']
  );
  assert.equal(
    RecordingDirector.effectSummary(presets.getBuiltinPreset('clean-plate'), presets.EFFECT_FIELDS, tr)[0],
    `${tr('recordingDirector.effect_hud')}: ${tr('recordingDirector.value_hud_none')}`
  );
  assert.equal(RecordingDirector.presetName(presets.getBuiltinPreset('clean-plate'), tr), 'Clean plate');
  assert.match(
    RecordingDirector.presetDescription(presets.getBuiltinPreset('clean-plate'), tr),
    /clean plate/i
  );
  assert.deepEqual(
    RecordingDirector.cameraSummary(
      {
        id: 'phases',
        camera: {
          phases: [
            { mode: 'orbit', anchor: 'last-kill', target: 'victim', speed: 0.6 },
            { mode: 'static', anchor: 'clip-end', target: 'killer', durationSec: 2 }
          ]
        }
      },
      presets.CAMERA_FIELDS,
      tr
    ),
    [
      'Camera phases: 2',
      'Phase 1: Camera mode: Orbit · Camera anchor: Last kill · Camera target: Victim',
      'Phase 2: Camera mode: Static · Camera anchor: Clip end · Camera target: Killer · Duration (s): 2 s'
    ]
  );
  const hu = (key, vars) => {
    const text = entries[key] ? entries[key].hu : key;
    return vars ? text.replace(/\{(\w+)\}/g, (match, name) => (name in vars ? String(vars[name]) : match)) : text;
  };
  assert.equal(RecordingDirector.effectSummary(presets.getBuiltinPreset('clean-plate'), presets.EFFECT_FIELDS, hu)[0], 'HUD: Nincs HUD (tiszta lemez)');
  assert.match(RecordingDirector.cameraSummary({ camera: { phases: [{ mode: 'orbit' }, { mode: 'static' }] } }, presets.CAMERA_FIELDS, hu)[0], /Kamerafázisok: 2/);
});

test('validateDraft normalizes bounded camera phases and keeps legacy single-bag shape', () => {
  const catalog = { builtinIds: ['pov-only'], effectFields: presets.EFFECT_FIELDS, cameraFields: presets.CAMERA_FIELDS };
  const phased = RecordingDirector.validateDraft(
    {
      id: 'phase-look',
      name: 'Phase look',
      effects: { hud: 'none' },
      camera: {
        phases: [
          { mode: ' ORBIT ', anchor: 'last-kill', target: 'victim', speed: 9, xml: '<bad/>' },
          { mode: 'bogus' },
          { mode: 'static', durationSec: 0.1 },
          { mode: 'zoom' }
        ],
        mode: 'pan',
        rawXml: '<ignored/>'
      }
    },
    { catalog }
  );
  assert.deepEqual(phased, {
    ok: true,
    payload: {
      id: 'phase-look',
      name: 'Phase look',
      effects: { hud: 'none' },
      camera: {
        phases: [
          { mode: 'orbit', anchor: 'last-kill', target: 'victim', speed: 1 },
          { mode: 'static', durationSec: 0.4 }
        ]
      }
    }
  });
  // If no phase is valid, fall back to the top-level single camera bag.
  const fallback = RecordingDirector.validateDraft(
    {
      id: 'fallback',
      name: 'Fallback',
      camera: { phases: [{ mode: 'bogus' }], mode: 'PAN', panDeg: 999 }
    },
    { catalog }
  );
  assert.deepEqual(fallback.payload.camera, { mode: 'pan', panDeg: 180 });
  const legacy = RecordingDirector.validateDraft(
    { id: 'legacy', name: 'Legacy', camera: { mode: 'ORBIT', speed: 0.8 } },
    { catalog }
  );
  assert.deepEqual(legacy.payload.camera, { mode: 'orbit', speed: 0.8 });
  assert.equal('phases' in legacy.payload.camera, false);
});

test('director editor renders clean-plate HUD and bounded multi-phase camera controls', () => {
  const editing = renderWithContext(st => {
    st.hl.directorEditing = {
      mode: 'edit',
      originalId: 'my-phase',
      id: 'my-phase',
      name: 'My Phase',
      description: '',
      effects: { hud: 'none' },
      camera: {
        phases: [
          { mode: 'orbit', anchor: 'last-kill', target: 'victim', speed: 0.6 },
          { mode: 'static', anchor: 'clip-end', target: 'killer', durationSec: 2 }
        ]
      }
    };
  });
  const translator = editing.translator;
  const editor = findBy(editing.tree, node => node.tag === 'section' && String(node.attrs.class).includes('director-editor'))[0];
  assert.ok(editor, 'editor renders');
  const editorText = allText(editor).join('\n');
  assert.ok(editorText.includes(translator.t('recordingDirector.editor_hud_hint')));
  const hudSelect = findBy(editor, node => node.tag === 'select' && node.attrs['aria-label'] === translator.t('recordingDirector.effect_hud'))[0];
  assert.ok(hudSelect);
  assert.equal(hudSelect.value, 'none');
  const noneOption = hudSelect.children.find(option => option.attrs.value === 'none');
  assert.ok(noneOption, 'clean-plate HUD option renders');
  assert.equal(allText(noneOption).join(''), translator.t('recordingDirector.value_hud_none'));
  assert.ok(editorText.includes(translator.t('recordingDirector.camera_phases_hint')));

  const phases = findBy(editor, node => node.attrs && String(node.attrs.class || '').includes('director-camera-phase') && node.tag === 'div' && node.attrs['data-phase']);
  assert.equal(phases.length, 2, 'two phase editors render');
  assert.equal(phases[0].attrs['data-phase'], '1');
  assert.equal(phases[1].attrs['data-phase'], '2');
  const phaseModeSelects = findBy(editor, node => node.tag === 'select' && /^directorCameraModePhase/.test(node.attrs.id || ''));
  assert.equal(phaseModeSelects.length, 2);
  assert.equal(phaseModeSelects[0].value, 'orbit');
  assert.equal(phaseModeSelects[1].value, 'static');
  assert.equal(findBy(editor, node => node.tag === 'input' && node.attrs['aria-label'] === translator.t('recordingDirector.camera_speed')).length, 2);
  const addButton = findBy(editor, node => node.tag === 'button' && String(node.attrs.class || '').includes('director-camera-phase-add'))[0];
  assert.ok(addButton);
  assert.equal(addButton.attrs.disabled, false);
  addButton.attrs.onclick();
  assert.equal(editing.state.hl.directorEditing.camera.phases.length, 3);
  const bounded = renderWithContext(st => {
    st.hl.directorEditing = {
      mode: 'edit',
      originalId: 'my-phase',
      id: 'my-phase',
      name: 'My Phase',
      description: '',
      effects: {},
      camera: { phases: [{ mode: 'orbit' }, { mode: 'pan' }, { mode: 'zoom' }] }
    };
  });
  const boundedEditor = findBy(bounded.tree, node => node.tag === 'section' && String(node.attrs.class).includes('director-editor'))[0];
  const boundedAdd = findBy(boundedEditor, node => node.tag === 'button' && String(node.attrs.class || '').includes('director-camera-phase-add'))[0];
  assert.equal(boundedAdd.attrs.disabled, true, 'add is disabled at 3 phases');
  boundedAdd.attrs.onclick();
  assert.equal(bounded.state.hl.directorEditing.camera.phases.length, 3);
  const removeButton = findBy(boundedEditor, node => node.tag === 'button' && String(node.attrs.class || '').includes('director-camera-phase-remove'))[0];
  removeButton.attrs.onclick();
  assert.equal(bounded.state.hl.directorEditing.camera.phases.length, 2);
  const singleButton = findBy(boundedEditor, node => node.tag === 'button' && String(node.attrs.class || '').includes('director-camera-phase-single'))[0];
  singleButton.attrs.onclick();
  assert.equal(bounded.state.hl.directorEditing.camera.mode, 'pan');
  assert.equal(Object.keys(bounded.state.hl.directorEditing.camera).length, 1);
});
