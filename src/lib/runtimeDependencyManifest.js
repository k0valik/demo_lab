// Pure manifest loader/validator/resolver for the proposed unified runtime-dependency manifest
// (`vendor/runtime-dependencies/PIN.json` in the planned architecture; see
// `fork_docs/runtime-dependencies.md`). This module is a validated prototype: it is not wired into
// the app yet and never performs network or filesystem mutations. It defines exact pins, official
// origin allowlists, per-platform targets, delivery modes (bundled / download / external /
// prerequisite) and manifest-to-manifest diffs for release update prompts.
const fs = require('fs');
const path = require('path');

const SUPPORTED_SCHEMA = 1;
const EMBEDDED_MANIFEST_REL = path.join('vendor', 'runtime-dependencies', 'PIN.json');
const PLATFORM_RE = /^(win32|linux|darwin)-(x64|arm64|ia32)$/;
const ID_RE = /^[a-z0-9][a-z0-9._-]*$/;
const VERSION_RE = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const COMMIT_RE = /^[0-9a-f]{40}$/;
const ARCHIVE_KINDS = ['zip', 'tar.xz', 'tar.gz', 'file'];
const KINDS = ['app', 'parser', 'sidecar', 'helper', 'tool', 'runtime', 'model', 'asset', 'prerequisite'];
const DELIVERIES = ['bundled', 'download', 'external', 'prerequisite'];
const EXECUTORS = ['bundled-verify', 'fraglight-assets', 'builtin-download', 'external-probe', 'app-updater'];
const DOWNLOAD_EXECUTORS = ['fraglight-assets', 'builtin-download'];
const PROBE_TYPES = ['files', 'executable', 'hello', 'external', 'bundled', 'prerequisite'];

// Official origin allowlist. A download target URL must live under the origin's download prefix for
// the pinned tag/version; arbitrary hosts, mirrors and `releases/latest` are rejected.
const ORIGINS = Object.freeze({
  hlae: Object.freeze({
    repository: 'advancedfx/advancedfx',
    sourcePrefix: 'https://github.com/advancedfx/advancedfx/releases/tag/',
    downloadPrefix: 'https://github.com/advancedfx/advancedfx/releases/download/'
  }),
  ffmpeg: Object.freeze({
    repository: 'FFmpeg-Builds/FFmpeg-Builds',
    sourcePrefix: 'https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/tag/',
    downloadPrefix: 'https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/'
  }),
  fraglight: Object.freeze({
    repository: 'k0vaclanker/FragLight',
    sourcePrefix: 'https://github.com/k0vaclanker/FragLight/releases/tag/',
    downloadPrefix: 'https://github.com/k0vaclanker/FragLight/releases/download/'
  }),
  gegenschlag: Object.freeze({
    repository: 'k0vaclanker/Gegenschlag',
    sourcePrefix: 'https://github.com/k0vaclanker/Gegenschlag/releases/tag/',
    downloadPrefix: 'https://github.com/k0vaclanker/Gegenschlag/releases/download/'
  }),
  obs: Object.freeze({
    repository: 'obsproject/obs-studio',
    sourcePrefix: 'https://github.com/obsproject/obs-studio/releases/tag/',
    downloadPrefix: 'https://github.com/obsproject/obs-studio/releases/download/'
  }),
  node: Object.freeze({
    repository: 'nodejs/node',
    sourcePrefix: 'https://nodejs.org/dist/',
    downloadPrefix: 'https://nodejs.org/dist/'
  }),
  'awpy-data': Object.freeze({
    repository: 'pnxenopoulos/awpy-data',
    sourcePrefix: 'https://github.com/pnxenopoulos/awpy-data/releases/tag/',
    downloadPrefix: 'https://github.com/pnxenopoulos/awpy-data/releases/download/'
  }),
  'ocr-rs': Object.freeze({
    repository: 'k0vaclanker/ocr-rs',
    sourcePrefix: 'https://github.com/k0vaclanker/ocr-rs/releases/tag/',
    downloadPrefix: 'https://github.com/k0vaclanker/ocr-rs/releases/download/'
  })
});

const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
const isPositiveInt = value => Number.isSafeInteger(value) && value > 0;

function hasPlaceholder(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return (
    !trimmed ||
    /[<>]/.test(trimmed) ||
    /placeholder|example\.com|change_me|changeme|todo/i.test(trimmed) ||
    /^todo$/i.test(trimmed)
  );
}

