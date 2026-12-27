// Stages the optional recording helper used by the FragLight sidecar for `hud: "match"` and `keys`:
// a pinned official Node.js executable, FragLight's `scripts/hud.cjs` snapshot, the vendored
// demoparser2 native parser behind an `@laihoe/demoparser2` shim, license notices and a SHA-256
// manifest. The FragLight checkout must be at the pinned commit in vendor/fraglight/PIN.json and
// scripts/hud.cjs must match the explicit hash pin in vendor/recording-helper/PIN.json, so fork
// bumps require an intentional helper hash update.
//
// Node.exe is resolved through scripts/node-vendor.js (build-time download into gitignored
// build/node/ or verified NODE_EXE); --verify never downloads. Linux staging is optional for local
// tests and uses the vendored Linux parser plus NODE_EXE/process.execPath.
//
//   node scripts/recording-helper.js --stage
//   node scripts/recording-helper.js --verify
//   node scripts/recording-helper.js --ensure
//   FRAGLIGHT_DIR=/path/to/FragLight node scripts/recording-helper.js --stage --platform win32
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { resolveForkDir, verifyForkCheckout } = require('./recording-engine');
const nodeVendor = require('./node-vendor');

const HELPER_PIN = require('../vendor/recording-helper/PIN.json');
const NODE_PIN = require('../vendor/node/PIN.json');
const FRAGLIGHT_PIN = require('../vendor/fraglight/PIN.json');

const MANIFEST_NAME = 'manifest.json';
const STAGE_DIR_NAME = path.join('build', 'recording-helper');
const HUD_SOURCE = 'scripts/hud.cjs';
const SHIM_PACKAGE = '@laihoe/demoparser2';
const LICENSE_NAMES = {
  node: 'LICENSE-NODE.txt',
  demoparser: 'LICENSE-DEMOPARSER2.txt',
  fraglight: 'LICENSE-FRAGLIGHT.txt'
};
const LICENSE_SOURCES = {
  node: path.join('vendor', 'node', 'LICENSE'),
  demoparser: path.join('vendor', 'demoparser2', 'LICENSE'),
  fraglight: path.join('vendor', 'fraglight', 'LICENSE')
};
const SHA256_RE = /^[0-9a-f]{64}$/;
const sha256Buffer = buf => crypto.createHash('sha256').update(buf).digest('hex');
const sha256 = file => sha256Buffer(fs.readFileSync(file));

function defaultRunGit(args) {
  return execFileSync('git', args, {
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  });
}
const toPosix = p => p.split(path.sep).join('/');
const fromRel = (dir, rel) => path.join(dir, ...String(rel).split('/'));

