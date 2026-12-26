const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  deriveDependencyState,
  summarizeDependencyStates,
  deriveAllStates,
  normalizeVersion,
  compareNumericVersions,
  STATES
} = require('../src/lib/runtimeDependencyState');

const fixturePath = path.join(__dirname, 'fixtures', 'runtime-dependencies', 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
const derive = (id, extra = {}) =>
  deriveDependencyState({ manifest, id, platformKey: 'win32-x64', ...extra });

test('version helpers normalize leading v and compare numeric versions only when possible', () => {
  assert.equal(normalizeVersion('v2.193.2'), '2.193.2');
  assert.equal(normalizeVersion('V2.193.2'), 'V2.193.2');
  assert.equal(compareNumericVersions('v2.193.2', '2.193.2'), 0);
  assert.equal(compareNumericVersions('2.194.0', '2.193.2'), 1);
  assert.equal(compareNumericVersions('2.193.2', '2.194.0'), -1);
  assert.equal(compareNumericVersions('N-130505-g065ec55e1d', 'N-130506-g065ec55e1d'), null);
});

test('downloaded dependency states cover missing, ready, outdated, incompatible, declined, blocked and unknown', () => {
  let s = derive('hlae');
  assert.equal(s.state, 'unknown');
  assert.equal(s.action.type, 'check');
  assert.equal(s.needsAction, false);

  s = derive('hlae', { probe: { ok: false, missingFiles: ['HLAE.exe'] } });
  assert.equal(s.state, 'missing');
  assert.equal(s.action.type, 'install');
  assert.equal(s.needsAction, true);
  assert.equal(s.pinned.version, 'v2.193.2');
  assert.equal(s.download.url, 'https://github.com/advancedfx/advancedfx/releases/download/v2.193.2/hlae_2_193_2.zip');

  const ready = derive('hlae', { installed: { version: 'v2.193.2', source: 'managed' }, probe: { ok: true, version: 'v2.193.2' } });
  assert.equal(ready.state, 'ready');
  assert.equal(ready.provenance, 'managed');
  assert.equal(ready.action, null);
  assert.equal(ready.needsAction, false);

  const shaReady = derive('hlae', {
    probe: { ok: true, sha256: '44eec643c4abbe2965b17a0b5e0a9afce5cb77f437b1907a5dd359c021e0dd86' }
  });
  assert.equal(shaReady.state, 'ready');

  const outdated = derive('hlae', { probe: { ok: true, version: 'v2.193.1' } });
  assert.equal(outdated.state, 'outdated');
  assert.equal(outdated.action.type, 'update');
  assert.equal(outdated.reason, 'version-mismatch');
  assert.equal(outdated.needsAction, true);

  const downgrade = derive('hlae', { installed: { version: 'v2.194.0' }, probe: { ok: true, version: 'v2.194.0' } });
  assert.equal(downgrade.state, 'outdated');
  assert.equal(downgrade.downgrade, true);

  const shaMismatch = derive('hlae', {
    probe: { ok: true, version: 'v2.193.2', sha256: 'e'.repeat(64) }
  });
  assert.equal(shaMismatch.state, 'outdated');
  assert.equal(shaMismatch.reason, 'sha256-mismatch');

  const incompatible = derive('fraglight-engine', { probe: { ok: true, version: '0.27.0', protocol: 1, features: ['record'] } });
  assert.equal(incompatible.state, 'incompatible');
  assert.equal(incompatible.action.type, 'reinstall-app');
  assert.ok(/feature-missing/.test(incompatible.reason) || incompatible.reason === 'version-mismatch');

  const protocolMismatch = derive('fraglight-engine', {
    probe: {
      ok: true,
      version: '0.28.0',
      protocol: 2,
      features: ['record', 'autoStart', 'pov-target', 'assets', 'effects.v2', 'camera.v2', 'hud.none']
    }
  });
  assert.equal(protocolMismatch.state, 'incompatible');
  assert.equal(protocolMismatch.reason, 'protocol-mismatch');

  const missingFiles = derive('hlae', { installed: { version: 'v2.193.2' }, probe: { ok: false, missingFiles: ['HLAE.exe'] } });
  assert.equal(missingFiles.state, 'incompatible');
  assert.equal(missingFiles.reason, 'incomplete-install');
  assert.equal(missingFiles.action.type, 'update');
  assert.equal(missingFiles.needsAction, true);

  const declined = derive('geometry', { probe: { ok: false, missingFiles: ['de_dust2.mesh'] }, declined: true });
  assert.equal(declined.state, 'declined');
  assert.equal(declined.action.type, 'enable');
  assert.equal(declined.needsAction, false);

  const optionalMissing = derive('geometry', { probe: { ok: false, missingFiles: ['de_dust2.mesh'] } });
  assert.equal(optionalMissing.state, 'missing');
  assert.equal(optionalMissing.optional, true);
  assert.equal(optionalMissing.needsAction, false);
  assert.equal(optionalMissing.action.type, 'install');

  const blocked = derive('hlae', { probe: { ok: false, missingFiles: ['HLAE.exe'] }, blockedReason: 'Close CS2 before updating' });
  assert.equal(blocked.state, 'blocked');
  assert.equal(blocked.underlyingState, 'missing');
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.blockedReason, 'Close CS2 before updating');
  assert.equal(blocked.action.type, 'install');
  assert.equal(blocked.action.blocked, true);

  const blockedMap = derive('hlae', {
    probe: { ok: false, missingFiles: ['HLAE.exe'] },
    blockedReason: { hlae: 'recording active', ffmpeg: 'other' }
  });
  assert.equal(blockedMap.state, 'blocked');
  assert.equal(blockedMap.blockedReason, 'recording active');

  const updating = derive('hlae', {
    probe: { ok: true, version: 'v2.193.1' },
    operation: { phase: 'downloading', progress: 1.7, step: 'download' }
  });
  assert.equal(updating.state, 'updating');
  assert.equal(updating.underlyingState, 'outdated');
  assert.equal(updating.operation.progress, 1);
  assert.equal(updating.operation.step, 'download');
  assert.equal(updating.action.type, 'wait');
  assert.equal(updating.needsAction, false);

  const opError = derive('hlae', {
    probe: { ok: false, missingFiles: ['HLAE.exe'] },
    operation: { phase: 'error', error: 'checksum mismatch' }
  });
  assert.equal(opError.state, 'error');
  assert.equal(opError.error, 'checksum mismatch');
  assert.equal(opError.underlyingState, 'missing');
  assert.equal(opError.action.type, 'install');
  assert.equal(opError.action.reason, 'retry');

  const versionUnknown = derive('hlae', { probe: { ok: true } });
  assert.equal(versionUnknown.state, 'unknown');
  assert.equal(versionUnknown.action.type, 'verify');
  assert.equal(versionUnknown.needsAction, false);

  const unsupported = deriveDependencyState({ manifest, id: 'hlae', platformKey: 'linux-x64' });
  assert.equal(unsupported.state, 'unsupported');
  assert.equal(unsupported.supported, false);
  assert.equal(unsupported.needsAction, false);
  assert.ok(STATES.includes(unsupported.state));
});

