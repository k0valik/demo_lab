#!/usr/bin/env node
// Offline validation/drift checker for the unified runtime-dependency manifest
// (`vendor/runtime-dependencies/PIN.json`) against the authoritative per-component pins,
// workflows, package metadata and the pinned Gegenschlag mirror. Read-only; no network.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { validateManifest, diffManifests } = require('../src/lib/runtimeDependencyManifest');
const recordingAssetPins = require('../src/lib/recordingAssetPins');

const ROOT = path.resolve(__dirname, '..');
const MANIFEST_REL = path.join('vendor', 'runtime-dependencies', 'PIN.json');

// Authoring sources composed into the unified manifest. Each row is validated by an exact
// comparator below on every `--validate` run (pnpm check, CI, release workflow), so the composed
// manifest cannot drift from its sub-pins. Retiring a sub-pin requires updating its consumers
// (packaging/build scripts, maintainer checks, tests) deliberately; see fork_docs/runtime-dependencies.md.
const DERIVATION_SOURCES = Object.freeze([
  {
    source: 'vendor/recording-assets/PIN.json',
    feeds: ['hlae', 'ffmpeg'],
    validator: 'compareRecordingAssetsPin',
    consumers: ['src/lib/recordingAssetPins.js', 'scripts/check-recording-assets.js']
  },
  {
    source: 'vendor/fraglight/PIN.json',
    feeds: ['fraglight-engine', 'pov-hook'],
    validator: 'compareFraglightPin',
    consumers: ['scripts/recording-engine.js', 'scripts/check-fraglight-contract.js']
  },
  {
    source: 'vendor/recording-helper/PIN.json',
    feeds: ['recording-helper'],
    validator: 'compareFraglightPin',
    consumers: ['scripts/recording-helper.js']
  },
  {
    source: 'vendor/node/PIN.json',
    feeds: ['recording-helper'],
    validator: 'compareFraglightPin',
    consumers: ['scripts/node-vendor.js', 'scripts/recording-helper.js']
  },
  {
    source: 'vendor/demoparser2/{BASE_COMMIT,SHA256SUMS}',
    feeds: ['demoparser2'],
    validator: 'compareDemoparserPin',
    consumers: ['src/lib/parserAdapter.js', 'scripts/recording-helper.js']
  },
  {
    source: 'vendor/gegenschlag/PIN.json',
    feeds: ['gegenschlag-engine', 'obs', 'ocr-small', 'ocr-medium', 'ocr-mnn'],
    validator: 'compareSupplementalPins',
    consumers: ['tests/fixtures/gegenschlag-contract/', 'scripts/check-cross-repo-contracts.js']
  }
]);

const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
const stable = value =>
  JSON.stringify(
    Array.isArray(value)
      ? value.map(stable)
      : isObject(value)
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map(key => [key, stable(value[key])])
          )
        : value
  );

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function findDep(manifest, id) {
  return (manifest.dependencies || []).find(dep => dep.id === id) || null;
}

function diff(errors, label, expected, actual) {
  if (stable(expected) !== stable(actual)) {
    errors.push(`${label}: expected ${JSON.stringify(expected)} vs ${JSON.stringify(actual)}`);
  }
}

function platformKeys(platform) {
  return platform === 'win32' ? 'win32-x64' : platform === 'linux' ? 'linux-x64' : platform;
}

