const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const wfDir = path.join(root, '.github', 'workflows');
const read = name => fs.readFileSync(path.join(wfDir, name), 'utf8');
const workflows = () => fs.readdirSync(wfDir).filter(name => name.endsWith('.yml') || name.endsWith('.yaml'));

test('all GitHub Actions workflow uses are pinned by full commit SHA and forbid dangerous triggers/permissions', () => {
  for (const name of workflows()) {
    const text = read(name);
    for (const [index, line] of text.split(/\r?\n/).entries()) {
      const stripped = line.replace(/#.*$/, '');
      assert(!/pull_request_target\s*:/.test(stripped), `${name}:${index + 1} must not use pull_request_target`);
      assert(!/permissions\s*:\s*write-all/.test(stripped), `${name}:${index + 1} must not use write-all`);
      const uses = /^\s*(?:-\s*)?uses:\s*([^\s#]+)/.exec(line);
      if (!uses) continue;
      const ref = uses[1];
      if (ref.startsWith('./')) continue;
      assert.match(ref, /@[0-9a-f]{40}$/, `${name}:${index + 1} action ${ref} must be pinned by full SHA`);
      assert.doesNotMatch(ref, /@(main|master|latest|v\d+(?:\.\d+)*)$/, `${name}:${index + 1} floating action ${ref}`);
      assert(!line.includes('uses: actions/upload-artifact@ea165f'), `${name}:${index + 1} must use the unified upload-artifact pin`);
    }
  }
});

test('CI has a real cross-repo contracts job checking out pinned FragLight and Gegenschlag revisions', () => {
  const ci = read('ci.yml');
  assert.match(ci, /^permissions:\n  contents: read/m);
  assert.match(ci, /\n  contracts:\n/);
  assert.match(ci, /id: pins/);
  assert.match(ci, /repository: \$\{\{ steps\.pins\.outputs\.fraglight_repository \}\}/);
  assert.match(ci, /ref: \$\{\{ steps\.pins\.outputs\.fraglight_commit \}\}/);
  assert.match(ci, /repository: \$\{\{ steps\.pins\.outputs\.gegenschlag_repository \}\}/);
  assert.match(ci, /ref: \$\{\{ steps\.pins\.outputs\.gegenschlag_commit \}\}/);
  assert.match(ci, /path: _fraglight/);
  assert.match(ci, /path: _gegenschlag/);
  assert.match(ci, /persist-credentials: false/);
  assert.match(ci, /node scripts\/runtime-dependencies\.js --validate/);
  assert.match(ci, /node scripts\/check-cross-repo-contracts\.js --fraglight _fraglight --gegenschlag _gegenschlag --require/);
  assert.match(ci, /node scripts\/sync-gegenschlag-protocol\.js --check --engine _gegenschlag --require/);
  assert.match(ci, /git -C _fraglight rev-parse HEAD/);
  assert.match(ci, /git -C _gegenschlag rev-parse HEAD/);
  assert.doesNotMatch(ci, /contents: write/);
});

test('recording-engine and release workflows verify the FragLight contract and dependency manifest', () => {
  const recording = read('recording-engine.yml');
  assert.match(recording, /node scripts\/check-cross-repo-contracts\.js --fraglight _fraglight --require/);
  assert(recording.indexOf('Verify pinned FragLight revision') < recording.indexOf('Verify FragLight cross-repo contract'));
  for (const filter of [
    "scripts/check-cross-repo-contracts.js",
    "scripts/runtime-dependencies.js",
    "vendor/gegenschlag/**",
    "vendor/runtime-dependencies/**",
    "tests/fixtures/gegenschlag-contract/**"
  ]) {
    assert(recording.includes(`'${filter}'`), `recording-engine workflow watches ${filter}`);
  }
  const release = read('release.yml');
  assert.match(release, /workflow_dispatch:/);
  assert.match(release, /node scripts\/runtime-dependencies\.js --validate/);
  assert.match(release, /node scripts\/sync-gegenschlag-protocol\.js --check/);
  assert.match(release, /node scripts\/check-cross-repo-contracts\.js --fraglight _fraglight --require/);
  assert.match(release, /gh attestation verify/);
  assert.match(release, /if: github\.event_name == 'push' && startsWith\(github\.ref, 'refs\/tags\/v'\) && github\.repository == 'k0valik\/demo_lab'/);
  assert.match(release, /permissions:\n      contents: write\n      id-token: write\n      attestations: write/);
  assert.match(release, /^permissions:\n  contents: read/m);
  // Cross-repo validation happens before packaging, and HLAE/FFmpeg remain runtime-owned.
  assert(release.indexOf('Verify FragLight cross-repo contract') < release.indexOf('Build Windows installer'));
  assert(!release.includes('hlae-vendor') && !release.includes('ffmpeg-vendor'));
});

test('upstream watch workflow is report-only, scheduled/manual and read-only', () => {
  const watch = read('upstream-watch.yml');
  assert.match(watch, /schedule:/);
  assert.match(watch, /workflow_dispatch:/);
  assert.match(watch, /^permissions:\n  contents: read/m);
  assert.doesNotMatch(watch, /contents: write|id-token: write|attestations: write/);
  assert.match(watch, /node scripts\/check-recording-assets\.js --json/);
  assert.match(watch, /node scripts\/check-upstream-dependencies\.js --json/);
  assert.match(watch, /node scripts\/runtime-dependencies\.js --validate --json/);
  assert.match(watch, /node scripts\/sync-gegenschlag-protocol\.js --check/);
  assert.match(watch, /actions\/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9/);
  assert.doesNotMatch(watch, /gh release create|git tag/);
});
