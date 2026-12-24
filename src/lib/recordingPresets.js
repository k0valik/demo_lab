// Declarative per-clip recording look presets. A preset is a small, versioned document with a
// whitelisted `effects` bag (FragLight Fx/ClipSettings camelCase names), never raw HLAE console
// commands. Built-ins are code-defined and localized through `nameKey`/`descriptionKey`; custom
// presets live locally in `<userData>/camera-presets.json` (no schema migrations, ADR-0002).
const fs = require('fs');
const path = require('path');

const PRESET_VERSION = 1;
const DEFAULT_PRESET_ID = 'pov-only';
const PRESET_FILENAME = 'camera-presets.json';
const MAX_ID_LENGTH = 64;
const MAX_NAME_LENGTH = 80;
const MAX_DESCRIPTION_LENGTH = 240;
const MAX_LOCALE_KEY_LENGTH = 160;

// Ordered whitelist. Field names follow FragLight's JSON contract (`job.rs` / `clip.rs`) and are
// intentionally limited to options the sidecar supports for Slice 3B. Unknown keys are stripped.
const EFFECT_FIELDS = Object.freeze({
  slowmo: Object.freeze({ type: 'boolean' }),
  damage: Object.freeze({ type: 'boolean' }),
  xray: Object.freeze({ type: 'boolean' }),
  hud: Object.freeze({ type: 'enum', values: Object.freeze(['full', 'killfeed', 'match', 'game']) }),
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
  fov: Object.freeze({ type: 'number', min: 60, max: 120, integer: true })
});

const EFFECT_KEYS = Object.freeze(Object.keys(EFFECT_FIELDS));
const HUD_MODES = EFFECT_FIELDS.hud.values;
const FLASH_COLORS = EFFECT_FIELDS.flashColor.values;
const VOICE_MODES = EFFECT_FIELDS.voice.values;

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

function normalizeVersion(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return PRESET_VERSION;
  const version = Math.trunc(number);
  return version >= 1 && version <= 999 ? version : PRESET_VERSION;
}

function normalizeEffects(input) {
  const effects = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return effects;
  for (const key of EFFECT_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(input, key)) continue;
    const value = input[key];
    if (value === undefined || value === null) continue;
    const spec = EFFECT_FIELDS[key];
    if (spec.type === 'boolean') {
      if (typeof value === 'boolean') effects[key] = value;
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

const BUILTIN_DEFS = [
  ['pov-only', 'recordingPresets.pov_only_name', 'recordingPresets.pov_only_desc', {}],
  [
    'victim-pov',
    'recordingPresets.victim_pov_name',
    'recordingPresets.victim_pov_desc',
    { camVictim: true, replayMark: true }
  ],
  [
    'frag-pop',
    'recordingPresets.frag_pop_name',
    'recordingPresets.frag_pop_desc',
    { slowmo: true, killFlash: true, flashColor: 'pink', hsZoom: true }
  ],
  ['clean-killfeed', 'recordingPresets.clean_killfeed_name', 'recordingPresets.clean_killfeed_desc', { hud: 'killfeed' }],
  [
    'match-hud',
    'recordingPresets.match_hud_name',
    'recordingPresets.match_hud_desc',
    { damage: true, hud: 'match', keys: true }
  ]
];

const BUILTIN_PRESETS = Object.freeze(
  BUILTIN_DEFS.map(([id, nameKey, descriptionKey, effects]) =>
    Object.freeze({
      id,
      version: PRESET_VERSION,
      nameKey,
      descriptionKey,
      effects: Object.freeze(normalizeEffects(effects))
    })
  )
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
  const builtin = BUILTIN_MAP[id];
  if (builtin && !hasEffects) return clonePreset(builtin);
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

  const preset = { id, version: normalizeVersion(input.version) };
  if (nameKey) preset.nameKey = nameKey;
  if (descriptionKey) preset.descriptionKey = descriptionKey;
  if (name) preset.name = name;
  if (description) preset.description = description;
  preset.effects = effects;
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
  if (!hasEffects) {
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
  HUD_MODES,
  FLASH_COLORS,
  VOICE_MODES,
  BUILTIN_PRESETS,
  normalizeId,
  normalizeEffects,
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
