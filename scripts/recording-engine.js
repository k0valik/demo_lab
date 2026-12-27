// Stages the pinned FragLight fork headless sidecar (`fraglight-engine`) into
// build/recording-engine for electron-builder extraResources, including the patched
// `res/pov/` HLAE hook (AfxHookSource2.dll with mirv_pov + LICENSE-HLAE.txt) used
// for the "As in game" HUD mode.
//
// There is no runtime (or build-time) download: the binary is built from the
// k0vaclanker/FragLight checkout at the exact commit recorded in
// vendor/fraglight/PIN.json (`FRAGLIGHT_DIR` or a sibling ../FragLight checkout),
// verified against that commit, copied next to a manifest with its SHA-256 (plus
// per-file pov hook hashes), and checked before packaging. The MIT license is
// staged alongside it.
//
//   node scripts/recording-engine.js --stage    # stage from the pinned fork build
//   node scripts/recording-engine.js --verify   # verify the staged binary/manifest
//   node scripts/recording-engine.js --ensure   # verify, or stage when missing
//   FRAGLIGHT_DIR=/path/to/FragLight node scripts/recording-engine.js --stage --platform win32
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const PIN = require('../vendor/fraglight/PIN.json');
const MANIFEST_NAME = 'manifest.json';
const LICENSE_NAME = 'LICENSE';
const STAGE_DIR_NAME = path.join('build', 'recording-engine');
const POV_DIR_NAME = 'pov';
const POV_REQUIRED_FILES = ['AfxHookSource2.dll', 'LICENSE-HLAE.txt'];
const POV_OPTIONAL_FILES = ['README.md', 'clipforge-parts.patch'];
const PINS_RELATIVE_PATH = path.join('assets', 'PINS.json');

const sha256 = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function defaultRunGit(args) {
  return execFileSync('git', args, {
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  });
}

function verifyPin(pin = PIN) {
  const fail = message => {
    throw new Error(`Invalid vendor/fraglight/PIN.json: ${message}`);
  };
  if (!pin || typeof pin !== 'object' || Array.isArray(pin)) fail('expected an object');
  if (typeof pin.repository !== 'string' || !/^[\w.-]+\/[\w.-]+$/.test(pin.repository)) {
    fail('repository must be owner/repo');
  }
  if (typeof pin.source !== 'string' || pin.source !== `https://github.com/${pin.repository}`) {
    fail('source must be the fork GitHub URL matching repository');
  }
  if (typeof pin.commit !== 'string' || !/^[0-9a-f]{40}$/.test(pin.commit)) {
    fail('commit must be a full 40-character commit SHA');
  }
  if (typeof pin.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(pin.version)) {
    fail('version must be an exact x.y.z version');
  }
  if (typeof pin.license !== 'string' || !pin.license) fail('license is required');
  if (typeof pin.crate !== 'string' || !pin.crate) fail('crate is required');
  if (typeof pin.binary !== 'string' || pin.binary !== pin.crate) fail('binary must match crate');
  if (typeof pin.workspaceMember !== 'string' || !pin.workspaceMember) fail('workspaceMember is required');
  if (!Number.isInteger(pin.protocol) || pin.protocol < 1) fail('protocol must be a positive integer');
  if (!Array.isArray(pin.features) || !pin.features.every(f => typeof f === 'string' && f)) {
    fail('features must be a list of non-empty strings');
  }
  if (typeof pin.rustToolchain !== 'string' || !/^\d+\.\d+\.\d+$/.test(pin.rustToolchain)) {
    fail('rustToolchain must be an exact x.y.z version');
  }
  if (typeof pin.buildCommand !== 'string' || !pin.buildCommand) fail('buildCommand is required');
  if (!pin.targets || typeof pin.targets !== 'object' || Array.isArray(pin.targets)) {
    fail('targets must be an object');
  }
  if (!pin.targets.win32) fail('win32 target is required');
  for (const [platform, target] of Object.entries(pin.targets)) {
    if (!target || typeof target !== 'object' || Array.isArray(target)) {
      fail(`targets.${platform} must be an object`);
    }
    if (typeof target.arch !== 'string' || !target.arch) fail(`targets.${platform}.arch is required`);
    if (typeof target.fileName !== 'string' || !target.fileName) {
      fail(`targets.${platform}.fileName is required`);
    }
    if (typeof target.artifact !== 'string' || !target.artifact) {
      fail(`targets.${platform}.artifact is required`);
    }
    const expectedName = `${pin.binary}${platform === 'win32' ? '.exe' : ''}`;
    if (target.fileName !== expectedName) {
      fail(`targets.${platform}.fileName must be ${expectedName}`);
    }
  }
  return pin;
}

