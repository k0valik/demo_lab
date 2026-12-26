#!/usr/bin/env node
// Cross-repo contract check for DemoLab's pinned component checkouts (FragLight, Gegenschlag).
// Validates the pinned commits against the DemoLab contract/pins and the components' exported
// contract snapshots, source constants, protocol docs/fixtures, POV/hud hashes and OBS/OCR pins.
// Read-only; no network. In CI the caller checks out the exact pinned commits first.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const presets = require('../src/lib/recordingPresets');
const { compareContract: compareFraglightSource, EXPECTED_METHODS: FRAGLIGHT_METHODS } = require('./check-fraglight-contract');
const frPin = require('../vendor/fraglight/PIN.json');
const helperPin = require('../vendor/recording-helper/PIN.json');
const gegPin = require('../vendor/gegenschlag/PIN.json');
const assetPin = require('../vendor/recording-assets/PIN.json');
const { compareGegenschlagContractSnapshot } = require('./runtime-dependencies');

const ROOT = path.resolve(__dirname, '..');
const FRAGLIGHT_CONTRACT_REL = path.join('contracts', 'demolab-contract.json');
const GEGENSCHLAG_CONTRACT_REL = path.join('contracts', 'demolab-contract.json');
const GEGENSCHLAG_CONTRACT_SNAPSHOT = path.join(ROOT, 'tests', 'fixtures', 'gegenschlag-contract', 'demolab-contract.json');
const SENTINEL_METHODS = new Set(['unknown.method', 'no.such.method']);

function sha256Buffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function sha256File(file) {
  return sha256Buffer(fs.readFileSync(file));
}

function normalizeLfHash(file) {
  return sha256Buffer(Buffer.from(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'), 'utf8'));
}

function readIfExists(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map(key => [key, stable(value[key])])
    );
  }
  return value;
}

function diffValue(errors, label, expected, actual) {
  if (JSON.stringify(stable(expected)) !== JSON.stringify(stable(actual))) {
    errors.push(`${label}: expected ${JSON.stringify(expected)} vs actual ${JSON.stringify(actual)}`);
  }
}

