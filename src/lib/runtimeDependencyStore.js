// Local install-record and managed-folder store for runtime dependencies. Pure local filesystem:
// atomic JSON writes under <userData>/dependencies, safe path normalization inside <userData>, temp
// staging cleanup and user preferences (declined optional components, last seen release). Never
// performs network calls, executes downloaded files or writes outside <userData>.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { safeRelative, isObject } = require('./runtimeDependencyManifest');

const SCHEMA = 1;
const ID_RE = /^[a-z0-9][a-z0-9._-]*$/;
const VERSION_RE = /^[0-9A-Za-z._+-]{1,120}$/;
const HASH_RE = /^[0-9a-f]{64}$/;
const MAX_STRING = 600;

function safeId(value, label = 'dependency id') {
  if (typeof value !== 'string' || !ID_RE.test(value)) throw new Error(`Invalid ${label}: ${JSON.stringify(value)}`);
  return value;
}

function safeString(value, max = MAX_STRING) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed;
}

function sanitizeRecord(raw) {
  if (!isObject(raw)) return null;
  const out = {};
  const version = safeString(raw.version, 120);
  if (version && VERSION_RE.test(version)) out.version = version;
  const sha256 = safeString(raw.sha256, 64).toLowerCase();
  if (HASH_RE.test(sha256)) out.sha256 = sha256;
  if (Number.isSafeInteger(raw.size) && raw.size > 0) out.size = raw.size;
  const fields = ['url', 'source', 'license', 'tag', 'commit', 'executor', 'path', 'manifestRelease'];
  for (const field of fields) {
    const value = safeString(raw[field]);
    if (value) out[field] = value;
  }
  if (typeof raw.managedDir === 'string' && safeRelative(raw.managedDir)) out.managedDir = raw.managedDir;
  if (Number.isSafeInteger(raw.installedAt) && raw.installedAt > 0) out.installedAt = raw.installedAt;
  return Object.keys(out).length ? out : null;
}

function sanitizePreferences(raw) {
  if (!isObject(raw)) return { declined: [], lastSeenRelease: '', onboarded: false, dismissedRelease: '' };
  const declined = Array.isArray(raw.declined)
    ? [...new Set(raw.declined.filter(value => typeof value === 'string' && ID_RE.test(value)))].slice(0, 100)
    : [];
  const lastSeenRelease = safeString(raw.lastSeenRelease, 80);
  const dismissedRelease = safeString(raw.dismissedRelease, 80);
  return { declined, lastSeenRelease, onboarded: !!raw.onboarded, dismissedRelease };
}