function verifyHelperPin(pin = HELPER_PIN, fraglightPin = FRAGLIGHT_PIN) {
  const fail = message => {
    throw new Error(`Invalid vendor/recording-helper/PIN.json: ${message}`);
  };
  if (!pin || typeof pin !== 'object' || Array.isArray(pin)) fail('expected an object');
  if (pin.schema !== 1) fail('schema must be 1');
  if (typeof pin.fraglightRepository !== 'string' || !/^[\w.-]+\/[\w.-]+$/.test(pin.fraglightRepository)) {
    fail('fraglightRepository must be owner/repo');
  }
  if (typeof pin.fraglightCommit !== 'string' || !/^[0-9a-f]{40}$/.test(pin.fraglightCommit)) {
    fail('fraglightCommit must be a full 40-character commit SHA');
  }
  if (pin.fraglightRepository !== fraglightPin.repository) {
    fail(
      `fraglightRepository (${pin.fraglightRepository}) does not match vendor/fraglight/PIN.json repository (${fraglightPin.repository})`
    );
  }
  if (pin.fraglightCommit !== fraglightPin.commit) {
    fail(
      `fraglightCommit (${pin.fraglightCommit}) does not match vendor/fraglight/PIN.json commit (${fraglightPin.commit}); update the helper pin and hud.cjs hash explicitly when bumping the FragLight pin`
    );
  }
  if (pin.hudSource !== HUD_SOURCE) fail(`hudSource must be ${HUD_SOURCE}`);
  if (typeof pin.hudLicense !== 'string' || !pin.hudLicense) fail('hudLicense is required');
  if (typeof pin.hudSha256 !== 'string' || !SHA256_RE.test(pin.hudSha256)) {
    fail('hudSha256 must be a 64-character lowercase SHA-256');
  }
  if (pin.nodePin !== 'vendor/node/PIN.json') fail('nodePin must be vendor/node/PIN.json');
  if (!pin.parser || typeof pin.parser !== 'object' || Array.isArray(pin.parser)) fail('parser must be an object');
  if (pin.parser.package !== SHIM_PACKAGE) fail(`parser.package must be ${SHIM_PACKAGE}`);
  if (typeof pin.parser.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(pin.parser.version)) {
    fail('parser.version must be an exact x.y.z version');
  }
  if (!pin.parser.win32) fail('parser.win32 target is required');
  for (const [platform, target] of Object.entries(pin.parser)) {
    if (platform === 'package' || platform === 'version') continue;
    if (!target || typeof target !== 'object' || Array.isArray(target)) {
      fail(`parser.${platform} must be an object`);
    }
    if (typeof target.platformPackage !== 'string' || !/^@[\w.-]+\/[\w.-]+$/.test(target.platformPackage)) {
      fail(`parser.${platform}.platformPackage must be a scoped package name`);
    }
    if (typeof target.fileName !== 'string' || !target.fileName.endsWith('.node')) {
      fail(`parser.${platform}.fileName must be a .node file name`);
    }
  }
  return pin;
}

function parserTarget(platform = process.platform, helperPin = HELPER_PIN) {
  const target = helperPin.parser?.[platform];
  if (!target || typeof target !== 'object' || platform === 'package' || platform === 'version') {
    const supported = Object.keys(helperPin.parser || {}).filter(key => key !== 'package' && key !== 'version');
    throw new Error(
      `No pinned recording helper parser target for platform "${platform}". Supported: ${supported.join(', ') || '(none)'}.`
    );
  }
  return {
    packageName: helperPin.parser.package,
    packageVersion: helperPin.parser.version,
    platformPackage: target.platformPackage,
    fileName: target.fileName
  };
}

function nodeFileName(platform = process.platform) {
  return platform === 'win32' ? 'node.exe' : 'node';
}

function resolveStageDir({ repoRoot = path.join(__dirname, '..'), stageDir } = {}) {
  return path.resolve(stageDir ? String(stageDir) : path.join(repoRoot, STAGE_DIR_NAME));
}

function parseSha256Sums(text) {
  const sums = {};
  for (const line of String(text).split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(trimmed);
    if (!match) continue;
    sums[match[2].trim()] = match[1].toLowerCase();
  }
  return sums;
}

function expectedParserSha256({ repoRoot = path.join(__dirname, '..'), fileName }) {
  const sumsPath = path.join(repoRoot, 'vendor', 'demoparser2', 'SHA256SUMS');
  if (!fs.existsSync(sumsPath) || !fs.statSync(sumsPath).isFile()) {
    throw new Error(`demoparser checksum file is missing: ${sumsPath}.`);
  }
  const sums = parseSha256Sums(fs.readFileSync(sumsPath, 'utf8'));
  const expected = sums[fileName];
  if (typeof expected !== 'string' || !SHA256_RE.test(expected)) {
    throw new Error(`vendor/demoparser2/SHA256SUMS has no entry for ${fileName}: ${sumsPath}.`);
  }
  return { sumsPath, sumsFile: 'vendor/demoparser2/SHA256SUMS', sha256: expected };
}

