#!/usr/bin/env node
// Repeatable cross-repo contract check against a pinned FragLight checkout when one is available
// (sibling `../FragLight`, FRAGLIGHT_DIR, or --dir). Never modifies the checkout; skips cleanly with
// exit 0 when no checkout is present (normal Ubuntu CI has only this repo). Compares DemoLab's preset
// effect/camera whitelists and pinned protocol/features assumptions against sidecar Rust source and
// README basics.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const PIN = require('../vendor/fraglight/PIN.json');
const presets = require('../src/lib/recordingPresets');

const EXPECTED_METHODS = ['hello', 'record.start', 'record.cancel', 'assets.status', 'assets.check', 'assets.update', 'shutdown'];

function readRepoFile(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function rustStringArray(source, name) {
  const match = new RegExp(`pub const ${name}: \\[&str; \\d+\\] = \\[([\\s\\S]*?)\\];`).exec(source);
  if (!match) return null;
  return [...match[1].matchAll(/"([^"]+)"/g)].map(item => item[1]);
}

function rustStringConst(source, name) {
  const match = new RegExp(`pub const ${name}: &str = "([^"]+)";`).exec(source);
  return match ? match[1] : null;
}

function rustNumberConst(source, name) {
  const match = new RegExp(`pub const ${name}: \\w+ = (\\d+);`).exec(source);
  return match ? Number(match[1]) : null;
}

function rustFloatConst(source, name) {
  const match = new RegExp(`pub const ${name}: \\w+ = ([\\d.]+);`).exec(source);
  return match ? Number(match[1]) : null;
}

function parsePresetContract(source) {
  const keys = [...source.matchAll(/bag\.get\("([^"]+)"\)/g)].map(match => match[1]);
  const fovBlock = /fn as_fov[\s\S]*?\((\d+)\.\.=(\d+)\)/.exec(source);
  const viewmodelMin = rustNumberConst(source, 'VIEWMODEL_FOV_MIN');
  const viewmodelMax = rustNumberConst(source, 'VIEWMODEL_FOV_MAX');
  return {
    keys: [...new Set(keys)],
    hud: rustStringArray(source, 'HUD_MODES'),
    flashColors: rustStringArray(source, 'FLASH_COLORS'),
    voice: rustStringArray(source, 'VOICE_MODES'),
    motionBlur: rustStringArray(source, 'MOTION_BLUR_MODES'),
    fov: fovBlock ? { min: Number(fovBlock[1]), max: Number(fovBlock[2]) } : null,
    viewmodelFov:
      viewmodelMin !== null && viewmodelMax !== null
        ? { min: viewmodelMin, max: viewmodelMax }
        : null
  };
}

function parseCameraContract(source) {
  const numbers = {};
  for (const match of source.matchAll(/clamped_number\(bag\.get\("([^"]+)"\),\s*(-?[\d.]+),\s*(-?[\d.]+),/g)) {
    numbers[match[1]] = { min: Number(match[2]), max: Number(match[3]) };
  }
  const speedMin = rustFloatConst(source, 'CAMERA_SPEED_MIN');
  const speedMax = rustFloatConst(source, 'CAMERA_SPEED_MAX');
  if (!numbers.speed && speedMin !== null && speedMax !== null) numbers.speed = { min: speedMin, max: speedMax };
  return {
    modes: rustStringArray(source, 'CAMERA_MODES'),
    anchors: rustStringArray(source, 'CAMERA_ANCHORS'),
    targets: rustStringArray(source, 'CAMERA_TARGETS'),
    easings: rustStringArray(source, 'CAMERA_EASINGS'),
    numbers,
    speed: {
      min: speedMin,
      max: speedMax,
      default: rustFloatConst(source, 'CAMERA_SPEED_DEFAULT')
    },
    maxPhases: rustNumberConst(source, 'MAX_CAMERA_PHASES'),
    parsesPhases: /pub fn parse_camera_phases/.test(source) && /get\("phases"\)/.test(source)
  };
}

function parseProtocol(source) {
  return {
    protocol: rustNumberConst(source, 'PROTOCOL_VERSION'),
    engine: rustStringConst(source, 'ENGINE_NAME'),
    version: rustStringConst(source, 'ENGINE_VERSION'),
    features: rustStringArray(source, 'FEATURES')
  };
}

function sameList(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b)) return false;
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map(key => [key, stableValue(value[key])])
    );
  }
  return value;
}