function compareFraglightPin(manifest, { fragPin, helperPin, nodePin }) {
  const errors = [];
  const frag = findDep(manifest, 'fraglight-engine');
  if (!frag) errors.push('manifest missing fraglight-engine');
  else {
    diff(errors, 'fraglight-engine.pin.version', fragPin.version, frag.pin?.version);
    diff(errors, 'fraglight-engine.pin.commit', fragPin.commit, frag.pin?.commit);
    diff(errors, 'fraglight-engine.pin.protocol', fragPin.protocol, frag.pin?.protocol);
    diff(errors, 'fraglight-engine.pin.features', fragPin.features, frag.pin?.features);
    diff(errors, 'fraglight-engine.source', fragPin.source, frag.source);
    diff(errors, 'fraglight-engine.license', fragPin.license, frag.license);
    diff(errors, 'fraglight-engine.probe.expectProtocol', fragPin.protocol, frag.probe?.expectProtocol);
    diff(errors, 'fraglight-engine.probe.expectFeatures', fragPin.features, frag.probe?.expectFeatures);
    diff(errors, 'fraglight-engine.target path', 'resources/recording-engine/fraglight-engine.exe', frag.targets?.['win32-x64']?.path);
  }
  const pov = findDep(manifest, 'pov-hook');
  if (!pov) errors.push('manifest missing pov-hook');
  else {
    if (!/^[0-9a-f]{64}$/.test(pov.targets?.['win32-x64']?.sha256 || '')) errors.push('pov-hook sha256 invalid');
    if (pov.targets?.['win32-x64']?.path !== 'resources/recording-engine/pov/AfxHookSource2.dll') {
      errors.push('pov-hook target path must be resources/recording-engine/pov/AfxHookSource2.dll');
    }
  }
  const helper = findDep(manifest, 'recording-helper');
  if (!helper) errors.push('manifest missing recording-helper');
  else {
    diff(errors, 'recording-helper.pin.version', nodePin.version, helper.pin?.version);
    diff(errors, 'recording-helper.pin.commit', helperPin.fraglightCommit, helper.pin?.commit);
    diff(errors, 'recording-helper.pin.hudSha256', helperPin.hudSha256, helper.pin?.hudSha256);
    diff(errors, 'recording-helper.pin.nodeSha256', nodePin.targets?.win32?.sha256, helper.pin?.nodeSha256);
    diff(errors, 'recording-helper.pin.nodeSize', nodePin.targets?.win32?.size, helper.pin?.nodeSize);
    diff(errors, 'recording-helper.source', nodePin.source, helper.source);
    if (helperPin.fraglightRepository !== fragPin.repository) {
      errors.push('vendor/recording-helper/PIN.json fraglightRepository does not match vendor/fraglight/PIN.json');
    }
    if (helperPin.nodePin !== 'vendor/node/PIN.json') errors.push('vendor/recording-helper/PIN.json nodePin must be vendor/node/PIN.json');
  }
  return errors;
}

function compareRecordingAssetsPin(manifest, assetPin) {
  const errors = [];
  const pinErrors = recordingAssetPins.validateManifest(assetPin);
  for (const error of pinErrors) errors.push(`vendor/recording-assets/PIN.json: ${error}`);

  const hlae = findDep(manifest, 'hlae');
  if (!hlae) errors.push('manifest missing hlae');
  else {
    diff(errors, 'hlae.pin.version', assetPin.hlae.version, hlae.pin?.version);
    diff(errors, 'hlae.pin.tag', assetPin.hlae.version, hlae.pin?.tag);
    diff(errors, 'hlae.source', assetPin.hlae.source, hlae.source);
    diff(errors, 'hlae.license', assetPin.hlae.license, hlae.license);
    const target = hlae.targets?.['win32-x64'] || {};
    diff(errors, 'hlae.target.url', assetPin.hlae.url, target.url);
    diff(errors, 'hlae.target.size', assetPin.hlae.size, target.size);
    diff(errors, 'hlae.target.sha256', assetPin.hlae.sha256, target.sha256);
    diff(errors, 'hlae.target.files', assetPin.hlae.files, target.files);
    if (target.archive !== 'zip') errors.push('hlae.target.archive must be zip');
    if (target.executable !== 'HLAE.exe') errors.push('hlae.target.executable must be HLAE.exe');
    diff(errors, 'hlae.managedDir', 'hlae', hlae.managedDir);
  }

  const ffmpeg = findDep(manifest, 'ffmpeg');
  if (!ffmpeg) errors.push('manifest missing ffmpeg');
  else {
    const expectedTag = assetPin.ffmpeg.source.split('/tag/')[1];
    diff(errors, 'ffmpeg.pin.version', assetPin.ffmpeg.version, ffmpeg.pin?.version);
    diff(errors, 'ffmpeg.pin.tag', expectedTag, ffmpeg.pin?.tag);
    diff(errors, 'ffmpeg.source', assetPin.ffmpeg.source, ffmpeg.source);
    diff(errors, 'ffmpeg.license', assetPin.ffmpeg.license, ffmpeg.license);
    for (const platform of ['win32', 'linux']) {
      const pinAsset = assetPin.ffmpeg.assets[platform];
      const target = ffmpeg.targets?.[platformKeys(platform)] || {};
      diff(errors, `ffmpeg.${platform}.url`, pinAsset.url, target.url);
      diff(errors, `ffmpeg.${platform}.size`, pinAsset.size, target.size);
      diff(errors, `ffmpeg.${platform}.sha256`, pinAsset.sha256, target.sha256);
      diff(errors, `ffmpeg.${platform}.root`, pinAsset.root, target.root);
      diff(errors, `ffmpeg.${platform}.executable`, pinAsset.executable, target.executable);
      diff(errors, `ffmpeg.${platform}.files`, pinAsset.files, target.files);
      if (target.archive !== pinAsset.archive.split('.').slice(1).join('.')) {
        errors.push(`ffmpeg.${platform}.archive should be ${pinAsset.archive.split('.').slice(1).join('.')}`);
      }
    }
    diff(errors, 'ffmpeg.managedDir', 'ffmpeg', ffmpeg.managedDir);
  }
  return errors;
}