function expectedLayout(platform = process.platform, helperPin = HELPER_PIN) {
  const parser = parserTarget(platform, helperPin);
  return {
    parser,
    nodeFile: nodeFileName(platform),
    hudFile: HUD_SOURCE,
    shimIndex: `node_modules/${helperPin.parser.package}/index.js`,
    shimPackage: `node_modules/${helperPin.parser.package}/package.json`,
    parserPackage: `node_modules/${parser.platformPackage}/package.json`,
    parserBinary: `node_modules/${parser.platformPackage}/${parser.fileName}`,
    licenses: { ...LICENSE_NAMES }
  };
}

function listStagedFiles(dir) {
  const out = {};
  const walk = current => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      const rel = toPosix(path.relative(dir, full));
      if (rel === MANIFEST_NAME) continue;
      const stat = fs.statSync(full);
      out[rel] = { size: stat.size, sha256: sha256(full) };
    }
  };
  walk(dir);
  const sorted = {};
  for (const key of Object.keys(out).sort()) sorted[key] = out[key];
  return sorted;
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function requireFile(file, label) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    throw new Error(`${label} is missing: ${file}.`);
  }
  if (fs.statSync(file).size === 0) throw new Error(`${label} is empty: ${file}.`);
  return file;
}

async function resolveStageNode({
  repoRoot,
  platform,
  nodePin,
  env,
  nodeExe,
  ensureNode,
  log
}) {
  if (platform === 'win32') {
    if (!nodePin?.targets?.win32) throw new Error('vendor/node/PIN.json has no win32 target for the recording helper.');
    const target = nodePin.targets.win32;
    const ensure = typeof ensureNode === 'function' ? ensureNode : nodeVendor.ensureNodeExe;
    const info = await ensure({
      platform: 'win32',
      repoRoot,
      env,
      pin: nodePin,
      nodeExe,
      log
    });
    const file = path.resolve(String(info?.file || ''));
    if (!file || !fs.existsSync(file)) {
      throw new Error(`Node.js executable for the recording helper was not resolved (${target.fileName}).`);
    }
    nodeVendor.verifyNodeExe(file, { platform: 'win32', pin: nodePin });
    return {
      sourcePath: file,
      fileName: target.fileName || 'node.exe',
      version: nodePin.version,
      size: target.size,
      sha256: target.sha256,
      source: info?.source || 'cache',
      pinned: true,
      pinTarget: target
    };
  }
  const candidate = nodeExe || (env && env.NODE_EXE) || process.execPath;
  if (!candidate) {
    throw new Error(`No Node.js executable available for optional ${platform} recording helper staging (set NODE_EXE).`);
  }
  const file = path.resolve(String(candidate));
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    throw new Error(`Node.js executable for the recording helper was not found: ${file}.`);
  }
  const stat = fs.statSync(file);
  if (stat.size === 0) throw new Error(`Node.js executable for the recording helper is empty: ${file}.`);
  const isSystemNode = file === path.resolve(process.execPath);
  return {
    sourcePath: file,
    fileName: nodeFileName(platform),
    version: isSystemNode ? process.versions.node : 'unpinned',
    size: stat.size,
    sha256: sha256(file),
    source: nodeExe || (env && env.NODE_EXE) ? 'NODE_EXE' : 'process.execPath',
    pinned: false,
    pinTarget: null
  };
}

