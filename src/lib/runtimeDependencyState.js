// Pure dependency state/action derivation for the proposed unified runtime-dependency manager
// (see `fork_docs/runtime-dependencies.md`). Not wired into the app yet: callers supply local probe
// output, install records, operation state and blocking conditions, and get a normalized state
// object with the next user action. No network or filesystem access happens here.
const { assertManifest, resolvePlatform, resolveAll, platformKey, isObject } = require('./runtimeDependencyManifest');

const PROGRESS_PHASES = ['checking', 'downloading', 'verifying', 'extracting', 'installing'];
const ATTENTION_STATES = ['missing', 'outdated', 'incompatible', 'blocked', 'error'];
const STATES = [
  'ready',
  'missing',
  'outdated',
  'incompatible',
  'unsupported',
  'declined',
  'blocked',
  'updating',
  'error',
  'unknown'
];

function normalizeVersion(value) {
  const text = typeof value === 'string' ? value.trim() : value === undefined || value === null ? '' : String(value).trim();
  if (!text) return '';
  return /^v\d/.test(text) ? text.slice(1) : text;
}

function normalizeForCompare(value) {
  return normalizeVersion(value).toLowerCase();
}

function numericVersionParts(value) {
  const text = normalizeVersion(value);
  if (!/^\d+(?:\.\d+)*$/.test(text)) return null;
  return text.split('.').map(part => Number(part));
}

function compareNumericVersions(a, b) {
  const pa = numericVersionParts(a);
  const pb = numericVersionParts(b);
  if (!pa || !pb) return null;
  const max = Math.max(pa.length, pb.length);
  for (let i = 0; i < max; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff) return diff < 0 ? -1 : 1;
  }
  return 0;
}

function normalizeProbe(probe) {
  if (!isObject(probe)) return null;
  const out = { ...probe };
  if (out.ok === undefined) {
    out.ok = !out.error && out.incompatible !== true && !(Array.isArray(out.missingFiles) && out.missingFiles.length);
  }
  if (Array.isArray(out.missingFiles)) out.missingFiles = [...out.missingFiles];
  if (Array.isArray(out.features)) out.features = [...out.features];
  if (typeof out.sha256 === 'string' && out.sha256) out.sha256 = out.sha256.toLowerCase();
  return out;
}

function normalizeInstalled(installed) {
  if (!isObject(installed) || installed.present === false) return null;
  const entry = {
    version: installed.version === undefined || installed.version === null ? '' : String(installed.version),
    sha256: typeof installed.sha256 === 'string' ? installed.sha256.toLowerCase() : '',
    path: installed.path ? String(installed.path) : '',
    source: installed.source ? String(installed.source) : 'managed'
  };
  if (Number.isSafeInteger(installed.size) && installed.size > 0) entry.size = installed.size;
  if (!entry.version && !entry.sha256 && !entry.path && !installed.source) return null;
  return entry;
}

function normalizeOperation(operation) {
  if (!isObject(operation)) return null;
  const phase = typeof operation.phase === 'string' ? operation.phase.trim().toLowerCase() : '';
  if (!phase) return null;
  const out = { phase };
  if (PROGRESS_PHASES.includes(phase)) {
    const raw = Number(operation.progress);
    out.progress = Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : null;
    if (typeof operation.step === 'string' && operation.step.trim()) out.step = operation.step.trim();
  }
  if (phase === 'error') {
    out.error = String(operation.error || operation.message || 'update failed');
  }
  return out;
}

