// Centralized effective runtime path resolution for DemoLab's runtime binaries/assets.
//
// Every consumer (main services, recording/session/economy services, dependency probes) should go
// through this module instead of maintaining its own fallback chain. Resolution is purely local
// (filesystem checks only, never network) and injectable so tests can characterize precedence.
//
// Precedence (per component, first existing candidate wins unless noted):
//   1. Explicit developer environment override (e.g. DEMOLAB_HLAE_DIR, DEMOLAB_FFMPEG_PATH,
//      DEMOLAB_RECORDING_ENGINE, DEMOLAB_RECORDING_HELPER_DIR, DEMOLAB_GEGENSCHLAG_ENGINE,
//      GEGENSCHLAG_OBS_EXE, DEMOLAB_PARSER=npm). Always accompanied by a visible warning so a
//      developer override never silently shadows a managed/bundled install.
//   2. Managed app-data install (<userData>/hlae, <userData>/ffmpeg, <userData>/dependencies/<id>,
//      <userData>/geometry).
//   3. Legacy developer setting override for dev-only paths (settings.recordingEnginePath /
//      settings.recordingHelperPath / settings.gegenschlagEnginePath). Warned; kept below managed
//      installs so it never silently shadows a managed update. Ignored for managed download
//      components (settings.hlae.path / settings.ffmpegPath) which are reported as ignored warnings.
//   4. Bundled/packaged app resource (<resources>/..., vendor/... in the app folder).
//   5. Dev-only repository fallbacks (build/, tools/, sibling repo, replay/target/release).
//   6. System/external fallback (PATH/known locations for FFmpeg/OBS; never for managed components).
//
// HLAE is special: the managed folder is also the installation target, so when nothing exists the
// managed folder path is returned (for install/preflight messaging) instead of an empty path.
const fs = require('fs');
const path = require('path');

const ENV_OVERRIDES = Object.freeze({
  hlae: 'DEMOLAB_HLAE_DIR',
  ffmpeg: 'DEMOLAB_FFMPEG_PATH',
  fraglight: 'DEMOLAB_RECORDING_ENGINE',
  'recording-helper': 'DEMOLAB_RECORDING_HELPER_DIR',
  gegenschlag: 'DEMOLAB_GEGENSCHLAG_ENGINE',
  obs: 'GEGENSCHLAG_OBS_EXE',
  parser: 'DEMOLAB_PARSER'
});

const LEGACY_SETTINGS = Object.freeze({
  hlae: 'hlae.path',
  ffmpeg: 'ffmpegPath',
  fraglight: 'recordingEnginePath',
  'recording-helper': 'recordingHelperPath',
  gegenschlag: 'gegenschlagEnginePath'
});

function isObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function exeName(base, platform) {
  return platform === 'win32' ? `${base}.exe` : base;
}

function normalizeOptions(options = {}) {
  const env = isObject(options.env) ? options.env : process.env;
  const platform = options.platform || process.platform;
  const root = path.resolve(options.repoRoot || options.root || path.join(__dirname, '..', '..'));
  const exists =
    typeof options.exists === 'function'
      ? options.exists
      : file => {
          try {
            return !!fs.statSync(file);
          } catch {
            return false;
          }
        };
  const statOf = file => {
    try {
      return fs.statSync(file);
    } catch {
      return null;
    }
  };
  const isFile =
    typeof options.isFile === 'function'
      ? options.isFile
      : file => {
          const st = statOf(file);
          return !!st && st.isFile();
        };
  const isDir =
    typeof options.isDir === 'function'
      ? options.isDir
      : file => {
          const st = statOf(file);
          return !!st && st.isDirectory();
        };
  const isExecutable =
    typeof options.isExecutable === 'function'
      ? options.isExecutable
      : file => {
          try {
            const st = statOf(file);
            if (!st || !st.isFile()) return false;
            const windowsSemantics = process.platform === 'win32' || platform === 'win32';
            fs.accessSync(file, windowsSemantics ? fs.constants.F_OK : fs.constants.X_OK);
            return true;
          } catch {
            return false;
          }
        };
  const readEnv = name => {
    let value = env && Object.prototype.hasOwnProperty.call(env, name) ? env[name] : undefined;
    if ((value === undefined || value === null || value === '') && env !== process.env && process.env && process.env[name]) {
      value = process.env[name];
    }
    return typeof value === 'string' ? value.trim() : '';
  };
  return {
    root,
    repoRoot: root,
    resourcesPath: options.resourcesPath || '',
    userData: options.userData || '',
    platform,
    arch: options.arch || process.arch,
    env,
    settings: isObject(options.settings) ? options.settings : {},
    exists,
    isFile,
    isDir,
    isExecutable,
    readEnv,
    pathEnv: options.pathEnv !== undefined ? String(options.pathEnv || '') : String((env && env.PATH) || process.env.PATH || ''),
    skipPath: !!options.skipPath,
    isValid: typeof options.isValid === 'function' ? options.isValid : null,
    envOverride: typeof options.envOverride === 'string' ? options.envOverride : undefined,
    extraSystemCandidates: Array.isArray(options.extraSystemCandidates) ? options.extraSystemCandidates : []
  };
}