function platformTarget(platform = process.platform, pin = PIN) {
  const target = pin.targets?.[platform];
  if (!target) {
    throw new Error(
      `No pinned FragLight sidecar target for platform "${platform}". Supported: ${Object.keys(pin.targets || {}).join(', ') || '(none)'}.`
    );
  }
  return target;
}

function binaryName(platform = process.platform, pin = PIN) {
  return platformTarget(platform, pin).fileName;
}

function resolveForkDir({ repoRoot = path.join(__dirname, '..'), env = process.env, forkDir } = {}) {
  if (forkDir) return path.resolve(String(forkDir));
  const configured = env && (env.FRAGLIGHT_DIR || env.DEMOLAB_FRAGLIGHT_DIR);
  if (configured) return path.resolve(String(configured));
  return path.resolve(repoRoot, '..', 'FragLight');
}

function resolveStageDir({ repoRoot = path.join(__dirname, '..'), stageDir } = {}) {
  return path.resolve(stageDir ? String(stageDir) : path.join(repoRoot, STAGE_DIR_NAME));
}

function verifyForkCheckout({ forkDir, pin = PIN, runGit = defaultRunGit } = {}) {
  verifyPin(pin);
  const dir = forkDir ? path.resolve(String(forkDir)) : '';
  if (!dir || !fs.existsSync(dir)) {
    throw new Error(
      `FragLight checkout not found at ${dir || '(empty path)'}. Clone ${pin.source} at ${pin.commit} or set FRAGLIGHT_DIR.`
    );
  }
  let head;
  try {
    head = String(runGit(['-C', dir, 'rev-parse', 'HEAD'])).trim();
  } catch (e) {
    const detail = String(e?.stderr || e?.message || e)
      .trim()
      .split(/\r?\n/)[0];
    throw new Error(`Could not read FragLight checkout revision at ${dir}: ${detail || 'git failed'}.`);
  }
  if (head !== pin.commit) {
    throw new Error(
      `FragLight checkout at ${dir} is commit ${head || '(unknown)'}, expected pinned commit ${pin.commit}. Check out the pinned revision or update vendor/fraglight/PIN.json.`
    );
  }
  return { forkDir: dir, commit: head };
}