function validSha256(value) {
  return typeof value === 'string' && SHA256_RE.test(value) && !/^0+$/.test(value);
}

function safeRelative(value) {
  if (typeof value !== 'string' || value.length === 0 || value !== value.trim()) return false;
  if (value.startsWith('/') || value.startsWith('\\') || /^[A-Za-z]:/.test(value) || value.includes('\0')) return false;
  if (hasPlaceholder(value)) return false;
  return value.split(/[\\/]/).every(part => part.length > 0 && part !== '.' && part !== '..');
}

function safeFileName(value) {
  if (typeof value !== 'string' || value.length === 0 || value !== value.trim()) return false;
  if (value.includes('/') || value.includes('\\') || value.includes('\0') || hasPlaceholder(value)) return false;
  return value !== '.' && value !== '..';
}

function isHttpsUrl(value) {
  if (typeof value !== 'string' || hasPlaceholder(value)) return false;
  if (!value.startsWith('https://')) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname.length > 0;
  } catch {
    return false;
  }
}

function platformKey(platform, arch) {
  return `${platform}-${arch}`;
}

function validateProbe(probe, label, errors) {
  if (probe === undefined) return;
  if (!isObject(probe)) {
    errors.push(`${label} must be an object`);
    return;
  }
  if (!PROBE_TYPES.includes(probe.type)) errors.push(`${label}.type must be one of ${PROBE_TYPES.join(', ')}`);
  if (probe.requiredFiles !== undefined) {
    if (!Array.isArray(probe.requiredFiles)) errors.push(`${label}.requiredFiles must be an array`);
    else {
      for (const file of probe.requiredFiles) {
        if (!safeRelative(file)) errors.push(`${label}.requiredFiles contains an unsafe/invalid path: ${JSON.stringify(file)}`);
      }
    }
  }
  if (probe.executable !== undefined && !safeRelative(probe.executable)) {
    errors.push(`${label}.executable must be a safe relative path`);
  }
  if (probe.expectFeatures !== undefined) {
    if (!Array.isArray(probe.expectFeatures) || probe.expectFeatures.some(f => typeof f !== 'string' || !f.trim())) {
      errors.push(`${label}.expectFeatures must be a list of non-empty strings`);
    }
  }
  if (probe.expectProtocol !== undefined && (!Number.isInteger(probe.expectProtocol) || probe.expectProtocol < 0)) {
    errors.push(`${label}.expectProtocol must be a non-negative integer`);
  }
  if (probe.expectVersion !== undefined && (typeof probe.expectVersion !== 'string' || hasPlaceholder(probe.expectVersion))) {
    errors.push(`${label}.expectVersion must be a non-empty version string`);
  }
}

function validateDownloadTarget(target, { label, origin, pin }, errors) {
  if (origin === undefined || !Object.prototype.hasOwnProperty.call(ORIGINS, origin)) {
    errors.push(`${label}: download entries require a known origin allowlist key`);
    return;
  }
  const allowed = ORIGINS[origin];
  if (typeof pin.tag !== 'string' || hasPlaceholder(pin.tag) || /[\\/]/.test(pin.tag)) {
    errors.push(`${label}: download entries require pin.tag (release tag/version directory)`);
    return;
  }
  if (pin.repository !== allowed.repository) {
    errors.push(`${label}: pin.repository must be ${allowed.repository} for origin ${origin}`);
  }
  if (!isHttpsUrl(target.url)) {
    errors.push(`${label}.url must be an exact https URL (no placeholders)`);
  } else {
    if (target.url.includes('releases/latest')) errors.push(`${label}.url must not use releases/latest`);
    const prefix = `${allowed.downloadPrefix}${pin.tag}/`;
    if (!target.url.startsWith(prefix)) {
      errors.push(`${label}.url must start with the official pinned origin prefix ${prefix}`);
    }
  }
  if (!isPositiveInt(target.size)) errors.push(`${label}.size must be a positive integer`);
  if (!validSha256(target.sha256)) errors.push(`${label}.sha256 must be a non-zero lowercase 64-character hex digest`);
  if (!ARCHIVE_KINDS.includes(target.archive)) errors.push(`${label}.archive must be one of ${ARCHIVE_KINDS.join(', ')}`);
  if (target.archive === 'file') {
    if (!safeFileName(target.fileName)) errors.push(`${label}.fileName must be a safe plain file name for archive "file"`);
    if (target.root !== undefined) errors.push(`${label}.root is not valid for archive "file"`);
    if (target.executable !== undefined) errors.push(`${label}.executable is not valid for archive "file"`);
    if (target.files !== undefined) {
      if (!Array.isArray(target.files) || !target.files.length) errors.push(`${label}.files must be a non-empty array when present`);
      else {
        for (const file of target.files) {
          if (!safeRelative(file)) errors.push(`${label}.files contains an unsafe/invalid path: ${JSON.stringify(file)}`);
        }
        if (safeFileName(target.fileName) && !target.files.includes(target.fileName)) {
          errors.push(`${label}.files must include fileName ${target.fileName}`);
        }
      }
    }
    return;
  }
  if (target.fileName !== undefined) errors.push(`${label}.fileName is only valid for archive "file"`);
  if (target.root !== undefined && !safeRelative(target.root)) errors.push(`${label}.root must be a safe relative directory name`);
  if (target.executable !== undefined && !safeRelative(target.executable)) {
    errors.push(`${label}.executable must be a safe relative path`);
  }
  if (!Array.isArray(target.files) || target.files.length === 0) {
    errors.push(`${label}.files must list the required extracted files`);
  } else {
    for (const file of target.files) {
      if (!safeRelative(file)) errors.push(`${label}.files contains an unsafe/invalid path: ${JSON.stringify(file)}`);
    }
    if (typeof target.executable === 'string' && !target.files.includes(target.executable)) {
      errors.push(`${label}.files must include the executable ${target.executable}`);
    }
  }
}