function settingValue(settings, dotted) {
  const parts = String(dotted).split('.');
  let cur = settings;
  for (const part of parts) {
    if (!isObject(cur)) return '';
    cur = cur[part];
  }
  return typeof cur === 'string' ? cur.trim() : '';
}

function uniqueCandidates(list) {
  const out = [];
  const seen = new Set();
  for (const item of list) {
    if (!item || !item.path) continue;
    const resolved = path.resolve(String(item.path));
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    out.push({ ...item, path: resolved });
  }
  return out;
}

function candidate(rawPath, tier, source, label) {
  if (!rawPath) return null;
  return { path: path.resolve(String(rawPath)), tier, source, label: label || source };
}

function result(kind, chosen, candidates, warnings, extra = {}) {
  const list = uniqueCandidates(candidates);
  const cleanWarnings = [...new Set((warnings || []).filter(Boolean))];
  return {
    kind,
    path: chosen?.path || '',
    exists: !!chosen?.exists,
    tier: chosen?.tier || 'missing',
    source: chosen?.source || '',
    label: chosen?.label || chosen?.source || '',
    warning: cleanWarnings[0] || '',
    warnings: cleanWarnings,
    candidates: list.map(item => ({
      path: item.path,
      tier: item.tier,
      source: item.source,
      label: item.label,
      exists: !!item.exists
    })),
    checked: list,
    ...extra
  };
}

function withExists(item, opts, validate = null) {
  if (!item) return null;
  const check = validate || opts.exists;
  return { ...item, exists: !!check(item.path) };
}

function chooseFirstValid(list, opts, validate) {
  for (const item of list) {
    const checked = withExists(item, opts, validate);
    if (checked && checked.exists) return checked;
  }
  return null;
}

function overrideLabel(kind) {
  return kind === 'ffmpeg'
    ? 'FFmpeg'
    : kind === 'fraglight'
      ? 'FragLight engine'
      : kind === 'recording-helper'
        ? 'recording helper'
        : kind === 'gegenschlag'
          ? 'Gegenschlag engine'
          : kind === 'obs'
            ? 'OBS'
            : kind;
}

function envOverrideCandidate(opts, kind, { existsCheck = true, validate = null } = {}) {
  const name = ENV_OVERRIDES[kind];
  const raw = opts.envOverride !== undefined && opts.envOverride !== '' ? opts.envOverride : opts.readEnv(name);
  if (!raw) return { raw: '', candidate: null, warning: '' };
  const item = candidate(raw, 'env', name, `developer override (${name})`);
  const check = kind === 'hlae' ? null : validate || (existsCheck ? opts.isFile || opts.exists : opts.exists);
  if (kind === 'hlae') {
    return {
      raw,
      candidate: { ...item, exists: !!opts.isValid?.(item.path) || !!opts.exists(item.path) },
      warning: `Developer HLAE override in use: ${item.path}`
    };
  }
  const checked = withExists(item, opts, check);
  const label = overrideLabel(kind);
  if (checked.exists) {
    return { raw, candidate: checked, warning: `Developer ${label} override in use: ${item.path}` };
  }
  return { raw, candidate: null, warning: `Developer ${label} override in use: ${item.path} (not found; falling back)` };
}

