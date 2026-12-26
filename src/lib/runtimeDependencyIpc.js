// Thin IPC registration for the unified runtime-dependency manager. Renderer callers can only ask
// for local status/refresh and whitelisted update selections (`{ id?, ids?, force? }`); manifest
// targets, URLs, paths and executors are always resolved main-side.
const MAX_IDS = 32;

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

function registerRuntimeDependencyIpc({ handle, manager, log = () => {} } = {}) {
  if (typeof handle !== 'function') throw new Error('registerRuntimeDependencyIpc needs an IPC handle function.');
  if (!manager) throw new Error('registerRuntimeDependencyIpc needs the dependency manager.');

  handle('dependencies:state', () => manager.getState());
  handle('dependencies:check', () => manager.check());
  handle('dependencies:update', raw => manager.update(normalizeDependencyUpdateInput(raw)));
  log('dependencies: IPC registered');
}

module.exports = { registerRuntimeDependencyIpc, normalizeDependencyUpdateInput };