function compareDemoparserPin(manifest, { baseCommit, sumsText, packageJson, files }) {
  const errors = [];
  const dep = findDep(manifest, 'demoparser2');
  if (!dep) return ['manifest missing demoparser2'];
  diff(errors, 'demoparser2.pin.commit', baseCommit, dep.pin?.commit);
  const pkgVersion = packageJson?.dependencies?.['@laihoe/demoparser2'];
  if (pkgVersion) diff(errors, 'demoparser2.pin.version', pkgVersion, dep.pin?.version);
  const sums = Object.fromEntries(
    String(sumsText)
      .trim()
      .split(/\r?\n/)
      .map(line => line.trim().split(/\s+/))
      .filter(parts => parts.length >= 2)
      .map(([hash, name]) => [name, hash])
  );
  for (const [key, file, expectedName] of [
    ['win32-x64', 'demoparser2.win32-x64-msvc.node', 'demoparser2.win32-x64-msvc.node'],
    ['linux-x64', 'demoparser2.linux-x64-gnu.node', 'demoparser2.linux-x64-gnu.node']
  ]) {
    const target = dep.targets?.[key] || {};
    diff(errors, `demoparser2.${key}.path`, `vendor/demoparser2/${file}`, target.path);
    diff(errors, `demoparser2.${key}.sha256`, sums[expectedName], target.sha256);
    if (files?.[key]) {
      diff(errors, `demoparser2.${key}.file.sha256`, target.sha256, files[key].sha256);
      diff(errors, `demoparser2.${key}.file.size`, target.size, files[key].size);
    }
  }
  return errors;
}

// Geometry has no separate hardcoded pin anymore: the unified manifest is the single source of
// truth. This comparator validates its internal consistency (official awpy-data origin, tag-prefixed
// URL, identical archive size/SHA-256 per platform, safe layout, optional built-in download) and,
// when `geometryRelease` is supplied, compares against that expected descriptor (used by drift tests
// and maintainer pin bumps).
function compareGeometryPin(manifest, geometryRelease = null) {
  const errors = [];
  const dep = findDep(manifest, 'geometry');
  if (!dep) return ['manifest missing geometry'];
  const origin = 'awpy-data';
  const prefix = 'https://github.com/pnxenopoulos/awpy-data/releases/download/';
  if (dep.origin !== origin) errors.push(`geometry.origin must be ${origin}`);
  if (dep.delivery !== 'download') errors.push('geometry.delivery must be download');
  if (dep.executor !== 'builtin-download') errors.push('geometry.executor must be builtin-download');
  if (dep.optional !== true) errors.push('geometry must be optional');
  if (dep.managedDir !== 'geometry') errors.push('geometry.managedDir must be geometry');
  if (dep.pin?.repository !== 'pnxenopoulos/awpy-data') errors.push('geometry.pin.repository must be pnxenopoulos/awpy-data');
  if (!dep.pin?.tag || dep.pin?.tag !== dep.pin?.version) errors.push('geometry.pin.tag must equal geometry.pin.version');
  const expectedSource = `https://github.com/pnxenopoulos/awpy-data/releases/tag/${dep.pin?.tag}`;
  diff(errors, 'geometry.source', expectedSource, dep.source);
  const targets = ['win32-x64', 'linux-x64'].map(key => [key, dep.targets?.[key] || {}]);
  for (const [key, target] of targets) {
    diff(errors, `geometry.${key}.url`, `${prefix}${dep.pin?.tag}/geometry.zip`, target.url);
    if (target.archive !== 'zip') errors.push(`geometry.${key}.archive must be zip`);
    if (!Array.isArray(target.files) || !target.files.length) errors.push(`geometry.${key}.files must list required meshes`);
  }
  const [firstKey, first] = targets[0];
  for (const [key, target] of targets.slice(1)) {
    diff(errors, `geometry.${key}.size`, first.size, target.size);
    diff(errors, `geometry.${key}.sha256`, first.sha256, target.sha256);
    diff(errors, `geometry.${key}.files`, first.files, target.files);
  }
  if (!Number.isSafeInteger(first.size) || first.size <= 0) errors.push(`geometry.${firstKey}.size must be a positive integer`);
  if (!/^[0-9a-f]{64}$/.test(String(first.sha256 || ''))) errors.push(`geometry.${firstKey}.sha256 must be a lowercase 64-char digest`);
  if (geometryRelease) {
    diff(errors, 'geometry.pin.version', geometryRelease.tag, dep.pin?.version);
    diff(errors, 'geometry.pin.tag', geometryRelease.tag, dep.pin?.tag);
    diff(errors, 'geometry.source', geometryRelease.source || `https://github.com/pnxenopoulos/awpy-data/releases/tag/${geometryRelease.tag}`, dep.source);
    for (const [key, target] of targets) {
      diff(errors, `geometry.${key}.url`, geometryRelease.geometryUrl, target.url);
      diff(errors, `geometry.${key}.size`, geometryRelease.geometrySize, target.size);
      diff(errors, `geometry.${key}.sha256`, geometryRelease.geometrySha256, target.sha256);
    }
  }
  return [...new Set(errors)];
}