function legacyIgnoredWarning(kind, opts, managedLabel) {
  if (kind !== 'hlae' && kind !== 'ffmpeg') return '';
  const field = LEGACY_SETTINGS[kind];
  const legacy = settingValue(opts.settings, field);
  if (!legacy) return '';
  const name = kind === 'hlae' ? 'HLAE folder' : 'FFmpeg path';
  return `Saved ${name} setting is ignored; using ${managedLabel || 'the managed app-data folder'}.`;
}

function resolveHlae(opts) {
  const env = envOverrideCandidate(opts, 'hlae');
  const managedPath = opts.userData ? path.join(opts.userData, 'hlae') : '';
  const warnings = [];
  const list = [];
  if (env.candidate) {
    if (env.warning) warnings.push(env.warning);
    list.push(env.candidate);
  }
  const validHlaeDir =
    opts.isValid ||
    (dir => opts.isFile(path.join(dir, 'HLAE.exe')) && opts.isFile(path.join(dir, 'x64', 'AfxHookSource2.dll')));
  const managed = withExists(
    candidate(managedPath, 'managed', 'managed', 'managed app-data'),
    opts,
    validHlaeDir
  );
  list.push(managed);
  const ignored = legacyIgnoredWarning('hlae', opts, managedPath ? path.resolve(managedPath) : '');
  if (ignored) warnings.push(ignored);
  const devCandidates = [
    candidate(path.join(opts.repoRoot, 'tools', 'hlae'), 'dev', 'dev tools', 'dev tools'),
    candidate(path.join(opts.repoRoot, 'build', 'hlae'), 'dev', 'dev build', 'dev build')
  ].map(item => withExists(item, opts, validHlaeDir));
  list.push(...devCandidates);
  if (env.candidate) return result('hlae', env.candidate, list, warnings);
  const existingManaged = list.find(item => item && item.tier === 'managed' && item.exists);
  if (existingManaged) return result('hlae', existingManaged, list, warnings);
  const dev = list.find(item => item && item.tier === 'dev' && item.exists);
  if (dev) return result('hlae', dev, list, warnings);
  // The managed folder is also the install target; return it even when missing.
  const fallback = managed || null;
  return result('hlae', fallback, list, warnings, { managedPath: managedPath ? path.resolve(managedPath) : '' });
}

function systemFfmpegCandidates(opts) {
  const out = [];
  const name = opts.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const add = raw => {
    if (raw) out.push({ path: raw, tier: 'system', source: 'system', label: 'system/PATH' });
  };
  if (!opts.skipPath) {
    const delimiter = path.delimiter;
    for (const dir of String(opts.pathEnv || '').split(delimiter)) {
      if (dir) add(path.join(dir, name));
    }
  }
  if (opts.platform === 'win32') {
    add('C:\\ffmpeg\\ffmpeg.exe');
    add('C:\\ffmpeg\\bin\\ffmpeg.exe');
  } else {
    add('/usr/bin/ffmpeg');
    add('/usr/local/bin/ffmpeg');
  }
  for (const extra of opts.extraSystemCandidates) add(extra);
  return out;
}

function resolveFfmpeg(opts) {
  const warnings = [];
  const list = [];
  const env = envOverrideCandidate(opts, 'ffmpeg', { validate: opts.isExecutable });
  if (env.candidate) {
    warnings.push(env.warning);
    list.push(env.candidate);
  } else if (env.raw) {
    warnings.push(env.warning);
  }
  const name = exeName('ffmpeg', opts.platform);
  const managedPrimary = opts.userData ? path.join(opts.userData, 'ffmpeg', 'bin', name) : '';
  const managedLegacy = opts.userData ? path.join(opts.userData, 'ffmpeg', name) : '';
  const managed = [
    candidate(managedPrimary, 'managed', 'managed', 'managed app-data'),
    candidate(managedLegacy, 'managed', 'managed', 'managed app-data (legacy layout)')
  ].map(item => withExists(item, opts, opts.isExecutable));
  list.push(...managed);
  const ignored = legacyIgnoredWarning('ffmpeg', opts, managedPrimary ? path.resolve(managedPrimary) : '');
  if (ignored) warnings.push(ignored);
  const dev = withExists(
    candidate(path.join(opts.repoRoot, 'build', 'ffmpeg', name), 'dev', 'dev build', 'dev build'),
    opts,
    opts.isExecutable
  );
  list.push(dev);
  const system = systemFfmpegCandidates(opts).map(item => withExists(item, opts, opts.isExecutable));
  list.push(...system);
  if (env.candidate) return result('ffmpeg', env.candidate, list, warnings, { managedPath: managedPrimary ? path.resolve(managedPrimary) : '' });
  const chosen = list.find(item => item && item.exists);
  if (chosen) {
    return result('ffmpeg', chosen, list, warnings, { managedPath: managedPrimary ? path.resolve(managedPrimary) : '' });
  }
  return result('ffmpeg', null, list, warnings, { managedPath: managedPrimary ? path.resolve(managedPrimary) : '' });
}