test('bundled dependency states verify version/sha and missing files', () => {
  const missing = derive('fraglight-engine', { probe: { ok: false, error: 'sidecar missing' } });
  assert.equal(missing.state, 'missing');
  assert.equal(missing.provenance, 'bundled');
  assert.equal(missing.action.type, 'reinstall-app');
  assert.equal(missing.needsAction, true);

  const ready = derive('fraglight-engine', {
    probe: {
      ok: true,
      version: '0.28.0',
      protocol: 1,
      features: ['record', 'autoStart', 'pov-target', 'assets', 'effects.v2', 'camera.v2', 'hud.none']
    }
  });
  assert.equal(ready.state, 'ready');
  assert.equal(ready.provenance, 'bundled');
  assert.equal(ready.needsAction, false);

  const wrongVersion = derive('fraglight-engine', {
    probe: {
      ok: true,
      version: '0.27.0',
      protocol: 1,
      features: ['record', 'autoStart', 'pov-target', 'assets', 'effects.v2', 'camera.v2', 'hud.none']
    }
  });
  assert.equal(wrongVersion.state, 'incompatible');
  assert.equal(wrongVersion.reason, 'version-mismatch');
  assert.equal(wrongVersion.action.type, 'reinstall-app');

  const wrongSha = derive('pov-hook', { probe: { ok: true, sha256: 'f'.repeat(64) } });
  assert.equal(wrongSha.state, 'incompatible');
  assert.equal(wrongSha.reason, 'sha256-mismatch');

  const optionalMissing = derive('replay3d', { probe: { ok: false } });
  assert.equal(optionalMissing.state, 'missing');
  assert.equal(optionalMissing.needsAction, false);
  assert.equal(optionalMissing.action.type, 'reinstall-app');

  const optionalIncompatible = derive('replay3d', { probe: { ok: true, incompatible: true, reason: 'gpu-unsupported' } });
  assert.equal(optionalIncompatible.state, 'incompatible');
  assert.equal(optionalIncompatible.needsAction, true);
});

