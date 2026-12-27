const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const vendor = path.join(root, 'vendor', 'demoparser2');
const BINARIES = {
  win32: 'demoparser2.win32-x64-msvc.node',
  linux: 'demoparser2.linux-x64-gnu.node'
};
const sha256 = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

test('vendored parser binaries match the pinned upstream commit and SHA-256', () => {
  const commit = fs.readFileSync(path.join(vendor, 'BASE_COMMIT'), 'utf8').trim();
  assert.match(commit, /^[0-9a-f]{40}$/);
  const workflow = fs.readFileSync(path.join(root, '.github', 'workflows', 'parser.yml'), 'utf8');
  assert(workflow.includes("tr -d '[:space:]' < vendor/demoparser2/BASE_COMMIT"), 'workflow reads BASE_COMMIT pin');
  assert(workflow.includes('ref: ${{ steps.parser.outputs.commit }}'), 'workflow checks out the BASE_COMMIT pin');
  assert(!workflow.includes(commit), 'workflow must not duplicate the pinned commit SHA');
  assert.match(workflow, /RUST_TOOLCHAIN: \d+\.\d+\.\d+/);
  for (const target of ['win32-x64-msvc', 'linux-x64-gnu']) assert(workflow.includes(`target: ${target}`));
  assert.match(workflow, /actions\/checkout@[0-9a-f]{40}/, 'checkout pinned by SHA');
  assert.match(workflow, /actions\/upload-artifact@[0-9a-f]{40}/, 'upload-artifact pinned by SHA');

  const sums = Object.fromEntries(
    fs
      .readFileSync(path.join(vendor, 'SHA256SUMS'), 'utf8')
      .trim()
      .split(/\r?\n/)
      .map(line => line.trim().split(/\s+/))
      .map(([hash, name]) => [name, hash])
  );
  for (const name of Object.values(BINARIES)) {
    assert.equal(sums[name], sha256(path.join(vendor, name)), `${name} checksum`);
  }
});

const platformBinary = process.platform === 'win32' ? BINARIES.win32 : process.platform === 'linux' ? BINARIES.linux : null;
if (platformBinary) {
  test('vendored parser loads on this platform', () => {
    const parser = require(path.join(vendor, platformBinary));
    for (const name of ['parseHeader', 'parseEvents', 'parseTicks', 'parseGrenades', 'parseWeapons', 'parsePlayerInfo']) {
      assert.equal(typeof parser[name], 'function', name);
    }
  });
}