function baseResult(effective) {
  return {
    id: effective.id,
    title: effective.title,
    kind: effective.kind,
    optional: !!effective.optional,
    delivery: effective.delivery,
    executor: effective.executor,
    origin: effective.origin || null,
    version: effective.version || '',
    tag: effective.tag || null,
    repository: effective.repository || null,
    commit: effective.commit || null,
    source: effective.source || '',
    license: effective.license || '',
    licenseFiles: [...(effective.licenseFiles || [])],
    featureGates: [...(effective.featureGates || [])],
    requires: [...(effective.requires || [])],
    managedDir: effective.managedDir || null,
    platformKey: effective.platformKey,
    supported: effective.supported !== false,
    pinned: {
      version: effective.version || '',
      sha256: effective.download?.sha256 || effective.bundled?.sha256 || '',
      size: effective.download?.size || effective.bundled?.size || 0,
      url: effective.download?.url || '',
      path: effective.bundled?.path || '',
      source: effective.source || '',
      license: effective.license || ''
    },
    download: effective.download ? { ...effective.download, files: [...(effective.download.files || [])] } : null,
    bundled: effective.bundled ? { ...effective.bundled } : null,
    installed: null,
    state: 'unknown',
    provenance: null,
    action: null,
    needsAction: false,
    blocked: false,
    blockedReason: '',
    reason: '',
    error: '',
    warnings: [],
    underlyingState: null,
    operation: null,
    probe: null
  };
}

function compatibilityProblems(effective, probe) {
  const problems = [];
  if (!probe) return problems;
  if (probe.incompatible === true) problems.push(probe.reason || probe.errorCode || 'incompatible');
  const expect = effective.probe || {};
  if (Array.isArray(probe.missingFiles) && probe.missingFiles.length) {
    // Missing files are handled by the caller (missing vs incomplete install); not a compatibility
    // mismatch on their own.
  }
  if (expect.expectProtocol !== undefined && probe.protocol !== undefined && probe.protocol !== expect.expectProtocol) {
    problems.push('protocol-mismatch');
  }
  if (Array.isArray(expect.expectFeatures) && Array.isArray(probe.features)) {
    const missing = expect.expectFeatures.filter(feature => !probe.features.includes(feature));
    if (missing.length) problems.push(`feature-missing:${missing.join(',')}`);
  }
  if (typeof expect.expectVersion === 'string' && expect.expectVersion.trim() && probe.version) {
    if (normalizeForCompare(probe.version) !== normalizeForCompare(expect.expectVersion)) problems.push('version-mismatch');
  }
  return [...new Set(problems)];
}

function missingFiles(probe) {
  return Array.isArray(probe?.missingFiles) ? probe.missingFiles : [];
}

function withInstalledAndProbe(result, installed, probe) {
  result.installed = installed ? { ...installed } : null;
  result.probe = probe ? { ...probe } : null;
  if (probe) {
    const list = Array.isArray(probe.warnings) ? probe.warnings : probe.warning ? [probe.warning] : [];
    result.warnings = [...new Set(list.filter(value => typeof value === 'string' && value.trim()).map(value => value.trim()))];
  }
  return result;
}

function applyDeclined(result, declined) {
  if (declined === true && result.state === 'missing') {
    result.state = 'declined';
    result.provenance = null;
    result.action = { type: 'enable', reason: 'user-declined' };
    result.needsAction = false;
    result.reason = 'user-declined';
  }
  return result;
}

function applyBlocked(result, blockedReason) {
  if (!blockedReason) return result;
  if (!['missing', 'outdated', 'incompatible'].includes(result.state)) return result;
  result.underlyingState = result.state;
  result.state = 'blocked';
  result.blocked = true;
  result.blockedReason = blockedReason;
  result.reason = blockedReason;
  if (result.action) result.action = { ...result.action, blocked: true, reason: blockedReason };
  return result;
}