test('external and prerequisite dependencies report ready/missing/incompatible without download actions', () => {
  const externalReady = deriveDependencyState({
    manifest,
    id: 'obs',
    platformKey: 'linux-x64',
    probe: { ok: true, version: '33.0.3', path: '/usr/bin/obs' }
  });
  assert.equal(externalReady.state, 'ready');
  assert.equal(externalReady.provenance, 'external');
  assert.equal(externalReady.installed.source, 'external');
  assert.equal(externalReady.download, null);

  const externalMissing = deriveDependencyState({
    manifest,
    id: 'obs',
    platformKey: 'linux-x64',
    probe: { ok: false, error: 'not found' }
  });
  assert.equal(externalMissing.state, 'missing');
  assert.equal(externalMissing.action.type, 'configure-external');
  assert.equal(externalMissing.needsAction, false);

  const externalWrong = deriveDependencyState({ manifest, id: 'obs', platformKey: 'linux-x64', probe: { ok: true, version: '32.1.0' } });
  assert.equal(externalWrong.state, 'incompatible');
  assert.equal(externalWrong.reason, 'version-mismatch');
  assert.equal(externalWrong.action.type, 'configure-external');
  assert.equal(externalWrong.needsAction, true);

  const externalUnknown = deriveDependencyState({ manifest, id: 'obs', platformKey: 'linux-x64' });
  assert.equal(externalUnknown.state, 'unknown');
  assert.equal(externalUnknown.action.type, 'check');

  const prerequisiteMissing = derive('cs2', { probe: { ok: false, missingFiles: ['game/csgo/steam.inf'] } });
  assert.equal(prerequisiteMissing.state, 'missing');
  assert.equal(prerequisiteMissing.action.type, 'resolve-prerequisite');
  assert.equal(prerequisiteMissing.needsAction, true);

  const prerequisiteReady = derive('cs2', { probe: { ok: true, path: '/cs2' } });
  assert.equal(prerequisiteReady.state, 'ready');
  assert.equal(prerequisiteReady.provenance, 'prerequisite');
});

test('deriveAllStates and summary aggregate readiness, attention, updates and operation status', () => {
  const probes = {
    demoparser2: { ok: true, version: '0.42.0' },
    'fraglight-engine': {
      ok: true,
      version: '0.28.0',
      protocol: 1,
      features: ['record', 'autoStart', 'pov-target', 'assets', 'effects.v2', 'camera.v2', 'hud.none']
    },
    'pov-hook': { ok: true },
    hlae: { ok: false, missingFiles: ['HLAE.exe'] },
    ffmpeg: { ok: true, version: 'N-130505-g065ec55e1d' },
    'recording-helper': { ok: true },
    replay3d: { ok: true },
    geometry: { ok: false, missingFiles: ['de_dust2.mesh'] },
    obs: { ok: false, error: 'missing' },
    'gegenschlag-engine': { ok: true, version: '0.1.0', protocol: 0 },
    'ocr-small': { ok: false, missingFiles: ['PP-OCRv6_small_det.mnn'] },
    cs2: { ok: true }
  };
  const result = deriveAllStates({
    manifest,
    platformKey: 'win32-x64',
    probes,
    declined: ['ocr-small']
  });
  assert.equal(result.platformKey, 'win32-x64');
  assert.equal(result.release.version, '1.0.1');
  assert.equal(result.states.length, manifest.dependencies.length);
  const summary = result.summary;
  assert.equal(summary.byId.hlae.state, 'missing');
  assert.equal(summary.byId.geometry.state, 'missing');
  assert.equal(summary.byId['ocr-small'].state, 'declined');
  assert.equal(summary.byId['gegenschlag-engine'].state, 'ready');
  assert.equal(summary.missingRequired, 1);
  assert.equal(summary.missingOptional, 2);
  assert.equal(summary.declined, 1);
  assert.equal(summary.attentionRequired, 1);
  assert.equal(summary.attentionOptional, 0);
  assert.equal(summary.installable, 3);
  assert.equal(summary.updatesAvailable, 0);
  assert.equal(summary.overall, 'attention');

  const updating = deriveAllStates({
    manifest,
    platformKey: 'win32-x64',
    probes,
    operations: { hlae: { phase: 'verifying', progress: 0.5, step: 'verify' } },
    blockedReason: { ffmpeg: 'Close CS2' }
  });
  assert.equal(updating.summary.byId.hlae.state, 'updating');
  assert.equal(updating.summary.byId.ffmpeg.state, 'ready');
  assert.equal(updating.summary.updating, 1);
  assert.equal(updating.summary.overall, 'updating');

  const allReady = deriveAllStates({
    manifest,
    platformKey: 'linux-x64',
    probes: {
      demoparser2: { ok: true, version: '0.42.0' },
      ffmpeg: { ok: true, version: 'N-130505-g065ec55e1d' },
      geometry: { ok: false },
      obs: { ok: true, version: '33.0.3' },
      'gegenschlag-engine': { ok: true, protocol: 0 },
      'ocr-small': { ok: true },
      cs2: { ok: true }
    },
    declined: ['geometry']
  });
  assert.equal(allReady.summary.byId['fraglight-engine'].state, 'unsupported');
  assert.equal(allReady.summary.byId['recording-helper'].state, 'unsupported');
  assert.equal(allReady.summary.byId.replay3d.state, 'unknown');
  assert.equal(allReady.summary.byId.obs.state, 'ready');
  assert.equal(allReady.summary.byId.obs.provenance, 'external');
  assert.equal(allReady.summary.overall, 'ready');

  const empty = summarizeDependencyStates([]);
  assert.equal(empty.overall, 'ready');
  assert.equal(empty.attentionCount, 0);
  assert.throws(() => deriveDependencyState({ manifest, id: 'no-such', platformKey: 'win32-x64' }), /Unknown runtime dependency/);
});
