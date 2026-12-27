#!/usr/bin/env node
// Validates FragLight/Gegenschlag release-pin candidate JSON (emitted by component release workflows)
// against DemoLab's pins/contract snapshots so a maintainer can safely copy the exact version/commit/
// asset size/SHA-256 into DemoLab before a pin bump. Read-only; no network.
//   node scripts/check-release-pins.js --file <release-pin.json> [--allow-pin-mismatch] [--json]
const fs = require('fs');
const path = require('path');
const { validSha256, isObject } = require('../src/lib/runtimeDependencyManifest');
const ROOT = path.resolve(__dirname, '..');
const frPin = require('../vendor/fraglight/PIN.json');
const helperPin = require('../vendor/recording-helper/PIN.json');
const gegPin = require('../vendor/gegenschlag/PIN.json');
const runtimeManifest = require('../vendor/runtime-dependencies/PIN.json');
const gegContract = require('../tests/fixtures/gegenschlag-contract/demolab-contract.json');

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (isObject(value)) {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map(key => [key, stable(value[key])])
    );
  }
  return value;
}

function diff(errors, label, expected, actual) {
  if (JSON.stringify(stable(expected)) !== JSON.stringify(stable(actual))) {
    errors.push(`${label}: expected ${JSON.stringify(expected)} vs ${JSON.stringify(actual)}`);
  }
}

function checkSizeSha(errors, label, entry) {
  if (!isObject(entry)) {
    errors.push(`${label} must be an object`);
    return;
  }
  if (!Number.isSafeInteger(entry.size) || entry.size <= 0) errors.push(`${label}.size must be a positive integer`);
  if (!validSha256(entry.sha256)) errors.push(`${label}.sha256 must be a non-zero lowercase 64-hex digest`);
}

function validateFraglightReleasePin(pin, { demoPin = frPin, helper = helperPin, runtime = runtimeManifest, allowPinMismatch = false } = {}) {
  const errors = [];
  if (!isObject(pin)) return ['release pin must be a JSON object'];
  diff(errors, 'fraglight release-pin.schema', 1, pin.schema);
  diff(errors, 'fraglight release-pin.id', 'fraglight-engine', pin.id);
  diff(errors, 'fraglight release-pin.repository', 'k0vaclanker/FragLight', pin.repository);
  if (!/^[0-9a-f]{40}$/.test(pin.commit || '')) errors.push('fraglight release-pin.commit must be a full 40-char commit SHA');
  if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(pin.version || '')) errors.push('fraglight release-pin.version must be exact x.y.z');
  diff(errors, 'fraglight release-pin.engine', 'fraglight-sidecar', pin.engine);
  if (!Number.isInteger(pin.protocol)) errors.push('fraglight release-pin.protocol must be an integer');
  if (!Array.isArray(pin.features) || !pin.features.length) errors.push('fraglight release-pin.features must be a non-empty array');
  const asset = pin.releaseAsset;
  if (!isObject(asset)) errors.push('fraglight release-pin.releaseAsset must be an object');
  else {
    diff(errors, 'fraglight release-pin.releaseAsset.name', 'fraglight-engine-windows-x64.zip', asset.name);
    diff(errors, 'fraglight release-pin.releaseAsset.archiveRoot', 'fraglight-engine-windows-x64', asset.archiveRoot);
    checkSizeSha(errors, 'fraglight release-pin.releaseAsset', asset);
  }
  checkSizeSha(errors, 'fraglight release-pin.manifest', pin.manifest);
  diff(errors, 'fraglight release-pin.contract.file', 'contracts/demolab-contract.json', pin.contract?.file);
  if (!validSha256(pin.contract?.sha256)) errors.push('fraglight release-pin.contract.sha256 must be a valid sha256');
  diff(errors, 'fraglight release-pin.hud.sha256', helper.hudSha256, pin.hud?.sha256);
  diff(errors, 'fraglight release-pin.hud.source', 'scripts/hud.cjs', pin.hud?.source);
  const povDep = runtime.dependencies.find(dep => dep.id === 'pov-hook');
  const expectedPovSha = povDep?.targets?.['win32-x64']?.sha256;
  diff(errors, 'fraglight release-pin.pov.sha256', expectedPovSha, pin.pov?.sha256);
  if (!String(pin.pov?.version || '').includes('v2.193.2')) errors.push('fraglight release-pin.pov.version must reference HLAE v2.193.2');
  if (!allowPinMismatch) {
    diff(errors, 'fraglight release-pin.version vs vendor pin', demoPin.version, pin.version);
    diff(errors, 'fraglight release-pin.commit vs vendor pin', demoPin.commit, pin.commit);
    diff(errors, 'fraglight release-pin.protocol vs vendor pin', demoPin.protocol, pin.protocol);
    diff(errors, 'fraglight release-pin.features vs vendor pin', demoPin.features, pin.features);
  }
  return errors;
}

