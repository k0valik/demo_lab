// Stages the pinned FragLight fork headless sidecar (`fraglight-engine`) into
// build/recording-engine for electron-builder extraResources.
//
// There is no runtime (or build-time) download: the binary is built from the
// k0vaclanker/FragLight checkout at the exact commit recorded in
// vendor/fraglight/PIN.json (`FRAGLIGHT_DIR` or a sibling ../FragLight checkout),
// verified against that commit, copied next to a manifest with its SHA-256, and
// checked before packaging. The MIT license is staged alongside it.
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
  const destDir = resolveStageDir({ repoRoot: root, stageDir });
  fs.rmSync(destDir, { recursive: true, force: true });
  fs.mkdirSync(destDir, { recursive: true });
  const dest = path.join(destDir, target.fileName);
  fs.copyFileSync(source, dest);
  if (platform !== 'win32') fs.chmodSync(dest, sourceStat.mode | 0o755);
  fs.copyFileSync(licenseSource, path.join(destDir, LICENSE_NAME));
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
    sha256: digest
  };
  const manifestPath = path.join(destDir, MANIFEST_NAME);
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  log(`staged ${target.fileName} from ${pin.repository}@${pin.commit.slice(0, 12)} (sha256 ${digest.slice(0, 12)}…)`);
  return { ...manifest, path: dest, sourcePath: source, manifestPath, licensePath: path.join(destDir, LICENSE_NAME) };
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
  const digest = sha256(dest);
  const manifestPath = path.join(destDir, MANIFEST_NAME);
  if (!fs.existsSync(manifestPath)) {
    log(`staged ${target.fileName} has no ${MANIFEST_NAME}; verifying binary presence only (sha256 ${digest.slice(0, 12)}…)`);
    return {
      path: dest,
      manifestPath: null,
      licensePath,
      binary: target.fileName,
      platform,
      size: stat.size,
      sha256: digest,
      commit: null,
      version: null
    };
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
  log(`verified ${target.fileName} from ${pin.repository}@${pin.commit.slice(0, 12)} (sha256 ${digest.slice(0, 12)}…)`);
  return {
    ...manifest,
    path: dest,
    manifestPath,
    licensePath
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

function parseCli(argv = process.argv.slice(2)) {
  let mode = 'stage';
  if (argv.includes('--verify')) mode = 'verify';
  else if (argv.includes('--ensure')) mode = 'ensure';
  const platformArg = argv.find(arg => /^--platform=/.test(arg));
  const platform = platformArg ? platformArg.slice('--platform='.length) : process.platform;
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
  sha256,
  verifyPin,
  platformTarget,
  binaryName,
  resolveForkDir,
  resolveStageDir,
  verifyForkCheckout,
  stageRecordingEngine,
  verifyStagedRecordingEngine,
  ensureStagedRecordingEngine,
  parseCli
};