async function stageRecordingHelper({
  repoRoot = path.join(__dirname, '..'),
  stageDir,
  forkDir,
  env = process.env,
  platform = process.platform,
  helperPin = HELPER_PIN,
  fraglightPin = FRAGLIGHT_PIN,
  nodePin = NODE_PIN,
  runGit = defaultRunGit,
  ensureNode,
  nodeExe,
  log = () => {}
} = {}) {
  verifyHelperPin(helperPin, fraglightPin);
  const layout = expectedLayout(platform, helperPin);
  if (platform === 'win32') nodeVendor.verifyPin(nodePin);
  const root = path.resolve(repoRoot);
  const fork = resolveForkDir({ repoRoot: root, env, forkDir });
  verifyForkCheckout({ forkDir: fork, pin: fraglightPin, runGit });

  const hudSource = requireFile(fromRel(fork, helperPin.hudSource), `FragLight ${helperPin.hudSource}`);
  // Normalize CRLF so the pinned hash is identical on Windows and Linux checkouts.
  const hudContent = Buffer.from(fs.readFileSync(hudSource, 'utf8').replace(/\r\n/g, '\n'), 'utf8');
  const hudDigest = sha256Buffer(hudContent);
  if (hudDigest !== helperPin.hudSha256) {
    throw new Error(
      `FragLight ${helperPin.hudSource} checksum is ${hudDigest}, expected vendor/recording-helper/PIN.json hudSha256 ${helperPin.hudSha256}. Update the helper pin explicitly when bumping the FragLight pin.`
    );
  }

  const parserSource = requireFile(
    path.join(root, 'vendor', 'demoparser2', layout.parser.fileName),
    `demoparser binary ${layout.parser.fileName}`
  );
  const parserSums = expectedParserSha256({ repoRoot: root, fileName: layout.parser.fileName });
  const parserDigest = sha256(parserSource);
  if (parserDigest !== parserSums.sha256) {
    throw new Error(
      `Vendored demoparser binary checksum mismatch for ${layout.parser.fileName}: got ${parserDigest}, expected ${parserSums.sha256} from ${parserSums.sumsFile}.`
    );
  }
  const licenseSources = {};
  for (const [key, rel] of Object.entries(LICENSE_SOURCES)) {
    licenseSources[key] = requireFile(path.join(root, rel), `${toPosix(rel)} license`);
  }

  const node = await resolveStageNode({ repoRoot: root, platform, nodePin, env, nodeExe, ensureNode, log });

  const destDir = resolveStageDir({ repoRoot: root, stageDir });
  fs.rmSync(destDir, { recursive: true, force: true });
  fs.mkdirSync(destDir, { recursive: true });

  const nodeDest = fromRel(destDir, node.fileName);
  fs.copyFileSync(node.sourcePath, nodeDest);
  if (platform !== 'win32') fs.chmodSync(nodeDest, fs.statSync(node.sourcePath).mode | 0o755);

  const hudDest = fromRel(destDir, layout.hudFile);
  fs.mkdirSync(path.dirname(hudDest), { recursive: true });
  fs.writeFileSync(hudDest, hudContent);

  const parserDest = fromRel(destDir, layout.parserBinary);
  fs.mkdirSync(path.dirname(parserDest), { recursive: true });
  fs.copyFileSync(parserSource, parserDest);

  writeJson(fromRel(destDir, layout.parserPackage), {
    name: layout.parser.platformPackage,
    version: layout.parser.packageVersion,
    main: layout.parser.fileName,
    license: 'MIT'
  });
  writeJson(fromRel(destDir, layout.shimPackage), {
    name: layout.parser.packageName,
    version: layout.parser.packageVersion,
    main: 'index.js',
    license: 'MIT'
  });
  const shimIndex = fromRel(destDir, layout.shimIndex);
  fs.mkdirSync(path.dirname(shimIndex), { recursive: true });
  fs.writeFileSync(shimIndex, `module.exports = require('${layout.parser.platformPackage}');\n`);

  for (const [key, rel] of Object.entries(LICENSE_SOURCES)) {
    fs.copyFileSync(licenseSources[key], fromRel(destDir, LICENSE_NAMES[key]));
  }

  const files = listStagedFiles(destDir);
  const manifest = {
    schema: 1,
    platform,
    helper: {
      fraglightRepository: helperPin.fraglightRepository,
      fraglightCommit: helperPin.fraglightCommit,
      hudSource: helperPin.hudSource,
      hudLicense: helperPin.hudLicense,
      hudSha256: helperPin.hudSha256
    },
    fraglight: {
      repository: fraglightPin.repository,
      commit: fraglightPin.commit
    },
    node: {
      file: node.fileName,
      version: node.version,
      size: node.size,
      sha256: node.sha256,
      source: node.source,
      pinned: node.pinned,
      ...(node.pinned && node.pinTarget
        ? { pin: helperPin.nodePin, url: node.pinTarget.url, arch: node.pinTarget.arch }
        : {})
    },
    parser: {
      package: layout.parser.packageName,
      version: layout.parser.packageVersion,
      platformPackage: layout.parser.platformPackage,
      binary: layout.parserBinary,
      fileName: layout.parser.fileName,
      size: files[layout.parserBinary].size,
      sha256: files[layout.parserBinary].sha256,
      sumsFile: parserSums.sumsFile,
      expectedSha256: parserSums.sha256
    },
    hud: {
      file: layout.hudFile,
      size: files[layout.hudFile].size,
      sha256: files[layout.hudFile].sha256,
      pinnedSha256: helperPin.hudSha256
    },
    licenses: { ...LICENSE_NAMES },
    files
  };
  const manifestPath = path.join(destDir, MANIFEST_NAME);
  writeJson(manifestPath, manifest);
  log(
    `staged recording helper (${platform}) node ${node.fileName} (${node.version}, sha256 ${files[node.fileName].sha256.slice(0, 12)}…), ` +
      `scripts/hud.cjs (sha256 ${files[layout.hudFile].sha256.slice(0, 12)}…), parser ${layout.parser.fileName}`
  );
  return {
    ...manifest,
    stageDir: destDir,
    manifestPath,
    nodePath: nodeDest,
    hudPath: hudDest,
    parserPath: parserDest,
    parserDir: destDir
  };
}

