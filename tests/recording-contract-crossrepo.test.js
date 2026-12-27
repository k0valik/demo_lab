const test = require('node:test');
const assert = require('node:assert/strict');
const {
  EFFECT_KEYS,
  EFFECT_FIELDS,
  HUD_MODES,
  FLASH_COLORS,
  VOICE_MODES,
  MOTION_BLUR_MODES,
  CAMERA_FIELDS,
  CAMERA_MODES,
  CAMERA_ANCHORS,
  CAMERA_TARGETS,
  EASINGS,
  MAX_CAMERA_PHASES,
  CAMERA_SPEED_DEFAULT
} = require('../src/lib/recordingPresets');
const { compareContract, EXPECTED_METHODS } = require('../scripts/check-fraglight-contract');
const PIN = require('../vendor/fraglight/PIN.json');

function rustArray(name, values) {
  return `pub const ${name}: [&str; ${values.length}] = [${values.map(value => JSON.stringify(value)).join(', ')}];`;
}

function syntheticSidecar() {
  const presetSource = [
    rustArray('HUD_MODES', HUD_MODES),
    rustArray('FLASH_COLORS', FLASH_COLORS),
    rustArray('VOICE_MODES', VOICE_MODES),
    rustArray('MOTION_BLUR_MODES', MOTION_BLUR_MODES),
    `pub const VIEWMODEL_FOV_MIN: u32 = ${EFFECT_FIELDS.viewmodelFov.min};`,
    `pub const VIEWMODEL_FOV_MAX: u32 = ${EFFECT_FIELDS.viewmodelFov.max};`,
    `fn as_fov(v: u64) -> Option<u32> { (${EFFECT_FIELDS.fov.min}..=${EFFECT_FIELDS.fov.max}).contains(&v).then_some(v as u32) }`,
    ...EFFECT_KEYS.map(key => `if let Some(v) = bag.get("${key}") { let _ = v; }`)
  ].join('\n');
  const cameraLines = [
    rustArray('CAMERA_MODES', CAMERA_MODES),
    rustArray('CAMERA_ANCHORS', CAMERA_ANCHORS),
    rustArray('CAMERA_TARGETS', CAMERA_TARGETS),
    rustArray('CAMERA_EASINGS', EASINGS),
    `pub const CAMERA_SPEED_MIN: f64 = ${CAMERA_FIELDS.speed.min};`,
    `pub const CAMERA_SPEED_MAX: f64 = ${CAMERA_FIELDS.speed.max};`,
    `pub const CAMERA_SPEED_DEFAULT: f64 = ${CAMERA_SPEED_DEFAULT};`,
    `pub const MAX_CAMERA_PHASES: usize = ${MAX_CAMERA_PHASES};`,
    'pub fn parse_camera_phases(preset: Option<&Value>) -> Option<CameraPlanSpec> { bag.get("phases"); }'
  ];
  for (const [key, spec] of Object.entries(CAMERA_FIELDS)) {
    if (spec.type === 'number' && key !== 'speed') {
      cameraLines.push(`clamped_number(bag.get("${key}"), ${spec.min}, ${spec.max}, ${spec.min});`);
    }
  }
  cameraLines.push(`clamped_number(bag.get("speed"), CAMERA_SPEED_MIN, CAMERA_SPEED_MAX, CAMERA_SPEED_DEFAULT);`);
  const protocolSource = [
    `pub const PROTOCOL_VERSION: u32 = ${PIN.protocol};`,
    'pub const ENGINE_NAME: &str = "fraglight-sidecar";',
    `pub const ENGINE_VERSION: &str = "${PIN.version}";`,
    rustArray('FEATURES', PIN.features)
  ].join('\n');
  const mainSource = EXPECTED_METHODS.map(method => `"${method}" => {}`).join('\n');
  const readme = `Sidecar protocol ${PIN.protocol}\n${EXPECTED_METHODS.join('\n')}\ntarget targets\ncamera.phases\nhud: "none"\n`;
  return { presetSource, cameraSource: cameraLines.join('\n'), protocolSource, mainSource, readme };
}

test('cross-repo contract parser accepts matching sidecar source and reports drift', () => {
  const source = syntheticSidecar();
  const ok = compareContract({ pin: PIN, ...source });
  assert.deepEqual(ok.differences, []);
  assert.equal(ok.sideProtocol.protocol, PIN.protocol);
  assert.deepEqual(ok.sideProtocol.features, PIN.features);

  const badCamera = compareContract({
    pin: PIN,
    ...source,
    cameraSource: source.cameraSource.replace('"orbit", ', '')
  });
  assert(badCamera.differences.some(item => item.startsWith('camera modes:')));

  const badFeatures = compareContract({
    pin: PIN,
    ...source,
    protocolSource: source.protocolSource.replace('"assets"', '"other"')
  });
  assert(badFeatures.differences.some(item => item.startsWith('features:')));

  const badMotionBlur = compareContract({
    pin: PIN,
    ...source,
    presetSource: source.presetSource.replace('"cinematic"', '"ultra"')
  });
  assert(badMotionBlur.differences.some(item => item.startsWith('motionBlur enum:')));

  const badViewmodelBounds = compareContract({
    pin: PIN,
    ...source,
    presetSource: source.presetSource.replace('VIEWMODEL_FOV_MAX: u32 = 68', 'VIEWMODEL_FOV_MAX: u32 = 70')
  });
  assert(badViewmodelBounds.differences.some(item => item.startsWith('viewmodelFov bounds:')));

  const missingDispatch = compareContract({
    pin: PIN,
    ...source,
    mainSource: source.mainSource.replace('"shutdown"', '"exit"')
  });
  assert(missingDispatch.differences.includes('main.rs dispatch missing shutdown'));

  const badSpeed = compareContract({
    pin: PIN,
    ...source,
    cameraSource: source.cameraSource.replace('CAMERA_SPEED_DEFAULT: f64 = 0.4', 'CAMERA_SPEED_DEFAULT: f64 = 0.5')
  });
  assert(badSpeed.differences.some(item => item.startsWith('camera speed bounds:')));

  const badPhases = compareContract({
    pin: PIN,
    ...source,
    cameraSource: source.cameraSource.replace('MAX_CAMERA_PHASES: usize = 3', 'MAX_CAMERA_PHASES: usize = 4')
  });
  assert(badPhases.differences.some(item => item.startsWith('camera phases max:')));

  const missingPhasesParser = compareContract({
    pin: PIN,
    ...source,
    cameraSource: source.cameraSource.replace('parse_camera_phases', 'parse_camera_only').replace('bag.get("phases")', 'bag.get("mode")')
  });
  assert(missingPhasesParser.differences.some(item => item.includes('camera.phases parsing')));
});