function validateBundledTarget(target, label, errors) {
  if (!safeRelative(target.path)) errors.push(`${label}.path must be a safe relative path inside the app/resources`);
  if (target.url !== undefined) errors.push(`${label}.url is not valid for bundled entries`);
  if (target.size !== undefined && !isPositiveInt(target.size)) errors.push(`${label}.size must be a positive integer when present`);
  if (target.sha256 !== undefined && !validSha256(target.sha256)) {
    errors.push(`${label}.sha256 must be a non-zero lowercase 64-character hex digest when present`);
  }
}

function validateDependency(dep, ids, errors) {
  if (!isObject(dep)) {
    errors.push('dependency entry must be an object');
    return;
  }
  const label = typeof dep.id === 'string' && dep.id ? `dependencies.${dep.id}` : 'dependency';
  if (typeof dep.id !== 'string' || !ID_RE.test(dep.id)) errors.push(`${label}: id must match ${ID_RE}`);
  if (typeof dep.title !== 'string' || !dep.title.trim() || hasPlaceholder(dep.title)) {
    errors.push(`${label}.title must be a non-empty title`);
  }
  if (!KINDS.includes(dep.kind)) errors.push(`${label}.kind must be one of ${KINDS.join(', ')}`);
  if (!DELIVERIES.includes(dep.delivery)) errors.push(`${label}.delivery must be one of ${DELIVERIES.join(', ')}`);
  if (!EXECUTORS.includes(dep.executor)) errors.push(`${label}.executor must be one of ${EXECUTORS.join(', ')}`);
  if (dep.optional !== undefined && typeof dep.optional !== 'boolean') errors.push(`${label}.optional must be a boolean`);
  if (typeof dep.license !== 'string' || hasPlaceholder(dep.license)) errors.push(`${label}.license must be a non-empty license label`);
  if (dep.licenseFiles !== undefined) {
    if (!Array.isArray(dep.licenseFiles) || dep.licenseFiles.some(file => !safeRelative(file))) {
      errors.push(`${label}.licenseFiles must contain safe relative paths`);
    }
  }
  if (dep.featureGates !== undefined) {
    if (!Array.isArray(dep.featureGates) || dep.featureGates.some(g => typeof g !== 'string' || !g.trim())) {
      errors.push(`${label}.featureGates must be a list of non-empty strings`);
    }
  }
  if (dep.requires !== undefined) {
    if (!Array.isArray(dep.requires) || dep.requires.some(id => typeof id !== 'string' || !ID_RE.test(id))) {
      errors.push(`${label}.requires must be a list of dependency ids`);
    } else {
      for (const id of dep.requires) {
        if (id === dep.id) errors.push(`${label}.requires must not reference itself`);
        else if (!ids.has(id)) errors.push(`${label}.requires references unknown dependency ${id}`);
      }
    }
  }
  if (dep.managedDir !== undefined && !safeRelative(dep.managedDir)) {
    errors.push(`${label}.managedDir must be a safe relative directory under userData`);
  }
  if (dep.origin !== undefined && !Object.prototype.hasOwnProperty.call(ORIGINS, dep.origin)) {
    errors.push(`${label}.origin must be a known official origin allowlist key`);
  }
  if (!isObject(dep.pin) || typeof dep.pin.version !== 'string' || hasPlaceholder(dep.pin.version)) {
    errors.push(`${label}.pin.version must be a non-empty exact version/tag`);
  } else if (dep.pin.commit !== undefined && !COMMIT_RE.test(dep.pin.commit)) {
    errors.push(`${label}.pin.commit must be a full 40-character lowercase commit SHA`);
  }
  if (dep.source !== undefined && !isHttpsUrl(dep.source)) errors.push(`${label}.source must be an https URL`);
  if (dep.source !== undefined && typeof dep.source === 'string' && dep.source.includes('releases/latest')) {
    errors.push(`${label}.source must not use releases/latest`);
  }
  validateProbe(dep.probe, `${label}.probe`, errors);
  if (!isObject(dep.targets) || Object.keys(dep.targets).length === 0) {
    errors.push(`${label}.targets must be a non-empty object keyed by platform-arch`);
    return;
  }
  for (const [key, target] of Object.entries(dep.targets)) {
    const targetLabel = `${label}.targets.${key}`;
    if (!PLATFORM_RE.test(key)) {
      errors.push(`${targetLabel}: platform key must look like win32-x64 or linux-x64`);
      continue;
    }
    if (!isObject(target)) {
      errors.push(`${targetLabel} must be an object`);
      continue;
    }
    const delivery = target.delivery === undefined ? dep.delivery : target.delivery;
    const executor = target.executor === undefined ? dep.executor : target.executor;
    if (!DELIVERIES.includes(delivery)) {
      errors.push(`${targetLabel}.delivery must be one of ${DELIVERIES.join(', ')}`);
      continue;
    }
    if (!EXECUTORS.includes(executor)) {
      errors.push(`${targetLabel}.executor must be one of ${EXECUTORS.join(', ')}`);
      continue;
    }
    validateProbe(target.probe, `${targetLabel}.probe`, errors);
    if (delivery === 'download') {
      if (!DOWNLOAD_EXECUTORS.includes(executor)) {
        errors.push(`${targetLabel}: download entries must use a download executor (${DOWNLOAD_EXECUTORS.join(', ')})`);
      }
      validateDownloadTarget(target, { label: targetLabel, origin: dep.origin, pin: dep.pin }, errors);
      if (dep.managedDir === undefined && dep.delivery === 'download') {
        errors.push(`${label}.managedDir is required for downloaded dependencies`);
      }
    } else if (delivery === 'bundled') {
      if (executor !== 'bundled-verify' && executor !== 'app-updater') {
        errors.push(`${targetLabel}: bundled entries must use bundled-verify or app-updater`);
      }
      validateBundledTarget(target, targetLabel, errors);
    } else {
      if (executor !== 'external-probe') {
        errors.push(`${targetLabel}: ${delivery} entries must use external-probe`);
      }
      if (target.url !== undefined || target.size !== undefined || target.sha256 !== undefined) {
        errors.push(`${targetLabel}: ${delivery} entries must not declare download url/size/sha256`);
      }
    }
  }
  if (dep.delivery === 'download' && dep.executor !== 'fraglight-assets' && dep.executor !== 'builtin-download') {
    errors.push(`${label}: download entries must use a download executor`);
  }
  if (dep.delivery === 'bundled' && dep.executor !== 'bundled-verify' && dep.executor !== 'app-updater') {
    errors.push(`${label}: bundled entries must use bundled-verify or app-updater`);
  }
  if ((dep.delivery === 'external' || dep.delivery === 'prerequisite') && dep.executor !== 'external-probe') {
    errors.push(`${label}: ${dep.delivery} entries must use external-probe`);
  }
}