function compareGegenschlagPin(gegPin, { sync, mirrorFiles } = {}) {
  const errors = [];
  if (!isObject(gegPin)) return ['vendor/gegenschlag/PIN.json must be an object'];
  if (gegPin.repository !== 'k0vaclanker/Gegenschlag') errors.push('vendor/gegenschlag/PIN.json repository must be k0vaclanker/Gegenschlag');
  if (gegPin.source !== `https://github.com/${gegPin.repository}`) errors.push('vendor/gegenschlag/PIN.json source mismatch');
  if (!/^[0-9a-f]{40}$/.test(gegPin.commit || '')) errors.push('vendor/gegenschlag/PIN.json commit must be a full 40-char SHA');
  if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(gegPin.version || '')) errors.push('vendor/gegenschlag/PIN.json version must be exact x.y.z');
  if (gegPin.engine !== 'gegenschlag-engine') errors.push('vendor/gegenschlag/PIN.json engine must be gegenschlag-engine');
  if (!Number.isInteger(gegPin.protocol)) errors.push('vendor/gegenschlag/PIN.json protocol must be an integer');
  if (typeof gegPin.rulesetVersion !== 'string' || !gegPin.rulesetVersion) errors.push('vendor/gegenschlag/PIN.json rulesetVersion required');
  if (gegPin.license !== 'MIT') errors.push('vendor/gegenschlag/PIN.json license must be MIT');
  if (!Array.isArray(gegPin.features) || !gegPin.features.length || new Set(gegPin.features).size !== gegPin.features.length) {
    errors.push('vendor/gegenschlag/PIN.json features must be a unique non-empty list');
  }
  if (gegPin.rustToolchain !== '1.100.1') errors.push('vendor/gegenschlag/PIN.json rustToolchain must be 1.100.1');
  if (gegPin.contractFile !== 'contracts/demolab-contract.json') errors.push('vendor/gegenschlag/PIN.json contractFile must be contracts/demolab-contract.json');
  for (const key of ['expectedVersion', 'expectedWebSocketVersion']) {
    if (!gegPin.obs?.[key]) errors.push(`vendor/gegenschlag/PIN.json obs.${key} required`);
  }
  if (gegPin.ocr?.modelPinsFile !== 'scripts/ocr/MODEL_PINS.json') errors.push('vendor/gegenschlag/PIN.json ocr.modelPinsFile must be scripts/ocr/MODEL_PINS.json');
  if (!gegPin.ocr?.ocrRsCommit || !gegPin.ocr?.mnn?.sha256) errors.push('vendor/gegenschlag/PIN.json ocr pins incomplete');
  for (const platform of ['win32-x64', 'linux-x64']) {
    if (!gegPin.release?.assets?.[platform]?.name) errors.push(`vendor/gegenschlag/PIN.json release asset missing for ${platform}`);
  }
  if (sync) {
    if (sync.engineCommit !== gegPin.commit) {
      errors.push(`Gegenschlag mirror SYNC.json engineCommit ${sync.engineCommit} != pin commit ${gegPin.commit}`);
    }
    if (!Array.isArray(sync.files) || !sync.files.includes('SYNC.json')) errors.push('Gegenschlag mirror SYNC.json files list invalid');
    else if (mirrorFiles) {
      const expected = [...mirrorFiles].sort();
      const actual = [...sync.files].sort();
      diff(errors, 'Gegenschlag mirror SYNC.json files', expected, actual);
    }
  } else {
    errors.push('Gegenschlag mirror SYNC.json missing');
  }
  return errors;
}