function checkoutHead(dir) {
  try {
    return execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

function stripTestModule(source) {
  const marker = source.indexOf('\n#[cfg(test)]');
  return marker === -1 ? source : source.slice(0, marker);
}

function listJsonlFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter(name => name.endsWith('.jsonl'))
    .sort();
}

function compareFraglightContractSnapshot(contract, { pin = frPin, helperPin: helper = helperPin, presets: p = presets } = {}) {
  const errors = [];
  if (!contract || typeof contract !== 'object') return ['FragLight contract snapshot must be an object'];
  if (contract.schema !== 1) errors.push('FragLight contract.schema must be 1');
  if (contract.contract !== 'demolab-fraglight-sidecar') errors.push('FragLight contract.contract mismatch');
  diffValue(errors, 'FragLight contract.protocol', pin.protocol, contract.protocol);
  diffValue(errors, 'FragLight contract.engine', 'fraglight-sidecar', contract.engine);
  diffValue(errors, 'FragLight contract.version', pin.version, contract.version);
  diffValue(errors, 'FragLight contract.features', pin.features, contract.features);
  diffValue(errors, 'FragLight contract.methods', FRAGLIGHT_METHODS, contract.methods);
  if (!contract.effects || typeof contract.effects !== 'object') errors.push('FragLight contract.effects missing');
  else {
    diffValue(errors, 'FragLight contract.effects.keys', p.EFFECT_KEYS, contract.effects.keys);
    diffValue(errors, 'FragLight contract.effects.fields', p.EFFECT_FIELDS, contract.effects.fields);
  }
  if (!contract.camera || typeof contract.camera !== 'object') errors.push('FragLight contract.camera missing');
  else {
    diffValue(errors, 'FragLight contract.camera.fields', p.CAMERA_FIELDS, contract.camera.fields);
    diffValue(errors, 'FragLight contract.camera.modes', p.CAMERA_MODES, contract.camera.modes);
    diffValue(errors, 'FragLight contract.camera.anchors', p.CAMERA_ANCHORS, contract.camera.anchors);
    diffValue(errors, 'FragLight contract.camera.targets', p.CAMERA_TARGETS, contract.camera.targets);
    diffValue(errors, 'FragLight contract.camera.easings', p.EASINGS, contract.camera.easings);
    diffValue(
      errors,
      'FragLight contract.camera.speed',
      { min: p.CAMERA_FIELDS.speed.min, max: p.CAMERA_FIELDS.speed.max, default: p.CAMERA_SPEED_DEFAULT },
      contract.camera.speed
    );
    diffValue(errors, 'FragLight contract.camera.maxPhases', p.MAX_CAMERA_PHASES, contract.camera.maxPhases);
  }
  if (contract.hud?.sha256 !== helper.hudSha256) errors.push('FragLight contract.hud.sha256 does not match vendor/recording-helper/PIN.json hudSha256');
  if (contract.assets?.pinsFile !== 'assets/PINS.json' || contract.assets?.schema !== 2) {
    errors.push('FragLight contract.assets must reference assets/PINS.json schema 2');
  }
  if (contract.release?.assetName !== 'fraglight-engine-windows-x64.zip') {
    errors.push('FragLight contract.release.assetName must be fraglight-engine-windows-x64.zip');
  }
  return errors;
}

function checkFraglightContractObject(contract, { pin = frPin } = {}) {
  const errors = compareFraglightContractSnapshot(contract, { pin });
  if (contract.pov?.version !== 'hlae-v2.193.2-mirv_pov+clipforge-parts') {
    errors.push(`FragLight contract.pov.version ${contract.pov?.version} != hlae-v2.193.2-mirv_pov+clipforge-parts`);
  }
  if (!Array.isArray(contract.pov?.companionFiles) || !contract.pov.companionFiles.includes('LICENSE-HLAE.txt')) {
    errors.push('FragLight contract.pov.companionFiles must include LICENSE-HLAE.txt');
  }
  return errors;
}

function checkFragLight(dir, { pin = frPin, helper = helperPin, allowPinMismatch = false } = {}) {
  const errors = [];
  const notices = [];
  const read = rel => fs.readFileSync(path.join(dir, rel), 'utf8');
  for (const rel of [
    'sidecar/src/preset.rs',
    'sidecar/src/camera.rs',
    'sidecar/src/protocol.rs',
    'sidecar/src/main.rs',
    'sidecar/README.md',
    'assets/PINS.json',
    'scripts/hud.cjs',
    'res/pov/AfxHookSource2.dll'
  ]) {
    if (!fs.existsSync(path.join(dir, rel))) errors.push(`FragLight checkout missing ${rel}`);
  }
  if (errors.length) return { errors, notices, summary: null };
  const head = checkoutHead(dir);
  if (head && head !== pin.commit && !allowPinMismatch) {
    errors.push(`FragLight checkout is at ${head}, expected pinned commit ${pin.commit}`);
  }
  if (helper.fraglightCommit !== pin.commit) errors.push('vendor/recording-helper/PIN.json fraglightCommit does not match vendor/fraglight/PIN.json commit');
  if (helper.fraglightRepository !== pin.repository) errors.push('vendor/recording-helper/PIN.json fraglightRepository does not match vendor/fraglight/PIN.json');

  const sourceResult = compareFraglightSource({
    pin,
    presetSource: read('sidecar/src/preset.rs'),
    cameraSource: read('sidecar/src/camera.rs'),
    protocolSource: read('sidecar/src/protocol.rs'),
    mainSource: read('sidecar/src/main.rs'),
    readme: read('sidecar/README.md')
  });
  errors.push(...sourceResult.differences.map(item => `FragLight source: ${item}`));

  const pins = JSON.parse(read('assets/PINS.json'));
  const hudHash = normalizeLfHash(path.join(dir, 'scripts', 'hud.cjs'));
  const povHash = sha256File(path.join(dir, 'res', 'pov', 'AfxHookSource2.dll'));
  if (hudHash !== helper.hudSha256) errors.push(`FragLight scripts/hud.cjs sha256 ${hudHash} != helper pin ${helper.hudSha256}`);
  if (pins.schema !== 2) errors.push('FragLight assets/PINS.json schema must be 2');
  if (pins.pov?.sha256 !== povHash) errors.push(`FragLight POV hook sha256 ${povHash} != assets/PINS.json ${pins.pov?.sha256}`);
  if (pins.pov?.version !== 'hlae-v2.193.2-mirv_pov+clipforge-parts') errors.push('FragLight assets/PINS.json pov.version mismatch');
  if (!String(pins.pov?.version || '').includes(assetPin.hlae.version)) {
    errors.push(`FragLight POV hook base HLAE version does not match DemoLab HLAE pin ${assetPin.hlae.version}`);
  }
  if (pins.layout?.hlae?.requiredFiles?.join(',') !== 'HLAE.exe,x64/AfxHookSource2.dll') {
    errors.push('FragLight assets/PINS.json hlae layout changed');
  }

  const contractText = readIfExists(path.join(dir, FRAGLIGHT_CONTRACT_REL));
  let contract = null;
  if (contractText) {
    try {
      contract = JSON.parse(contractText);
      const contractErrors = checkFraglightContractObject(contract, { pin });
      if (contract.pov?.sha256 !== povHash) errors.push('FragLight contract.pov.sha256 does not match res/pov hook sha256');
      if (contract.hud?.sha256 !== hudHash) errors.push('FragLight contract.hud.sha256 does not match scripts/hud.cjs sha256');
      errors.push(...contractErrors);
    } catch (error) {
      errors.push(`FragLight contract JSON invalid: ${error.message}`);
    }
  } else {
    notices.push(
      'FragLight pinned commit has no contracts/demolab-contract.json yet (pre-merge pin); source-derived contract, README, hud/POV hashes verified.'
    );
  }
  return {
    errors,
    notices,
    summary: { head, protocol: sourceResult.sideProtocol.protocol, features: sourceResult.sideProtocol.features, effects: sourceResult.sidePreset.keys.length, cameraFields: Object.keys(sourceResult.sideCamera.numbers).length + 4 }
  };
}

function parseGegenschlagSource(source) {
  const cli = source.cli;
  const engine = source.engine;
  const protocol = source.protocol;
  const config = source.config;
  const rules = source.rules;
  const cargo = source.cargo;
  const version = /\[workspace\.package\][\s\S]*?^version\s*=\s*"([^"]+)"/m.exec(cargo)?.[1] || null;
  const license = /\[workspace\.package\][\s\S]*?^license\s*=\s*"([^"]+)"/m.exec(cargo)?.[1] || null;
  const repository = /\[workspace\.package\][\s\S]*?^repository\s*=\s*"([^"]+)"/m.exec(cargo)?.[1] || null;
  const protocolVersion = Number(/pub const PROTOCOL_VERSION:\s*\w+\s*=\s*(\d+);/.exec(cli)?.[1]);
  const engineName = /pub const ENGINE_NAME:\s*&str\s*=\s*"([^"]+)";/.exec(cli)?.[1] || null;
  const rulesetVersion = /pub const RULESET_VERSION:\s*&str\s*=\s*"([^"]+)";/.exec(rules)?.[1] || null;
  const obs = {
    expectedVersion: /pub const EXPECTED_OBS_VERSION:\s*&str\s*=\s*"([^"]+)";/.exec(config)?.[1] || null,
    expectedWebSocketVersion: /pub const EXPECTED_OBS_WEBSOCKET_VERSION:\s*&str\s*=\s*"([^"]+)";/.exec(config)?.[1] || null
  };
  const helloBlock = /pub fn hello_result\(\) -> Value \{\s*json!\(\{([\s\S]*?)\n        \}\)/.exec(engine)?.[1] || '';
  const strings = text => [...String(text).matchAll(/"([^"]+)"/g)].map(m => m[1]);
  const features = strings(/"features":\s*\[([^\]]*)\]/.exec(helloBlock)?.[1] || '');
  const modes = strings(/"modes":\s*\[([^\]]*)\]/.exec(helloBlock)?.[1] || '');
  const methodsBlock = /let result: Result<Value, ProtocolError> = match method\.as_str\(\) \{([\s\S]*?)\n    \};/.exec(stripTestModule(protocol))?.[1] || '';
  const methods = [...methodsBlock.matchAll(/^\s{8}"([^"]+)"\s*=>/gm)].map(m => m[1]);
  const eventsSet = new Set();
  for (const text of [engine, source.captureRuntime || '', protocol]) {
    const prod = stripTestModule(text);
    for (const match of prod.matchAll(/push_event\(\s*"([^"]+)"|event\(\s*"([^"]+)"|emit_event\(\s*"([^"]+)"/g)) {
      eventsSet.add(match[1] || match[2] || match[3]);
    }
  }
  return {
    engine: engineName,
    version,
    protocol: Number.isFinite(protocolVersion) ? protocolVersion : null,
    rulesetVersion,
    license,
    repository,
    modes,
    features,
    methods,
    events: [...eventsSet].sort(),
    obs
  };
}