function resolvePovSource({ forkDir, pin = PIN }) {
  const dir = path.join(forkDir, 'res', POV_DIR_NAME);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    throw new Error(
      `FragLight patched pov hook directory not found: ${dir}. Check out ${pin.repository}@${pin.commit} or update vendor/fraglight/PIN.json.`
    );
  }
  for (const name of POV_REQUIRED_FILES) {
    const file = path.join(dir, name);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile() || fs.statSync(file).size === 0) {
      throw new Error(`FragLight patched pov hook is missing or empty: ${file} (expected res/${POV_DIR_NAME}/${name}).`);
    }
  }
  const names = [...POV_REQUIRED_FILES];
  for (const name of POV_OPTIONAL_FILES) {
    const file = path.join(dir, name);
    if (fs.existsSync(file) && fs.statSync(file).isFile() && fs.statSync(file).size > 0) names.push(name);
  }
  const hookPath = path.join(dir, POV_REQUIRED_FILES[0]);
  const hookSha256 = sha256(hookPath);
  const pinsPath = path.join(forkDir, PINS_RELATIVE_PATH);
  if (!fs.existsSync(pinsPath) || !fs.statSync(pinsPath).isFile()) {
    throw new Error(
      `FragLight asset pins file not found: ${pinsPath}. Check out ${pin.repository}@${pin.commit} (assets/PINS.json pins the patched pov hook SHA-256).`
    );
  }
  let pins;
  try {
    pins = JSON.parse(fs.readFileSync(pinsPath, 'utf8'));
  } catch {
    throw new Error(`FragLight asset pins file is unreadable: ${pinsPath}.`);
  }
  const pinnedSha256 = pins?.pov?.sha256;
  if (typeof pinnedSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(pinnedSha256)) {
    throw new Error(`FragLight asset pins file is missing pov.sha256: ${pinsPath}.`);
  }
  if (pinnedSha256 !== hookSha256) {
    throw new Error(
      `FragLight patched pov hook checksum mismatch: res/${POV_DIR_NAME}/${POV_REQUIRED_FILES[0]} is ${hookSha256}, expected assets/PINS.json pov.sha256 ${pinnedSha256}.`
    );
  }
  return { dir, names, pinnedSha256 };
}

function povManifestFiles(dir, names) {
  const files = {};
  for (const name of names) {
    const file = path.join(dir, name);
    const stat = fs.statSync(file);
    files[name] = { size: stat.size, sha256: sha256(file) };
  }
  return files;
}

function verifyPovFiles({ povDir, expectedFiles } = {}) {
  const dir = path.resolve(String(povDir || ''));
  if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    throw new Error(`Staged recording engine pov hook directory is missing: ${povDir || '(empty)'}.`);
  }
  const hookName = POV_REQUIRED_FILES[0];
  const hookPath = path.join(dir, hookName);
  if (!fs.existsSync(hookPath) || !fs.statSync(hookPath).isFile() || fs.statSync(hookPath).size === 0) {
    throw new Error(`Staged recording engine pov hook is missing or empty: ${hookPath}.`);
  }
  for (const name of POV_REQUIRED_FILES) {
    const file = path.join(dir, name);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile() || fs.statSync(file).size === 0) {
      throw new Error(`Staged recording engine pov file is missing or empty: ${file}.`);
    }
  }
  if (expectedFiles && typeof expectedFiles === 'object') {
    for (const name of POV_REQUIRED_FILES) {
      if (!expectedFiles[name]) {
        throw new Error(`Staged recording engine manifest is missing pov file ${name}. Re-run node scripts/recording-engine.js --stage.`);
      }
    }
    for (const [name, expected] of Object.entries(expectedFiles)) {
      const file = path.join(dir, name);
      const actualSha = sha256(file);
      const actualSize = fs.statSync(file).size;
      if (expected.size !== actualSize || expected.sha256 !== actualSha) {
        throw new Error(
          `Staged recording engine pov checksum mismatch for ${file}: expected sha256 ${expected.sha256} (size ${expected.size}), got ${actualSha} (size ${actualSize}). Re-run node scripts/recording-engine.js --stage.`
        );
      }
    }
  }
  return {
    dir,
    hook: path.join(dir, hookName),
    sha256: sha256(hookPath),
    files: povManifestFiles(dir, Object.keys(expectedFiles || Object.fromEntries(POV_REQUIRED_FILES.map(name => [name, true]))))
  };
}