function verifyStagedRecordingHelper({
  repoRoot = path.join(__dirname, '..'),
  stageDir,
  platform = process.platform,
  helperPin = HELPER_PIN,
  fraglightPin = FRAGLIGHT_PIN,
  nodePin = NODE_PIN,
  log = () => {}
} = {}) {
  verifyHelperPin(helperPin, fraglightPin);
  const layout = expectedLayout(platform, helperPin);
  const root = path.resolve(repoRoot);
  const dir = resolveStageDir({ repoRoot: root, stageDir });
  const hint = `Run node scripts/recording-helper.js --stage (no download is performed by --verify).`;
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    throw new Error(`Recording helper is not staged: ${dir} is missing. ${hint}`);
  }
  const manifestPath = path.join(dir, MANIFEST_NAME);
  if (!fs.existsSync(manifestPath) || !fs.statSync(manifestPath).isFile()) {
    throw new Error(`Staged recording helper manifest is missing: ${manifestPath}. ${hint}`);
  }
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    throw new Error(`Staged recording helper manifest is unreadable: ${manifestPath}. ${hint}`);
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error(`Staged recording helper manifest is invalid: ${manifestPath}.`);
  }
  if (manifest.schema !== 1) {
    throw new Error(`Staged recording helper manifest has unsupported schema ${manifest.schema ?? '(missing)'}: ${manifestPath}. ${hint}`);
  }
  if (manifest.platform !== platform) {
    throw new Error(
      `Staged recording helper is for platform ${manifest.platform || '(missing)'}, expected ${platform}. ${hint}`
    );
  }
  if (manifest.fraglight?.commit !== fraglightPin.commit) {
    throw new Error(
      `Staged recording helper is from FragLight commit ${manifest.fraglight?.commit || '(missing)'}, expected pinned commit ${fraglightPin.commit}. ${hint}`
    );
  }
  if (!manifest.files || typeof manifest.files !== 'object' || Array.isArray(manifest.files)) {
    throw new Error(`Staged recording helper manifest is missing the file list: ${manifestPath}. ${hint}`);
  }

  const expectedFiles = [
    layout.nodeFile,
    layout.hudFile,
    layout.shimIndex,
    layout.shimPackage,
    layout.parserPackage,
    layout.parserBinary,
    ...Object.values(LICENSE_NAMES)
  ];
  for (const rel of expectedFiles) {
    const file = fromRel(dir, rel);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile() || fs.statSync(file).size === 0) {
      throw new Error(`Staged recording helper file is missing or empty: ${file}. ${hint}`);
    }
    if (!manifest.files[rel] || typeof manifest.files[rel] !== 'object') {
      throw new Error(`Staged recording helper manifest is missing file entry ${rel}. ${hint}`);
    }
  }

  for (const [rel, expected] of Object.entries(manifest.files)) {
    const file = path.resolve(dir, ...String(rel).split('/'));
    if (file !== dir && !file.startsWith(dir + path.sep)) {
      throw new Error(`Staged recording helper manifest has an unsafe file path: ${rel}.`);
    }
    if (!fs.existsSync(file) || !fs.statSync(file).isFile() || fs.statSync(file).size === 0) {
      throw new Error(`Staged recording helper file is missing or empty: ${file}. ${hint}`);
    }
    const actualSize = fs.statSync(file).size;
    const actualSha = sha256(file);
    if (expected.size !== actualSize || expected.sha256 !== actualSha) {
      throw new Error(
        `Staged recording helper checksum mismatch for ${rel}: expected sha256 ${expected.sha256} (size ${expected.size}), got ${actualSha} (size ${actualSize}). ${hint}`
      );
    }
  }

  const hudFile = fromRel(dir, layout.hudFile);
  const hudSha = sha256(hudFile);
  if (!manifest.hud || manifest.hud.file !== layout.hudFile) {
    throw new Error(`Staged recording helper manifest has invalid hud metadata: ${manifestPath}. ${hint}`);
  }
  if (manifest.hud.sha256 !== hudSha || manifest.hud.pinnedSha256 !== helperPin.hudSha256) {
    throw new Error(
      `Staged recording helper ${layout.hudFile} does not match the pinned hash: staged ${hudSha}, manifest ${manifest.hud.sha256 || '(missing)'}, pinned ${helperPin.hudSha256}. ${hint}`
    );
  }
  if (hudSha !== helperPin.hudSha256) {
    throw new Error(
      `Staged recording helper ${layout.hudFile} checksum mismatch: got ${hudSha}, expected pinned ${helperPin.hudSha256} from vendor/recording-helper/PIN.json. ${hint}`
    );
  }

  const parserFile = fromRel(dir, layout.parserBinary);
  const parserSha = sha256(parserFile);
  if (!manifest.parser || manifest.parser.binary !== layout.parserBinary || manifest.parser.fileName !== layout.parser.fileName) {
    throw new Error(`Staged recording helper manifest has invalid parser metadata: ${manifestPath}. ${hint}`);
  }
  const parserSums = expectedParserSha256({ repoRoot: root, fileName: layout.parser.fileName });
  if (parserSha !== parserSums.sha256) {
    throw new Error(
      `Staged recording helper parser checksum mismatch for ${layout.parser.fileName}: got ${parserSha}, expected ${parserSums.sha256} from ${parserSums.sumsFile}. ${hint}`
    );
  }
  if (manifest.parser.sha256 !== parserSha || manifest.parser.expectedSha256 !== parserSums.sha256) {
    throw new Error(
      `Staged recording helper manifest parser checksum does not match ${parserSums.sumsFile}: manifest ${manifest.parser.sha256 || '(missing)'} / expected ${manifest.parser.expectedSha256 || '(missing)'}, staged ${parserSha}. ${hint}`
    );
  }

  const nodeFile = fromRel(dir, layout.nodeFile);
  const nodeSha = sha256(nodeFile);
  const nodeSize = fs.statSync(nodeFile).size;
  if (!manifest.node || manifest.node.file !== layout.nodeFile) {
    throw new Error(`Staged recording helper manifest has invalid node metadata: ${manifestPath}. ${hint}`);
  }
  if (manifest.node.size !== nodeSize || manifest.node.sha256 !== nodeSha) {
    throw new Error(
      `Staged recording helper Node.js checksum mismatch for ${layout.nodeFile}: expected sha256 ${manifest.node.sha256} (size ${manifest.node.size}), got ${nodeSha} (size ${nodeSize}). ${hint}`
    );
  }
  if (platform === 'win32') {
    if (!nodePin?.targets?.win32) throw new Error('vendor/node/PIN.json has no win32 target.');
    const target = nodePin.targets.win32;
    if (manifest.node.file !== target.fileName) {
      throw new Error(
        `Staged recording helper Node.js file is ${manifest.node.file}, expected pinned ${target.fileName}. ${hint}`
      );
    }
    if (nodeSize !== target.size || nodeSha !== target.sha256) {
      throw new Error(
        `Staged recording helper Node.js does not match vendor/node/PIN.json (${nodePin.version}): staged sha256 ${nodeSha} (size ${nodeSize}), pinned ${target.sha256} (size ${target.size}). ${hint}`
      );
    }
    if (manifest.node.version !== nodePin.version || manifest.node.pinned !== true) {
      throw new Error(
        `Staged recording helper Node.js metadata does not match pinned version ${nodePin.version}. ${hint}`
      );
    }
  }

  log(
    `verified recording helper (${platform}, node ${manifest.node.version}, hud ${hudSha.slice(0, 12)}…, parser ${parserSha.slice(0, 12)}…)`
  );
  return {
    ...manifest,
    stageDir: dir,
    manifestPath,
    nodePath: nodeFile,
    hudPath: hudFile,
    parserPath: parserFile,
    parserDir: dir
  };
}

