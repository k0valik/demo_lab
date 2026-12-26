const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  compareFragLightRelease,
  compareGegenschlagRelease,
  compareObsRelease,
  compareAwpyDataRelease,
  compareNodeIndex,
  compareVersionStrings,
  parseDigest,
  parseCli
} = require('../scripts/check-upstream-dependencies');
const FRAG_PIN = require('../vendor/fraglight/PIN.json');
const GEG_PIN = require('../vendor/gegenschlag/PIN.json');
const NODE_PIN = require('../vendor/node/PIN.json');

const fixtureDir = path.join(__dirname, 'fixtures', 'upstream');
const fixture = name => JSON.parse(fs.readFileSync(path.join(fixtureDir, name), 'utf8'));

test('upstream release comparisons report current, newer, no-release and error states', () => {
  const frag = compareFragLightRelease(fixture('fraglight-release.json'));
  assert.equal(frag.current, FRAG_PIN.version);
  assert.equal(frag.latest, 'v0.28.0');
  assert.equal(frag.newer, false);
  assert.equal(frag.upToDate, true);

  const newerFrag = compareFragLightRelease({ ...fixture('fraglight-release.json'), tag_name: 'v0.29.0' });
  assert.equal(newerFrag.newer, true);
  assert.equal(newerFrag.upToDate, false);

  const noRelease = compareGegenschlagRelease({ status: 404, notFound: true });
  assert.equal(noRelease.latest, null);
  assert.equal(noRelease.noReleasePublished, true);
  assert.equal(noRelease.newer, false);
  assert.equal('error' in noRelease, false);

  const errorRelease = compareGegenschlagRelease({ error: 'GitHub request failed (HTTP 403)' });
  assert.match(errorRelease.error, /HTTP 403/);

  const newerGeg = compareGegenschlagRelease({ ...fixture('gegenschlag-release.json'), tag_name: 'v0.2.0' });
  assert.equal(newerGeg.newer, true);
  assert.equal(GEG_PIN.version, '0.1.0');

  const obs = compareObsRelease(fixture('obs-release.json'));
  assert.equal(obs.current, '33.0.3');
  assert.equal(obs.latest, '33.0.3');
  assert.equal(obs.expectedWebSocketVersion, '5.7.6');
  assert.equal(obs.assets[0].sha256, 'a'.repeat(64));
  assert.equal(compareObsRelease({ ...fixture('obs-release.json'), tag_name: '33.1.0' }).newer, true);

  const awpy = compareAwpyDataRelease(fixture('awpy-release.json'));
  assert.equal(awpy.current, '2000955');
  assert.equal(awpy.newer, false);
  assert.equal(compareAwpyDataRelease({ ...fixture('awpy-release.json'), tag_name: '2000999' }).newer, true);

  const node = compareNodeIndex(fixture('node-index.json'));
  assert.equal(node.current, NODE_PIN.version);
  assert.equal(node.latestSameMajor, '22.13.0');
  assert.equal(node.sameMajorNewer, true);
  assert.equal(node.latestLts, '22.13.0');
  assert.equal(node.latestOverall, '24.0.0');
  assert.equal(compareNodeIndex([{ version: 'v22.12.0', lts: 'Jod' }]).newer, false);
  assert.match(compareNodeIndex({}).error, /not an array/);
});

test('version helpers handle exact pins, numeric tags and digests', () => {
  assert.equal(compareVersionStrings('0.28.0', 'v0.28.0'), 0);
  assert.equal(compareVersionStrings('0.28.0', 'v0.29.0'), 1);
  assert.equal(compareVersionStrings('0.29.0', 'v0.28.0'), -1);
  assert.equal(compareVersionStrings('2000955', '2000999'), 44);
  assert.equal(compareVersionStrings('mystery', 'other'), null);
  assert.equal(parseDigest('sha256:' + 'A'.repeat(64)), 'a'.repeat(64));
  assert.equal(parseDigest('not-a-digest'), null);
  assert.throws(() => parseCli(['--nope']), /unknown argument/);
});

test('fixture mode CLI is deterministic/offline and returns a JSON report', () => {
  const args = [
    path.join(__dirname, '..', 'scripts', 'check-upstream-dependencies.js'),
    '--json',
    '--fraglight-json', path.join(fixtureDir, 'fraglight-release.json'),
    '--gegenschlag-json', path.join(fixtureDir, 'gegenschlag-release.json'),
    '--obs-json', path.join(fixtureDir, 'obs-release.json'),
    '--awpy-json', path.join(fixtureDir, 'awpy-release.json'),
    '--node-index-json', path.join(fixtureDir, 'node-index.json')
  ];
  const run = spawnSync(process.execPath, args, { cwd: path.join(__dirname, '..'), encoding: 'utf8', timeout: 15000 });
  assert.equal(run.status, 0, run.stderr);
  const report = JSON.parse(run.stdout);
  assert.equal(report.schema, 1);
  assert.equal(report.sources.fraglight.latest, 'v0.28.0');
  assert.equal(report.sources.gegenschlag.latest, 'v0.1.0');
  assert.equal(report.sources.obs.latest, '33.0.3');
  assert.equal(report.sources.awpy.latest, '2000955');
  assert.equal(report.sources.node.sameMajorNewer, true);
  assert(report.recommendations.some(line => line.startsWith('node:')));
  assert.equal(report.hadError, false);
});