function validateGegenschlagReleasePin(pin, { demoPin = gegPin, contract = gegContract, allowPinMismatch = false } = {}) {
  const errors = [];
  if (!isObject(pin)) return ['release pin must be a JSON object'];
  diff(errors, 'gegenschlag release-pin.schema', 1, pin.schema);
  diff(errors, 'gegenschlag release-pin.id', 'gegenschlag-engine', pin.id);
  diff(errors, 'gegenschlag release-pin.repository', 'https://github.com/k0vaclanker/Gegenschlag', pin.repository);
  if (!/^[0-9a-f]{40}$/.test(pin.commit || '')) errors.push('gegenschlag release-pin.commit must be a full 40-char commit SHA');
  if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(pin.version || '')) errors.push('gegenschlag release-pin.version must be exact x.y.z');
  diff(errors, 'gegenschlag release-pin.engine', 'gegenschlag-engine', pin.engine);
  if (!Number.isInteger(pin.protocol)) errors.push('gegenschlag release-pin.protocol must be an integer');
  diff(errors, 'gegenschlag release-pin.rulesetVersion', contract.rulesetVersion, pin.rulesetVersion);
  diff(errors, 'gegenschlag release-pin.license', contract.license, pin.license);
  if (!Array.isArray(pin.features) || !pin.features.length) errors.push('gegenschlag release-pin.features must be a non-empty array');
  const assets = pin.releaseAssets;
  if (!isObject(assets)) errors.push('gegenschlag release-pin.releaseAssets must be an object');
  else {
    for (const [platform, expected] of Object.entries(contract.release.assets)) {
      const entry = assets[platform];
      if (!isObject(entry)) {
        errors.push(`gegenschlag release-pin.releaseAssets.${platform} missing`);
        continue;
      }
      diff(errors, `gegenschlag release-pin.releaseAssets.${platform}.name`, expected.name, entry.name);
      diff(errors, `gegenschlag release-pin.releaseAssets.${platform}.archiveRoot`, expected.archiveRoot, entry.archiveRoot);
      diff(errors, `gegenschlag release-pin.releaseAssets.${platform}.binary`, expected.binary, entry.binary);
      checkSizeSha(errors, `gegenschlag release-pin.releaseAssets.${platform}`, entry);
    }
  }
  diff(errors, 'gegenschlag release-pin.contract.file', 'contracts/demolab-contract.json', pin.contract?.file);
  if (!validSha256(pin.contract?.sha256)) errors.push('gegenschlag release-pin.contract.sha256 must be a valid sha256');
  diff(errors, 'gegenschlag release-pin.obs', contract.obs, pin.obs);
  diff(errors, 'gegenschlag release-pin.ocr.modelPinsFile', contract.ocr.modelPinsFile, pin.ocr?.modelPinsFile);
  diff(errors, 'gegenschlag release-pin.ocr.validatedAt', contract.ocr.validatedAt, pin.ocr?.validatedAt);
  diff(errors, 'gegenschlag release-pin.ocr.mnn', contract.ocr.mnn, pin.ocr?.mnn);
  diff(errors, 'gegenschlag release-pin.ocr.ocrRsCommit', contract.ocr.ocrRsCommit, pin.ocr?.ocrRsCommit);
  if (!allowPinMismatch) {
    diff(errors, 'gegenschlag release-pin.version vs pin', demoPin.version, pin.version);
    diff(errors, 'gegenschlag release-pin.commit vs pin', demoPin.commit, pin.commit);
    diff(errors, 'gegenschlag release-pin.protocol vs pin', demoPin.protocol, pin.protocol);
    diff(errors, 'gegenschlag release-pin.features vs pin', demoPin.features, pin.features);
    diff(errors, 'gegenschlag release-pin.obs vs pin', demoPin.obs, pin.obs);
  }
  return errors;
}

function detectComponent(pin) {
  if (pin?.id === 'fraglight-engine') return 'fraglight';
  if (pin?.id === 'gegenschlag-engine') return 'gegenschlag';
  return null;
}

function parseCli(argv = process.argv.slice(2)) {
  const opts = { file: null, component: null, allowPinMismatch: false, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const take = () => {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error(`${arg} requires a value`);
      return value;
    };
    if (arg === '--file' || arg === '-f') opts.file = path.resolve(take());
    else if (arg === '--component') opts.component = take();
    else if (arg === '--allow-pin-mismatch') opts.allowPinMismatch = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return opts;
}

const HELP = `Usage: node scripts/check-release-pins.js --file <release-pin.json> [options]
Validates a FragLight/Gegenschlag release-pin candidate emitted by the component release workflows
against DemoLab's current pins, contract snapshot and manifest (read-only; no network).

Options:
  --file <path>             Release-pin JSON file (from component release workflow artifact)
  --component <name>        fraglight | gegenschlag (default: detect from id)
  --allow-pin-mismatch      Do not require version/commit/features to equal current DemoLab pin (reviewing an update candidate)
  --json                    Machine-readable report
  --help                    Show this help`;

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
  if (!opts.file) {
    console.error('--file is required');
    return 2;
  }
  let pin;
  try {
    pin = JSON.parse(fs.readFileSync(opts.file, 'utf8'));
  } catch (error) {
    console.error(`Cannot read release pin ${opts.file}: ${error.message}`);
    return 1;
  }
  const component = opts.component || detectComponent(pin);
  if (!component || !['fraglight', 'gegenschlag'].includes(component)) {
    console.error('Unknown release-pin component; pass --component fraglight|gegenschlag');
    return 2;
  }
  const errors =
    component === 'fraglight'
      ? validateFraglightReleasePin(pin, { allowPinMismatch: opts.allowPinMismatch })
      : validateGegenschlagReleasePin(pin, { allowPinMismatch: opts.allowPinMismatch });
  const report = { ok: errors.length === 0, component, file: opts.file, errors };
  if (opts.json) console.log(JSON.stringify(report, null, 2));
  else if (!report.ok) {
    console.error(`Release pin check failed (${component}, ${errors.length}):`);
    for (const error of errors) console.error(`- ${error}`);
  } else {
    console.log(
      `Release pin OK (${component}): version ${pin.version} commit ${String(pin.commit).slice(0, 8)}${opts.allowPinMismatch ? ' (update candidate, not yet pinned)' : ' (matches DemoLab pin)'}`
    );
  }
  return report.ok ? 0 : 1;
}

if (require.main === module) process.exit(main());

module.exports = {
  validateFraglightReleasePin,
  validateGegenschlagReleasePin,
  detectComponent,
  parseCli,
  main
};