async function ensureStagedRecordingHelper({
  repoRoot = path.join(__dirname, '..'),
  stageDir,
  forkDir,
  env = process.env,
  platform = process.platform,
  helperPin = HELPER_PIN,
  fraglightPin = FRAGLIGHT_PIN,
  nodePin = NODE_PIN,
  runGit = defaultRunGit,
  ensureNode,
  nodeExe,
  requireHelper = platform === 'win32',
  log = () => {}
} = {}) {
  const options = {
    repoRoot,
    stageDir,
    forkDir,
    env,
    platform,
    helperPin,
    fraglightPin,
    nodePin,
    runGit,
    ensureNode,
    nodeExe,
    log
  };
  let verifyError;
  try {
    return verifyStagedRecordingHelper(options);
  } catch (error) {
    verifyError = error;
  }
  try {
    return await stageRecordingHelper(options);
  } catch (stageError) {
    if (requireHelper) {
      throw new Error(
        `Recording helper is required for packaging (${platform}): ${stageError.message}`
      );
    }
    log(
      `recording helper not staged (${stageError.message}); continuing without the helper for ${platform} (${verifyError.message})`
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
  if (!['win32', 'linux'].includes(platform)) {
    throw new Error(`Unsupported platform "${platform}". Supported: win32, linux.`);
  }
  return { mode, platform };
}

if (require.main === module) {
  (async () => {
    const { mode, platform } = parseCli();
    const log = message => console.log(`recording-helper: ${message}`);
    const opts = { platform, log };
    const result =
      mode === 'verify'
        ? verifyStagedRecordingHelper(opts)
        : mode === 'ensure'
          ? await ensureStagedRecordingHelper({ ...opts, requireHelper: false })
          : await stageRecordingHelper(opts);
    if (!result) {
      console.log(`recording-helper: no staged helper for ${platform}`);
      process.exit(0);
    }
    console.log(
      `recording-helper: ${result.stageDir} (${platform}, node ${result.node?.version || '?'}, parser ${result.parser?.fileName || '?'})`
    );
  })().catch(error => {
    console.error(`recording-helper: ${error.message}`);
    process.exit(1);
  });
}

module.exports = {
  HELPER_PIN,
  NODE_PIN,
  FRAGLIGHT_PIN,
  MANIFEST_NAME,
  STAGE_DIR_NAME,
  HUD_SOURCE,
  LICENSE_NAMES,
  LICENSE_SOURCES,
  sha256,
  parseSha256Sums,
  verifyHelperPin,
  parserTarget,
  nodeFileName,
  resolveStageDir,
  expectedParserSha256,
  expectedLayout,
  listStagedFiles,
  stageRecordingHelper,
  verifyStagedRecordingHelper,
  ensureStagedRecordingHelper,
  parsePlatformArg,
  parseCli
};