// Returns human-readable validation errors (empty when valid). Never mutates the input.
function validateManifest(manifest) {
  const errors = [];
  if (!isObject(manifest)) return ['manifest must be a JSON object'];
  if (manifest.schema !== SUPPORTED_SCHEMA) errors.push(`manifest.schema must be ${SUPPORTED_SCHEMA}`);
  if (!isObject(manifest.release)) {
    errors.push('manifest.release must be an object');
  } else {
    if (typeof manifest.release.name !== 'string' || !manifest.release.name.trim() || hasPlaceholder(manifest.release.name)) {
      errors.push('manifest.release.name must be a non-empty name');
    }
    if (typeof manifest.release.version !== 'string' || !VERSION_RE.test(manifest.release.version)) {
      errors.push('manifest.release.version must be an exact x.y.z version');
    }
  }
  if (!Array.isArray(manifest.dependencies) || manifest.dependencies.length === 0) {
    errors.push('manifest.dependencies must be a non-empty array');
    return [...new Set(errors)];
  }
  const ids = new Set();
  for (const dep of manifest.dependencies) {
    if (isObject(dep) && typeof dep.id === 'string') {
      if (ids.has(dep.id)) errors.push(`duplicate dependency id: ${dep.id}`);
      ids.add(dep.id);
    }
  }
  for (const dep of manifest.dependencies) validateDependency(dep, ids, errors);
  return [...new Set(errors)];
}