function applyOperation(result, operation) {
  const op = normalizeOperation(operation);
  if (!op) return result;
  if (PROGRESS_PHASES.includes(op.phase)) {
    result.underlyingState = result.state;
    result.state = 'updating';
    result.operation = { phase: op.phase, progress: op.progress, step: op.step || '' };
    result.action = { type: 'wait', reason: op.phase };
    result.needsAction = false;
    result.error = '';
    result.reason = op.phase;
    return result;
  }
  if (op.phase === 'error') {
    result.underlyingState = result.state;
    const baseAction = result.action;
    result.state = 'error';
    result.error = op.error;
    result.operation = { phase: 'error', error: op.error };
    result.reason = 'operation-failed';
    if (baseAction && ['install', 'update', 'verify'].includes(baseAction.type)) {
      result.action = { ...baseAction, reason: 'retry' };
    } else {
      result.action = { type: result.underlyingState === 'missing' ? 'install' : 'update', reason: 'retry' };
    }
    result.needsAction = !result.optional || result.underlyingState !== 'missing';
    return result;
  }
  return result;
}

// Derives the normalized state for one dependency. Inputs:
//   manifest, id, platformKey (default current), installed, probe, operation, blockedReason,
//   declined, manifestRelease.
// `probe` is local-only output: { ok, version, sha256, missingFiles, features, protocol,
// incompatible, reason, error }. `installed` is an install record: { version, sha256, path,
// source }. `operation` is { phase, progress, step, error }. `blockedReason` may be a string or an
// object keyed by dependency id.
function deriveDependencyState({
  manifest,
  id,
  platformKey: key = platformKey(process.platform, process.arch),
  installed = null,
  probe = null,
  operation = null,
  blockedReason = '',
  declined = false
} = {}) {
  assertManifest(manifest);
  const effective = resolvePlatform(manifest, id, key);
  const result = baseResult(effective);
  if (!effective.supported) {
    result.supported = false;
    result.state = 'unsupported';
    result.reason = 'platform-unsupported';
    return result;
  }
  const inst = normalizeInstalled(installed);
  let probed = normalizeProbe(probe);
  if (!probed && inst) {
    probed = { ok: true, version: inst.version, sha256: inst.sha256, implied: true };
  }
  withInstalledAndProbe(result, inst, probed);
  const blocked = typeof blockedReason === 'string' ? blockedReason : isObject(blockedReason) ? String(blockedReason[id] || '') : '';
  const delivery = effective.delivery;

  if (delivery === 'external' || delivery === 'prerequisite') {
    if (!probed) {
      result.state = 'unknown';
      result.reason = 'not-probed';
      result.action = { type: 'check', reason: 'not-probed' };
      return applyOperation(applyBlocked(result, blocked), operation);
    }
    const configureType = delivery === 'external' ? 'configure-external' : 'resolve-prerequisite';
    if (probed.ok) {
      const problems = compatibilityProblems(effective, probed);
      if (problems.length) {
        result.state = 'incompatible';
        result.reason = problems[0];
        result.action = { type: configureType, reason: problems[0] };
        result.needsAction = true;
      } else {
        result.state = 'ready';
        result.provenance = delivery === 'external' ? 'external' : 'prerequisite';
        result.needsAction = false;
      }
      result.installed = inst || {
        version: probed.version ? String(probed.version) : '',
        sha256: probed.sha256 || '',
        path: probed.path ? String(probed.path) : '',
        source: delivery === 'external' ? 'external' : 'prerequisite'
      };
    } else {
      const reason = probed.incompatible ? probed.reason || 'incompatible' : 'not-found';
      result.state = probed.incompatible ? 'incompatible' : 'missing';
      result.reason = reason;
      result.error = probed.error ? String(probed.error) : '';
      result.action = { type: configureType, reason };
      result.needsAction = !effective.optional || probed.incompatible === true;
    }
    return applyOperation(applyBlocked(result, blocked), operation);
  }

  if (delivery === 'bundled') {
    if (!probed) {
      result.state = 'unknown';
      result.reason = 'not-probed';
      result.action = { type: 'check', reason: 'not-probed' };
      return applyOperation(applyBlocked(result, blocked), operation);
    }
    if (!probed.ok && !probed.implied) {
      result.state = 'missing';
      result.provenance = 'bundled';
      result.reason = probed.error ? 'probe-failed' : 'missing';
      result.error = probed.error ? String(probed.error) : '';
      result.action = { type: 'reinstall-app', reason: result.reason };
      result.needsAction = !effective.optional;
      return applyOperation(applyBlocked(result, blocked), operation);
    }
    // An installed record without a probe is treated as present; version/sha are still verified.
    const problems = compatibilityProblems(effective, probed);
    if (probed.version && effective.version && normalizeForCompare(probed.version) !== normalizeForCompare(effective.version)) {
      problems.push('version-mismatch');
    }
    if (probed.sha256 && effective.bundled?.sha256 && probed.sha256.toLowerCase() !== effective.bundled.sha256.toLowerCase()) {
      problems.push('sha256-mismatch');
    }
    if (problems.length) {
      result.state = 'incompatible';
      result.reason = problems[0];
      result.action = { type: 'reinstall-app', reason: problems[0] };
      result.needsAction = true;
      return applyOperation(applyBlocked(result, blocked), operation);
    }
    result.state = 'ready';
    result.provenance = 'bundled';
    result.action = null;
    result.needsAction = false;
    if (!result.installed && (probed.version || probed.sha256 || probed.path)) {
      result.installed = {
        version: probed.version ? String(probed.version) : '',
        sha256: probed.sha256 || '',
        path: probed.path ? String(probed.path) : '',
        source: 'bundled'
      };
    }
    return applyOperation(applyBlocked(result, blocked), operation);
  }

  // delivery === 'download'
  if (!probed && !inst) {
    result.state = 'unknown';
    result.reason = 'not-probed';
    result.action = { type: 'check', reason: 'not-probed' };
    return applyOperation(applyBlocked(result, blocked), operation);
  }
  const probeOk = probed ? probed.ok : true;
  if (probed && !probeOk) {
    if (inst) {
      result.state = 'incompatible';
      result.reason = probed.incompatible
        ? probed.reason || 'incompatible'
        : missingFiles(probed).length
          ? 'incomplete-install'
          : probed.error
            ? 'probe-failed'
            : 'unusable';
      result.error = probed.error ? String(probed.error) : '';
      result.action = { type: 'update', reason: result.reason };
      result.needsAction = true;
      result.provenance = 'managed';
    } else {
      result.state = 'missing';
      result.reason = 'not-installed';
      result.action = { type: 'install', reason: 'not-installed' };
      result.needsAction = !effective.optional;
    }
    return applyOperation(applyBlocked(applyDeclined(result, declined), blocked), operation);
  }

  const problems = compatibilityProblems(effective, probed || {});
  if (problems.length) {
    result.state = 'incompatible';
    result.reason = problems[0];
    result.action = { type: 'update', reason: problems[0] };
    result.needsAction = true;
    result.provenance = 'managed';
    return applyOperation(applyBlocked(result, blocked), operation);
  }

  const currentVersion = (probed?.version ? String(probed.version) : '') || inst?.version || '';
  const currentSha = (probed?.sha256 ? String(probed.sha256).toLowerCase() : '') || inst?.sha256 || '';
  const pinnedVersion = effective.version || '';
  const pinnedSha = String(effective.download.sha256 || '').toLowerCase();
  const versionMatches = currentVersion ? normalizeForCompare(currentVersion) === normalizeForCompare(pinnedVersion) : null;
  const shaMatches = currentSha ? currentSha.toLowerCase() === pinnedSha : null;

  if (shaMatches === false || versionMatches === false) {
    result.state = 'outdated';
    result.reason = shaMatches === false ? 'sha256-mismatch' : 'version-mismatch';
    const cmp = currentVersion && pinnedVersion ? compareNumericVersions(currentVersion, pinnedVersion) : null;
    if (cmp !== null && cmp > 0) result.downgrade = true;
    result.action = { type: 'update', reason: result.reason };
    result.needsAction = true;
    result.provenance = 'managed';
    if (!result.installed) {
      result.installed = { version: currentVersion, sha256: currentSha, path: '', source: 'managed' };
    }
    return applyOperation(applyBlocked(result, blocked), operation);
  }

  if (!currentVersion && !currentSha) {
    result.state = 'unknown';
    result.reason = 'version-unknown';
    result.action = { type: 'verify', reason: 'version-unknown' };
    result.needsAction = false;
    return applyOperation(applyBlocked(result, blocked), operation);
  }

  result.state = 'ready';
  result.provenance = inst?.source === 'external' ? 'external' : 'managed';
  result.action = null;
  result.needsAction = false;
  if (!result.installed) {
    result.installed = {
      version: currentVersion,
      sha256: currentSha,
      path: probed?.path ? String(probed.path) : '',
      source: result.provenance
    };
  }
  return applyOperation(applyBlocked(result, blocked), operation);
}