function managedDependencyCandidates(opts, id, relativePaths) {
  const base = opts.userData ? path.join(opts.userData, 'dependencies', id) : '';
  if (!base) return [];
  return relativePaths.map(rel => candidate(path.join(base, ...String(rel).split('/')), 'managed', 'managed', `managed app-data (${id})`));
}

function resolveFraglight(opts) {
  const warnings = [];
  const list = [];
  const env = envOverrideCandidate(opts, 'fraglight', { validate: opts.isFile });
  if (env.candidate) {
    warnings.push(env.warning);
    list.push(env.candidate);
  } else if (env.raw) warnings.push(env.warning);
  const name = exeName('fraglight-engine', opts.platform);
  const managed = managedDependencyCandidates(opts, 'fraglight-engine', [name, `recording-engine/${name}`]).map(item =>
    withExists(item, opts, opts.exists)
  );
  list.push(...managed);
  const settingsRaw = settingValue(opts.settings, 'recordingEnginePath');
  if (settingsRaw) {
    const item = withExists(candidate(settingsRaw, 'dev-settings', 'settings.recordingEnginePath', 'settings override'), opts, opts.exists);
    if (item.exists) warnings.push(`Developer FragLight engine setting override in use: ${item.path}`);
    else warnings.push(`Developer FragLight engine setting override not found: ${item.path}`);
    list.push(item);
  }
  const bundled = opts.resourcesPath
    ? withExists(candidate(path.join(opts.resourcesPath, 'recording-engine', name), 'bundled', 'packaged resources', 'packaged resources'), opts, opts.exists)
    : null;
  list.push(bundled);
  list.push(
    withExists(candidate(path.join(opts.repoRoot, 'build', 'recording-engine', name), 'dev', 'dev build', 'dev build'), opts, opts.exists),
    withExists(candidate(path.join(opts.repoRoot, 'tools', 'recording-engine', name), 'dev', 'dev tools', 'dev tools'), opts, opts.exists)
  );
  const chosen = env.candidate || list.find(item => item && item.exists) || null;
  if (chosen) return result('fraglight', chosen, list, warnings);
  const checkedText = uniqueCandidates(list.map(item => ({ ...item, exists: opts.exists(item.path) })))
    .map(item => item.path)
    .join(', ');
  return result('fraglight', null, list, warnings, {
    error: `Recording engine (${name}) was not found. Checked: ${checkedText || '(no candidates)'}. Build/stage the FragLight sidecar or set settings.recordingEnginePath / DEMOLAB_RECORDING_ENGINE.`
  });
}

// Ordered directory candidates for the optional recording helper. The helper wrapper validates the
// complete layout (Node + hud.cjs + parser shim + parser binary) for each candidate directory.
function helperCandidates(options = {}) {
  const opts = normalizeOptions(options);
  const warnings = [];
  const list = [];
  const envName = ENV_OVERRIDES['recording-helper'];
  const envRaw = opts.readEnv(envName);
  if (envRaw) {
    list.push(candidate(envRaw, 'env', envName, `developer override (${envName})`));
    warnings.push(`Developer recording helper override in use: ${path.resolve(envRaw)}`);
  }
  const managed = candidate(
    opts.userData ? path.join(opts.userData, 'dependencies', 'recording-helper') : '',
    'managed',
    'managed',
    'managed app-data (recording-helper)'
  );
  if (managed) list.push(managed);
  const settingsRaw = settingValue(opts.settings, 'recordingHelperPath');
  if (settingsRaw) {
    list.push(candidate(settingsRaw, 'dev-settings', 'settings.recordingHelperPath', 'settings override'));
    warnings.push(`Developer recording helper setting override in use: ${path.resolve(settingsRaw)}`);
  }
  if (opts.resourcesPath) {
    list.push(candidate(path.join(opts.resourcesPath, 'recording-helper'), 'bundled', 'packaged resources', 'packaged resources'));
  }
  list.push(candidate(path.join(opts.repoRoot, 'build', 'recording-helper'), 'dev', 'dev build', 'dev build'));
  return { candidates: uniqueCandidates(list), warnings, options: opts };
}