function compareGegenschlagSource(derived, { pin = gegPin, contract } = {}) {
  const errors = [];
  if (!contract || typeof contract !== 'object') {
    errors.push('Gegenschlag contract snapshot missing');
    return errors;
  }
  for (const key of ['engine', 'version', 'protocol', 'rulesetVersion', 'license', 'repository', 'modes', 'features', 'obs']) {
    diffValue(errors, `Gegenschlag source ${key}`, contract[key], derived[key]);
    if (key === 'repository') diffValue(errors, 'Gegenschlag pin source', pin.source, derived[key]);
    else if (key === 'obs' || key === 'features' || key === 'modes') diffValue(errors, `Gegenschlag pin ${key}`, pin[key], derived[key]);
    else diffValue(errors, `Gegenschlag pin ${key}`, pin[key], derived[key]);
  }
  diffValue(errors, 'Gegenschlag methods', [...(contract.methods || [])].sort(), [...derived.methods].sort());
  diffValue(errors, 'Gegenschlag events', [...(contract.events || [])].sort(), [...derived.events].sort());
  errors.push(...compareGegenschlagContractSnapshot(pin, contract));
  return errors;
}

function checkGegenschlag(dir, { pin = gegPin, allowPinMismatch = false } = {}) {
  const errors = [];
  const notices = [];
  const required = [
    'crates/gegenschlag-engine/src/cli.rs',
    'crates/gegenschlag-engine/src/engine.rs',
    'crates/gegenschlag-engine/src/protocol.rs',
    'crates/gegenschlag-engine/src/capture_runtime.rs',
    'crates/gegenschlag-core/src/rules.rs',
    'crates/gegenschlag-capture/src/config.rs',
    'Cargo.toml',
    'docs/protocol.md',
    'docs/rules.md',
    'docs/obs-capture.md',
    'scripts/ocr/MODEL_PINS.json'
  ];
  for (const rel of required) {
    if (!fs.existsSync(path.join(dir, rel))) errors.push(`Gegenschlag checkout missing ${rel}`);
  }
  if (errors.length) return { errors, notices, summary: null };
  const head = checkoutHead(dir);
  if (head && head !== pin.commit && !allowPinMismatch) {
    errors.push(`Gegenschlag checkout is at ${head}, expected pinned commit ${pin.commit}`);
  }
  const read = rel => fs.readFileSync(path.join(dir, rel), 'utf8');
  const derived = parseGegenschlagSource({
    cli: read('crates/gegenschlag-engine/src/cli.rs'),
    engine: read('crates/gegenschlag-engine/src/engine.rs'),
    protocol: read('crates/gegenschlag-engine/src/protocol.rs'),
    captureRuntime: read('crates/gegenschlag-engine/src/capture_runtime.rs'),
    rules: read('crates/gegenschlag-core/src/rules.rs'),
    config: read('crates/gegenschlag-capture/src/config.rs'),
    cargo: read('Cargo.toml')
  });
  const contract = JSON.parse(fs.readFileSync(GEGENSCHLAG_CONTRACT_SNAPSHOT, 'utf8'));
  errors.push(...compareGegenschlagSource(derived, { pin, contract }));

  if (fs.existsSync(path.join(dir, GEGENSCHLAG_CONTRACT_REL))) {
    const checkoutContract = JSON.parse(read(GEGENSCHLAG_CONTRACT_REL));
    const drift = compareGegenschlagSource(
      {
        engine: checkoutContract.engine,
        version: checkoutContract.version,
        protocol: checkoutContract.protocol,
        rulesetVersion: checkoutContract.rulesetVersion,
        license: checkoutContract.license,
        repository: checkoutContract.repository,
        modes: checkoutContract.modes,
        features: checkoutContract.features,
        methods: checkoutContract.methods,
        events: checkoutContract.events,
        obs: checkoutContract.obs
      },
      { pin, contract }
    );
    if (drift.length) errors.push(...drift.map(item => `Gegenschlag checkout contract: ${item}`));
  } else {
    notices.push(
      'Gegenschlag pinned commit has no contracts/demolab-contract.json yet (pre-merge pin); source-derived contract/pin/mirror snapshot verified.'
    );
  }
  // Fixtures/docs coverage from checkout vs the contract snapshot.
  const fixtureDir = path.join(dir, 'fixtures', 'protocol');
  const actualFixtures = listJsonlFiles(fixtureDir);
  diffValue(errors, 'Gegenschlag protocol fixtures', [...(contract.protocolFixtures || [])].sort(), actualFixtures);
  const methodSet = new Set(contract.methods || []);
  const eventSet = new Set(contract.events || []);
  const featureSet = new Set(contract.features || []);
  for (const file of actualFixtures) {
    const lines = read(`fixtures/protocol/${file}`).split(/\r?\n/).filter(line => line.trim());
    for (let index = 0; index < lines.length; index++) {
      let rec;
      try {
        rec = JSON.parse(lines[index]);
      } catch {
        errors.push(`Gegenschlag ${file}:${index + 1} invalid JSON`);
        continue;
      }
      if (!rec || (rec.dir !== 'c2s' && rec.dir !== 's2c') || typeof rec.msg !== 'object') {
        errors.push(`Gegenschlag ${file}:${index + 1} invalid envelope`);
        continue;
      }
      const msg = rec.msg;
      if (rec.dir === 'c2s' && msg.method && !methodSet.has(msg.method) && !SENTINEL_METHODS.has(msg.method)) {
        errors.push(`Gegenschlag ${file}:${index + 1} method ${msg.method} not in contract`);
      }
      if (rec.dir === 's2c' && typeof msg.event === 'string' && !eventSet.has(msg.event)) {
        errors.push(`Gegenschlag ${file}:${index + 1} event ${msg.event} not in contract`);
      }
      if (rec.dir === 's2c' && msg.result && typeof msg.result === 'object' && Array.isArray(msg.result.features)) {
        for (const feature of msg.result.features) {
          if (!featureSet.has(feature)) errors.push(`Gegenschlag ${file}:${index + 1} hello feature ${feature} not in contract`);
        }
      }
    }
  }
  const protocolDoc = read('docs/protocol.md');
  for (const method of contract.methods || []) {
    if (!protocolDoc.includes(method)) errors.push(`Gegenschlag docs/protocol.md missing method ${method}`);
  }
  for (const event of contract.events || []) {
    if (!protocolDoc.includes(event)) errors.push(`Gegenschlag docs/protocol.md missing event ${event}`);
  }
  const obsDoc = read('docs/obs-capture.md');
  for (const [key, value] of Object.entries(derived.obs || {})) {
    if (!obsDoc.includes(String(value))) errors.push(`Gegenschlag docs/obs-capture.md missing obs ${key} ${value}`);
  }
  const pins = JSON.parse(read('scripts/ocr/MODEL_PINS.json'));
  diffValue(errors, 'Gegenschlag OCR validatedAt', contract.ocr?.validatedAt, pins.validated_at);
  diffValue(errors, 'Gegenschlag OCR ocrRsCommit', contract.ocr?.ocrRsCommit, pins.ocr_rs?.commit);
  diffValue(errors, 'Gegenschlag OCR mnn', contract.ocr?.mnn, {
    version: pins.mnn_prebuilt?.mnn_version,
    releaseTag: pins.mnn_prebuilt?.release_tag,
    archive: pins.mnn_prebuilt?.archive?.name,
    size: pins.mnn_prebuilt?.archive?.size,
    sha256: pins.mnn_prebuilt?.archive?.sha256
  });
  for (const tier of ['small', 'medium']) {
    for (const kind of ['det', 'rec', 'charset']) {
      const pm = pins.models?.[tier]?.[kind] || {};
      diffValue(errors, `Gegenschlag OCR model ${tier}.${kind}`, contract.ocr?.models?.[tier]?.[kind], {
        path: pm.path,
        size: pm.size,
        sha256: pm.sha256
      });
    }
  }
  return { errors, notices, summary: { head, protocol: derived.protocol, version: derived.version, features: derived.features.length, methods: derived.methods.length, events: derived.events.length } };
}

