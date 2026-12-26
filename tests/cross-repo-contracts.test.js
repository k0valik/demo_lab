const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const presets = require('../src/lib/recordingPresets');
const fragPin = require('../vendor/fraglight/PIN.json');
const helperPin = require('../vendor/recording-helper/PIN.json');
const gegPin = require('../vendor/gegenschlag/PIN.json');
const gegContract = require('./fixtures/gegenschlag-contract/demolab-contract.json');
const {
  FRAGLIGHT_METHODS,
  compareFraglightContractSnapshot,
  checkFraglightContractObject,
  parseGegenschlagSource,
  compareGegenschlagSource,
  parseCli
} = require('../scripts/check-cross-repo-contracts');
const { compareGegenschlagContractSnapshot } = require('../scripts/runtime-dependencies');

const clone = value => JSON.parse(JSON.stringify(value));

function fragContract() {
  return {
    schema: 1,
    contract: 'demolab-fraglight-sidecar',
    protocol: fragPin.protocol,
    engine: 'fraglight-sidecar',
    version: fragPin.version,
    features: [...fragPin.features],
    methods: [...FRAGLIGHT_METHODS],
    effects: { keys: [...presets.EFFECT_KEYS], fields: clone(presets.EFFECT_FIELDS) },
    camera: {
      fields: clone(presets.CAMERA_FIELDS),
      modes: [...presets.CAMERA_MODES],
      anchors: [...presets.CAMERA_ANCHORS],
      targets: [...presets.CAMERA_TARGETS],
      easings: [...presets.EASINGS],
      speed: {
        min: presets.CAMERA_FIELDS.speed.min,
        max: presets.CAMERA_FIELDS.speed.max,
        default: presets.CAMERA_SPEED_DEFAULT
      },
      maxPhases: presets.MAX_CAMERA_PHASES
    },
    pov: {
      version: 'hlae-v2.193.2-mirv_pov+clipforge-parts',
      file: 'res/pov/AfxHookSource2.dll',
      sha256: '3f4bbbefcfb429608bf4fcaebd1e890a0ceb3833c202faf425078567db0f9a10',
      companionFiles: ['LICENSE-HLAE.txt', 'README.md', 'clipforge-parts.patch']
    },
    hud: { source: 'scripts/hud.cjs', sha256: helperPin.hudSha256, license: 'MIT' },
    assets: { pinsFile: 'assets/PINS.json', schema: 2 },
    release: {
      assetName: 'fraglight-engine-windows-x64.zip',
      archiveRoot: 'fraglight-engine-windows-x64',
      binary: 'fraglight-engine.exe',
      platforms: ['win32-x64']
    }
  };
}

test('FragLight contract snapshot comparator validates and detects drift', () => {
  const base = fragContract();
  assert.deepEqual(checkFraglightContractObject(base, { pin: fragPin }), []);
  const mutated = clone(base);
  mutated.features = ['record'];
  assert(compareFraglightContractSnapshot(mutated, { pin: fragPin }).some(e => e.includes('features')));
  const mutated2 = clone(base);
  mutated2.effects.fields.hud.values = ['full'];
  assert(compareFraglightContractSnapshot(mutated2, { pin: fragPin }).some(e => e.includes('effects.fields')));
  const mutated3 = clone(base);
  mutated3.camera.fields.distance.max = 999;
  assert(compareFraglightContractSnapshot(mutated3, { pin: fragPin }).some(e => e.includes('camera.fields')));
  const mutated4 = clone(base);
  mutated4.hud.sha256 = 'f'.repeat(64);
  assert(compareFraglightContractSnapshot(mutated4, { pin: fragPin }).some(e => e.includes('hud.sha256')));
  const mutated5 = clone(base);
  mutated5.pov.companionFiles = [];
  assert(checkFraglightContractObject(mutated5, { pin: fragPin }).some(e => e.includes('companionFiles')));
});

test('Gegenschlag source parser and contract comparators detect drift', () => {
  const derived = {
    engine: 'gegenschlag-engine',
    version: '0.1.0',
    protocol: 0,
    rulesetVersion: 'cs2-2025.12',
    license: 'MIT',
    repository: 'https://github.com/k0vaclanker/Gegenschlag',
    modes: ['live'],
    features: [...gegPin.features],
    methods: [...gegContract.methods],
    events: [...gegContract.events],
    obs: { ...gegPin.obs }
  };
  assert.deepEqual(compareGegenschlagSource(derived, { pin: gegPin, contract: gegContract }), []);
  assert(compareGegenschlagSource({ ...derived, protocol: 1 }, { pin: gegPin, contract: gegContract }).some(e => e.includes('protocol')));
  assert(compareGegenschlagSource({ ...derived, features: ['gsi'] }, { pin: gegPin, contract: gegContract }).some(e => e.includes('features')));
  assert(
    compareGegenschlagSource({ ...derived, methods: derived.methods.slice(0, 2) }, { pin: gegPin, contract: gegContract }).some(e =>
      e.includes('methods')
    )
  );
  assert(
    compareGegenschlagSource({ ...derived, events: ['warning'] }, { pin: gegPin, contract: gegContract }).some(e => e.includes('events'))
  );
  assert(compareGegenschlagContractSnapshot({ ...gegPin, commit: '1'.repeat(40) }, gegContract).length === 0);

  const synthetic = parseGegenschlagSource({
    cli: 'pub const ENGINE_NAME: &str = "gegenschlag-engine";\npub const PROTOCOL_VERSION: u32 = 0;\npub const ENGINE_VERSION: &str = env!("CARGO_PKG_VERSION");',
    rules: 'pub const RULESET_VERSION: &str = "cs2-2025.12";',
    config: 'pub const EXPECTED_OBS_VERSION: &str = "33.0.3";\npub const EXPECTED_OBS_WEBSOCKET_VERSION: &str = "5.7.6";',
    cargo: '[workspace.package]\nversion = "0.1.0"\nlicense = "MIT"\nrepository = "https://github.com/k0vaclanker/Gegenschlag"\n',
    engine: 'pub fn hello_result() -> Value {\n        json!({\n            "features": ["gsi", "sessions"],\n            "modes": ["live"]\n        })\n    }\nfn x(){ self.push_event("warning", v); }',
    protocol: 'let result: Result<Value, ProtocolError> = match method.as_str() {\n        "hello" => Ok(x),\n        "shutdown" => {}\n        other => Err(x),\n    };',
    captureRuntime: ''
  });
  assert.equal(synthetic.engine, 'gegenschlag-engine');
  assert.equal(synthetic.protocol, 0);
  assert.equal(synthetic.version, '0.1.0');
  assert.deepEqual(synthetic.features, ['gsi', 'sessions']);
  assert.deepEqual(synthetic.methods, ['hello', 'shutdown']);
  assert.deepEqual(synthetic.events, ['warning']);
});

test('cross-repo CLI supports help, argument validation and required checkout failures', () => {
  const script = path.join(__dirname, '..', 'scripts', 'check-cross-repo-contracts.js');
  const help = spawnSync(process.execPath, [script, '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--require/);
  const missing = spawnSync(process.execPath, [script, '--fraglight', path.join(__dirname, 'does-not-exist'), '--require'], {
    encoding: 'utf8'
  });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /checkout not found/);
  assert.throws(() => parseCli(['--fraglight']), /requires a directory/);
  assert.throws(() => parseCli(['--unknown']), /unknown argument/);
});