function compareContract({ pin = PIN, presetSource, cameraSource, protocolSource, mainSource, readme }) {
  const differences = [];
  const diff = (label, expected, actual) => {
    if (JSON.stringify(stableValue(expected)) !== JSON.stringify(stableValue(actual))) {
      differences.push(`${label}: DemoLab/PIN=${JSON.stringify(expected)} vs FragLight=${JSON.stringify(actual)}`);
    }
  };
  const sidePreset = parsePresetContract(presetSource);
  const demoEffects = presets.EFFECT_KEYS;
  diff('effect keys', demoEffects, sidePreset.keys);
  diff('hud enum', presets.HUD_MODES, sidePreset.hud);
  diff('flashColor enum', presets.FLASH_COLORS, sidePreset.flashColors);
  diff('voice enum', presets.VOICE_MODES, sidePreset.voice);
  diff('motionBlur enum', presets.MOTION_BLUR_MODES, sidePreset.motionBlur);
  diff('fov bounds', { min: presets.EFFECT_FIELDS.fov.min, max: presets.EFFECT_FIELDS.fov.max }, sidePreset.fov);
  diff(
    'viewmodelFov bounds',
    { min: presets.EFFECT_FIELDS.viewmodelFov.min, max: presets.EFFECT_FIELDS.viewmodelFov.max },
    sidePreset.viewmodelFov
  );

  const sideCamera = parseCameraContract(cameraSource);
  const demoCameraNumbers = {};
  for (const [key, spec] of Object.entries(presets.CAMERA_FIELDS)) {
    if (spec.type === 'number') demoCameraNumbers[key] = { min: spec.min, max: spec.max };
  }
  diff('camera modes', presets.CAMERA_MODES, sideCamera.modes);
  diff('camera anchors', presets.CAMERA_ANCHORS, sideCamera.anchors);
  diff('camera targets', presets.CAMERA_TARGETS, sideCamera.targets);
  diff('camera easings', presets.EASINGS, sideCamera.easings);
  diff('camera field bounds', demoCameraNumbers, sideCamera.numbers);
  diff(
    'camera speed bounds',
    {
      min: presets.CAMERA_FIELDS.speed.min,
      max: presets.CAMERA_FIELDS.speed.max,
      default: presets.CAMERA_SPEED_DEFAULT
    },
    sideCamera.speed
  );
  diff('camera phases max', presets.MAX_CAMERA_PHASES, sideCamera.maxPhases);
  if (!sideCamera.parsesPhases) differences.push('sidecar camera source is missing bounded camera.phases parsing (parse_camera_phases)');

  const sideProtocol = parseProtocol(protocolSource);
  diff('protocol version', pin.protocol, sideProtocol.protocol);
  diff('engine version', pin.version, sideProtocol.version);
  diff('features', pin.features, sideProtocol.features);
  if (sideProtocol.engine !== 'fraglight-sidecar') {
    differences.push(`hello engine: expected fraglight-sidecar vs FragLight=${JSON.stringify(sideProtocol.engine)}`);
  }
  for (const method of EXPECTED_METHODS) {
    if (!mainSource.includes(`"${method}"`)) differences.push(`main.rs dispatch missing ${method}`);
    if (!readme.includes(method)) differences.push(`sidecar/README.md missing ${method}`);
  }
  if (!readme.includes('protocol')) differences.push('sidecar/README.md missing protocol basics');
  for (const token of ['target', 'targets']) {
    if (!readme.includes(token)) differences.push(`sidecar/README.md missing ${token} asset contract`);
  }
  for (const token of ['camera.phases', 'hud: "none"']) {
    if (!readme.includes(token)) differences.push(`sidecar/README.md missing ${token} Slice 6 contract`);
  }
  return { differences, sidePreset, sideCamera, sideProtocol };
}