function compareSupplementalPins(manifest, gegPin) {
  const errors = [];
  if (!isObject(gegPin)) return ['vendor/gegenschlag/PIN.json must be an object for supplemental pin validation'];
  const find = id => (manifest.dependencies || []).find(dep => dep.id === id) || null;
  const geg = find('gegenschlag-engine');
  if (!geg) errors.push('manifest missing gegenschlag-engine');
  else {
    diff(errors, 'gegenschlag-engine.pin.version', gegPin.version, geg.pin?.version);
    diff(errors, 'gegenschlag-engine.pin.commit', gegPin.commit, geg.pin?.commit);
    diff(errors, 'gegenschlag-engine.pin.repository', gegPin.repository, geg.pin?.repository);
    diff(errors, 'gegenschlag-engine.source', gegPin.source, geg.source);
    diff(errors, 'gegenschlag-engine.license', gegPin.license, geg.license);
    diff(errors, 'gegenschlag-engine.probe.expectVersion', gegPin.version, geg.probe?.expectVersion);
    diff(errors, 'gegenschlag-engine.probe.expectProtocol', gegPin.protocol, geg.probe?.expectProtocol);
    for (const feature of ['gsi', 'sessions', 'economy-ledger']) {
      if (!geg.probe?.expectFeatures?.includes(feature)) {
        errors.push(`gegenschlag-engine.probe.expectFeatures missing ${feature}`);
      }
      if (!Array.isArray(gegPin.features) || !gegPin.features.includes(feature)) {
        errors.push(`vendor/gegenschlag/PIN.json features missing ${feature}`);
      }
    }
  }
  const obs = find('obs');
  if (!obs) errors.push('manifest missing obs');
  else {
    diff(errors, 'obs.pin.version', gegPin.obs?.expectedVersion, obs.pin?.version);
    diff(errors, 'obs.probe.expectVersion', gegPin.obs?.expectedVersion, obs.probe?.expectVersion);
    if (obs.source !== `https://github.com/obsproject/obs-studio/releases/tag/${gegPin.obs?.expectedVersion}`) {
      errors.push('obs.source must point at the expected official OBS release tag');
    }
  }
  for (const [id, model] of [
    ['ocr-small', gegPin.ocr?.models?.small],
    ['ocr-medium', gegPin.ocr?.models?.medium]
  ]) {
    const dep = find(id);
    if (!dep) errors.push(`manifest missing ${id}`);
    else {
      diff(errors, `${id}.pin.commit`, gegPin.ocr?.ocrRsCommit, dep.pin?.commit);
      if (!gegPin.ocr?.ocrRsCommit || !String(dep.source || '').includes(gegPin.ocr.ocrRsCommit)) {
        errors.push(`${id}.source must reference the pinned ocr-rs commit`);
      }
      const expectedFiles = ['det', 'rec', 'charset'].map(kind => model?.[kind]?.path).filter(Boolean);
      const requiredFiles = dep.targets?.['win32-x64']?.probe?.requiredFiles || [];
      diff(errors, `${id}.probe.requiredFiles`, expectedFiles, requiredFiles);
    }
  }
  const mnn = find('ocr-mnn');
  if (!mnn) errors.push('manifest missing ocr-mnn');
  else diff(errors, 'ocr-mnn.pin.version', gegPin.ocr?.mnn?.version, mnn.pin?.version);
  return errors;
}

function compareGegenschlagContractSnapshot(gegPin, contract) {
  const errors = [];
  if (!isObject(contract)) return ['Gegenschlag contract snapshot missing'];
  for (const key of ['engine', 'version', 'protocol', 'rulesetVersion', 'license', 'repository', 'features', 'obs', 'ocr']) {
    if (key === 'repository') {
      diff(errors, 'Gegenschlag contract.repository', gegPin.source, contract.repository);
      continue;
    }
    diff(errors, `Gegenschlag contract.${key}`, gegPin[key], contract[key]);
  }
  return errors;
}

