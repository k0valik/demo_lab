// Declarative per-clip recording look presets. A preset is a small, versioned document with
// whitelisted `effects` and `camera` bags (FragLight Fx/ClipSettings and Slice 4 camera fields),
// never raw HLAE console commands or XML. Built-ins are code-defined and localized through
// `nameKey`/`descriptionKey`; custom presets live locally in `<userData>/camera-presets.json`
// (no schema migrations, ADR-0002).
const fs = require('fs');
const path = require('path');

const PRESET_VERSION = 4;
const DEFAULT_PRESET_ID = 'pov-only';
const PRESET_FILENAME = 'camera-presets.json';
const MAX_ID_LENGTH = 64;
const MAX_NAME_LENGTH = 80;
const MAX_DESCRIPTION_LENGTH = 240;
const MAX_LOCALE_KEY_LENGTH = 160;
const MAX_CAMERA_PHASES = 3;
const CAMERA_SPEED_DEFAULT = 0.4;

// Ordered whitelist. Field names follow FragLight's JSON contract (`sidecar/src/preset.rs` /
// `request.rs`) and cover Slice 3B effects, Slice 5 look effects (`effects.v2`) and the Slice 6
// clean-plate HUD mode (`hud: "none"`, `hud.none`). Unknown keys are stripped and values are
// sanitized/clamped deterministically.
const EFFECT_FIELDS = Object.freeze({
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

// Slice 4A declarative camera whitelist (bounds/enums match the refined Slice 4 plan). A camera bag
// requires a valid `mode`; missing/unknown modes drop the whole bag so the clip resolves to POV-only.
const CAMERA_FIELDS = Object.freeze({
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

const EFFECT_KEYS = Object.freeze(Object.keys(EFFECT_FIELDS));
const CAMERA_KEYS = Object.freeze(Object.keys(CAMERA_FIELDS));
const HUD_MODES = EFFECT_FIELDS.hud.values;
const FLASH_COLORS = EFFECT_FIELDS.flashColor.values;
const VOICE_MODES = EFFECT_FIELDS.voice.values;
const MOTION_BLUR_MODES = EFFECT_FIELDS.motionBlur.values;
const CAMERA_MODES = CAMERA_FIELDS.mode.values;
const CAMERA_ANCHORS = CAMERA_FIELDS.anchor.values;
const CAMERA_TARGETS = CAMERA_FIELDS.target.values;
const EASINGS = CAMERA_FIELDS.easing.values;

function presetError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function clonePreset(preset) {
  return JSON.parse(JSON.stringify(preset));
}

function normalizeId(value, fallback = DEFAULT_PRESET_ID) {
  if (typeof value !== 'string') return fallback;
  const cleaned = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, MAX_ID_LENGTH);
  return /^[a-z0-9][a-z0-9_-]*$/.test(cleaned) ? cleaned : fallback;
}

function normalizeText(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLength);
}

function normalizeFieldValue(spec, value) {
  if (value === undefined || value === null || !spec) return undefined;
  if (spec.type === 'boolean') return typeof value === 'boolean' ? value : undefined;
  if (spec.type === 'enum') {
    if (typeof value !== 'string') return undefined;
    const normalized = value.trim().toLowerCase();
    return spec.values.includes(normalized) ? normalized : undefined;
  }
  if (spec.type === 'number') {
    const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
    if (!Number.isFinite(number)) return undefined;
    let clamped = Math.min(spec.max, Math.max(spec.min, number));
    if (spec.integer) clamped = Math.round(clamped);
    return clamped;
  }
  return undefined;
}

function normalizeEffects(input) {
  const effects = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return effects;
  for (const key of EFFECT_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(input, key)) continue;
    const normalized = normalizeFieldValue(EFFECT_FIELDS[key], input[key]);
    if (normalized !== undefined) effects[key] = normalized;
  }
  return effects;
}

// Single camera bag: unknown keys, raw XML/commands and invalid values are dropped deterministically;
// bounded numbers are clamped and enums lowercased. Missing/invalid `mode` drops the bag (POV-only).
function normalizeCameraBag(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const mode = normalizeFieldValue(CAMERA_FIELDS.mode, input.mode);
  if (!mode) return {};
  const camera = { mode };
  for (const key of CAMERA_KEYS) {
    if (key === 'mode' || !Object.prototype.hasOwnProperty.call(input, key)) continue;
    const normalized = normalizeFieldValue(CAMERA_FIELDS[key], input[key]);
    if (normalized !== undefined) camera[key] = normalized;
  }
  return camera;
}

// Slice 6 bounded `camera.phases` (1..=3 independent phase bags using the same CAMERA_FIELDS
// whitelist/bounds, no inheritance from the top-level bag). Entries beyond the cap are ignored and
// invalid entries dropped; when phases are absent the legacy single-bag shape is preserved.
function normalizeCamera(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  if (Object.prototype.hasOwnProperty.call(input, 'phases')) {
    const phases = [];
    const rawPhases = Array.isArray(input.phases) ? input.phases : [];
    for (let index = 0; index < rawPhases.length && index < MAX_CAMERA_PHASES; index++) {
      const bag = normalizeCameraBag(rawPhases[index]);
      if (bag.mode) phases.push(bag);
    }
    if (phases.length) return { phases };
    // Match the sidecar fallback: if no phase is valid, fall back to the valid top-level bag.
    return normalizeCameraBag(input);
  }
  return normalizeCameraBag(input);
}

function cameraOfPreset(preset) {
  if (!preset || typeof preset !== 'object' || Array.isArray(preset)) return null;
  const camera = normalizeCamera(preset.camera);
  return Object.keys(camera).length ? camera : null;
}

const BUILTIN_DEFS = [
  ['pov-only', 'recordingPresets.pov_only_name', 'recordingPresets.pov_only_desc', {}, null],
  [
    'victim-pov',
    'recordingPresets.victim_pov_name',
    'recordingPresets.victim_pov_desc',
    { camVictim: true, replayMark: true },
    null
  ],
  [
    'frag-pop',
    'recordingPresets.frag_pop_name',
    'recordingPresets.frag_pop_desc',
    { slowmo: true, killFlash: true, flashColor: 'pink', hsZoom: true },
    null
  ],
  ['clean-killfeed', 'recordingPresets.clean_killfeed_name', 'recordingPresets.clean_killfeed_desc', { hud: 'killfeed' }, null],
  ['clean-plate', 'recordingPresets.clean_plate_name', 'recordingPresets.clean_plate_desc', { hud: 'none' }, null],
  [
    'match-hud',
    'recordingPresets.match_hud_name',
    'recordingPresets.match_hud_desc',
    { damage: true, hud: 'match', keys: true },
    null
  ],
  [
    'cinematic-pop',
    'recordingPresets.cinematic_pop_name',
    'recordingPresets.cinematic_pop_desc',
    { slowmo: true, killFlash: true, motionBlur: 'cinematic', viewmodelFov: 60 },
    null
  ],
  [
    'potato-pop',
    'recordingPresets.potato_pop_name',
    'recordingPresets.potato_pop_desc',
    { potato: true },
    null
  ],
  [
    'death-orbit',
    'recordingPresets.death_orbit_name',
    'recordingPresets.death_orbit_desc',
    {},
    {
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
  ],
  [
    'death-pan',
    'recordingPresets.death_pan_name',
    'recordingPresets.death_pan_desc',
    {},
    {
      mode: 'pan',
      anchor: 'victim-death',
      target: 'victim',
      startDelaySec: 0.1,
      durationSec: 1.2,
      distance: 120,
      height: 45,
      yawOffsetDeg: 0,
      panDeg: 120,
      fovStart: 90,
      fovEnd: 80,
      easing: 'ease-in-out'
    }
  ],
  [
    'kill-zoom',
    'recordingPresets.kill_zoom_name',
    'recordingPresets.kill_zoom_desc',
    {},
    {
      mode: 'zoom',
      anchor: 'last-kill',
      target: 'victim',
      startDelaySec: 0.05,
      durationSec: 0.9,
      distance: 110,
      height: 40,
      fovStart: 90,
      fovEnd: 55,
      easing: 'ease-out'
    }
  ],
  [
    'static-angle',
    'recordingPresets.static_angle_name',
    'recordingPresets.static_angle_desc',
    {},
    {
      mode: 'static',
      anchor: 'victim-death',
      target: 'victim',
      startDelaySec: 0.1,
      durationSec: 1.5,
      distance: 160,
      height: 70,
      yawOffsetDeg: -30,
      fovStart: 85,
      fovEnd: 85,
      easing: 'linear'
    }
  ],
  [
    'killer-chase',
    'recordingPresets.killer_chase_name',
    'recordingPresets.killer_chase_desc',
    {},
    {
      mode: 'chase',
      anchor: 'last-kill',
      target: 'killer',
      startDelaySec: 0.1,
      durationSec: 1.5,
      distance: 120,
      height: 55,
      fovStart: 90,
      fovEnd: 80,
      easing: 'ease-in-out',
      speed: 0.8
    }
  ]
];

const BUILTIN_PRESETS = Object.freeze(
  BUILTIN_DEFS.map(([id, nameKey, descriptionKey, effects, camera]) => {
    const preset = {
      id,
      version: PRESET_VERSION,
      nameKey,
      descriptionKey,
      effects: Object.freeze(normalizeEffects(effects))
    };
    const normalizedCamera = normalizeCamera(camera);
    if (Object.keys(normalizedCamera).length) preset.camera = Object.freeze(normalizedCamera);
    return Object.freeze(preset);
  })
);

const BUILTIN_MAP = Object.freeze(Object.fromEntries(BUILTIN_PRESETS.map(preset => [preset.id, preset])));

function getBuiltinPreset(id) {
  const normalized = normalizeId(id, '');
  if (!normalized) return null;
  const found = BUILTIN_MAP[normalized];
  return found ? clonePreset(found) : null;
}

function listBuiltinPresets() {
  return BUILTIN_PRESETS.map(clonePreset);
}

function catalogEntryFor(id, customPresets = []) {
  const builtin = BUILTIN_MAP[id];
  if (builtin) return builtin;
  if (Array.isArray(customPresets)) {
    for (const item of customPresets) {
      if (item && typeof item === 'object' && normalizeId(item.id, '') === id) return item;
    }
  }
  return null;
}

function normalizePreset(input, { customPresets = [] } = {}) {
  if (typeof input === 'string') {
    const builtin = getBuiltinPreset(input);
    if (builtin) return builtin;
    const id = normalizeId(input, '');
    const custom = id ? catalogEntryFor(id, customPresets) : null;
    if (custom) return normalizePreset(custom, { customPresets });
    return clonePreset(BUILTIN_MAP[DEFAULT_PRESET_ID]);
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return clonePreset(BUILTIN_MAP[DEFAULT_PRESET_ID]);

  const id = normalizeId(input.id, DEFAULT_PRESET_ID);
  const hasEffects = Object.prototype.hasOwnProperty.call(input, 'effects') && input.effects !== undefined && input.effects !== null;
  const hasCamera = Object.prototype.hasOwnProperty.call(input, 'camera') && input.camera !== undefined && input.camera !== null;
  const builtin = BUILTIN_MAP[id];
  if (builtin && !hasEffects && !hasCamera) return clonePreset(builtin);
  const catalog = catalogEntryFor(id, customPresets);

  const nameKey = normalizeText(
    input.nameKey !== undefined ? input.nameKey : builtin?.nameKey ?? catalog?.nameKey,
    MAX_LOCALE_KEY_LENGTH
  );
  const descriptionKey = normalizeText(
    input.descriptionKey !== undefined ? input.descriptionKey : builtin?.descriptionKey ?? catalog?.descriptionKey,
    MAX_LOCALE_KEY_LENGTH
  );
  const name = normalizeText(input.name !== undefined ? input.name : catalog?.name, MAX_NAME_LENGTH);
  const description = normalizeText(
    input.description !== undefined ? input.description : catalog?.description,
    MAX_DESCRIPTION_LENGTH
  );
  const effects = normalizeEffects(input.effects !== undefined ? input.effects : catalog?.effects);
  const camera = normalizeCamera(input.camera !== undefined ? input.camera : catalog?.camera);

  // Normalized presets are always the current schema version; version-1/2/3 documents are accepted as
  // input and normalize to version 4 without a migration layer (ADR-0002).
  const preset = { id, version: PRESET_VERSION };
  if (nameKey) preset.nameKey = nameKey;
  if (descriptionKey) preset.descriptionKey = descriptionKey;
  if (name) preset.name = name;
  if (description) preset.description = description;
  preset.effects = effects;
  if (Object.keys(camera).length) preset.camera = camera;
  return preset;
}

function resolvePreset(idOrObject, { customPresets = [] } = {}) {
  if (typeof idOrObject === 'string') {
    const id = normalizeId(idOrObject, '');
    if (!id) return clonePreset(BUILTIN_MAP[DEFAULT_PRESET_ID]);
    const builtin = BUILTIN_MAP[id];
    if (builtin) return clonePreset(builtin);
    const custom = catalogEntryFor(id, customPresets);
    if (custom) return normalizePreset(custom, { customPresets });
    return clonePreset(BUILTIN_MAP[DEFAULT_PRESET_ID]);
  }
  if (!idOrObject || typeof idOrObject !== 'object' || Array.isArray(idOrObject)) {
    return clonePreset(BUILTIN_MAP[DEFAULT_PRESET_ID]);
  }
  const hasEffects =
    Object.prototype.hasOwnProperty.call(idOrObject, 'effects') &&
    idOrObject.effects !== undefined &&
    idOrObject.effects !== null;
  const hasCamera =
    Object.prototype.hasOwnProperty.call(idOrObject, 'camera') &&
    idOrObject.camera !== undefined &&
    idOrObject.camera !== null;
  if (!hasEffects && !hasCamera) {
    const id = normalizeId(idOrObject.id, '');
    if (id) {
      const builtin = BUILTIN_MAP[id];
      if (builtin) return clonePreset(builtin);
      const custom = catalogEntryFor(id, customPresets);
      if (custom) return normalizePreset(custom, { customPresets });
    }
    return clonePreset(BUILTIN_MAP[DEFAULT_PRESET_ID]);
  }
  return normalizePreset(idOrObject, { customPresets });
}

// Accepts the preset reference shapes used by queue items, jobs and highlight views:
// `{ preset: id|object, presetId: id }` on the job/item, or on the highlight view.
function presetRefOf(source) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return undefined;
  for (const key of ['preset', 'presetId']) {
    const value = source[key];
    if (value === undefined || value === null) continue;
    if (typeof value === 'string') {
      if (value.trim()) return value;
      continue;
    }
    if (typeof value === 'object' && !Array.isArray(value)) return value;
  }
  return undefined;
}

function resolveJobPreset(job, options = {}) {
  const ref = presetRefOf(job) ?? presetRefOf(job?.highlight);
  return resolvePreset(ref, options);
}

function presetFilePath(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  if (typeof opts.file === 'string' && opts.file.trim()) return opts.file;
  if (typeof opts.dir === 'string' && opts.dir.trim()) return path.join(opts.dir, PRESET_FILENAME);
  return null;
}

function validateStoredPreset(item, customPresets) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const normalized = normalizePreset(item);
  if (BUILTIN_MAP[normalized.id]) return null;
  if (!normalized.id) return null;
  return normalizePreset(normalized, { customPresets });
}

function readCustomPresets(options = {}) {
  const file = presetFilePath(options);
  if (!file) return [];
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  const list = Array.isArray(parsed?.presets) ? parsed.presets : Array.isArray(parsed) ? parsed : [];
  const byId = new Map();
  for (const item of list) {
    const normalized = validateStoredPreset(item, [...byId.values()]);
    if (normalized) byId.set(normalized.id, normalized);
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
}

function writeCustomPresets(presets, options = {}) {
  const file = presetFilePath(options);
  if (!file) throw presetError('preset_storage_path', 'A preset storage directory or file is required.');
  const byId = new Map();
  for (const item of Array.isArray(presets) ? presets : []) {
    const normalized = validateStoredPreset(item, [...byId.values()]);
    if (normalized) byId.set(normalized.id, normalized);
  }
  const normalized = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ version: PRESET_VERSION, presets: normalized }, null, 2)}\n`);
  return normalized;
}

function listPresets(options = {}) {
  return [...listBuiltinPresets(), ...readCustomPresets(options)];
}

function saveCustomPreset(preset, options = {}) {
  const file = presetFilePath(options);
  if (!file) throw presetError('preset_storage_path', 'A preset storage directory or file is required.');
  const normalized = normalizePreset(preset);
  if (BUILTIN_MAP[normalized.id]) {
    throw presetError('builtin_preset_id', `Cannot overwrite built-in recording preset "${normalized.id}".`);
  }
  const current = readCustomPresets(options);
  const next = current.filter(item => item.id !== normalized.id);
  next.push(normalized);
  writeCustomPresets(next, options);
  return clonePreset(normalized);
}

function deleteCustomPreset(id, options = {}) {
  const file = presetFilePath(options);
  if (!file) throw presetError('preset_storage_path', 'A preset storage directory or file is required.');
  const normalized = normalizeId(id, '');
  if (!normalized || BUILTIN_MAP[normalized]) return false;
  const current = readCustomPresets(options);
  const next = current.filter(item => item.id !== normalized);
  if (next.length === current.length) return false;
  writeCustomPresets(next, options);
  return true;
}

module.exports = {
  PRESET_VERSION,
  DEFAULT_PRESET_ID,
  PRESET_FILENAME,
  EFFECT_FIELDS,
  EFFECT_KEYS,
  CAMERA_FIELDS,
  CAMERA_KEYS,
  HUD_MODES,
  FLASH_COLORS,
  VOICE_MODES,
  MOTION_BLUR_MODES,
  CAMERA_MODES,
  CAMERA_ANCHORS,
  CAMERA_TARGETS,
  EASINGS,
  BUILTIN_PRESETS,
  normalizeId,
  MAX_CAMERA_PHASES,
  CAMERA_SPEED_DEFAULT,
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
  loadCustomPresets: readCustomPresets,
  writeCustomPresets,
  listPresets,
  saveCustomPreset,
  deleteCustomPreset
};
