// Main-process seam for the recording preset catalog used by the Highlight studio recording
// director. Built-ins come from `recordingPresets.js` and are read-only; custom presets are stored
// in `<userData>/camera-presets.json` through the same validated model. Errors keep stable codes and
// plain messages so the IPC layer can return `{ ok: false, error }` instead of crashing main.
const {
  BUILTIN_PRESETS,
  DEFAULT_PRESET_ID,
  EFFECT_FIELDS,
  CAMERA_FIELDS,
  readCustomPresets,
  listPresets,
  saveCustomPreset,
  deleteCustomPreset,
  normalizeId
} = require('./recordingPresets');

const BUILTIN_IDS = Object.freeze(BUILTIN_PRESETS.map(preset => preset.id));

function catalogError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function storageDir(options = {}) {
  const dir = options && typeof options.dir === 'string' ? options.dir.trim() : '';
  if (!dir) throw catalogError('preset_storage_path', 'A preset storage folder is required.');
  return dir;
}

function cloneFields(fields) {
  return JSON.parse(JSON.stringify(fields));
}

function listCatalog(options = {}) {
  const dir = storageDir(options);
  const presets = listPresets({ dir });
  const custom = readCustomPresets({ dir });
  return {
    presets,
    builtinIds: [...BUILTIN_IDS],
    customIds: custom.map(preset => preset.id),
    defaultPresetId: DEFAULT_PRESET_ID,
    effectFields: cloneFields(EFFECT_FIELDS),
    cameraFields: cloneFields(CAMERA_FIELDS)
  };
}

function savePreset(preset, options = {}) {
  const dir = storageDir(options);
  if (!preset || typeof preset !== 'object' || Array.isArray(preset)) {
    throw catalogError('preset_invalid', 'Preset data is invalid.');
  }
  const id = normalizeId(preset.id, '');
  if (!id) {
    throw catalogError(
      'preset_id_invalid',
      'Choose a preset ID using lowercase letters, numbers, dashes or underscores.'
    );
  }
  if (BUILTIN_IDS.includes(id)) {
    throw catalogError('builtin_preset_id', 'Built-in presets cannot be overwritten.');
  }
  const name = typeof preset.name === 'string' ? preset.name.trim() : '';
  if (!name) throw catalogError('preset_name_required', 'Give the preset a name.');
  try {
    return saveCustomPreset(
      {
        id,
        name,
        description: preset.description,
        effects: preset.effects,
        camera: preset.camera
      },
      { dir }
    );
  } catch (error) {
    if (error && error.code === 'builtin_preset_id') {
      throw catalogError('builtin_preset_id', 'Built-in presets cannot be overwritten.');
    }
    if (error && error.code === 'preset_storage_path') {
      throw catalogError('preset_storage_path', 'A preset storage folder is required.');
    }
    throw catalogError('preset_save_failed', 'Could not save the preset.');
  }
}

function deletePreset(id, options = {}) {
  const dir = storageDir(options);
  const normalized = normalizeId(id, '');
  if (!normalized) {
    throw catalogError(
      'preset_id_invalid',
      'Choose a preset ID using lowercase letters, numbers, dashes or underscores.'
    );
  }
  if (BUILTIN_IDS.includes(normalized)) {
    throw catalogError('builtin_preset_delete', 'Built-in presets cannot be deleted.');
  }
  try {
    return deleteCustomPreset(normalized, { dir });
  } catch (error) {
    if (error && error.code === 'preset_storage_path') {
      throw catalogError('preset_storage_path', 'A preset storage folder is required.');
    }
    throw catalogError('preset_delete_failed', 'Could not delete the preset.');
  }
}

module.exports = {
  BUILTIN_IDS,
  listCatalog,
  savePreset,
  deletePreset
};