function createRuntimeDependencyStore({ userData, fs: fsImpl = fs, clock = Date.now } = {}) {
  if (typeof userData !== 'string' || !userData.trim()) throw new Error('RuntimeDependencyStore requires userData');
  const root = path.resolve(userData);
  const dependenciesRoot = path.join(root, 'dependencies');
  const recordsFile = path.join(dependenciesRoot, 'records.json');
  const preferencesFile = path.join(dependenciesRoot, 'preferences.json');
  const seenManifestFile = path.join(dependenciesRoot, 'manifest-seen.json');
  const tempRoot = path.join(dependenciesRoot, '.tmp');

  const exists = file => {
    try {
      return !!fsImpl.statSync(file);
    } catch {
      return false;
    }
  };

  function readJson(file, fallback) {
    try {
      const parsed = JSON.parse(fsImpl.readFileSync(file, 'utf8'));
      return isObject(parsed) ? parsed : fallback;
    } catch {
      return fallback;
    }
  }

  function writeJsonAtomic(file, value) {
    const dir = path.dirname(file);
    fsImpl.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    try {
      fsImpl.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
      try {
        fsImpl.renameSync(tmp, file);
      } catch {
        // Windows cannot always replace an existing file with rename; fall back to remove+rename.
        try {
          fsImpl.rmSync(file, { force: true });
        } catch {}
        fsImpl.renameSync(tmp, file);
      }
    } catch (error) {
      try {
        fsImpl.rmSync(tmp, { force: true });
      } catch {}
      throw error;
    }
  }

  function insideRoot(target) {
    const resolved = path.resolve(target);
    return resolved === root || resolved.startsWith(`${root}${path.sep}`);
  }

  function managedPath(managedDir) {
    if (!safeRelative(managedDir)) throw new Error(`Unsafe managed directory: ${JSON.stringify(managedDir)}`);
    const resolved = path.resolve(root, ...String(managedDir).split('/'));
    if (!insideRoot(resolved)) throw new Error('Managed directory escapes the app-data folder');
    return resolved;
  }

  function records() {
    const raw = readJson(recordsFile, {});
    const source = isObject(raw.records) ? raw.records : isObject(raw.dependencies) ? raw.dependencies : raw;
    const out = {};
    for (const [id, value] of Object.entries(source)) {
      if (!ID_RE.test(id)) continue;
      const record = sanitizeRecord(value);
      if (record) out[id] = record;
    }
    return out;
  }

  function record(id) {
    const key = safeId(id);
    return records()[key] || null;
  }

  function saveRecord(id, raw) {
    const key = safeId(id);
    const next = sanitizeRecord(raw);
    if (!next) throw new Error(`Invalid install record for ${key}`);
    const all = records();
    all[key] = next;
    writeJsonAtomic(recordsFile, { schema: SCHEMA, records: all });
    return { ...next };
  }

  function clearRecord(id) {
    const key = safeId(id);
    const all = records();
    if (!all[key]) return false;
    delete all[key];
    writeJsonAtomic(recordsFile, { schema: SCHEMA, records: all });
    return true;
  }

  function preferences() {
    return sanitizePreferences(readJson(preferencesFile, {}));
  }

  function savePreferences(patch = {}) {
    const current = preferences();
    const next = sanitizePreferences({ ...current, ...(isObject(patch) ? patch : {}) });
    writeJsonAtomic(preferencesFile, { schema: SCHEMA, ...next });
    return next;
  }

  function setDeclined(id, declined) {
    const key = safeId(id);
    const prefs = preferences();
    const set = new Set(prefs.declined);
    if (declined) set.add(key);
    else set.delete(key);
    return savePreferences({ declined: [...set].sort() });
  }

  function markReleaseSeen(version) {
    return savePreferences({ lastSeenRelease: safeString(version, 80) });
  }

  // Previous manifest snapshot used for the post-app-update diff prompt (local file, no network).
  function seenManifest() {
    const raw = readJson(seenManifestFile, null);
    if (!isObject(raw)) return null;
    return isObject(raw.manifest) ? raw.manifest : raw;
  }

  function saveSeenManifest(manifest) {
    if (!isObject(manifest)) throw new Error('Seen manifest must be an object');
    writeJsonAtomic(seenManifestFile, { schema: SCHEMA, manifest });
    return manifest;
  }

  function tempDir(id) {
    const key = safeId(id);
    fsImpl.mkdirSync(tempRoot, { recursive: true, mode: 0o700 });
    const dir = path.join(tempRoot, `${key}-${process.pid}-${clock()}-${crypto.randomBytes(4).toString('hex')}`);
    fsImpl.mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
  }

  function cleanupTemp() {
    if (!exists(tempRoot)) return 0;
    let removed = 0;
    let entries = [];
    try {
      entries = fsImpl.readdirSync(tempRoot);
    } catch {
      return 0;
    }
    for (const name of entries) {
      const full = path.join(tempRoot, name);
      if (path.dirname(full) !== tempRoot) continue;
      try {
        fsImpl.rmSync(full, { recursive: true, force: true });
        removed++;
      } catch {}
    }
    return removed;
  }

  return {
    root,
    dependenciesRoot,
    recordsFile,
    preferencesFile,
    seenManifestFile,
    tempRoot,
    managedPath,
    records,
    record,
    saveRecord,
    clearRecord,
    preferences,
    savePreferences,
    setDeclined,
    markReleaseSeen,
    seenManifest,
    saveSeenManifest,
    tempDir,
    cleanupTemp
  };
}

module.exports = {
  SCHEMA,
  createRuntimeDependencyStore,
  sanitizeRecord,
  sanitizePreferences,
  safeId
};