function stageRecordingEngine({
  repoRoot = path.join(__dirname, '..'),
  stageDir,
  forkDir,
  env = process.env,
  platform = process.platform,
  pin = PIN,
  runGit = defaultRunGit,
  log = () => {}
} = {}) {
  verifyPin(pin);
  const root = path.resolve(repoRoot);
  const fork = resolveForkDir({ repoRoot: root, env, forkDir });
  const target = platformTarget(platform, pin);
  verifyForkCheckout({ forkDir: fork, pin, runGit });
  const source = path.resolve(fork, target.artifact);
  if (!fs.existsSync(source)) {
    throw new Error(
      `FragLight sidecar binary not found: ${source}. Build it from the pinned checkout: (cd "${fork}" && ${pin.buildCommand})`
    );
  }
  const sourceStat = fs.statSync(source);
  if (!sourceStat.isFile() || sourceStat.size === 0) {
    throw new Error(`FragLight sidecar binary is empty or not a file: ${source}`);
  }
  const licenseSource = path.join(root, 'vendor', 'fraglight', LICENSE_NAME);
  if (!fs.existsSync(licenseSource)) {
    throw new Error(`FragLight license is missing: ${licenseSource}`);
  }
  const povSource = resolvePovSource({ forkDir: fork, pin });
  const destDir = resolveStageDir({ repoRoot: root, stageDir });
  fs.rmSync(destDir, { recursive: true, force: true });
  fs.mkdirSync(destDir, { recursive: true });
  const dest = path.join(destDir, target.fileName);
  fs.copyFileSync(source, dest);
  if (platform !== 'win32') fs.chmodSync(dest, sourceStat.mode | 0o755);
  fs.copyFileSync(licenseSource, path.join(destDir, LICENSE_NAME));
  const povDest = path.join(destDir, POV_DIR_NAME);
  fs.mkdirSync(povDest, { recursive: true });
  for (const name of povSource.names) fs.copyFileSync(path.join(povSource.dir, name), path.join(povDest, name));
  const povFiles = povManifestFiles(povDest, povSource.names);
  const povHookName = POV_REQUIRED_FILES[0];
  const size = fs.statSync(dest).size;
  const digest = sha256(dest);
  const manifest = {
    repository: pin.repository,
    source: pin.source,
    commit: pin.commit,
    version: pin.version,
    license: pin.license,
    crate: pin.crate,
    platform,
    binary: target.fileName,
    rustToolchain: pin.rustToolchain,
    size,
    sha256: digest,
    pov: {
      dir: POV_DIR_NAME,
      hook: `${POV_DIR_NAME}/${povHookName}`,
      sha256: povFiles[povHookName].sha256,
      pinnedSha256: povSource.pinnedSha256,
      files: povFiles
    }
  };
  const manifestPath = path.join(destDir, MANIFEST_NAME);
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  log(
    `staged ${target.fileName} from ${pin.repository}@${pin.commit.slice(0, 12)} (sha256 ${digest.slice(0, 12)}…) and ${POV_DIR_NAME}/${povHookName} (sha256 ${povFiles[povHookName].sha256.slice(0, 12)}…)`
  );
  return {
    ...manifest,
    path: dest,
    sourcePath: source,
    manifestPath,
    licensePath: path.join(destDir, LICENSE_NAME),
    povDir: povDest
  };
}