function parseCli(argv = process.argv.slice(2)) {
  const opts = { fraglight: null, gegenschlag: null, require: false, allowPinMismatch: false, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const take = () => {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error(`${arg} requires a directory`);
      return path.resolve(value);
    };
    if (arg === '--fraglight') opts.fraglight = take();
    else if (arg === '--gegenschlag') opts.gegenschlag = take();
    else if (arg === '--require') opts.require = true;
    else if (arg === '--allow-pin-mismatch') opts.allowPinMismatch = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return opts;
}

const HELP = `Usage: node scripts/check-cross-repo-contracts.js [options]
  --fraglight <dir>        Pinned FragLight checkout (default: sibling ../FragLight if present)
  --gegenschlag <dir>      Pinned Gegenschlag checkout (default: sibling ../Gegenschlag if present)
  --require                Fail if a requested component checkout is missing/unavailable
  --allow-pin-mismatch     Allow checkout HEAD to differ from the pin commit (local drift checks only)
  --json                   Machine-readable report
  --help                   Show this help
Read-only; no network. CI checks out the exact pinned commits and passes --require.`;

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
  const errors = [];
  const notices = [];
  const results = {};
  const anyExplicit = !!(opts.fraglight || opts.gegenschlag);
  const targets = [
    ['fraglight', opts.fraglight, path.join(ROOT, '..', 'FragLight'), checkFragLight],
    ['gegenschlag', opts.gegenschlag, path.join(ROOT, '..', 'Gegenschlag'), checkGegenschlag]
  ];
  for (const [name, explicit, sibling, check] of targets) {
    if (explicit) {
      if (!fs.existsSync(explicit)) {
        errors.push(`${name} checkout not found at explicit path ${explicit}`);
        continue;
      }
    }
    if (anyExplicit && !explicit) continue;
    const dir = explicit || (fs.existsSync(sibling) ? sibling : null);
    if (!dir) {
      if (opts.require) {
        errors.push(`${name} checkout unavailable (pass --${name} <dir> or --require)`);
      } else {
        notices.push(`${name} checkout unavailable; skipped (pass --${name} <dir> or run in CI with --require)`);
      }
      continue;
    }
    let result;
    try {
      result = check(dir, { allowPinMismatch: opts.allowPinMismatch });
    } catch (error) {
      errors.push(`${name} check failed: ${error.message}`);
      continue;
    }
    results[name] = { dir, summary: result.summary };
    errors.push(...result.errors.map(item => `${name}: ${item}`));
    notices.push(...result.notices.map(item => `${name}: ${item}`));
  }
  // Mirror sync is checked separately by scripts/sync-gegenschlag-protocol.js in CI; when a
  // Gegenschlag checkout is available and pin-matched, include it here too for local convenience.
  if (opts.gegenschlag && fs.existsSync(opts.gegenschlag)) {
    try {
      const { checkMode } = require('./sync-gegenschlag-protocol');
      const before = console.error;
      let output = '';
      console.error = (...args) => {
        output += `${args.join(' ')}\n`;
      };
      const code = checkMode(opts.gegenschlag, { allowPinMismatch: opts.allowPinMismatch });
      console.error = before;
      if (code !== 0) errors.push(`gegenschlag mirror: ${output.trim().split('\n').join('; ')}`);
      else results.gegenschlagMirror = { ok: true };
    } catch (error) {
      errors.push(`gegenschlag mirror check failed: ${error.message}`);
    }
  }
  const report = { ok: errors.length === 0, errors: [...new Set(errors)], notices, results };
  if (opts.json) console.log(JSON.stringify(report, null, 2));
  else if (!report.ok) {
    console.error(`Cross-repo contract checks failed (${report.errors.length}):`);
    for (const error of report.errors) console.error(`- ${error}`);
    for (const notice of report.notices) console.error(`note: ${notice}`);
  } else {
    console.log('Cross-repo contract checks OK:');
    for (const [name, info] of Object.entries(results)) console.log(`  ${name}: ${JSON.stringify(info.summary || info)}`);
    for (const notice of report.notices) console.log(`  note: ${notice}`);
  }
  return report.ok ? 0 : 1;
}

if (require.main === module) process.exit(main());

module.exports = {
  FRAGLIGHT_METHODS,
  compareFraglightContractSnapshot,
  checkFraglightContractObject,
  checkFragLight,
  parseGegenschlagSource,
  compareGegenschlagSource,
  checkGegenschlag,
  parseCli,
  main
};