function assertManifest(manifest) {
  const errors = validateManifest(manifest);
  if (errors.length) throw new Error(`Invalid runtime dependency manifest: ${errors.join('; ')}`);
  return manifest;
}

function loadManifest(file) {
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`Cannot read runtime dependency manifest ${file}: ${error.message}`);
  }
  return assertManifest(parsed);
}

// Loads the vetted manifest embedded in the DemoLab app files (`vendor/runtime-dependencies/PIN.json`).
// Pure read/validation: no network and no filesystem mutation.
function loadEmbeddedManifest({ root = path.join(__dirname, '..', '..'), file = null } = {}) {
  return loadManifest(file || path.join(root, EMBEDDED_MANIFEST_REL));
}

function findDependency(manifest, id) {
  const dep = Array.isArray(manifest?.dependencies) ? manifest.dependencies.find(entry => entry?.id === id) : null;
  return dep || null;
}

// Resolves one dependency to its effective descriptor for a platform key (`win32-x64`, `linux-x64`).
// Returns `{ supported: false, ... }` when the dependency exists but has no target for that platform.
function resolvePlatform(manifest, id, key = platformKey(process.platform, process.arch)) {
  assertManifest(manifest);
  const dep = findDependency(manifest, id);
  if (!dep) throw new Error(`Unknown runtime dependency: ${id}`);
  if (!isObject(dep.targets) || !isObject(dep.targets[key])) {
    return {
      id,
      title: dep.title,
      kind: dep.kind,
      optional: !!dep.optional,
      delivery: dep.delivery,
      executor: dep.executor,
      origin: dep.origin || null,
      version: dep.pin.version,
      tag: dep.pin.tag || null,
      repository: dep.pin.repository || null,
      commit: dep.pin.commit || null,
      source: dep.source || '',
      license: dep.license,
      licenseFiles: [...(dep.licenseFiles || [])],
      featureGates: [...(dep.featureGates || [])],
      requires: [...(dep.requires || [])],
      managedDir: dep.managedDir || null,
      probe: isObject(dep.probe) ? { ...dep.probe } : {},
      supported: false,
      platformKey: key,
      target: {},
      download: null,
      bundled: null
    };
  }
  const target = dep.targets[key];
  const delivery = target.delivery === undefined ? dep.delivery : target.delivery;
  const executor = target.executor === undefined ? dep.executor : target.executor;
  const probe = { ...(isObject(dep.probe) ? dep.probe : {}), ...(isObject(target.probe) ? target.probe : {}) };
  const effective = {
    id: dep.id,
    title: dep.title,
    kind: dep.kind,
    optional: !!dep.optional,
    delivery,
    executor,
    origin: dep.origin || null,
    version: dep.pin.version,
    tag: dep.pin.tag || null,
    repository: dep.pin.repository || null,
    commit: dep.pin.commit || null,
    source: dep.source || '',
    license: dep.license,
    licenseFiles: [...(dep.licenseFiles || [])],
    featureGates: [...(dep.featureGates || [])],
    requires: [...(dep.requires || [])],
    managedDir: dep.managedDir || null,
    probe,
    platformKey: key,
    supported: true,
    target: {},
    download: null,
    bundled: null
  };
  if (delivery === 'download') {
    effective.target = {
      url: target.url,
      size: target.size,
      sha256: target.sha256,
      archive: target.archive,
      ...(target.fileName !== undefined ? { fileName: target.fileName } : {}),
      ...(target.root !== undefined ? { root: target.root } : {}),
      ...(target.executable !== undefined ? { executable: target.executable } : {}),
      ...(target.files !== undefined ? { files: [...target.files] } : {})
    };
    effective.download = effective.target;
  } else if (delivery === 'bundled') {
    effective.target = {
      path: target.path,
      ...(target.size !== undefined ? { size: target.size } : {}),
      ...(target.sha256 !== undefined ? { sha256: target.sha256 } : {})
    };
    effective.bundled = effective.target;
  }
  return effective;
}