function listMirrorFiles(root) {
  const dirs = [
    path.join(root, 'tests', 'fixtures', 'gegenschlag-protocol'),
    path.join(root, 'tests', 'fixtures', 'gegenschlag-gsi'),
    path.join(root, 'tests', 'fixtures', 'gegenschlag-parity')
  ];
  const out = [];
  const walk = (dir, base, prefix = '') => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, base, `${prefix}${entry.name}/`);
      else if (entry.isFile()) out.push(`${prefix}${entry.name}`);
    }
  };
  walk(dirs[0], dirs[0], '');
  walk(dirs[1], dirs[1], 'gsi/');
  walk(dirs[2], dirs[2], 'parity/');
  return out;
}

function compareWorkflowPins(root, { manifest, fragPin, nodePin, baseCommit }) {
  const errors = [];
  const workflowsDir = path.join(root, '.github', 'workflows');
  if (!fs.existsSync(workflowsDir)) return ['missing .github/workflows directory'];
  const files = fs.readdirSync(workflowsDir).filter(name => name.endsWith('.yml') || name.endsWith('.yaml'));
  for (const file of files) {
    const text = fs.readFileSync(path.join(workflowsDir, file), 'utf8');
    const lines = text.split(/\r?\n/);
    lines.forEach((line, index) => {
      const stripped = line.replace(/#.*$/, '');
      if (/pull_request_target\s*:/.test(stripped)) errors.push(`${file}:${index + 1}: pull_request_target is forbidden`);
      if (/permissions\s*:\s*write-all/.test(stripped)) errors.push(`${file}:${index + 1}: write-all permissions are forbidden`);
      const uses = /^\s*(?:-\s*)?uses:\s*([^\s#]+)/.exec(line);
      if (!uses) return;
      const ref = uses[1];
      if (ref.startsWith('./')) return;
      if (!/@[0-9a-f]{40}$/.test(ref)) errors.push(`${file}:${index + 1}: action ${ref} must be pinned by full 40-char SHA`);
      if (/@(main|master|latest|v\d+(?:\.\d+)*)$/.test(ref)) errors.push(`${file}:${index + 1}: floating action ref ${ref}`);
    });
    for (const match of text.matchAll(/RUST_TOOLCHAIN:\s*([0-9.]+)/g)) {
      diff(errors, `${file} RUST_TOOLCHAIN`, fragPin.rustToolchain, match[1]);
    }
    for (const match of text.matchAll(/node-version:\s*'?([^'\s]+)'?/g)) {
      diff(errors, `${file} node-version`, nodePin.version, match[1]);
    }
  }
  const parser = fs.readFileSync(path.join(workflowsDir, 'parser.yml'), 'utf8');
  if (!parser.includes('vendor/demoparser2/BASE_COMMIT')) {
    errors.push('parser.yml must read vendor/demoparser2/BASE_COMMIT instead of duplicating the commit SHA');
  }
  const replayToolchain = fs.readFileSync(path.join(root, 'replay', 'rust-toolchain.toml'), 'utf8');
  const channel = /channel\s*=\s*"([^"]+)"/.exec(replayToolchain)?.[1];
  diff(errors, 'replay/rust-toolchain.toml channel', fragPin.rustToolchain, channel);
  const release = fs.readFileSync(path.join(workflowsDir, 'release.yml'), 'utf8');
  if (!release.includes('steps.fraglight.outputs.toolchain')) {
    errors.push('release.yml must install the pinned FragLight Rust toolchain from vendor/fraglight/PIN.json');
  }
  if (!release.includes('workflow_dispatch:')) errors.push('release.yml must support workflow_dispatch dry runs');
  if (!release.includes('gh attestation verify')) errors.push('release.yml must verify attestations');
  if (!release.includes('runtime-dependencies.js')) errors.push('release.yml must validate the runtime dependency manifest');
  const base = fs.readFileSync(path.join(root, 'vendor', 'demoparser2', 'BASE_COMMIT'), 'utf8').trim();
  diff(errors, 'vendor/demoparser2/BASE_COMMIT', baseCommit || base, base);
  return errors;
}

function checkLicenseFiles(root, manifest) {
  const errors = [];
  for (const dep of manifest.dependencies || []) {
    for (const rel of dep.licenseFiles || []) {
      const full = path.join(root, ...rel.split('/'));
      if (!fs.existsSync(full) || !fs.statSync(full).isFile()) errors.push(`${dep.id}: license file missing: ${rel}`);
    }
  }
  return errors;
}