function verifyStagedRecordingEngine({
  repoRoot = path.join(__dirname, '..'),
  stageDir,
  platform = process.platform,
  pin = PIN,
  log = () => {}
} = {}) {
  verifyPin(pin);
  const target = platformTarget(platform, pin);
  const destDir = resolveStageDir({ repoRoot, stageDir });
  const dest = path.join(destDir, target.fileName);
  const hint = `Build the FragLight sidecar from ${pin.repository}@${pin.commit} with "${pin.buildCommand}" and run node scripts/recording-engine.js --stage (or set FRAGLIGHT_DIR). No runtime download is performed.`;
  if (!fs.existsSync(dest)) {
    throw new Error(`Recording engine binary is not staged: ${dest}. ${hint}`);
  }
  const stat = fs.statSync(dest);
  if (!stat.isFile() || stat.size === 0) {
    throw new Error(`Staged recording engine binary is empty or not a file: ${dest}. ${hint}`);
  }
  const licensePath = path.join(destDir, LICENSE_NAME);
  if (!fs.existsSync(licensePath) || fs.statSync(licensePath).size === 0) {
    throw new Error(`Staged recording engine license is missing: ${licensePath}. ${hint}`);
  }
  const povDir = path.join(destDir, POV_DIR_NAME);
  let povSummary;
  try {
    povSummary = verifyPovFiles({ povDir });
  } catch (error) {
    throw new Error(`${error.message} ${hint}`);
  }
  const digest = sha256(dest);
  const manifestPath = path.join(destDir, MANIFEST_NAME);
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Staged recording engine manifest is missing: ${manifestPath}. ${hint}`);
  }
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    throw new Error(`Staged recording engine manifest is unreadable: ${manifestPath} (${hint})`);
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error(`Staged recording engine manifest is invalid: ${manifestPath}`);
  }
  if (manifest.commit !== pin.commit) {
    throw new Error(
      `Staged recording engine is from commit ${manifest.commit || '(missing)'}, expected pinned commit ${pin.commit}. Re-run node scripts/recording-engine.js --stage.`
    );
  }
  if (manifest.version !== pin.version) {
    throw new Error(
      `Staged recording engine manifest version ${manifest.version || '(missing)'} does not match pinned version ${pin.version}. Re-run node scripts/recording-engine.js --stage.`
    );
  }
  if (manifest.repository !== pin.repository || manifest.source !== pin.source) {
    throw new Error(
      `Staged recording engine manifest repository/source does not match vendor/fraglight/PIN.json (${pin.repository}). Re-run node scripts/recording-engine.js --stage.`
    );
  }
  if (manifest.binary !== target.fileName || manifest.platform !== platform) {
    throw new Error(
      `Staged recording engine manifest does not match ${platform}/${target.fileName} (${manifest.platform || '?'}/${manifest.binary || '?'}). Re-run node scripts/recording-engine.js --stage.`
    );
  }
  if (manifest.size !== stat.size || manifest.sha256 !== digest) {
    throw new Error(
      `Staged recording engine checksum mismatch for ${dest}: expected sha256 ${manifest.sha256} (size ${manifest.size}), got ${digest} (size ${stat.size}). Re-run node scripts/recording-engine.js --stage.`
    );
  }
  if (!manifest.pov || typeof manifest.pov !== 'object' || !manifest.pov.files) {
    throw new Error(`Staged recording engine manifest is missing pov hook checksums: ${manifestPath}. Re-run node scripts/recording-engine.js --stage.`);
  }
  if (manifest.pov.hook !== `${POV_DIR_NAME}/${POV_REQUIRED_FILES[0]}` || manifest.pov.dir !== POV_DIR_NAME) {
    throw new Error(`Staged recording engine manifest has invalid pov hook metadata: ${manifestPath}. Re-run node scripts/recording-engine.js --stage.`);
  }
  let verifiedPov;
  try {
    verifiedPov = verifyPovFiles({ povDir, expectedFiles: manifest.pov.files });
  } catch (error) {
    throw new Error(`${error.message} ${hint}`);
  }
  if (manifest.pov.sha256 !== verifiedPov.sha256) {
    throw new Error(
      `Staged recording engine pov hook checksum mismatch in manifest: expected ${manifest.pov.sha256}, got ${verifiedPov.sha256}. Re-run node scripts/recording-engine.js --stage.`
    );
  }
  if (manifest.pov.pinnedSha256 !== verifiedPov.sha256) {
    throw new Error(
      `Staged recording engine pov hook does not match the FragLight assets/PINS.json pin (manifest ${manifest.pov.pinnedSha256 || '(missing)'}, staged ${verifiedPov.sha256}). Re-run node scripts/recording-engine.js --stage.`
    );
  }
  log(
    `verified ${target.fileName} from ${pin.repository}@${pin.commit.slice(0, 12)} (sha256 ${digest.slice(0, 12)}…) and ${POV_DIR_NAME}/${POV_REQUIRED_FILES[0]} (sha256 ${verifiedPov.sha256.slice(0, 12)}…)`
  );
  return {
    ...manifest,
    path: dest,
    manifestPath,
    licensePath,
    povDir
  };
}

function ensureStagedRecordingEngine({
  repoRoot = path.join(__dirname, '..'),
  stageDir,
  forkDir,
  env = process.env,
  platform = process.platform,
  pin = PIN,
  requireBinary = platform === 'win32',
  runGit = defaultRunGit,
  log = () => {}
} = {}) {
  const options = { repoRoot, stageDir, forkDir, env, platform, pin, runGit, log };
  let verifyError;
  try {
    return verifyStagedRecordingEngine(options);
  } catch (e) {
    verifyError = e;
  }
  try {
    return stageRecordingEngine(options);
  } catch (stageError) {
    if (requireBinary) {
      throw new Error(
        `Recording engine binary is required for packaging (${binaryName(platform, pin)}): ${stageError.message}`
      );
    }
    log(
      `recording engine not staged (${stageError.message}); continuing without the sidecar for ${platform} (${verifyError.message})`
    );
    return null;
  }
}

function parsePlatformArg(argv = []) {
  const values = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = String(argv[i]);
    if (arg === '--platform') {
      const next = argv[i + 1];
      if (next === undefined || String(next).startsWith('--') || !String(next).trim()) {
        throw new Error('--platform requires a platform value (for example --platform win32 or --platform=win32).');
      }
      values.push(String(next).trim());
      i++;
    } else if (arg.startsWith('--platform=')) {
      const value = arg.slice('--platform='.length).trim();
      if (!value) throw new Error('--platform requires a platform value (for example --platform=win32).');
      values.push(value);
    }
  }
  const unique = [...new Set(values)];
  if (unique.length > 1) throw new Error(`Conflicting --platform values: ${unique.join(', ')}.`);
  return unique[0] || process.platform;
}

function parseCli(argv = process.argv.slice(2)) {
  let mode = 'stage';
  if (argv.includes('--verify')) mode = 'verify';
  else if (argv.includes('--ensure')) mode = 'ensure';
  const platform = parsePlatformArg(argv);
  if (platform !== process.platform) platformTarget(platform, PIN);
  return { mode, platform };
}

if (require.main === module) {
  const { mode, platform } = parseCli();
  const log = message => console.log(`recording-engine: ${message}`);
  try {
    const opts = { platform, log };
    const result =
      mode === 'verify'
        ? verifyStagedRecordingEngine(opts)
        : mode === 'ensure'
          ? ensureStagedRecordingEngine({ ...opts, requireBinary: false })
          : stageRecordingEngine(opts);
    if (!result) {
      console.log(`recording-engine: no staged sidecar for ${platform}`);
      process.exit(0);
    }
    const commit = result.commit ? `${result.commit.slice(0, 12)}…` : 'unrecorded';
    console.log(
      `recording-engine: ${result.path} (${result.binary}, commit ${commit}, sha256 ${result.sha256.slice(0, 12)}…)`
    );
  } catch (e) {
    console.error(`recording-engine: ${e.message}`);
    process.exit(1);
  }
}

module.exports = {
  PIN,
  MANIFEST_NAME,
  LICENSE_NAME,
  STAGE_DIR_NAME,
  POV_DIR_NAME,
  POV_REQUIRED_FILES,
  POV_OPTIONAL_FILES,
  PINS_RELATIVE_PATH,
  sha256,
  verifyPin,
  platformTarget,
  binaryName,
  resolveForkDir,
  resolveStageDir,
  verifyForkCheckout,
  resolvePovSource,
  verifyPovFiles,
  stageRecordingEngine,
  verifyStagedRecordingEngine,
  ensureStagedRecordingEngine,
  parsePlatformArg,
  parseCli
};