function resolveHelper(options = {}) {
  const { candidates, warnings, options: opts } = helperCandidates(options);
  const chosen = candidates.find(item => opts.exists(item.path)) || candidates[0] || null;
  return result('recording-helper', chosen ? { ...chosen, exists: opts.exists(chosen.path) } : null, candidates, warnings);
}

function resolveGegenschlag(opts) {
  const warnings = [];
  const list = [];
  const env = envOverrideCandidate(opts, 'gegenschlag', { validate: opts.isFile });
  if (env.candidate) {
    warnings.push(env.warning);
    list.push(env.candidate);
  } else if (env.raw) warnings.push(env.warning);
  const name = exeName('gegenschlag-engine', opts.platform);
  list.push(...managedDependencyCandidates(opts, 'gegenschlag-engine', [name]).map(item => withExists(item, opts, opts.exists)));
  const settingsRaw = settingValue(opts.settings, 'gegenschlagEnginePath');
  if (settingsRaw) {
    const item = withExists(candidate(settingsRaw, 'dev-settings', 'settings.gegenschlagEnginePath', 'settings override'), opts, opts.exists);
    if (item.exists) warnings.push(`Developer Gegenschlag engine setting override in use: ${item.path}`);
    else warnings.push(`Developer Gegenschlag engine setting override not found: ${item.path}`);
    list.push(item);
  }
  if (opts.resourcesPath) {
    list.push(
      withExists(candidate(path.join(opts.resourcesPath, 'gegenschlag-engine', name), 'bundled', 'packaged resources', 'packaged resources'), opts, opts.exists)
    );
  }
  list.push(
    withExists(candidate(path.join(opts.repoRoot, 'build', 'gegenschlag-engine', name), 'dev', 'dev build', 'dev build'), opts, opts.exists),
    withExists(candidate(path.join(opts.repoRoot, 'tools', 'gegenschlag-engine', name), 'dev', 'dev tools', 'dev tools'), opts, opts.exists),
    withExists(
      candidate(path.join(opts.repoRoot, '..', 'Gegenschlag', 'target', 'release', name), 'dev', 'sibling repo release', 'sibling repo release'),
      opts,
      opts.exists
    ),
    withExists(
      candidate(path.join(opts.repoRoot, '..', 'Gegenschlag', 'target', 'debug', name), 'dev', 'sibling repo debug', 'sibling repo debug'),
      opts,
      opts.exists
    )
  );
  const chosen = env.candidate || list.find(item => item && item.exists) || null;
  if (chosen) return result('gegenschlag', chosen, list, warnings);
  const checkedText = uniqueCandidates(list).map(item => item.path).join(', ');
  return result('gegenschlag', null, list, warnings, {
    error: `Gegenschlag engine (${name}) was not found. Checked: ${checkedText || '(no candidates)'}. Build/stage the sidecar or set DEMOLAB_GEGENSCHLAG_ENGINE / settings.gegenschlagEnginePath.`
  });
}

function resolveReplay3d(opts) {
  const warnings = [];
  const list = [];
  const name = exeName('dust-replay', opts.platform);
  list.push(
    ...managedDependencyCandidates(opts, 'replay3d', [name, `replay/${name}`]).map(item => withExists(item, opts, opts.exists))
  );
  if (opts.resourcesPath) {
    list.push(withExists(candidate(path.join(opts.resourcesPath, 'replay', name), 'bundled', 'packaged resources', 'packaged resources'), opts, opts.exists));
  }
  list.push(
    withExists(candidate(path.join(opts.repoRoot, 'replay', 'target', 'release', name), 'dev', 'dev build', 'dev build'), opts, opts.exists)
  );
  const chosen = list.find(item => item && item.exists) || null;
  if (chosen && chosen.tier === 'dev' && opts.resourcesPath) warnings.push(`Using dev 3D replay build: ${chosen.path}`);
  return result('replay3d', chosen, list, warnings);
}

