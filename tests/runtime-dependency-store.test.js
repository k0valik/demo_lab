const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRuntimeDependencyStore, sanitizeRecord, sanitizePreferences } = require('../src/lib/runtimeDependencyStore');

const tempDir = prefix => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

test('store writes sanitized install records atomically under userData and ignores corrupt files', () => {
  const dir = tempDir('demolab-dep-store-');
  try {
    const store = createRuntimeDependencyStore({ userData: dir, clock: () => 1234567890 });
    assert.equal(store.record('hlae'), null);
    assert.deepEqual(store.records(), {});
    assert.deepEqual(store.preferences(), { declined: [], lastSeenRelease: '', onboarded: false, dismissedRelease: '' });

    const saved = store.saveRecord('hlae', {
      version: 'v2.193.2',
      sha256: 'a'.repeat(64).toUpperCase(),
      size: 9137061,
      url: 'https://github.com/advancedfx/advancedfx/releases/download/v2.193.2/hlae_2_193_2.zip',
      source: 'https://github.com/advancedfx/advancedfx/releases/tag/v2.193.2',
      license: 'MIT',
      tag: 'v2.193.2',
      executor: 'fraglight-assets',
      managedDir: 'hlae',
      path: path.join(dir, 'hlae', 'HLAE.exe'),
      manifestRelease: '1.0.1',
      installedAt: 1234567890,
      secret: 'must-not-be-stored',
      token: 'secret-token'
    });
    assert.equal(saved.sha256, 'a'.repeat(64));
    assert.equal(saved.secret, undefined);
    assert.equal(saved.token, undefined);
    assert.deepEqual(store.record('hlae'), saved);
    const raw = JSON.parse(fs.readFileSync(store.recordsFile, 'utf8'));
    assert.equal(raw.schema, 1);
    assert.equal(raw.records.hlae.version, 'v2.193.2');
    assert.equal(fs.readdirSync(path.dirname(store.recordsFile)).some(name => name.endsWith('.tmp')), false);
    if (process.platform !== 'win32') assert.equal(fs.statSync(store.recordsFile).mode & 0o077, 0, 'records file is private to the user');

    const partial = sanitizeRecord({ version: 'bad version!', sha256: 'not-hex', size: -1, installedAt: 0, path: '' });
    assert.equal(partial, null);
    const sanitized = sanitizeRecord({ version: '0.1.0', sha256: 'b'.repeat(64), managedDir: '../evil', size: 12.5 });
    assert.deepEqual(sanitized, { version: '0.1.0', sha256: 'b'.repeat(64) });

    assert.equal(store.clearRecord('hlae'), true);
    assert.equal(store.clearRecord('hlae'), false);
    assert.equal(store.record('hlae'), null);

    fs.writeFileSync(store.recordsFile, '{not json');
    assert.deepEqual(store.records(), {});
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('store managed paths reject escapes and temp cleanup only touches its staging folder', () => {
  const dir = tempDir('demolab-dep-store-paths-');
  try {
    const store = createRuntimeDependencyStore({ userData: dir });
    assert.equal(store.managedPath('hlae'), path.join(dir, 'hlae'));
    assert.equal(store.managedPath('dependencies/obs/bin'), path.join(dir, 'dependencies', 'obs', 'bin'));
    assert.throws(() => store.managedPath('../outside'), /Unsafe managed directory|escapes/);
    assert.throws(() => store.managedPath('/etc'), /Unsafe managed directory/);
    assert.throws(() => store.managedPath('a/../../outside'), /Unsafe managed directory|escapes/);
    assert.throws(() => store.managedPath(''), /Unsafe managed directory/);

    const tempA = store.tempDir('hlae');
    const tempB = store.tempDir('ffmpeg');
    assert.ok(tempA.startsWith(store.tempRoot + path.sep));
    fs.writeFileSync(path.join(tempA, 'download.part'), 'partial');
    fs.mkdirSync(path.join(tempB, 'nested'), { recursive: true });
    fs.writeFileSync(path.join(tempB, 'nested', 'file'), 'partial');
    const outside = path.join(dir, 'keep.txt');
    fs.writeFileSync(outside, 'keep');
    assert.equal(store.cleanupTemp(), 2);
    assert.equal(fs.existsSync(tempA), false);
    assert.equal(fs.existsSync(tempB), false);
    assert.equal(fs.existsSync(outside), true);
    assert.throws(() => store.tempDir('../evil'), /Invalid dependency id/);
    assert.throws(() => store.saveRecord('bad id', { version: '1.0.0' }), /Invalid dependency id/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('store preferences persist declined components and last seen release safely', () => {
  const dir = tempDir('demolab-dep-store-prefs-');
  try {
    const store = createRuntimeDependencyStore({ userData: dir });
    store.setDeclined('geometry', true);
    store.setDeclined('obs', true);
    store.setDeclined('geometry', false);
    assert.deepEqual(store.preferences().declined, ['obs']);
    store.markReleaseSeen('1.0.1');
    assert.equal(store.preferences().lastSeenRelease, '1.0.1');
    assert.equal(store.preferences().onboarded, false);
    assert.deepEqual(sanitizePreferences({ declined: ['ok', 'bad id', 'ok', 4], lastSeenRelease: ' 1.0.1 ', onboarded: 1, dismissedRelease: ' 1.0.1 ' }), {
      declined: ['ok'],
      lastSeenRelease: '1.0.1',
      onboarded: true,
      dismissedRelease: '1.0.1'
    });
    fs.writeFileSync(store.preferencesFile, JSON.stringify({ declined: ['../evil', 'geometry'] }));
    assert.deepEqual(store.preferences().declined, ['geometry']);

    assert.equal(store.seenManifest(), null);
    const seen = { schema: 1, release: { name: 'CS2 DemoLab', version: '1.0.0' }, dependencies: [] };
    store.saveSeenManifest(seen);
    assert.deepEqual(store.seenManifest(), seen);
    if (process.platform !== 'win32') assert.equal(fs.statSync(store.seenManifestFile).mode & 0o077, 0, 'seen manifest file is private to the user');
    fs.writeFileSync(store.seenManifestFile, '{broken');
    assert.equal(store.seenManifest(), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