// All effective descriptors for a platform (unsupported entries included with `supported: false`).
function resolveAll(manifest, key = platformKey(process.platform, process.arch)) {
  assertManifest(manifest);
  return manifest.dependencies.map(dep => resolvePlatform(manifest, dep.id, key));
}

function targetSignature(effective) {
  if (!effective || !effective.supported) return effective?.supported === false ? 'unsupported' : 'missing';
  return JSON.stringify({
    delivery: effective.delivery,
    executor: effective.executor,
    version: effective.version,
    origin: effective.origin,
    source: effective.source,
    target: effective.target
  });
}

// Compares two manifests (e.g. the manifest embedded in the previous DemoLab release vs the new
// one) for the update prompt. `platformKeyValue` compares one platform's effective targets; omit it
// to compare every platform target of each dependency.
function diffManifests(previous, next, platformKeyValue = null) {
  assertManifest(previous);
  assertManifest(next);
  const prevById = new Map(previous.dependencies.map(dep => [dep.id, dep]));
  const nextById = new Map(next.dependencies.map(dep => [dep.id, dep]));
  const added = [];
  const removed = [];
  const changed = [];
  const unchanged = [];
  const ids = [...new Set([...prevById.keys(), ...nextById.keys()])];
  const signatureFor = (dep, manifest) => {
    if (!dep) return null;
    if (platformKeyValue) {
      const effective = resolvePlatform(manifest, dep.id, platformKeyValue);
      return targetSignature(effective);
    }
    const targets = {};
    for (const key of Object.keys(dep.targets || {}).sort()) {
      targets[key] = targetSignature(resolvePlatform(manifest, dep.id, key));
    }
    return JSON.stringify({
      delivery: dep.delivery,
      executor: dep.executor,
      version: dep.pin?.version,
      origin: dep.origin || null,
      source: dep.source || '',
      targets
    });
  };
  for (const id of ids) {
    const prevDep = prevById.get(id) || null;
    const nextDep = nextById.get(id) || null;
    if (!prevDep) added.push({ id, version: nextDep.pin.version });
    else if (!nextDep) removed.push({ id, version: prevDep.pin.version });
    else {
      const a = signatureFor(prevDep, previous);
      const b = signatureFor(nextDep, next);
      if (a === b) unchanged.push(id);
      else {
        const fields = {};
        const compare = (name, from, to) => {
          if (JSON.stringify(from) !== JSON.stringify(to)) fields[name] = { from, to };
        };
        compare('version', prevDep.pin?.version, nextDep.pin?.version);
        compare('delivery', prevDep.delivery, nextDep.delivery);
        compare('executor', prevDep.executor, nextDep.executor);
        compare('source', prevDep.source || '', nextDep.source || '');
        if (platformKeyValue) {
          const pa = prevDep.targets?.[platformKeyValue] || null;
          const pb = nextDep.targets?.[platformKeyValue] || null;
          compare('target', pa, pb);
        } else {
          compare('targets', prevDep.targets || {}, nextDep.targets || {});
        }
        changed.push({ id, fromVersion: prevDep.pin.version, toVersion: nextDep.pin.version, fields });
      }
    }
  }
  return { added, removed, changed, unchanged, releaseChanged: previous.release.version !== next.release.version };
}

module.exports = {
  SUPPORTED_SCHEMA,
  ORIGINS,
  PLATFORM_RE,
  ARCHIVE_KINDS,
  KINDS,
  DELIVERIES,
  EXECUTORS,
  isObject,
  hasPlaceholder,
  validSha256,
  safeRelative,
  safeFileName,
  isHttpsUrl,
  platformKey,
  validateManifest,
  assertManifest,
  loadManifest,
  EMBEDDED_MANIFEST_REL,
  loadEmbeddedManifest,
  findDependency,
  resolvePlatform,
  resolveAll,
  diffManifests
};