function parserCandidates(opts) {
  const warnings = [];
  const list = [];
  const override = opts.readEnv('DEMOLAB_PARSER');
  const vendoredName =
    opts.platform === 'win32' && opts.arch === 'x64'
      ? 'demoparser2.win32-x64-msvc.node'
      : opts.platform === 'linux' && opts.arch === 'x64'
        ? 'demoparser2.linux-x64-gnu.node'
        : null;
  const vendoredPath = vendoredName ? path.join(opts.repoRoot, 'vendor', 'demoparser2', vendoredName) : '';
  if (override === 'npm') {
    warnings.push('Developer parser override in use: npm package');
    const item = candidate(vendoredPath, 'bundled', 'npm override', 'npm package (override)');
    list.push(item);
    return { candidates: list, warnings, options: opts, override };
  }
  if (override) warnings.push(`Developer parser override ignored (unsupported value "${override}"); using the bundled parser.`);
  if (vendoredPath) {
    list.push(withExists(candidate(vendoredPath, 'bundled', 'vendored', 'bundled vendored parser'), opts, opts.exists));
  }
  const npmPackage =
    opts.repoRoot ? path.join(opts.repoRoot, 'node_modules', '@laihoe', 'demoparser2', 'package.json') : '';
  list.push(withExists(candidate(npmPackage, 'dev', 'npm fallback', 'npm package fallback'), opts, opts.exists));
  return { candidates: list, warnings, options: opts, override };
}

function resolveParser(options = {}) {
  const opts = normalizeOptions(options);
  const { warnings, override } = parserCandidates(opts);
  if (override === 'npm') {
    return {
      kind: 'parser',
      source: 'npm',
      tier: 'env',
      parserSource: 'npm',
      path: opts.repoRoot ? path.resolve(opts.repoRoot, 'node_modules', '@laihoe', 'demoparser2') : '',
      exists: true,
      warning: warnings[0] || '',
      warnings,
      candidates: [],
      checked: []
    };
  }
  const vendoredName =
    opts.platform === 'win32' && opts.arch === 'x64'
      ? 'demoparser2.win32-x64-msvc.node'
      : opts.platform === 'linux' && opts.arch === 'x64'
        ? 'demoparser2.linux-x64-gnu.node'
        : null;
  const vendoredPath = vendoredName ? path.resolve(opts.repoRoot, 'vendor', 'demoparser2', vendoredName) : '';
  if (vendoredPath && opts.exists(vendoredPath)) {
    return {
      kind: 'parser',
      source: 'vendored',
      tier: 'bundled',
      parserSource: 'vendored',
      path: vendoredPath,
      exists: true,
      warning: warnings[0] || '',
      warnings,
      candidates: [{ path: vendoredPath, tier: 'bundled', source: 'vendored', label: 'bundled vendored parser', exists: true }],
      checked: []
    };
  }
  return {
    kind: 'parser',
    source: 'npm',
    tier: 'fallback',
    parserSource: 'npm',
    path: opts.repoRoot ? path.resolve(opts.repoRoot, 'node_modules', '@laihoe', 'demoparser2') : '',
    exists: true,
    warning: warnings[0] || '',
    warnings,
    candidates: [],
    checked: []
  };
}

function geometryDirFor(options = {}) {
  const opts = normalizeOptions(options);
  return opts.userData ? path.resolve(path.join(opts.userData, 'geometry')) : '';
}

function resolveGeometry(options = {}) {
  const opts = normalizeOptions(options);
  const dir = geometryDirFor(options);
  const item = dir ? candidate(dir, 'managed', 'managed', 'app-data geometry cache') : null;
  return result('geometry', item ? { ...item, exists: opts.exists(dir) } : null, item ? [item] : [], []);
}