function validateAll(root = ROOT) {
  const errors = [];
  const manifestPath = path.join(root, MANIFEST_REL);
  let manifest;
  try {
    manifest = readJson(manifestPath);
  } catch (error) {
    return { ok: false, errors: [`Cannot read ${MANIFEST_REL}: ${error.message}`], warnings: [], manifest: null, supplemental: null };
  }
  for (const error of validateManifest(manifest)) errors.push(`runtime-dependencies manifest: ${error}`);

  const fragPin = readJson(path.join(root, 'vendor', 'fraglight', 'PIN.json'));
  const assetPin = readJson(path.join(root, 'vendor', 'recording-assets', 'PIN.json'));
  const nodePin = readJson(path.join(root, 'vendor', 'node', 'PIN.json'));
  const helperPin = readJson(path.join(root, 'vendor', 'recording-helper', 'PIN.json'));
  const packageJson = readJson(path.join(root, 'package.json'));
  const baseCommit = fs.readFileSync(path.join(root, 'vendor', 'demoparser2', 'BASE_COMMIT'), 'utf8').trim();
  const sumsText = fs.readFileSync(path.join(root, 'vendor', 'demoparser2', 'SHA256SUMS'), 'utf8');
  const files = {};
  for (const [key, name] of [
    ['win32-x64', 'demoparser2.win32-x64-msvc.node'],
    ['linux-x64', 'demoparser2.linux-x64-gnu.node']
  ]) {
    const file = path.join(root, 'vendor', 'demoparser2', name);
    if (!fs.existsSync(file)) errors.push(`demoparser2: missing vendored binary ${name}`);
    else files[key] = { size: fs.statSync(file).size, sha256: sha256File(file) };
  }
  errors.push(...compareFraglightPin(manifest, { fragPin, helperPin, nodePin }));
  errors.push(...compareRecordingAssetsPin(manifest, assetPin));
  errors.push(...compareDemoparserPin(manifest, { baseCommit, sumsText, packageJson, files }));
  errors.push(...compareGeometryPin(manifest));
  errors.push(...checkLicenseFiles(root, manifest));

  if (packageJson.version !== manifest.release?.version) {
    errors.push(`manifest.release.version ${manifest.release?.version} != package.json version ${packageJson.version}`);
  }
  const packaged = packageJson.build?.files || [];
  for (const pattern of ['vendor/runtime-dependencies/**', 'vendor/gegenschlag/**']) {
    if (!packaged.includes(pattern)) errors.push(`package.json build.files must include ${pattern}`);
  }
  if (helperPin.parser?.version && packageJson.dependencies?.['@laihoe/demoparser2'] !== helperPin.parser.version) {
    errors.push('package.json @laihoe/demoparser2 version does not match vendor/recording-helper/PIN.json parser.version');
  }

  // Supplemental pinned Gegenschlag contract/mirror (not yet in the runtime delivery manifest).
  let gegPin = null;
  let sync = null;
  let contract = null;
  const gegPinPath = path.join(root, 'vendor', 'gegenschlag', 'PIN.json');
  if (fs.existsSync(gegPinPath)) {
    gegPin = readJson(gegPinPath);
    const syncPath = path.join(root, 'tests', 'fixtures', 'gegenschlag-protocol', 'SYNC.json');
    if (fs.existsSync(syncPath)) sync = readJson(syncPath);
    const contractPath = path.join(root, 'tests', 'fixtures', 'gegenschlag-contract', 'demolab-contract.json');
    if (fs.existsSync(contractPath)) contract = readJson(contractPath);
    errors.push(...compareGegenschlagPin(gegPin, { sync, mirrorFiles: listMirrorFiles(root) }));
    if (contract) errors.push(...compareGegenschlagContractSnapshot(gegPin, contract));
    errors.push(...compareSupplementalPins(manifest, gegPin));
    const contractFixtures = Array.isArray(contract?.protocolFixtures)
      ? contract.protocolFixtures
      : ['slice1.jsonl', 'slice2.jsonl', 'slice3.jsonl', 'slice4.jsonl'];
    const mirrorRequired = new Set(['protocol.md', 'rules.md', ...contractFixtures]);
    for (const slice of [...mirrorRequired].sort()) {
      if (!fs.existsSync(path.join(root, 'tests', 'fixtures', 'gegenschlag-protocol', slice))) {
        errors.push(`Gegenschlag mirror missing ${slice}`);
      }
    }
  } else {
    errors.push('vendor/gegenschlag/PIN.json is missing');
  }
  errors.push(...compareWorkflowPins(root, { manifest, fragPin, nodePin, baseCommit }));

  const warnings = [];
  const authoring = DERIVATION_SOURCES.map(item => item.source);
  warnings.push(
    `Authoring sub-pins remain separate (${authoring.join(', ')}); vendor/runtime-dependencies/PIN.json is composed from them and --validate enforces exact drift equality for each row on every check/CI/release. Retiring the sub-pins into a single source requires updating the pin-bump workflow and their build/maintainer consumers (staged follow-up).`
  );
  return {
    ok: errors.length === 0,
    errors: [...new Set(errors)],
    warnings,
    derivation: DERIVATION_SOURCES,
    manifest,
    supplemental: gegPin ? { gegenschlagPin: gegPin, contractSnapshotPresent: !!contract } : null
  };
}

