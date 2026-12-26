// Local-only probes for the unified runtime-dependency manifest. Every probe reads local files,
// cached sidecar status or a bounded local hello/version check through injectable hooks. This module
// never imports network APIs, never downloads and never installs anything; callers may override the
// filesystem/process edges for deterministic tests.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { resolveAll, safeRelative, isObject } = require('./runtimeDependencyManifest');
const hlae = require('./hlae');
const ffmpeg = require('./ffmpeg');
const { resolveHlaeDir } = require('./recordingAssets');
const { resolveEnginePathInfo: resolveFraglightPath } = require('./recordingEngine');
const { resolveEnginePathInfo: resolveGegenschlagPath } = require('./gegenschlagEngine');
const { resolveRecordingHelperInfo } = require('./recordingHelper');
const { INSTALL_MARKER } = require('./runtimeDependencyDownload');

const DEFAULT_TIMEOUT_MS = 3000;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function sha256File(file, fsImpl = fs) {
  try {
    return crypto.createHash('sha256').update(fsImpl.readFileSync(file)).digest('hex');
  } catch {
    return null;
  }
}

function readJsonFile(file, fsImpl = fs) {
  try {
    const parsed = JSON.parse(fsImpl.readFileSync(file, 'utf8'));
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function fileExists(file, fsImpl = fs) {
  try {
    return !!fsImpl.statSync(file) && fsImpl.statSync(file).isFile();
  } catch {
    return false;
  }
}

function dirExists(dir, fsImpl = fs) {
  try {
    return fsImpl.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function bundledCandidates(relPath, { root, resourcesPath }) {
  if (!safeRelative(relPath)) return [];
  const parts = relPath.split('/');
  if (parts[0] === 'vendor') return [path.join(root, ...parts)];
  if (parts[0] === 'resources') {
    const rest = parts.slice(1);
    const base = rest[0];
    const tail = rest.slice(1);
    const out = [];
    if (resourcesPath) out.push(path.join(resourcesPath, base, ...tail));
    if (base === 'replay') {
      out.push(path.join(root, 'replay', 'target', 'release', ...tail));
    } else {
      out.push(path.join(root, 'build', base, ...tail));
    }
    return out;
  }
  return [path.join(root, ...parts)];
}

function resolveBundledPath(relPath, options) {
  const candidates = bundledCandidates(relPath, options);
  for (const candidate of candidates) {
    if (fileExists(candidate, options.fsImpl) || dirExists(candidate, options.fsImpl)) return candidate;
  }
  return candidates[0] || '';
}

function requiredFilesCheck(baseDir, files, fsImpl) {
  if (!Array.isArray(files) || !files.length) return [];
  return files
    .filter(rel => safeRelative(rel))
    .map(rel => ({ rel, full: path.join(baseDir, ...rel.split('/')) }))
    .filter(item => !fileExists(item.full, fsImpl))
    .map(item => item.rel);
}

function versionFromClipforge(dir, fsImpl) {
  for (const rel of ['clipforge_version.txt', path.join('bin', 'clipforge_version.txt')]) {
    try {
      const text = fsImpl.readFileSync(path.join(dir, rel), 'utf8').trim();
      const first = text.split(/\r?\n/).find(Boolean);
      if (first) return first.trim();
    } catch {}
  }
  return '';
}

function parseFfmpegVersion(output) {
  const match = /ffmpeg version\s+(\S+)/i.exec(String(output || ''));
  return match ? match[1].replace(/^v/i, '') : '';
}

function parseObsVersion(output) {
  const match = /OBS Studio\s*[-–]?\s*(\d+\.\d+\.\d+)/i.exec(String(output || ''));
  return match ? match[1] : '';
}

function parseSteamInfVersion(file, fsImpl) {
  try {
    const text = fsImpl.readFileSync(file, 'utf8');
    const match = /^\s*(?:ClientVersion|PatchVersion|Version)\s*=\s*([^\r\n]+)/im.exec(text);
    return match ? match[1].trim() : '';
  } catch {
    return '';
  }
}

function occPathCandidates(obsName, env) {
  const out = [];
  const add = value => {
    if (value && !out.includes(value)) out.push(value);
  };
  if (env?.GEGENSCHLAG_OBS_EXE) add(path.resolve(String(env.GEGENSCHLAG_OBS_EXE)));
  if (obsName === 'obs64.exe') {
    const programFiles = env?.ProgramFiles || 'C:\\Program Files';
    const programFilesX86 = env?.['ProgramFiles(x86)'] || env?.ProgramFilesX86 || 'C:\\Program Files (x86)';
    add(path.join(programFiles, 'obs-studio', 'bin', '64bit', obsName));
    add(path.join(programFilesX86, 'obs-studio', 'bin', '64bit', obsName));
  } else {
    add('/usr/bin/obs');
    add('/usr/local/bin/obs');
    add('/snap/bin/obs');
    for (const dir of String(env?.PATH || process.env.PATH || '').split(path.delimiter)) {
      if (dir) add(path.join(dir, 'obs'));
    }
  }
  return out;
}

async function closeEngineClient(client, timeoutMs = DEFAULT_TIMEOUT_MS) {
  if (!client) return;
  try {
    if (typeof client.shutdown === 'function' && !client.exited) {
      await Promise.race([Promise.resolve(client.shutdown()).catch(() => {}), delay(Math.min(1000, timeoutMs))]);
    }
  } catch {}
  try {
    client.close?.();
  } catch {}
  try {
    if (client.child && client.child.exitCode === null) {
      if (typeof client.kill === 'function') client.kill();
      else client.child.kill();
    }
  } catch {}
}

async function defaultFraglightHello(bin, { spawnImpl, env, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const { RecordingEngineClient } = require('./recordingEngine');
  const client = new RecordingEngineClient(bin, {
    args: [],
    ...(spawnImpl ? { spawnImpl } : {}),
    ...(env ? { env } : {}),
    log: () => {},
    requestTimeouts: { hello: timeoutMs, shutdown: 800 }
  });
  try {
    return await client.hello();
  } finally {
    await closeEngineClient(client, timeoutMs);
  }
}

async function defaultGegenschlagHello(bin, { spawnImpl, env, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const { GegenschlagEngineClient } = require('./gegenschlagEngine');
  const client = new GegenschlagEngineClient(bin, {
    args: ['--stdio'],
    ...(spawnImpl ? { spawnImpl } : {}),
    ...(env ? { env } : {}),
    log: () => {},
    helloTimeoutMs: timeoutMs,
    requestTimeouts: { shutdown: 800 }
  });
  try {
    return await client.hello();
  } finally {
    await closeEngineClient(client, timeoutMs);
  }
}

// Creates a local probe registry. Injectable edges:
//   root, resourcesPath, userData, platform, arch, env, getSettings, getEnv,
//   getAssetsStatus() -> cached `assets.status` payload (no spawn here),
//   getGegenschlagStatus() -> cached Economy service status (optional),
//   fraglightHello(path, opts), gegenschlagHello(path, opts), ffmpegVersion(path), obsVersion(path),
//   fsImpl, hashFile.
function createRuntimeDependencyProbe(options = {}) {
  const root = path.resolve(options.root || path.join(__dirname, '..', '..'));
  const resourcesPath = options.resourcesPath || '';
  const userData = options.userData || '';
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  const env = options.env || process.env;
  const fsImpl = options.fsImpl || fs;
  const getSettings = options.getSettings || (() => ({}));
  const getEnv = options.getEnv || (() => ({}));
  const getAssetsStatus = options.getAssetsStatus || (() => null);
  const getGegenschlagStatus = options.getGegenschlagStatus || (() => null);
  const hashFile = options.hashFile || (file => sha256File(file, fsImpl));
  const hashCache = new Map();
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : DEFAULT_TIMEOUT_MS;

  const fsOptions = { root, resourcesPath, fsImpl };

  function hashOf(file) {
    if (!file) return null;
    try {
      const stat = fsImpl.statSync(file);
      const key = `${file}:${stat.size}:${stat.mtimeMs || 0}`;
      if (hashCache.has(key)) return hashCache.get(key);
      const digest = hashFile(file);
      if (digest) hashCache.set(key, digest.toLowerCase());
      return digest ? digest.toLowerCase() : null;
    } catch {
      return null;
    }
  }

  function rawEntry(manifest, id) {
    return manifest?.dependencies?.find(dep => dep.id === id) || null;
  }

  function bundledDirProbe(effective, options = {}) {
    const targetPath = effective.bundled?.path || '';
    const resolved = resolveBundledPath(targetPath, fsOptions);
    const baseDir = path.dirname(resolved);
    const required = requiredFilesCheck(baseDir, effective.probe?.requiredFiles, fsImpl);
    if (!resolved || !fileExists(resolved, fsImpl)) {
      return {
        ok: false,
        missingFiles: [path.basename(targetPath) || targetPath, ...required.filter(rel => rel !== path.basename(targetPath))],
        error: `${effective.title} is not present (${targetPath})`,
        path: resolved
      };
    }
    if (required.length) {
      return {
        ok: false,
        missingFiles: required,
        error: `${effective.title} is incomplete (missing ${required.join(', ')})`,
        path: resolved
      };
    }
    if (effective.bundled?.size && fileSize(resolved) !== effective.bundled.size) {
      return {
        ok: true,
        incompatible: true,
        reason: 'size-mismatch',
        size: fileSize(resolved),
        path: resolved
      };
    }
    const sha256 = effective.bundled?.sha256 || options.hash ? hashOf(resolved) : undefined;
    if (effective.bundled?.sha256 && sha256 && sha256 !== effective.bundled.sha256.toLowerCase()) {
      return { ok: true, sha256, path: resolved };
    }
    return { ok: true, path: resolved, ...(sha256 ? { sha256 } : {}) };
  }

  function fileSize(file) {
    try {
      return fsImpl.statSync(file).size;
    } catch {
      return 0;
    }
  }

  async function probeDemoparser2(effective, manifest) {
    const targetPath = effective.bundled?.path || '';
    const resolved = resolveBundledPath(targetPath, fsOptions);
    const raw = rawEntry(manifest, 'demoparser2');
    const requiredRaw = Array.isArray(raw?.probe?.requiredFiles) ? raw.probe.requiredFiles : [];
    const missing = requiredRaw.filter(rel => safeRelative(rel) && !fileExists(path.join(root, ...rel.split('/')), fsImpl));
    if (!resolved || !fileExists(resolved, fsImpl)) {
      return {
        ok: false,
        missingFiles: [path.basename(targetPath) || targetPath, ...missing],
        error: `Demo parser binary is not present (${targetPath})`,
        path: resolved
      };
    }
    if (missing.length) {
      return {
        ok: false,
        missingFiles: missing,
        error: `Demo parser metadata is incomplete (missing ${missing.join(', ')})`,
        path: resolved
      };
    }
    const sha256 = hashOf(resolved);
    const size = fileSize(resolved);
    if (effective.bundled?.sha256 && sha256 && sha256 !== effective.bundled.sha256.toLowerCase()) {
      return { ok: true, sha256, size, path: resolved };
    }
    if (effective.bundled?.size && size !== effective.bundled.size) {
      return { ok: true, incompatible: true, reason: 'size-mismatch', sha256, size, path: resolved };
    }
    let version = '';
    try {
      const pkg = JSON.parse(fsImpl.readFileSync(path.join(root, 'package.json'), 'utf8'));
      version = pkg?.dependencies?.['@laihoe/demoparser2'] || '';
    } catch {}
    return { ok: true, sha256, size, path: resolved, ...(version ? { version } : {}) };
  }

  async function probePovHook(effective) {
    return bundledDirProbe(effective, { hash: true });
  }

  async function probeFraglightEngine(effective, { includeHello }) {
    const platformExe = platform === 'win32' ? 'fraglight-engine.exe' : 'fraglight-engine';
    const info = resolveFraglightPath({
      settings: getSettings(),
      env,
      resourcesPath,
      platform,
      repoRoot: root,
      exists: file => fileExists(file, fsImpl)
    });
    if (!info.path) {
      return { ok: false, error: info.error || 'FragLight sidecar was not found', missingFiles: [platformExe] };
    }
    const baseDir = path.dirname(info.path);
    const required = requiredFilesCheck(baseDir, effective.probe?.requiredFiles, fsImpl);
    if (required.length) {
      return {
        ok: false,
        error: `FragLight sidecar is incomplete (missing ${required.join(', ')})`,
        missingFiles: required,
        path: info.path
      };
    }
    const sha256 = hashOf(info.path);
    const staged = readJsonFile(path.join(baseDir, 'manifest.json'), fsImpl);
    if (staged?.sha256 && sha256 && String(staged.sha256).toLowerCase() !== sha256) {
      return { ok: true, incompatible: true, reason: 'staged-sha256-mismatch', path: info.path, sha256 };
    }
    const base = { ok: true, path: info.path, source: info.source, ...(sha256 ? { sha256 } : {}) };
    const stagedVersion = staged?.version || '';
    if (!includeHello) return { ...base, ...(stagedVersion ? { version: String(stagedVersion) } : {}) };
    try {
      const hook = options.fraglightHello || defaultFraglightHello;
      const hello = await hook(info.path, { env, timeoutMs, spawnImpl: options.spawnImpl });
      if (!isObject(hello)) {
        return { ...base, incompatible: true, reason: 'hello-invalid', error: 'FragLight sidecar hello returned an invalid handshake' };
      }
      const version = hello.engineVersion ?? hello.version ?? stagedVersion ?? '';
      return {
        ...base,
        ...(version ? { version: String(version) } : {}),
        ...(Number.isInteger(hello.protocol) ? { protocol: hello.protocol } : {}),
        ...(Array.isArray(hello.features) ? { features: [...hello.features] } : {}),
        detail: { engine: hello.engine || '' }
      };
    } catch (error) {
      return {
        ...base,
        ...(stagedVersion ? { version: String(stagedVersion) } : {}),
        incompatible: true,
        reason: 'hello-failed',
        error: `FragLight sidecar hello failed: ${error?.message || error}`
      };
    }
  }

  function localHlaeProbe() {
    const dir = resolveHlaeDir({
      userData,
      settings: getSettings(),
      env,
      resourcesPath,
      repoRoot: root,
      isInstalled: platform === 'win32' ? candidate => hlae.isInstalled(candidate, platform) : () => false
    });
    const installed = platform === 'win32' && hlae.isInstalled(dir, platform);
    if (!installed) {
      return { ok: false, error: 'HLAE is not installed', missingFiles: hlae.missingFiles(dir, platform), path: dir };
    }
    return { ok: true, version: hlae.hlaeVersion(dir) || '', path: path.join(dir, 'HLAE.exe'), source: 'managed' };
  }

  async function probeHlae(effective) {
    const assets = getAssetsStatus();
    const info = assets && isObject(assets.hlae) ? assets.hlae : null;
    if (info) {
      if (info.installed && info.usable !== false) {
        return {
          ok: true,
          version: info.version || '',
          path: info.path || info.dir || '',
          source: info.source || 'managed'
        };
      }
      return {
        ok: false,
        error: info.error || (info.installed ? 'HLAE is not usable' : 'HLAE is not installed'),
        missingFiles: info.installed ? [] : ['HLAE.exe'],
        path: info.path || info.dir || ''
      };
    }
    return localHlaeProbe();
  }

  async function probeFfmpeg(effective) {
    const assets = getAssetsStatus();
    const info = assets && isObject(assets.ffmpeg) ? assets.ffmpeg : null;
    if (info) {
      if (info.installed && info.usable !== false) {
        return {
          ok: true,
          version: info.version || '',
          path: info.path || '',
          source: info.source || 'managed'
        };
      }
      return {
        ok: false,
        error: info.error || (info.installed ? 'FFmpeg is not usable' : 'FFmpeg is not installed'),
        missingFiles: info.installed ? [] : ['ffmpeg'],
        path: info.path || ''
      };
    }
    const exe = ffmpeg.resolve(String(env?.DEMOLAB_FFMPEG_PATH || '').trim(), {
      userData,
      platform,
      repoRoot: root,
      pathEnv: env?.PATH || ''
    });
    if (!exe) return { ok: false, error: 'FFmpeg is not installed', missingFiles: ['ffmpeg'] };
    const resolvedExe = path.resolve(exe);
    let source = 'system';
    if (userData) {
      const managed = path.resolve(userData, 'ffmpeg');
      if (resolvedExe === managed || resolvedExe.startsWith(`${managed}${path.sep}`)) source = 'managed';
    }
    if (source === 'system' && resolvedExe.startsWith(path.join(root, 'build', 'ffmpeg') + path.sep)) source = 'dev';
    let version = versionFromClipforge(path.dirname(resolvedExe), fsImpl);
    const checker = options.ffmpegVersion;
    if (!version) {
      try {
        if (typeof checker === 'function') version = checker(resolvedExe) || '';
        else {
          const out = execFileSync(resolvedExe, ['-version'], {
            encoding: 'utf8',
            timeout: 2000,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe']
          });
          version = parseFfmpegVersion(out);
        }
      } catch {}
    }
    return { ok: true, path: resolvedExe, version, source };
  }

  async function probeRecordingHelper(effective, manifest) {
    const resolved = resolveRecordingHelperInfo({
      settings: getSettings(),
      resourcesPath,
      repoRoot: root,
      platform,
      env,
      exists: file => fileExists(file, fsImpl)
    });
    if (!resolved.helper) {
      return { ok: false, error: resolved.error, missingFiles: ['scripts/hud.cjs'] };
    }
    const helper = resolved.helper;
    const raw = rawEntry(manifest, 'recording-helper');
    const hudFile = path.join(helper.parserDir, 'scripts', 'hud.cjs');
    const expectedHud = String(raw?.pin?.hudSha256 || '').toLowerCase();
    if (expectedHud) {
      const hudSha = hashOf(hudFile);
      if (!hudSha || hudSha !== expectedHud) {
        return {
          ok: true,
          incompatible: true,
          reason: 'hud-sha256-mismatch',
          error: 'Recording helper hud.cjs does not match the pinned hash',
          path: helper.parserDir,
          source: helper.source
        };
      }
    }
    const nodeFile = helper.nodePath;
    const expectedNodeSize = Number(raw?.pin?.nodeSize || 0);
    if (expectedNodeSize && fileExists(nodeFile, fsImpl) && fileSize(nodeFile) !== expectedNodeSize) {
      return {
        ok: true,
        incompatible: true,
        reason: 'size-mismatch',
        error: 'Recording helper Node runtime size does not match the pinned build',
        path: helper.parserDir,
        source: helper.source
      };
    }
    return {
      ok: true,
      path: helper.parserDir,
      source: helper.source,
      ...(expectedHud ? { sha256: expectedHud } : {})
    };
  }

  async function probeReplay3d(effective) {
    const targetPath = effective.bundled?.path || '';
    const resolved = resolveBundledPath(targetPath, fsOptions);
    if (!resolved || !fileExists(resolved, fsImpl)) {
      return {
        ok: false,
        error: `${effective.title} is not present (${targetPath})`,
        missingFiles: [path.basename(targetPath) || targetPath],
        path: resolved
      };
    }
    return { ok: true, path: resolved };
  }

  async function probeGeometry(effective) {
    const dir = userData ? path.join(userData, effective.managedDir || 'geometry') : '';
    if (!dir) return { ok: false, error: 'No app-data directory for map geometry', missingFiles: ['manifest.json'] };
    const expectedRelease = effective.version;
    const required = Array.isArray(effective.download?.files) ? effective.download.files : [];
    const installMarker = readJsonFile(path.join(dir, INSTALL_MARKER), fsImpl);
    let markerSource = '';
    let markerOk = false;
    if (installMarker) {
      markerOk =
        String(installMarker.version || '') === String(expectedRelease) &&
        (!installMarker.id || installMarker.id === effective.id) &&
        (!installMarker.sha256 || String(installMarker.sha256).toLowerCase() === String(effective.download?.sha256 || '').toLowerCase());
      markerSource = 'managed';
    } else {
      // Legacy local geometry cache written by the previous automatic download: keep using it.
      const legacy = readJsonFile(path.join(dir, 'manifest.json'), fsImpl);
      markerOk = !!legacy && String(legacy.release || '') === String(expectedRelease);
      markerSource = 'local-cache';
    }
    if (!markerOk) {
      return {
        ok: false,
        error: 'Map geometry cache is not present or belongs to another pinned release',
        missingFiles: ['.demolab-install.json', ...required],
        path: dir
      };
    }
    const missing = requiredFilter(dir, required);
    if (missing.length) {
      return { ok: false, error: 'Map geometry cache is incomplete', missingFiles: missing, path: dir };
    }
    return {
      ok: true,
      path: dir,
      version: String(expectedRelease),
      source: markerSource,
      ...(installMarker?.sha256 ? { sha256: String(installMarker.sha256).toLowerCase() } : {})
    };
  }

  function requiredFilter(baseDir, files) {
    return requiredFilesCheck(baseDir, files, fsImpl);
  }

  async function probeCs2(effective) {
    const detected = getEnv() || {};
    const configured = String(getSettings()?.cs2Dir || '').trim();
    const normalize = dir => {
      if (!dir) return null;
      const p = path.resolve(String(dir));
      const direct = path.join(p, 'game', 'csgo');
      if (dirExists(direct, fsImpl)) return p;
      if (path.basename(p).toLowerCase() === 'csgo' && path.basename(path.dirname(p)).toLowerCase() === 'game') {
        return path.dirname(path.dirname(p));
      }
      return null;
    };
    let cs2Dir = configured ? normalize(configured) : null;
    if (!cs2Dir && detected.cs2Dir) cs2Dir = normalize(detected.cs2Dir);
    if (!cs2Dir && detected.csgoDir) cs2Dir = path.dirname(path.dirname(detected.csgoDir));
    if (!cs2Dir) {
      return {
        ok: false,
        error: 'Counter-Strike 2 installation was not found',
        missingFiles: effective.probe?.requiredFiles || ['game/csgo/steam.inf']
      };
    }
    const required = requiredFilesCheck(cs2Dir, effective.probe?.requiredFiles, fsImpl);
    if (required.length) {
      return {
        ok: false,
        error: 'Counter-Strike 2 game files are incomplete',
        missingFiles: required,
        path: cs2Dir
      };
    }
    const steamInf = path.join(cs2Dir, 'game', 'csgo', 'steam.inf');
    return {
      ok: true,
      path: cs2Dir,
      version: parseSteamInfVersion(steamInf, fsImpl),
      detail: { csgoDir: path.join(cs2Dir, 'game', 'csgo') }
    };
  }

  async function probeGegenschlag(effective, { includeHello }) {
    const cached = getGegenschlagStatus?.();
    let pathInfo = resolveGegenschlagPath({
      settings: getSettings(),
      env,
      resourcesPath,
      platform,
      repoRoot: root,
      exists: file => fileExists(file, fsImpl)
    });
    let pathResolved = pathInfo.path || '';
    let source = pathInfo.source || '';
    let hello = cached && isObject(cached.hello) ? cached.hello : null;
    if (!pathResolved && cached?.enginePath) {
      pathResolved = cached.enginePath;
      source = cached.engineSource || 'external';
      pathInfo = { ...pathInfo, path: pathResolved, source };
    }
    if (!pathResolved) {
      return {
        ok: false,
        error: pathInfo.error || 'Gegenschlag engine was not found',
        missingFiles: [platform === 'win32' ? 'gegenschlag-engine.exe' : 'gegenschlag-engine']
      };
    }
    const session =
      cached && isObject(cached)
        ? {
            phase: cached.phase || '',
            running: !!cached.running,
            gsiConnected: !!cached.gsi?.connected,
            gsiCfgInstalled: !!cached.gsi?.cfgInstalled,
            sessionId: cached.sessionId || null,
            captureSupported: !!cached.captureSupported
          }
        : null;
    const base = {
      ok: true,
      path: pathResolved,
      source,
      ...(session ? { detail: { session } } : {}),
      ...(hello ? {} : { versionUnverified: true })
    };
    if (hello) {
      return {
        ...base,
        ...(hello.engineVersion || hello.version ? { version: String(hello.engineVersion || hello.version) } : {}),
        ...(Number.isInteger(hello.protocol) ? { protocol: hello.protocol } : {}),
        ...(Array.isArray(hello.features) ? { features: [...hello.features] } : {})
      };
    }
    if (!includeHello) return base;
    try {
      const hook = options.gegenschlagHello || defaultGegenschlagHello;
      hello = await hook(pathResolved, { env, timeoutMs, spawnImpl: options.spawnImpl });
      if (!isObject(hello)) {
        return { ...base, incompatible: true, reason: 'hello-invalid', error: 'Gegenschlag engine hello returned an invalid handshake' };
      }
      return {
        ...base,
        ...(hello.engineVersion || hello.version ? { version: String(hello.engineVersion || hello.version) } : {}),
        ...(Number.isInteger(hello.protocol) ? { protocol: hello.protocol } : {}),
        ...(Array.isArray(hello.features) ? { features: [...hello.features] } : {})
      };
    } catch (error) {
      return {
        ...base,
        incompatible: true,
        reason: 'hello-failed',
        error: `Gegenschlag engine hello failed: ${error?.message || error}`
      };
    }
  }

  async function probeObs() {
    const obsName = platform === 'win32' ? 'obs64.exe' : 'obs';
    const managed = userData
      ? [
          path.join(userData, 'dependencies', 'obs', 'obs-studio', 'bin', platform === 'win32' ? '64bit' : '', obsName),
          path.join(userData, 'dependencies', 'obs', 'bin', platform === 'win32' ? '64bit' : '', obsName),
          path.join(userData, 'dependencies', 'obs', obsName)
        ]
      : [];
    const candidates = [...managed, ...occPathCandidates(obsName, env)];
    for (const candidate of candidates) {
      if (!fileExists(candidate, fsImpl)) continue;
      let version = '';
      try {
        // OBS is never launched just for probing by default; only an injected version hook may read it.
        if (typeof options.obsVersion === 'function') version = options.obsVersion(candidate) || '';
      } catch {}
      return {
        ok: true,
        path: candidate,
        ...(version ? { version } : {}),
        versionUnverified: !version,
        source: managed.includes(candidate) ? 'managed' : 'external'
      };
    }
    return {
      ok: false,
      error: 'OBS Studio was not found in managed or system locations',
      missingFiles: [obsName]
    };
  }

  async function probeOcrModels(effective) {
    const dir = userData ? path.join(userData, 'dependencies', effective.id) : '';
    const required = effective.probe?.requiredFiles || [];
    if (!dir) return { ok: false, error: 'No app-data directory for OCR models', missingFiles: [...required] };
    const missing = requiredFilesCheck(dir, required, fsImpl);
    if (missing.length) {
      return {
        ok: false,
        error: 'OCR model files are not installed (optional until vision/OCR is enabled)',
        missingFiles: missing,
        path: dir
      };
    }
    return { ok: true, path: dir, version: effective.version || '' };
  }

  async function probeOcrMnn() {
    return {
      ok: false,
      stub: true,
      error: 'MNN is statically linked into vision-enabled Gegenschlag builds; runtime vision is not enabled yet.',
      missingFiles: ['vision-enabled Gegenschlag build']
    };
  }

  async function probeOne(effective, manifest, { includeHello }) {
    switch (effective.id) {
      case 'demoparser2':
        return probeDemoparser2(effective, manifest);
      case 'fraglight-engine':
        return probeFraglightEngine(effective, { includeHello });
      case 'pov-hook':
        return probePovHook(effective);
      case 'hlae':
        return probeHlae(effective);
      case 'ffmpeg':
        return probeFfmpeg(effective);
      case 'recording-helper':
        return probeRecordingHelper(effective, manifest);
      case 'replay3d':
        return probeReplay3d(effective);
      case 'geometry':
        return probeGeometry(effective);
      case 'cs2':
        return probeCs2(effective);
      case 'gegenschlag-engine':
        return probeGegenschlag(effective, { includeHello });
      case 'obs':
        return probeObs();
      case 'ocr-small':
      case 'ocr-medium':
        return probeOcrModels(effective);
      case 'ocr-mnn':
        return probeOcrMnn();
      default:
        return { ok: false, error: `No local probe is registered for ${effective.id}`, missingFiles: [] };
    }
  }

  async function probeAll(manifest, key, { includeHello = false } = {}) {
    const effectives = resolveAll(manifest, key);
    const out = {};
    for (const effective of effectives) {
      try {
        out[effective.id] = await probeOne(effective, manifest, { includeHello });
      } catch (error) {
        out[effective.id] = { ok: false, error: error?.message || String(error) };
      }
    }
    return out;
  }

  return {
    platform,
    arch,
    root,
    resourcesPath,
    userData,
    probeAll,
    probeDependency: async (manifest, id, key, options2 = {}) => {
      const effectives = resolveAll(manifest, key);
      const effective = effectives.find(item => item.id === id);
      if (!effective) throw new Error(`Unknown runtime dependency: ${id}`);
      return probeOne(effective, manifest, { includeHello: !!options2.includeHello });
    }
  };
}

module.exports = {
  createRuntimeDependencyProbe,
  sha256File,
  parseFfmpegVersion,
  parseObsVersion,
  parseSteamInfVersion,
  bundledCandidates,
  resolveBundledPath,
  defaultFraglightHello,
  defaultGegenschlagHello
};