function obsSystemCandidates(opts) {
  const out = [];
  const name = opts.platform === 'win32' ? 'obs64.exe' : 'obs';
  const add = raw => {
    if (raw) out.push({ path: raw, tier: 'external', source: 'external', label: 'system/external' });
  };
  if (opts.platform === 'win32') {
    const programFiles = opts.env?.ProgramFiles || 'C:\\Program Files';
    const programFilesX86 = opts.env?.['ProgramFiles(x86)'] || opts.env?.ProgramFilesX86 || 'C:\\Program Files (x86)';
    add(path.join(programFiles, 'obs-studio', 'bin', '64bit', name));
    add(path.join(programFilesX86, 'obs-studio', 'bin', '64bit', name));
  } else {
    add('/usr/bin/obs');
    add('/usr/local/bin/obs');
    add('/snap/bin/obs');
    const delimiter = path.delimiter;
    for (const dir of String(opts.pathEnv || '').split(delimiter)) {
      if (dir) add(path.join(dir, name));
    }
  }
  for (const extra of opts.extraSystemCandidates) add(extra);
  return out;
}

function resolveObs(options = {}) {
  const opts = normalizeOptions(options);
  const warnings = [];
  const list = [];
  const env = envOverrideCandidate(opts, 'obs', { validate: opts.exists });
  if (env.candidate) {
    warnings.push(env.warning);
    list.push(env.candidate);
  } else if (env.raw) warnings.push(env.warning);
  const name = opts.platform === 'win32' ? 'obs64.exe' : 'obs';
  const obsManaged = [];
  if (opts.userData) {
    const base = path.join(opts.userData, 'dependencies', 'obs');
    obsManaged.push(
      candidate(path.join(base, 'obs-studio', 'bin', ...(opts.platform === 'win32' ? ['64bit'] : []), name), 'managed', 'managed', 'managed app-data (obs)'),
      candidate(path.join(base, 'bin', ...(opts.platform === 'win32' ? ['64bit'] : []), name), 'managed', 'managed', 'managed app-data (obs)'),
      candidate(path.join(base, name), 'managed', 'managed', 'managed app-data (obs)')
    );
  }
  list.push(...obsManaged.map(item => withExists(item, opts, opts.exists)));
  list.push(...obsSystemCandidates(opts).map(item => withExists(item, opts, opts.exists)));
  const chosen = env.candidate || list.find(item => item && item.exists) || null;
  return result('obs', chosen, list, warnings, {
    managedPath: opts.userData ? path.resolve(path.join(opts.userData, 'dependencies', 'obs')) : '',
    missingFiles: chosen ? [] : [name]
  });
}

function resolveRuntimePath(kind, options = {}) {
  const opts = normalizeOptions(options);
  switch (kind) {
    case 'hlae':
      return resolveHlae(opts);
    case 'ffmpeg':
      return resolveFfmpeg(opts);
    case 'fraglight':
      return resolveFraglight(opts);
    case 'recording-helper':
      return resolveHelper(options);
    case 'gegenschlag':
      return resolveGegenschlag(opts);
    case 'replay3d':
      return resolveReplay3d(opts);
    case 'parser':
      return resolveParser(options);
    case 'geometry':
      return resolveGeometry(options);
    case 'obs':
      return resolveObs(options);
    default:
      throw new Error(`Unknown runtime path kind: ${kind}`);
  }
}

function resolveAllRuntimePaths(options = {}) {
  const kinds = ['hlae', 'ffmpeg', 'fraglight', 'recording-helper', 'gegenschlag', 'replay3d', 'parser', 'geometry', 'obs'];
  const out = {};
  for (const kind of kinds) out[kind] = resolveRuntimePath(kind, options);
  return out;
}

function overrideWarnings(options = {}) {
  const out = [];
  for (const kind of ['hlae', 'ffmpeg', 'fraglight', 'recording-helper', 'gegenschlag', 'obs', 'parser']) {
    try {
      const info = resolveRuntimePath(kind, options);
      for (const warning of info.warnings || []) if (warning && !out.includes(warning)) out.push(warning);
    } catch {}
  }
  return out;
}

module.exports = {
  ENV_OVERRIDES,
  LEGACY_SETTINGS,
  resolveRuntimePath,
  resolveAllRuntimePaths,
  resolveHlae,
  resolveFfmpeg,
  resolveFraglight,
  resolveRecordingHelperCandidates: helperCandidates,
  resolveGegenschlag,
  resolveReplay3d,
  resolveParser,
  resolveGeometry,
  geometryDirFor,
  resolveObs,
  overrideWarnings,
  helperCandidates,
  candidate
};
