const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const vendor = path.join(root, 'vendor', 'demoparser2');

test('vendored Windows parser matches the pinned upstream commit and SHA-256', () => {
  const commit = fs.readFileSync(path.join(vendor, 'BASE_COMMIT'), 'utf8').trim();
  assert.match(commit, /^[0-9a-f]{40}$/);
  const workflow = fs.readFileSync(path.join(root, '.github', 'workflows', 'parser.yml'), 'utf8');
  assert(workflow.includes(`PARSER_COMMIT: ${commit}`));
  assert(workflow.includes(`ref: ${commit}`));
  assert.match(workflow, /RUST_TOOLCHAIN: \d+\.\d+\.\d+/);

  const binary = path.join(vendor, 'demoparser2.win32-x64-msvc.node');
  const actual = crypto.createHash('sha256').update(fs.readFileSync(binary)).digest('hex');
  const pinned = fs.readFileSync(path.join(vendor, 'SHA256SUM'), 'utf8').trim().split(/\s+/);
  assert.equal(pinned[1], 'demoparser2.win32-x64-msvc.node');
  assert.equal(pinned[0], actual);
});