function locateFragLight({ argv = [], env = process.env, repoRoot = ROOT } = {}) {
  const explicitIndex = argv.indexOf('--dir');
  if (explicitIndex !== -1) {
    const value = argv[explicitIndex + 1];
    if (!value || value.startsWith('--')) throw new Error('Missing value for --dir');
    return path.resolve(value);
  }
  const configured = env.FRAGLIGHT_DIR || env.DEMOLAB_FRAGLIGHT_DIR;
  if (configured) return path.resolve(configured);
  const sibling = path.resolve(repoRoot, '..', 'FragLight');
  return fs.existsSync(sibling) ? sibling : null;
}

function checkoutHead(dir) {
  try {
    return execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim();
  } catch {
    return null;
  }
}

function main(argv = process.argv.slice(2), env = process.env) {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(
      'Usage: node scripts/check-fraglight-contract.js [--dir <FragLight>] [--allow-pin-mismatch]\n' +
        'Reads FRAGLIGHT_DIR or sibling ../FragLight when present; skips cleanly if unavailable.'
    );
    return 0;
  }
  const allowMismatch = argv.includes('--allow-pin-mismatch');
  let dir;
  try {
    dir = locateFragLight({ argv: argv.filter(arg => arg !== '--allow-pin-mismatch'), env });
  } catch (error) {
    console.error(error.message);
    return 2;
  }
  if (!dir || !fs.existsSync(dir)) {
    console.log(`No FragLight checkout found${dir ? ` at ${dir}` : ''} (set FRAGLIGHT_DIR or pass --dir); skipping cross-repo check.`);
    return 0;
  }
  const required = [
    'sidecar/src/preset.rs',
    'sidecar/src/camera.rs',
    'sidecar/src/protocol.rs',
    'sidecar/src/main.rs',
    'sidecar/README.md'
  ];
  for (const rel of required) {
    if (!fs.existsSync(path.join(dir, rel))) {
      console.error(`FragLight checkout is missing ${rel}: ${dir}`);
      return 2;
    }
  }
  const head = checkoutHead(dir);
  if (head && head !== PIN.commit && !allowMismatch) {
    console.error(
      `FragLight checkout ${dir} is at ${head}, expected pinned commit ${PIN.commit}. Check out the pin or pass --allow-pin-mismatch.`
    );
    return 1;
  }
  const result = compareContract({
    pin: PIN,
    presetSource: fs.readFileSync(path.join(dir, 'sidecar/src/preset.rs'), 'utf8'),
    cameraSource: fs.readFileSync(path.join(dir, 'sidecar/src/camera.rs'), 'utf8'),
    protocolSource: fs.readFileSync(path.join(dir, 'sidecar/src/protocol.rs'), 'utf8'),
    mainSource: fs.readFileSync(path.join(dir, 'sidecar/src/main.rs'), 'utf8'),
    readme: fs.readFileSync(path.join(dir, 'sidecar/README.md'), 'utf8')
  });
  if (result.differences.length) {
    console.error(`FragLight contract mismatches (${result.differences.length}) against ${dir}:`);
    for (const item of result.differences) console.error(`- ${item}`);
    return 1;
  }
  console.log(
    `FragLight contract matches ${dir}${head ? ` @ ${head.slice(0, 8)}` : ''}: ` +
      `${presets.EFFECT_KEYS.length} effects, ${Object.keys(presets.CAMERA_FIELDS).length} camera fields, ` +
      `protocol ${result.sideProtocol.protocol}, features [${result.sideProtocol.features.join(', ')}]`
  );
  return 0;
}

if (require.main === module) process.exit(main());

module.exports = {
  compareContract,
  parsePresetContract,
  parseCameraContract,
  parseProtocol,
  locateFragLight,
  main,
  EXPECTED_METHODS
};