// Aggregates a list of derived states into counts and overall readiness for the top bar / panel.
function summarizeDependencyStates(states = []) {
  const list = Array.isArray(states) ? states.filter(isObject) : [];
  const counts = Object.fromEntries(STATES.map(state => [state, 0]));
  const byId = {};
  let required = 0;
  let optional = 0;
  let attentionRequired = 0;
  let attentionOptional = 0;
  let missingRequired = 0;
  let missingOptional = 0;
  let updatesAvailable = 0;
  let installable = 0;
  let errors = 0;
  let blocked = 0;
  let updating = 0;
  for (const item of list) {
    if (!item.id) continue;
    byId[item.id] = item;
    if (!Object.prototype.hasOwnProperty.call(counts, item.state)) counts[item.state] = 0;
    counts[item.state]++;
    if (item.optional) optional++;
    else required++;
    if (!item.optional && ATTENTION_STATES.includes(item.state)) attentionRequired++;
    if (item.optional && ['outdated', 'incompatible', 'blocked', 'error'].includes(item.state)) attentionOptional++;
    if (item.state === 'missing') {
      if (item.optional) missingOptional++;
      else missingRequired++;
    }
    if (item.action?.type === 'update') updatesAvailable++;
    if (item.action?.type === 'install') installable++;
    if (item.state === 'error') errors++;
    if (item.state === 'blocked') blocked++;
    if (item.state === 'updating') updating++;
  }
  const attentionCount = attentionRequired + attentionOptional;
  let overall = 'ready';
  if (updating > 0) overall = 'updating';
  else if (attentionCount > 0 || errors > 0) overall = 'attention';
  return {
    counts,
    byId,
    required,
    optional,
    attentionRequired,
    attentionOptional,
    attentionCount,
    missingRequired,
    missingOptional,
    updatesAvailable,
    installable,
    errors,
    blocked,
    updating,
    declined: counts.declined || 0,
    unknown: counts.unknown || 0,
    unsupported: counts.unsupported || 0,
    overall
  };
}

// Derives states for every dependency in a manifest for one platform.
function deriveAllStates({
  manifest,
  platformKey: key = platformKey(process.platform, process.arch),
  records = {},
  probes = {},
  operations = {},
  blockedReason = '',
  declined = []
} = {}) {
  assertManifest(manifest);
  const declinedSet = new Set(Array.isArray(declined) ? declined : []);
  const effectives = resolveAll(manifest, key);
  const states = effectives.map(effective =>
    deriveDependencyState({
      manifest,
      id: effective.id,
      platformKey: key,
      installed: records?.[effective.id] ?? null,
      probe: probes?.[effective.id] ?? null,
      operation: operations?.[effective.id] ?? null,
      blockedReason,
      declined: declinedSet.has(effective.id)
    })
  );
  return { platformKey: key, release: { ...manifest.release }, states, summary: summarizeDependencyStates(states) };
}

module.exports = {
  PROGRESS_PHASES,
  ATTENTION_STATES,
  STATES,
  normalizeVersion,
  compareNumericVersions,
  normalizeProbe,
  normalizeInstalled,
  normalizeOperation,
  compatibilityProblems,
  deriveDependencyState,
  summarizeDependencyStates,
  deriveAllStates
};