function parseCli(argv = process.argv.slice(2)) {
  const opts = { validate: false, json: false, help: false, diff: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--validate' || arg === '--check-pins') opts.validate = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--diff') {
      opts.diff = argv[++i];
      if (!opts.diff || opts.diff.startsWith('--')) throw new Error('--diff requires a previous manifest path');
    } else if (arg.startsWith('--diff=')) opts.diff = arg.slice('--diff='.length);
    else throw new Error(`unknown argument: ${arg}`);
  }
  return opts;
}

const HELP = `Usage: node scripts/runtime-dependencies.js --validate [--json]
       node scripts/runtime-dependencies.js --diff <previous-pin.json> [--json]
Read-only offline validation/drift checks for vendor/runtime-dependencies/PIN.json against the
authoritative component pins, workflows, package metadata and the pinned Gegenschlag mirror.
No network. Upstream candidate tracking: scripts/check-recording-assets.js and
scripts/check-upstream-dependencies.js (explicit CLI/CI runs only).`;

function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseCli(argv);
  } catch (error) {
    console.error(error.message);
    return 2;
  }
  if (opts.help) {
    console.log(HELP);
    return 0;
  }
  if (opts.diff) {
    try {
      const current = readJson(path.join(ROOT, MANIFEST_REL));
      const previous = readJson(path.resolve(opts.diff));
      const result = diffManifests(previous, current);
      if (opts.json) console.log(JSON.stringify(result, null, 2));
      else {
        console.log(`Dependency manifest diff (${previous.release?.version} -> ${current.release?.version}):`);
        for (const item of result.added) console.log(`+ ${item.id} ${item.version}`);
        for (const item of result.changed) console.log(`~ ${item.id} ${item.fromVersion} -> ${item.toVersion}`);
        for (const item of result.removed) console.log(`- ${item.id} ${item.version}`);
      }
      return 0;
    } catch (error) {
      console.error(error.message);
      return 1;
    }
  }
  if (!opts.validate && !opts.json) {
    console.error('Nothing to do: pass --validate (or --diff <file>).');
    return 2;
  }
  const report = validateAll(ROOT);
  if (opts.json) console.log(JSON.stringify(report, null, 2));
  else if (!report.ok) {
    console.error(`Runtime dependency manifest checks failed (${report.errors.length}):`);
    for (const error of report.errors) console.error(`- ${error}`);
  } else {
    console.log(
      `Runtime dependency manifest OK: ${report.manifest.dependencies.length} dependencies, ${report.manifest.dependencies.filter(d => d.delivery === 'download').length} download, ${report.manifest.dependencies.filter(d => d.delivery === 'bundled').length} bundled; supplemental Gegenschlag pin ${report.supplemental?.gegenschlagPin?.commit.slice(0, 8)}`
    );
    for (const warning of report.warnings) console.log(`warning: ${warning}`);
  }
  return report.ok ? 0 : 1;
}

if (require.main === module) process.exit(main());

module.exports = {
  ROOT,
  MANIFEST_REL,
  sha256File,
  compareFraglightPin,
  compareRecordingAssetsPin,
  compareDemoparserPin,
  compareGeometryPin,
  compareGegenschlagPin,
  compareGegenschlagContractSnapshot,
  compareSupplementalPins,
  compareWorkflowPins,
  checkLicenseFiles,
  DERIVATION_SOURCES,
  listMirrorFiles,
  validateAll,
  parseCli,
  main
};
