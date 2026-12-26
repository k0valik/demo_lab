/* global api, state, h, hL, loc, locFn, icon, ICONS, toast, spinner, modal, closeModal, mapThumb, avatar, mapName, fmtShort, trKey, renderHighlights, navBatch, ClipPreviewUI */
'use strict';

// Highlight studio "Recording director" subpage: assigns declarative camera/effect presets to queued
// clips, manages the local custom preset library and edits the whitelisted effect bag. The catalog
// and validation live in main (`lib/presetCatalog.js` + `lib/recordingPresets.js`); this module never
// constructs raw HLAE console commands. Pure helpers are exported for Node tests.
const RecordingDirector = (() => {
  const DEFAULT_PRESET_ID = 'pov-only';
  const MAX_CAMERA_PHASES = 3;

  // Mirror of `EFFECT_FIELDS` in lib/recordingPresets.js for rendering before/without the IPC catalog.
  // Tests assert that the keys/types/enum values match the main-process whitelist.
  const FALLBACK_EFFECT_FIELDS = Object.freeze({
    slowmo: Object.freeze({ type: 'boolean' }),
    damage: Object.freeze({ type: 'boolean' }),
    xray: Object.freeze({ type: 'boolean' }),
    hud: Object.freeze({ type: 'enum', values: Object.freeze(['full', 'killfeed', 'match', 'game', 'none']) }),
    keys: Object.freeze({ type: 'boolean' }),
    camVictim: Object.freeze({ type: 'boolean' }),
    replayMark: Object.freeze({ type: 'boolean' }),
    replayVoice: Object.freeze({ type: 'boolean' }),
    voiceTail: Object.freeze({ type: 'boolean' }),
    killFlash: Object.freeze({ type: 'boolean' }),
    flashColor: Object.freeze({ type: 'enum', values: Object.freeze(['pink', 'white', 'gold']) }),
    hsZoom: Object.freeze({ type: 'boolean' }),
    editFx: Object.freeze({ type: 'boolean' }),
    voice: Object.freeze({ type: 'enum', values: Object.freeze(['none', 'all', 'team', 'enemy']) }),
    fov: Object.freeze({ type: 'number', min: 60, max: 120, integer: true }),
    potato: Object.freeze({ type: 'boolean' }),
    motionBlur: Object.freeze({ type: 'enum', values: Object.freeze(['off', 'smooth', 'cinematic']) }),
    viewmodelFov: Object.freeze({ type: 'number', min: 54, max: 68, integer: true })
  });

  // Mirror of `CAMERA_FIELDS` in lib/recordingPresets.js. Tests assert exact parity with main.
  const FALLBACK_CAMERA_FIELDS = Object.freeze({
    mode: Object.freeze({ type: 'enum', values: Object.freeze(['orbit', 'pan', 'zoom', 'static', 'chase']) }),
    anchor: Object.freeze({
      type: 'enum',
      values: Object.freeze(['last-kill', 'victim-death', 'target-death', 'clip-end', 'round-end', 'respawn'])
    }),
    target: Object.freeze({ type: 'enum', values: Object.freeze(['victim', 'killer', 'pov-player', 'world']) }),
    startDelaySec: Object.freeze({ type: 'number', min: 0, max: 1 }),
    durationSec: Object.freeze({ type: 'number', min: 0.4, max: 3 }),
    distance: Object.freeze({ type: 'number', min: 40, max: 250 }),
    height: Object.freeze({ type: 'number', min: 0, max: 150 }),
    orbitDeg: Object.freeze({ type: 'number', min: -180, max: 180 }),
    yawOffsetDeg: Object.freeze({ type: 'number', min: -90, max: 90 }),
    panDeg: Object.freeze({ type: 'number', min: 30, max: 180 }),
    fovStart: Object.freeze({ type: 'number', min: 40, max: 110 }),
    fovEnd: Object.freeze({ type: 'number', min: 40, max: 110 }),
    easing: Object.freeze({ type: 'enum', values: Object.freeze(['linear', 'ease-in', 'ease-out', 'ease-in-out']) }),
    speed: Object.freeze({ type: 'number', min: 0.25, max: 1 }),
    pushIn: Object.freeze({ type: 'number', min: 0.7, max: 1 })
  });

  const CAMERA_LABEL_KEYS = Object.freeze({
    mode: 'recordingDirector.camera_mode',
    anchor: 'recordingDirector.camera_anchor',
    target: 'recordingDirector.camera_target',
    startDelaySec: 'recordingDirector.camera_startDelaySec',
    durationSec: 'recordingDirector.camera_durationSec',
    distance: 'recordingDirector.camera_distance',
    height: 'recordingDirector.camera_height',
    orbitDeg: 'recordingDirector.camera_orbitDeg',
    yawOffsetDeg: 'recordingDirector.camera_yawOffsetDeg',
    panDeg: 'recordingDirector.camera_panDeg',
    fovStart: 'recordingDirector.camera_fovStart',
    fovEnd: 'recordingDirector.camera_fovEnd',
    easing: 'recordingDirector.camera_easing',
    speed: 'recordingDirector.camera_speed',
    pushIn: 'recordingDirector.camera_pushIn'
  });

  const CAMERA_VALUE_KEYS = Object.freeze({
    mode: Object.freeze({
      orbit: 'recordingDirector.value_camera_mode_orbit',
      pan: 'recordingDirector.value_camera_mode_pan',
      zoom: 'recordingDirector.value_camera_mode_zoom',
      static: 'recordingDirector.value_camera_mode_static',
      chase: 'recordingDirector.value_camera_mode_chase'
    }),
    anchor: Object.freeze({
      'last-kill': 'recordingDirector.value_camera_anchor_last_kill',
      'victim-death': 'recordingDirector.value_camera_anchor_victim_death',
      'target-death': 'recordingDirector.value_camera_anchor_target_death',
      'clip-end': 'recordingDirector.value_camera_anchor_clip_end',
      'round-end': 'recordingDirector.value_camera_anchor_round_end',
      respawn: 'recordingDirector.value_camera_anchor_respawn'
    }),
    target: Object.freeze({
      victim: 'recordingDirector.value_camera_target_victim',
      killer: 'recordingDirector.value_camera_target_killer',
      'pov-player': 'recordingDirector.value_camera_target_pov_player',
      world: 'recordingDirector.value_camera_target_world'
    }),
    easing: Object.freeze({
      linear: 'recordingDirector.value_camera_easing_linear',
      'ease-in': 'recordingDirector.value_camera_easing_ease_in',
      'ease-out': 'recordingDirector.value_camera_easing_ease_out',
      'ease-in-out': 'recordingDirector.value_camera_easing_ease_in_out'
    })
  });

  const CAMERA_STEPS = Object.freeze({
    startDelaySec: 0.05,
    durationSec: 0.05,
    distance: 1,
    height: 1,
    orbitDeg: 1,
    yawOffsetDeg: 1,
    panDeg: 1,
    fovStart: 1,
    fovEnd: 1,
    speed: 0.05,
    pushIn: 0.05
  });

  const EFFECT_LABEL_KEYS = Object.freeze({
    slowmo: 'recordingDirector.effect_slowmo',
    damage: 'recordingDirector.effect_damage',
    xray: 'recordingDirector.effect_xray',
    hud: 'recordingDirector.effect_hud',
    keys: 'recordingDirector.effect_keys',
    camVictim: 'recordingDirector.effect_camVictim',
    replayMark: 'recordingDirector.effect_replayMark',
    replayVoice: 'recordingDirector.effect_replayVoice',
    voiceTail: 'recordingDirector.effect_voiceTail',
    killFlash: 'recordingDirector.effect_killFlash',
    flashColor: 'recordingDirector.effect_flashColor',
    hsZoom: 'recordingDirector.effect_hsZoom',
    editFx: 'recordingDirector.effect_editFx',
    voice: 'recordingDirector.effect_voice',
    fov: 'recordingDirector.effect_fov',
    potato: 'recordingDirector.effect_potato',
    motionBlur: 'recordingDirector.effect_motionBlur',
    viewmodelFov: 'recordingDirector.effect_viewmodelFov'
  });

  const EFFECT_HINT_KEYS = Object.freeze({
    hud: 'recordingDirector.editor_hud_hint',
    fov: 'recordingDirector.editor_fov_hint',
    potato: 'recordingDirector.editor_potato_hint',
    motionBlur: 'recordingDirector.editor_motionBlur_hint',
    viewmodelFov: 'recordingDirector.editor_viewmodelFov_hint'
  });

  const EFFECT_VALUE_KEYS = Object.freeze({
    hud: Object.freeze({
      full: 'recordingDirector.value_hud_full',
      killfeed: 'recordingDirector.value_hud_killfeed',
      match: 'recordingDirector.value_hud_match',
      game: 'recordingDirector.value_hud_game',
      none: 'recordingDirector.value_hud_none'
    }),
    flashColor: Object.freeze({
      pink: 'recordingDirector.value_flash_pink',
      white: 'recordingDirector.value_flash_white',
      gold: 'recordingDirector.value_flash_gold'
    }),
    voice: Object.freeze({
      none: 'recordingDirector.value_voice_none',
      all: 'recordingDirector.value_voice_all',
      team: 'recordingDirector.value_voice_team',
      enemy: 'recordingDirector.value_voice_enemy'
    }),
    motionBlur: Object.freeze({
      off: 'recordingDirector.value_motionBlur_off',
      smooth: 'recordingDirector.value_motionBlur_smooth',
      cinematic: 'recordingDirector.value_motionBlur_cinematic'
    })
  });

  const DIRECTOR_ICONS = Object.freeze({
    back: '<path d="M15 5.5 8.5 12l6.5 6.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
    refresh:
      '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    plus: '<path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    lock: '<rect x="5" y="10.5" width="14" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" fill="none" stroke="currentColor" stroke-width="1.8"/>',
    camera:
      '<path d="M4 7h11v10H4zM15 10l5-3v10l-5-3z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
    edit: '<path d="M4 20h4l10-10-4-4L4 16zM13 6l4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
    play: '<path d="M7 4.5v15l12.5-7.5z" fill="currentColor"/>'
  });

  function translateKey(key, vars) {
    return typeof trKey === 'function' ? trKey(key, vars) : key;
  }

  function normalizePresetId(value) {
    if (typeof value !== 'string') return '';
    return value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^[-_]+|[-_]+$/g, '')
      .slice(0, 64);
  }

  function queueKey(item) {
    if (!item || typeof item !== 'object') return '';
    const demoId = item.demo && item.demo.id !== undefined ? item.demo.id : null;
    const steamid = item.player && item.player.steamid !== undefined ? item.player.steamid : null;
    const highlightId = item.highlight && item.highlight.id !== undefined ? item.highlight.id : null;
    return JSON.stringify([demoId, steamid, highlightId]);
  }

  function fieldsOf(catalog) {
    const fields = catalog && catalog.effectFields;
    return fields && typeof fields === 'object' && !Array.isArray(fields) ? fields : FALLBACK_EFFECT_FIELDS;
  }
  function cameraFieldsOf(catalog) {
    const fields = catalog && catalog.cameraFields;
    return fields && typeof fields === 'object' && !Array.isArray(fields) ? fields : FALLBACK_CAMERA_FIELDS;
  }

  function normalizeCatalog(raw) {
    const presets = Array.isArray(raw && raw.presets)
      ? raw.presets.filter(preset => preset && typeof preset === 'object' && typeof preset.id === 'string')
      : [];
    const builtinIds = Array.isArray(raw && raw.builtinIds)
      ? raw.builtinIds.filter(id => typeof id === 'string')
      : [];
    return {
      presets,
      builtinIds,
      customIds: Array.isArray(raw && raw.customIds) ? raw.customIds.filter(id => typeof id === 'string') : [],
      defaultPresetId:
        raw && typeof raw.defaultPresetId === 'string' && raw.defaultPresetId ? raw.defaultPresetId : DEFAULT_PRESET_ID,
      effectFields: fieldsOf(raw),
      cameraFields: cameraFieldsOf(raw)
    };
  }

  function presetName(preset, translate = translateKey) {
    if (!preset || typeof preset !== 'object') return '';
    if (preset.nameKey) {
      const translated = translate(preset.nameKey);
      if (translated && translated !== preset.nameKey) return translated;
    }
    return preset.name || preset.id || '';
  }

  function presetDescription(preset, translate = translateKey) {
    if (!preset || typeof preset !== 'object') return '';
    if (preset.descriptionKey) {
      const translated = translate(preset.descriptionKey);
      if (translated && translated !== preset.descriptionKey) return translated;
    }
    return preset.description || '';
  }

  function effectSummary(preset, fields = FALLBACK_EFFECT_FIELDS, translate = translateKey) {
    const effects = preset && preset.effects && typeof preset.effects === 'object' ? preset.effects : {};
    const specs = fields && typeof fields === 'object' ? fields : FALLBACK_EFFECT_FIELDS;
    const summary = [];
    for (const [key, spec] of Object.entries(specs)) {
      if (!Object.prototype.hasOwnProperty.call(effects, key) || !spec) continue;
      const value = effects[key];
      const label = translate(EFFECT_LABEL_KEYS[key] || `recordingDirector.effect_${key}`);
      if (spec.type === 'boolean') {
        if (value === true) summary.push(label);
      } else if (spec.type === 'enum') {
        if (typeof value === 'string' && value) {
          const valueKey = EFFECT_VALUE_KEYS[key] && EFFECT_VALUE_KEYS[key][value];
          summary.push(`${label}: ${valueKey ? translate(valueKey) : value}`);
        }
      } else if (spec.type === 'number') {
        const number = Number(value);
        if (Number.isFinite(number)) summary.push(`${label}: ${number}`);
      }
    }
    return summary;
  }

  function formatCameraNumber(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return '';
    return String(Math.round(number * 100) / 100);
  }

  function localizedCameraValue(key, value, translate) {
    const valueKey = CAMERA_VALUE_KEYS[key] && CAMERA_VALUE_KEYS[key][value];
    return valueKey ? translate(valueKey) : value;
  }

  function singleCameraSummary(camera, translate) {
    if (!camera || !camera.mode) return [];
    const summary = [];
    const label = key => translate(CAMERA_LABEL_KEYS[key] || `recordingDirector.camera_${key}`);
    const addValue = (key, value) =>
      summary.push(`${label(key)}: ${localizedCameraValue(key, value, translate)}`);
    addValue('mode', camera.mode);
    if (camera.anchor) addValue('anchor', camera.anchor);
    if (camera.target) addValue('target', camera.target);
    if (Number.isFinite(Number(camera.durationSec))) {
      summary.push(
        `${label('durationSec')}: ${translate('recordingDirector.camera_seconds', {
          value: formatCameraNumber(camera.durationSec)
        })}`
      );
    }
    if (Number.isFinite(Number(camera.fovStart)) || Number.isFinite(Number(camera.fovEnd))) {
      const start = Number.isFinite(Number(camera.fovStart)) ? formatCameraNumber(camera.fovStart) : '—';
      const end = Number.isFinite(Number(camera.fovEnd)) ? formatCameraNumber(camera.fovEnd) : '—';
      summary.push(
        `${translate('recordingDirector.camera_fov')}: ${translate('recordingDirector.camera_fov_range', {
          start,
          end
        })}`
      );
    }
    if (camera.easing) addValue('easing', camera.easing);
    return summary;
  }

  function cameraSummary(preset, fields = FALLBACK_CAMERA_FIELDS, translate = translateKey) {
    const camera = normalizeCameraDraft(preset && preset.camera, fields);
    if (Array.isArray(camera.phases) && camera.phases.length) {
      const summary = [
        translate('recordingDirector.camera_phases_count', { n: camera.phases.length })
      ];
      camera.phases.forEach((phase, index) => {
        const parts = singleCameraSummary(phase, translate);
        if (parts.length) {
          summary.push(
            `${translate('recordingDirector.camera_phase_n', { n: index + 1 })}: ${parts.join(' · ')}`
          );
        }
      });
      return summary;
    }
    return singleCameraSummary(camera, translate);
  }

  function presetOptions(catalog, translate = translateKey) {
    const list = Array.isArray(catalog && catalog.presets) ? catalog.presets : [];
    return list.map(preset => [preset.id, presetName(preset, translate)]);
  }

  function reconcileSelections(current, catalog) {
    const ids = new Set();
    if (catalog && Array.isArray(catalog.presets) && catalog.presets.length) {
      for (const preset of catalog.presets) if (preset && preset.id) ids.add(preset.id);
    } else if (catalog && Array.isArray(catalog.builtinIds)) {
      for (const id of catalog.builtinIds) ids.add(id);
    }
    if (!ids.size) {
      const assignments = new Map();
      const source = current && current.assignments;
      if (source && typeof source.forEach === 'function') for (const [key, id] of source) assignments.set(key, id);
      return { defaultPresetId: (current && current.defaultPresetId) || DEFAULT_PRESET_ID, assignments };
    }
    const configuredDefault = catalog && catalog.defaultPresetId;
    const fallback = ids.has(configuredDefault)
      ? configuredDefault
      : ids.has(DEFAULT_PRESET_ID)
        ? DEFAULT_PRESET_ID
        : [...ids][0];
    const currentDefault = current && current.defaultPresetId;
    const assignments = new Map();
    const source = current && current.assignments;
    if (source && typeof source.forEach === 'function') {
      for (const [key, id] of source) if (ids.has(id)) assignments.set(key, id);
    }
    return {
      defaultPresetId: currentDefault && ids.has(currentDefault) ? currentDefault : fallback,
      assignments
    };
  }

  function presetIdFor(hlState, item) {
    const st = hlState && typeof hlState === 'object' ? hlState : {};
    const key = queueKey(item);
    const assignments = st.presetByKey;
    const assigned = assignments && typeof assignments.get === 'function' ? assignments.get(key) : null;
    const catalog = st.presetCatalog;
    let ids = null;
    if (catalog) {
      ids = new Set();
      if (Array.isArray(catalog.presets) && catalog.presets.length) {
        for (const preset of catalog.presets) if (preset && preset.id) ids.add(preset.id);
      } else if (Array.isArray(catalog.builtinIds)) {
        for (const id of catalog.builtinIds) ids.add(id);
      }
    }
    const valid = id => typeof id === 'string' && id.length > 0 && (!ids || ids.has(id));
    if (valid(assigned)) return assigned;
    if (valid(st.defaultPresetId)) return st.defaultPresetId;
    if (valid(DEFAULT_PRESET_ID)) return DEFAULT_PRESET_ID;
    const custom = catalog && Array.isArray(catalog.presets) ? catalog.presets.find(p => p && p.id) : null;
    return custom ? custom.id : DEFAULT_PRESET_ID;
  }

  function normalizeEffectsDraft(input, fields = FALLBACK_EFFECT_FIELDS) {
    const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
    const specs = fields && typeof fields === 'object' ? fields : FALLBACK_EFFECT_FIELDS;
    const effects = {};
    for (const [key, spec] of Object.entries(specs)) {
      if (!Object.prototype.hasOwnProperty.call(source, key) || !spec) continue;
      const value = source[key];
      if (value === undefined || value === null) continue;
      if (spec.type === 'boolean') {
        if (value === true) effects[key] = true;
      } else if (spec.type === 'enum') {
        if (typeof value === 'string') {
          const normalized = value.trim().toLowerCase();
          if (spec.values.includes(normalized)) effects[key] = normalized;
        }
      } else if (spec.type === 'number') {
        const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
        if (Number.isFinite(number)) {
          let clamped = Math.min(spec.max, Math.max(spec.min, number));
          if (spec.integer) clamped = Math.round(clamped);
          effects[key] = clamped;
        }
      }
    }
    return effects;
  }

  function normalizeCameraBagDraft(input, fields = FALLBACK_CAMERA_FIELDS) {
    const source = input && typeof input === 'object' && !Array.isArray(input) ? input : null;
    const specs = fields && typeof fields === 'object' ? fields : FALLBACK_CAMERA_FIELDS;
    if (!source) return {};
    const modeSpec = specs.mode;
    const mode = typeof source.mode === 'string' ? source.mode.trim().toLowerCase() : '';
    if (!modeSpec || !Array.isArray(modeSpec.values) || !modeSpec.values.includes(mode)) return {};
    const camera = { mode };
    for (const [key, spec] of Object.entries(specs)) {
      if (key === 'mode' || !Object.prototype.hasOwnProperty.call(source, key) || !spec) continue;
      const value = source[key];
      if (value === undefined || value === null) continue;
      if (spec.type === 'enum') {
        if (typeof value === 'string') {
          const normalized = value.trim().toLowerCase();
          if (spec.values.includes(normalized)) camera[key] = normalized;
        }
      } else if (spec.type === 'number') {
        const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
        if (Number.isFinite(number)) {
          let clamped = Math.min(spec.max, Math.max(spec.min, number));
          if (spec.integer) clamped = Math.round(clamped);
          camera[key] = clamped;
        }
      }
    }
    return camera;
  }

  function normalizeCameraDraft(input, fields = FALLBACK_CAMERA_FIELDS) {
    const source = input && typeof input === 'object' && !Array.isArray(input) ? input : null;
    if (!source) return {};
    if (Object.prototype.hasOwnProperty.call(source, 'phases')) {
      const phases = [];
      const rawPhases = Array.isArray(source.phases) ? source.phases : [];
      for (let index = 0; index < rawPhases.length && index < MAX_CAMERA_PHASES; index++) {
        const bag = normalizeCameraBagDraft(rawPhases[index], fields);
        if (bag.mode) phases.push(bag);
      }
      if (phases.length) return { phases };
      return normalizeCameraBagDraft(source, fields);
    }
    return normalizeCameraBagDraft(source, fields);
  }

  function validateDraft(draft, { catalog = null, editingOriginalId = null } = {}) {
    const editingId = typeof editingOriginalId === 'string' && editingOriginalId ? normalizePresetId(editingOriginalId) : '';
    const id = editingId || normalizePresetId(draft && draft.id);
    if (!id) return { ok: false, errorKey: 'recordingDirector.preset_id_invalid' };
    const builtinIds = Array.isArray(catalog && catalog.builtinIds) ? catalog.builtinIds : [];
    if (builtinIds.includes(id)) return { ok: false, errorKey: 'recordingDirector.builtin_readonly' };
    const name = typeof (draft && draft.name) === 'string' ? draft.name.trim() : '';
    if (!name) return { ok: false, errorKey: 'recordingDirector.preset_name_required' };
    const description = typeof (draft && draft.description) === 'string' ? draft.description.trim() : '';
    const effects = normalizeEffectsDraft(draft && draft.effects, fieldsOf(catalog));
    const camera = normalizeCameraDraft(draft && draft.camera, cameraFieldsOf(catalog));
    const payload = { id, name: name.slice(0, 80), effects };
    if (description) payload.description = description.slice(0, 240);
    if (Object.keys(camera).length) payload.camera = camera;
    return { ok: true, payload };
  }

  // ---------- State/UI (browser) ----------

  function currentState() {
    return state.hl;
  }

  function repaint() {
    if (state.view === 'highlights' && typeof renderHighlights === 'function') renderHighlights(false);
  }

  function withNav(fn) {
    if (typeof navBatch === 'function') navBatch(fn);
    else fn();
  }

  function reconcileState(st, catalog) {
    const reconciled = reconcileSelections(
      { defaultPresetId: st.defaultPresetId, assignments: st.presetByKey },
      catalog
    );
    st.defaultPresetId = reconciled.defaultPresetId;
    st.presetByKey = reconciled.assignments;
  }

  async function loadCatalog(force = false) {
    const st = currentState();
    if (!st || st.presetsLoading) return;
    if (st.presetCatalog && !force) {
      repaint();
      return;
    }
    st.presetsLoading = true;
    st.presetsError = null;
    repaint();
    try {
      const catalog = normalizeCatalog(await api.presetsList());
      st.presetCatalog = catalog;
      reconcileState(st, catalog);
      st.presetsError = null;
    } catch (error) {
      st.presetsError = error && error.message ? error.message : String(error);
    } finally {
      st.presetsLoading = false;
      repaint();
    }
  }

  function open() {
    const st = currentState();
    if (!st) return;
    withNav(() => {
      st.director = true;
      st.directorEditorError = '';
      if (!st.presetCatalog && !st.presetsLoading) {
        loadCatalog(false);
      } else {
        repaint();
      }
    });
  }

  function close() {
    const st = currentState();
    if (!st) return;
    withNav(() => {
      st.director = false;
      st.directorEditing = null;
      st.directorEditorError = '';
      st.directorSaving = false;
      repaint();
    });
  }

  function setDefaultPreset(id) {
    const st = currentState();
    if (!st || typeof id !== 'string' || !id) return;
    st.defaultPresetId = id;
    repaint();
  }

  function applyDefaultToAll() {
    const st = currentState();
    if (!st || !st.queue || !st.queue.size) return;
    for (const item of st.queue.values()) st.presetByKey.set(queueKey(item), st.defaultPresetId || DEFAULT_PRESET_ID);
    toast(loc('recordingDirector.applied_all'), 'ok');
    repaint();
  }

  function applyPresetToQueue(id) {
    const st = currentState();
    if (!st || typeof id !== 'string' || !id || !st.queue || !st.queue.size) return;
    const preset = (st.presetCatalog?.presets || []).find(item => item.id === id);
    for (const item of st.queue.values()) st.presetByKey.set(queueKey(item), id);
    toast(
      loc('recordingDirector.applied_preset', {
        name: preset ? presetName(preset) : id
      }),
      'ok'
    );
    repaint();
  }

  function assignQueuedPreset(item, id) {
    const st = currentState();
    if (!st || !item || typeof id !== 'string' || !id) return;
    st.presetByKey.set(queueKey(item), id);
  }

  function removeQueued(item) {
    const st = currentState();
    if (!st || !item) return;
    const key = queueKey(item);
    st.queue.delete(key);
    st.presetByKey.delete(key);
    repaint();
  }

  function startCreate() {
    const st = currentState();
    if (!st) return;
    st.directorEditing = { mode: 'create', id: '', name: '', description: '', effects: {}, camera: null };
    st.directorEditorError = '';
    st.directorSaving = false;
    repaint();
  }

  function startEdit(preset) {
    const st = currentState();
    if (!st || !preset || !preset.id) return;
    const builtinIds = st.presetCatalog?.builtinIds || [];
    if (builtinIds.includes(preset.id)) return;
    st.directorEditing = {
      mode: 'edit',
      originalId: preset.id,
      id: preset.id,
      name: preset.name || presetName(preset),
      description: preset.description || presetDescription(preset),
      effects: { ...(preset.effects || {}) },
      camera:
        preset.camera && typeof preset.camera === 'object'
          ? JSON.parse(JSON.stringify(preset.camera))
          : null
    };
    st.directorEditorError = '';
    st.directorSaving = false;
    repaint();
  }

  function closeEditor() {
    const st = currentState();
    if (!st) return;
    st.directorEditing = null;
    st.directorEditorError = '';
    st.directorSaving = false;
    repaint();
  }

  async function saveEditor() {
    const st = currentState();
    if (!st || !st.directorEditing || st.directorSaving) return;
    const draft = st.directorEditing;
    const check = validateDraft(draft, {
      catalog: st.presetCatalog,
      editingOriginalId: draft.mode === 'edit' ? draft.originalId : null
    });
    if (!check.ok) {
      st.directorEditorError = trKey(check.errorKey);
      repaint();
      return;
    }
    st.directorSaving = true;
    st.directorEditorError = '';
    repaint();
    try {
      await api.presetsSave(check.payload);
      st.directorEditing = null;
      st.directorSaving = false;
      toast(loc('recordingDirector.saved'), 'ok');
      await loadCatalog(true);
    } catch (error) {
      st.directorSaving = false;
      st.directorEditorError = error && error.message ? error.message : String(error);
      repaint();
    }
  }

  function confirmDelete(preset) {
    if (!preset || !preset.id) return;
    const name = presetName(preset);
    const errorBox = hL('div', { class: 'err-box director-modal-error hidden', role: 'alert' });
    modal([
      hL('h2', {}, loc('recordingDirector.delete_title')),
      hL('p', {}, loc('recordingDirector.delete_body', { name })),
      errorBox,
      hL(
        'div',
        { class: 'actions' },
        hL('button', { class: 'btn', type: 'button', onclick: () => closeModal() }, loc('common.cancel')),
        hL(
          'button',
          {
            class: 'btn primary',
            type: 'button',
            onclick: async () => {
              try {
                await api.presetsDelete(preset.id);
                closeModal();
                const st = currentState();
                if (st) {
                  if (st.defaultPresetId === preset.id) st.defaultPresetId = DEFAULT_PRESET_ID;
                  if (st.directorEditing && st.directorEditing.originalId === preset.id) {
                    st.directorEditing = null;
                    st.directorEditorError = '';
                  }
                }
                toast(loc('recordingDirector.deleted'), 'ok');
                await loadCatalog(true);
              } catch (error) {
                errorBox.textContent = error && error.message ? error.message : String(error);
                errorBox.classList.remove('hidden');
              }
            }
          },
          loc('common.delete')
        )
      )
    ]);
  }

  function presetSelectOptions(catalog) {
    return presetOptions(catalog).map(([id, name]) => hL('option', { value: id }, name));
  }

  function makeSelect(options, selectedId, attrs = {}) {
    const select = hL('select', attrs, ...options);
    select.value = selectedId;
    return select;
  }

  function renderHeader(st, queueCount) {
    return hL(
      'header',
      { class: 'director-head' },
      hL(
        'div',
        { class: 'director-head-main' },
        hL(
          'button',
          {
            class: 'btn director-back',
            type: 'button',
            title: loc('recordingDirector.back_title'),
            onclick: close
          },
          icon(DIRECTOR_ICONS.back),
          loc('recordingDirector.back')
        ),
        hL('span', { class: 'hl-kicker' }, loc('highlights.highlight_studio')),
        hL('h2', {}, loc('recordingDirector.open')),
        hL('p', { class: 'director-sub' }, loc('recordingDirector.subtitle'))
      ),
      hL(
        'div',
        { class: 'director-head-actions' },
        hL('span', { class: 'director-count' }, loc('recordingDirector.queue_count', { n: queueCount })),
        hL(
          'button',
          {
            class: 'btn',
            type: 'button',
            disabled: !!st.presetsLoading,
            onclick: () => loadCatalog(true)
          },
          st.presetsLoading ? spinner(14) : icon(DIRECTOR_ICONS.refresh),
          loc('recordingDirector.refresh')
        )
      )
    );
  }

  function renderLoading() {
    return hL(
      'div',
      { class: 'director-loading', role: 'status' },
      spinner(24),
      hL('span', {}, loc('recordingDirector.loading'))
    );
  }

  function renderLoadError(st) {
    return hL(
      'div',
      { class: 'err-box director-error-banner', role: 'alert' },
      hL('span', {}, loc('recordingDirector.load_error', { message: st.presetsError || '' })),
      hL('button', { class: 'btn', type: 'button', onclick: () => loadCatalog(true) }, loc('common.try_again'))
    );
  }

  function renderQueuePanel(st, catalog) {
    const queue = st.queue && typeof st.queue.values === 'function' ? [...st.queue.values()] : [];
    const defaultId = st.defaultPresetId || DEFAULT_PRESET_ID;
    const defaultSelect = makeSelect(
      presetSelectOptions(catalog),
      defaultId,
      {
        class: 'director-select',
        id: 'directorDefaultPreset',
        'aria-label': loc('recordingDirector.default_label'),
        onchange: e => setDefaultPreset(e.target.value)
      }
    );
    const rows = queue.map(item => {
      const key = queueKey(item);
      const selected = presetIdFor(st, item);
      const select = makeSelect(
        presetSelectOptions(catalog),
        selected,
        {
          class: 'director-select director-queue-select',
          'aria-label': loc('recordingDirector.clip_preset_title'),
          onchange: e => assignQueuedPreset(item, e.target.value)
        }
      );
      return hL(
        'div',
        { class: 'director-queue-row' },
        mapThumb(item.map),
        avatar(item.player.name, item.player.steamid, 'sm'),
        hL(
          'span',
          { class: 'director-queue-text' },
          hL('b', {}, `${mapName(item.map)} · R${item.highlight.round} · ${item.player.name}`),
          hL(
            'small',
            {},
            `${fmtShort(item.demo.date)}${item.score ? ` · ${item.score.mine}:${item.score.enemy}` : ''}${item.demo.customName ? ` · ${item.demo.customName}` : ''}`
          )
        ),
        hL(
          'label',
          { class: 'director-queue-preset' },
          hL('span', { class: 'director-field-label' }, loc('recordingDirector.clip_preset')),
          select
        ),
        hL(
          'button',
          {
            class: 'btn director-queue-preview',
            type: 'button',
            title: loc('recordingDirector.preview_title'),
            'aria-label': loc('recordingDirector.preview_title'),
            onclick: () =>
              ClipPreviewUI.open({
                item,
                presetId: selected,
                catalog,
                onApply: id => {
                  assignQueuedPreset(item, id);
                  repaint();
                }
              })
          },
          icon(DIRECTOR_ICONS.play),
          loc('recordingDirector.preview')
        ),
        hL(
          'button',
          {
            class: 'icon-btn',
            type: 'button',
            title: loc('highlights.remove_from_queue'),
            'aria-label': loc('highlights.remove_from_queue'),
            onclick: () => removeQueued(item)
          },
          icon(ICONS.x)
        )
      );
    });
    return hL(
      'section',
      { class: 'director-panel director-queue-panel' },
      hL(
        'div',
        { class: 'director-panel-head' },
        hL(
          'div',
          {},
          hL('h3', {}, loc('recordingDirector.queue_title')),
          hL('p', { class: 'hint' }, loc('recordingDirector.queue_hint'))
        ),
        hL('span', { class: 'director-count' }, loc('recordingDirector.queue_count', { n: queue.length }))
      ),
      hL(
        'div',
        { class: 'director-default-row' },
        hL('label', { class: 'director-field-label', for: 'directorDefaultPreset' }, loc('recordingDirector.default_label')),
        defaultSelect,
        hL(
          'button',
          {
            class: 'btn',
            type: 'button',
            disabled: !queue.length,
            title: loc('recordingDirector.apply_all_title'),
            onclick: applyDefaultToAll
          },
          loc('recordingDirector.apply_all')
        )
      ),
      hL('p', { class: 'hint director-default-hint' }, loc('recordingDirector.default_hint')),
      queue.length
        ? hL('div', { class: 'director-queue-items' }, ...rows)
        : hL(
            'div',
            { class: 'director-empty' },
            hL('b', {}, loc('recordingDirector.queue_empty_title')),
            hL('span', {}, loc('recordingDirector.queue_empty'))
          )
    );
  }

  function renderEditor(st, catalog) {
    const draft = st.directorEditing;
    if (!draft) return null;
    const fields = fieldsOf(catalog);
    const editing = draft.mode === 'edit';
    if (!draft.effects || typeof draft.effects !== 'object') draft.effects = {};
    const errorBox = hL(
      'div',
      { class: `err-box director-editor-error${st.directorEditorError ? '' : ' hidden'}`, role: 'alert' },
      st.directorEditorError || ''
    );
    const idInput = hL('input', {
      type: 'text',
      id: 'directorPresetId',
      class: 'director-input',
      value: draft.id || '',
      placeholder: loc('recordingDirector.editor_id_placeholder'),
      maxlength: 64,
      disabled: editing,
      autocomplete: 'off',
      spellcheck: 'false',
      oninput: e => {
        draft.id = e.target.value;
      }
    });
    const nameInput = hL('input', {
      type: 'text',
      id: 'directorPresetName',
      class: 'director-input',
      value: draft.name || '',
      placeholder: loc('recordingDirector.editor_name_placeholder'),
      maxlength: 80,
      oninput: e => {
        draft.name = e.target.value;
      }
    });
    const descInput = hL('textarea', {
      id: 'directorPresetDescription',
      class: 'director-textarea',
      placeholder: loc('recordingDirector.editor_description_placeholder'),
      maxlength: 240,
      oninput: e => {
        draft.description = e.target.value;
      }
    });
    descInput.value = draft.description || '';
    const effectNodes = Object.entries(fields).map(([key, spec]) => {
      const labelKey = EFFECT_LABEL_KEYS[key] || `recordingDirector.effect_${key}`;
      const label = loc(labelKey);
      const hintKey = EFFECT_HINT_KEYS[key];
      if (!spec || !spec.type) return null;
      if (spec.type === 'boolean') {
        const on = draft.effects[key] === true;
        const btn = hL(
          'button',
          {
            class: `chip-toggle director-effect-toggle${on ? ' on' : ''}`,
            type: 'button',
            'aria-pressed': String(on),
            title: hintKey ? locFn(() => `${trKey(labelKey)}: ${trKey(hintKey)}`) : label,
            onclick: () => {
              const next = btn.getAttribute('aria-pressed') !== 'true';
              btn.setAttribute('aria-pressed', String(next));
              btn.classList.toggle('on', next);
              if (next) draft.effects[key] = true;
              else delete draft.effects[key];
            }
          },
          label
        );
        return hL('div', { class: 'director-effect-cell' }, btn);
      }
      if (spec.type === 'enum') {
        const values = Array.isArray(spec.values) ? spec.values : [];
        const options = [
          hL(
            'option',
            { value: '' },
            loc(key === 'motionBlur' ? 'recordingDirector.option_default_off' : 'recordingDirector.option_default')
          ),
          ...values.map(value => {
            const valueKey = EFFECT_VALUE_KEYS[key] && EFFECT_VALUE_KEYS[key][value];
            return hL('option', { value }, valueKey ? loc(valueKey) : value);
          })
        ];
        const selected = typeof draft.effects[key] === 'string' ? draft.effects[key] : '';
        const select = makeSelect(options, selected, {
          class: 'director-select',
          'aria-label': label,
          onchange: e => {
            if (e.target.value) draft.effects[key] = e.target.value;
            else delete draft.effects[key];
          }
        });
        return hL(
          'label',
          { class: 'director-field' },
          hL('span', { class: 'director-field-label' }, label),
          select,
          hintKey ? hL('span', { class: 'director-field-hint' }, loc(hintKey)) : null
        );
      }
      if (spec.type === 'number') {
        const input = hL('input', {
          type: 'number',
          class: 'director-input',
          min: spec.min,
          max: spec.max,
          step: spec.integer ? 1 : 'any',
          inputmode: 'numeric',
          'aria-label': label,
          placeholder:
            key === 'fov'
              ? loc('recordingDirector.editor_fov_placeholder')
              : key === 'viewmodelFov'
                ? loc('recordingDirector.editor_viewmodelFov_placeholder')
                : loc('recordingDirector.option_default'),
          value: Number.isFinite(Number(draft.effects[key])) ? Number(draft.effects[key]) : '',
          oninput: e => {
            const raw = e.target.value.trim();
            if (!raw) {
              delete draft.effects[key];
              return;
            }
            const number = Number(raw);
            if (!Number.isFinite(number)) return;
            let clamped = Math.min(spec.max, Math.max(spec.min, number));
            if (spec.integer) clamped = Math.round(clamped);
            draft.effects[key] = clamped;
          },
          onchange: e => {
            const raw = e.target.value.trim();
            if (!raw) {
              delete draft.effects[key];
              return;
            }
            const number = Number(raw);
            if (!Number.isFinite(number)) {
              e.target.value = '';
              delete draft.effects[key];
              return;
            }
            let clamped = Math.min(spec.max, Math.max(spec.min, number));
            if (spec.integer) clamped = Math.round(clamped);
            draft.effects[key] = clamped;
            e.target.value = String(clamped);
          }
        });
        return hL(
          'label',
          { class: 'director-field' },
          hL('span', { class: 'director-field-label' }, label),
          input,
          hintKey ? hL('span', { class: 'director-field-hint' }, loc(hintKey)) : null
        );
      }
      return null;
    });
    if (!Object.prototype.hasOwnProperty.call(draft, 'camera')) draft.camera = null;
    const cameraFields = cameraFieldsOf(catalog);
    if (draft.camera && typeof draft.camera !== 'object') draft.camera = null;
    const cameraModeSpec = cameraFields.mode;
    const cameraModes = cameraModeSpec && Array.isArray(cameraModeSpec.values) ? cameraModeSpec.values : [];
    const cameraLabel = key => loc(CAMERA_LABEL_KEYS[key] || `recordingDirector.camera_${key}`);
    const bagFieldNodes = bag => {
      const nodes = [];
      for (const [key, spec] of Object.entries(cameraFields)) {
        if (key === 'mode' || !spec || !spec.type) continue;
        const label = cameraLabel(key);
        if (spec.type === 'enum') {
          const values = Array.isArray(spec.values) ? spec.values : [];
          const options = [
            hL('option', { value: '' }, loc('recordingDirector.option_default')),
            ...values.map(value =>
              hL(
                'option',
                { value },
                CAMERA_VALUE_KEYS[key] && CAMERA_VALUE_KEYS[key][value]
                  ? loc(CAMERA_VALUE_KEYS[key][value])
                  : value
              )
            )
          ];
          const selected = typeof bag[key] === 'string' ? bag[key] : '';
          const select = makeSelect(options, selected, {
            class: 'director-select',
            'aria-label': label,
            title: label,
            onchange: e => {
              if (e.target.value) bag[key] = e.target.value;
              else delete bag[key];
            }
          });
          nodes.push(
            hL('label', { class: 'director-field' }, hL('span', { class: 'director-field-label' }, label), select)
          );
        } else if (spec.type === 'number') {
          const input = hL('input', {
            type: 'number',
            class: 'director-input',
            min: spec.min,
            max: spec.max,
            step: CAMERA_STEPS[key] ?? (spec.integer ? 1 : 'any'),
            inputmode: 'decimal',
            'aria-label': label,
            placeholder: loc('recordingDirector.option_default'),
            value: Number.isFinite(Number(bag[key])) ? Number(bag[key]) : '',
            oninput: e => {
              const raw = e.target.value.trim();
              if (!raw) {
                delete bag[key];
                return;
              }
              const number = Number(raw);
              if (!Number.isFinite(number)) return;
              let clamped = Math.min(spec.max, Math.max(spec.min, number));
              if (spec.integer) clamped = Math.round(clamped);
              bag[key] = clamped;
            },
            onchange: e => {
              const raw = e.target.value.trim();
              if (!raw) {
                delete bag[key];
                return;
              }
              const number = Number(raw);
              if (!Number.isFinite(number)) {
                e.target.value = '';
                delete bag[key];
                return;
              }
              let clamped = Math.min(spec.max, Math.max(spec.min, number));
              if (spec.integer) clamped = Math.round(clamped);
              bag[key] = clamped;
              e.target.value = String(clamped);
            }
          });
          nodes.push(
            hL('label', { class: 'director-field' }, hL('span', { class: 'director-field-label' }, label), input)
          );
        }
      }
      return nodes;
    };

    const phasesMode = !!(draft.camera && Array.isArray(draft.camera.phases));
    const cameraNodes = [];
    if (!phasesMode) {
      const cameraMode = draft.camera && typeof draft.camera.mode === 'string' ? draft.camera.mode : '';
      const cameraModeSelect = makeSelect(
        [
          hL('option', { value: '' }, loc('recordingDirector.camera_none')),
          ...cameraModes.map(value =>
            hL(
              'option',
              { value },
              (CAMERA_VALUE_KEYS.mode && CAMERA_VALUE_KEYS.mode[value] ? loc(CAMERA_VALUE_KEYS.mode[value]) : value)
            )
          )
        ],
        cameraModes.includes(cameraMode) ? cameraMode : '',
        {
          class: 'director-select',
          id: 'directorCameraMode',
          'aria-label': loc('recordingDirector.camera_mode'),
          title: loc('recordingDirector.camera_none_title'),
          onchange: e => {
            const value = e.target.value;
            if (!value) draft.camera = null;
            else {
              const modeValue = cameraModes.includes(value) ? value : '';
              if (!modeValue) return;
              draft.camera = {
                ...(draft.camera && typeof draft.camera === 'object' ? draft.camera : {}),
                mode: modeValue
              };
            }
            repaint();
          }
        }
      );
      cameraNodes.push(
        hL(
          'label',
          { class: 'director-field' },
          hL('span', { class: 'director-field-label' }, loc('recordingDirector.camera_mode')),
          cameraModeSelect,
          hL('span', { class: 'director-field-hint' }, loc('recordingDirector.camera_mode_hint'))
        )
      );
      if (draft.camera && cameraModes.includes(draft.camera.mode)) {
        cameraNodes.push(...bagFieldNodes(draft.camera));
      }
      const single = normalizeCameraDraft(draft.camera, cameraFields);
      const firstPhase = single.mode ? { ...single } : { mode: cameraModes[0] || 'orbit' };
      cameraNodes.push(
        hL(
          'div',
          { class: 'director-camera-phases-actions director-field-wide' },
          hL(
            'button',
            {
              class: 'btn director-camera-phases-toggle',
              type: 'button',
              title: loc('recordingDirector.camera_use_phases_title'),
              onclick: () => {
                draft.camera = { phases: [firstPhase] };
                repaint();
              }
            },
            loc('recordingDirector.camera_use_phases')
          )
        )
      );
    } else {
      const phases = draft.camera.phases
        .filter(phase => phase && typeof phase === 'object' && !Array.isArray(phase))
        .slice(0, MAX_CAMERA_PHASES);
      cameraNodes.push(
        hL(
          'div',
          { class: 'director-field director-field-wide' },
          hL('span', { class: 'director-field-hint' }, loc('recordingDirector.camera_phases_hint'))
        )
      );
      phases.forEach((phase, index) => {
        const phaseMode = typeof phase.mode === 'string' ? phase.mode.trim().toLowerCase() : '';
        const modeSelect = makeSelect(
          cameraModes.map(value =>
            hL(
              'option',
              { value },
              CAMERA_VALUE_KEYS.mode && CAMERA_VALUE_KEYS.mode[value] ? loc(CAMERA_VALUE_KEYS.mode[value]) : value
            )
          ),
          cameraModes.includes(phaseMode) ? phaseMode : cameraModes[0] || 'orbit',
          {
            class: 'director-select',
            id: `directorCameraModePhase${index + 1}`,
            'aria-label': loc('recordingDirector.camera_mode'),
            onchange: e => {
              if (cameraModes.includes(e.target.value)) phase.mode = e.target.value;
            }
          }
        );
        cameraNodes.push(
          hL(
            'div',
            {
              class: 'director-camera-phase director-field-wide',
              'data-phase': String(index + 1)
            },
            hL(
              'div',
              { class: 'director-camera-phase-head' },
              hL(
                'span',
                { class: 'director-field-label' },
                loc('recordingDirector.camera_phase_n', { n: index + 1 })
              ),
              hL(
                'button',
                {
                  class: 'btn director-camera-phase-remove',
                  type: 'button',
                  title: loc('recordingDirector.camera_phase_remove_title'),
                  onclick: () => {
                    const list = Array.isArray(draft.camera?.phases) ? draft.camera.phases.slice() : [];
                    list.splice(index, 1);
                    draft.camera = list.length ? { phases: list } : null;
                    repaint();
                  }
                },
                loc('recordingDirector.camera_phase_remove')
              )
            ),
            hL(
              'label',
              { class: 'director-field' },
              hL('span', { class: 'director-field-label' }, loc('recordingDirector.camera_mode')),
              modeSelect,
              hL('span', { class: 'director-field-hint' }, loc('recordingDirector.camera_phase_mode_hint'))
            ),
            ...bagFieldNodes(phase)
          )
        );
      });
      cameraNodes.push(
        hL(
          'div',
          { class: 'director-camera-phases-actions director-field-wide' },
          hL(
            'button',
            {
              class: 'btn director-camera-phase-add',
              type: 'button',
              disabled: phases.length >= MAX_CAMERA_PHASES,
              title: loc('recordingDirector.camera_phase_add_title'),
              onclick: () => {
                const list = Array.isArray(draft.camera?.phases) ? draft.camera.phases.slice() : [];
                if (list.length >= MAX_CAMERA_PHASES) return;
                list.push({ mode: cameraModes[0] || 'orbit' });
                draft.camera = { phases: list };
                repaint();
              }
            },
            loc('recordingDirector.camera_phase_add')
          ),
          hL(
            'button',
            {
              class: 'btn director-camera-phase-single',
              type: 'button',
              title: loc('recordingDirector.camera_use_single_title'),
              onclick: () => {
                const first = Array.isArray(draft.camera?.phases) ? draft.camera.phases[0] : null;
                const bag =
                  first && typeof first === 'object' && !Array.isArray(first) ? normalizeCameraDraft(first, cameraFields) : {};
                draft.camera = bag.mode ? bag : null;
                repaint();
              }
            },
            loc('recordingDirector.camera_use_single')
          )
        )
      );
    }
    const saving = !!st.directorSaving;
    return hL(
      'section',
      { class: 'director-editor', 'aria-label': loc(editing ? 'recordingDirector.editor_edit_title' : 'recordingDirector.editor_new_title') },
      hL(
        'div',
        { class: 'director-editor-head' },
        hL('h4', {}, loc(editing ? 'recordingDirector.editor_edit_title' : 'recordingDirector.editor_new_title'))
      ),
      errorBox,
      hL(
        'div',
        { class: 'director-form-grid' },
        hL(
          'label',
          { class: 'director-field' },
          hL('span', { class: 'director-field-label' }, loc('recordingDirector.editor_id')),
          idInput,
          hL(
            'span',
            { class: 'director-field-hint' },
            loc(editing ? 'recordingDirector.editor_id_locked' : 'recordingDirector.editor_id_hint')
          )
        ),
        hL(
          'label',
          { class: 'director-field' },
          hL('span', { class: 'director-field-label' }, loc('recordingDirector.editor_name')),
          nameInput
        ),
        hL(
          'label',
          { class: 'director-field director-field-wide' },
          hL('span', { class: 'director-field-label' }, loc('recordingDirector.editor_description')),
          descInput
        )
      ),
      hL(
        'div',
        { class: 'director-effects-section' },
        hL(
          'div',
          { class: 'director-effects-head' },
          hL('span', { class: 'director-field-label' }, loc('recordingDirector.editor_effects')),
          hL('span', { class: 'director-field-hint' }, loc('recordingDirector.editor_effects_hint'))
        ),
        hL('div', { class: 'director-effects-grid' }, ...effectNodes.filter(Boolean))
      ),
      hL(
        'div',
        { class: 'director-camera-section' },
        hL(
          'div',
          { class: 'director-effects-head' },
          hL('span', { class: 'director-field-label' }, loc('recordingDirector.editor_camera')),
          hL('span', { class: 'director-field-hint' }, loc('recordingDirector.editor_camera_hint'))
        ),
        hL('div', { class: 'director-camera-grid' }, ...cameraNodes)
      ),
      hL(
        'div',
        { class: 'director-editor-actions' },
        hL('button', { class: 'btn', type: 'button', disabled: saving, onclick: closeEditor }, loc('common.cancel')),
        hL(
          'button',
          { class: 'btn primary', type: 'button', disabled: saving, onclick: saveEditor },
          saving ? spinner(14) : null,
          saving ? loc('recordingDirector.saving') : loc('recordingDirector.save')
        )
      )
    );
  }

  function renderPresetCard(st, preset, catalog, builtin) {
    const name = presetName(preset);
    const description = presetDescription(preset);
    const effects = effectSummary(preset, fieldsOf(catalog));
    const cameraChips = cameraSummary(preset, cameraFieldsOf(catalog));
    const allChips = [
      ...cameraChips.map(text => ({ text, camera: true })),
      ...effects.map(text => ({ text, camera: false }))
    ];
    const isDefault = st.defaultPresetId === preset.id;
    const queueCount = st.queue && typeof st.queue.size === 'number' ? st.queue.size : 0;
    return hL(
      'article',
      { class: `director-preset-card${isDefault ? ' is-default' : ''}` },
      hL(
        'div',
        { class: 'director-preset-head' },
        hL(
          'div',
          { class: 'director-preset-title' },
          hL('b', {}, name),
          hL(
            'span',
            { class: `pill ${builtin ? 'director-badge-builtin' : 'director-badge-custom'}` },
            loc(builtin ? 'recordingDirector.badge_builtin' : 'recordingDirector.badge_custom')
          ),
          isDefault
            ? hL('span', { class: 'pill director-badge-default' }, loc('recordingDirector.badge_default'))
            : null
        ),
        hL('span', { class: 'director-preset-id' }, preset.id)
      ),
      hL('p', { class: 'director-preset-desc' }, description || loc('recordingDirector.no_description')),
      allChips.length
        ? hL(
            'div',
            { class: 'director-effect-chips' },
            ...allChips.map(chip =>
              hL(
                'span',
                { class: `director-effect-chip${chip.camera ? ' director-camera-chip' : ''}` },
                chip.text
              )
            )
          )
        : hL('div', { class: 'director-effect-none' }, loc('recordingDirector.no_extra_effects')),
      hL(
        'div',
        { class: 'director-preset-actions' },
        hL(
          'button',
          {
            class: 'btn',
            type: 'button',
            disabled: isDefault,
            onclick: () => setDefaultPreset(preset.id),
            title: loc('recordingDirector.set_default')
          },
          isDefault ? loc('recordingDirector.is_default') : loc('recordingDirector.set_default')
        ),
        hL(
          'button',
          {
            class: 'btn',
            type: 'button',
            disabled: !queueCount,
            title: loc('recordingDirector.apply_queue_title'),
            onclick: () => applyPresetToQueue(preset.id)
          },
          loc('recordingDirector.apply_queue')
        ),
        builtin
          ? hL(
              'span',
              {
                class: 'director-readonly',
                title: loc('recordingDirector.builtin_readonly_title')
              },
              icon(DIRECTOR_ICONS.lock),
              loc('recordingDirector.read_only')
            )
          : [
              hL(
                'button',
                {
                  class: 'btn',
                  type: 'button',
                  onclick: () => startEdit(preset)
                },
                icon(DIRECTOR_ICONS.edit),
                loc('common.edit')
              ),
              hL(
                'button',
                {
                  class: 'btn danger',
                  type: 'button',
                  onclick: () => confirmDelete(preset)
                },
                icon(ICONS.trash),
                loc('common.delete')
              )
            ]
      )
    );
  }

  function renderLibrary(st, catalog) {
    const builtinIds = new Set(Array.isArray(catalog.builtinIds) ? catalog.builtinIds : []);
    const presets = Array.isArray(catalog.presets) ? catalog.presets : [];
    const builtins = presets.filter(preset => builtinIds.has(preset.id));
    const customs = presets.filter(preset => !builtinIds.has(preset.id));
    return hL(
      'section',
      { class: 'director-panel director-library-panel' },
      hL(
        'div',
        { class: 'director-panel-head' },
        hL(
          'div',
          {},
          hL('h3', {}, loc('recordingDirector.library')),
          hL('p', { class: 'hint' }, loc('recordingDirector.library_hint'))
        ),
        hL(
          'button',
          {
            class: 'btn primary',
            type: 'button',
            disabled: !!st.presetsLoading,
            onclick: startCreate
          },
          icon(DIRECTOR_ICONS.plus),
          loc('recordingDirector.new_preset')
        )
      ),
      renderEditor(st, catalog),
      st.presetsError ? renderLoadError(st) : null,
      hL(
        'div',
        { class: 'director-preset-group' },
        hL(
          'div',
          { class: 'director-group-head' },
          hL('h4', {}, loc('recordingDirector.builtin_presets')),
          hL('span', { class: 'hint' }, loc('recordingDirector.builtin_hint'))
        ),
        hL('div', { class: 'director-preset-grid' }, ...builtins.map(preset => renderPresetCard(st, preset, catalog, true)))
      ),
      hL(
        'div',
        { class: 'director-preset-group' },
        hL(
          'div',
          { class: 'director-group-head' },
          hL('h4', {}, loc('recordingDirector.custom_presets')),
          hL('span', { class: 'hint' }, loc('recordingDirector.custom_hint'))
        ),
        customs.length
          ? hL(
              'div',
              { class: 'director-preset-grid' },
              ...customs.map(preset => renderPresetCard(st, preset, catalog, false))
            )
          : hL(
              'div',
              { class: 'director-empty director-empty-custom' },
              hL('b', {}, loc('recordingDirector.custom_empty')),
              hL('span', {}, loc('recordingDirector.custom_empty_hint'))
            )
      )
    );
  }

  function render() {
    const st = currentState() || {};
    const queueCount = st.queue && typeof st.queue.size === 'number' ? st.queue.size : 0;
    const header = renderHeader(st, queueCount);
    const catalog = st.presetCatalog;
    if (!catalog) {
      const body = st.presetsLoading
        ? renderLoading(st)
        : st.presetsError
          ? renderLoadError(st)
          : renderLoading(st);
      return hL('div', { class: 'page director-page' }, header, body);
    }
    return hL(
      'div',
      { class: 'page director-page' },
      header,
      renderQueuePanel(st, catalog),
      renderLibrary(st, catalog)
    );
  }

  return {
    DEFAULT_PRESET_ID,
    MAX_CAMERA_PHASES,
    FALLBACK_EFFECT_FIELDS,
    FALLBACK_CAMERA_FIELDS,
    EFFECT_LABEL_KEYS,
    EFFECT_VALUE_KEYS,
    EFFECT_HINT_KEYS,
    CAMERA_LABEL_KEYS,
    CAMERA_VALUE_KEYS,
    CAMERA_STEPS,
    DIRECTOR_ICONS,
    normalizePresetId,
    queueKey,
    normalizeCatalog,
    presetName,
    presetDescription,
    effectSummary,
    cameraSummary,
    normalizeCameraDraft,
    presetOptions,
    reconcileSelections,
    presetIdFor,
    normalizeEffectsDraft,
    validateDraft,
    open,
    close,
    loadCatalog,
    setDefaultPreset,
    applyDefaultToAll,
    applyPresetToQueue,
    assignQueuedPreset,
    removeQueued,
    startCreate,
    startEdit,
    closeEditor,
    saveEditor,
    confirmDelete,
    render
  };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = RecordingDirector;
