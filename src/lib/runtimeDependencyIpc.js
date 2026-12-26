// Thin IPC registration for the unified runtime-dependency manager. Renderer callers can only ask
// for local status/refresh and whitelisted update selections (`{ id?, ids?, force? }`); manifest
// targets, URLs, paths and executors are always resolved main-side.
const MAX_IDS = 32;
const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);

function invalid(message) {
  const error = new Error(message);
  error.code = 'INVALID_REQUEST';
  return error;
}

function normalizeDependencyUpdateInput(raw) {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw invalid('Invalid dependency update request.');
  const out = {};
  if (raw.id !== undefined) {
    if (typeof raw.id !== 'string' || !raw.id.trim()) throw invalid('Dependency id must be a non-empty string.');
    out.id = raw.id.trim();
  }
  if (raw.ids !== undefined) {
    if (!Array.isArray(raw.ids) || raw.ids.length > MAX_IDS) throw invalid('Dependency ids must be a bounded list.');
    out.ids = raw.ids.map(value => {
      if (typeof value !== 'string' || !value.trim()) throw invalid('Dependency ids must be non-empty strings.');
      return value.trim();
    });
  }
  if (raw.force !== undefined) {
    if (typeof raw.force !== 'boolean') throw invalid('force must be true or false.');
    out.force = raw.force;
  }
  return out;
}

function normalizeDependencyPreferenceInput(raw) {
  if (!isObject(raw)) throw invalid('Invalid dependency preference request.');
  const out = {};
  if (raw.id !== undefined) {
    if (typeof raw.id !== 'string' || !raw.id.trim()) throw invalid('Dependency id must be a non-empty string.');
    out.id = raw.id.trim();
  }
  if (raw.declined !== undefined) {
    if (typeof raw.declined !== 'boolean') throw invalid('declined must be true or false.');
    out.declined = raw.declined;
  }
  if (raw.onboarded !== undefined) {
    if (raw.onboarded !== true) throw invalid('onboarded must be true.');
    out.onboarded = true;
  }
  if (raw.releaseSeen !== undefined) {
    if (raw.releaseSeen !== true) throw invalid('releaseSeen must be true.');
    out.releaseSeen = true;
  }
  if (raw.dismissRelease !== undefined) {
    if (raw.dismissRelease !== true) throw invalid('dismissRelease must be true.');
    out.dismissRelease = true;
  }
  if ((out.id !== undefined) !== (out.declined !== undefined)) {
    throw invalid('Declining or enabling a dependency requires both id and declined.');
  }
  if (!Object.keys(out).length) throw invalid('No dependency preference change requested.');
  return out;
}

function registerRuntimeDependencyIpc({ handle, manager, log = () => {} } = {}) {
  if (typeof handle !== 'function') throw new Error('registerRuntimeDependencyIpc needs an IPC handle function.');
  if (!manager) throw new Error('registerRuntimeDependencyIpc needs the dependency manager.');

  handle('dependencies:state', () => manager.getState());
  handle('dependencies:check', () => manager.check());
  handle('dependencies:update', raw => manager.update(normalizeDependencyUpdateInput(raw)));
  handle('dependencies:setPreference', raw => manager.setPreference(normalizeDependencyPreferenceInput(raw)));
  log('dependencies: IPC registered');
}

module.exports = { registerRuntimeDependencyIpc, normalizeDependencyUpdateInput, normalizeDependencyPreferenceInput };
