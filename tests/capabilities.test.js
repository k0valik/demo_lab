const test = require('node:test');
const assert = require('node:assert/strict');
const { capabilities } = require('../src/lib/capabilities');

test('Windows keeps recording, GC, storage, 3D and updater capabilities', () => {
  const c = capabilities({ platform: 'win32', parserSource: 'vendored', ffmpeg: true });
  assert.equal(c.windows, true);
  assert.equal(c.recording, true);
  assert.equal(c.hlae, true);
  assert.equal(c.steamGc, true);
  assert.equal(c.steamStorage, true);
  assert.equal(c.replay3d, true);
  assert.equal(c.updater, true);
  assert.equal(c.steamCommunity, true);
  assert.equal(c.parser, 'vendored');
  assert.equal(c.ffmpeg, true);
});

test('Linux keeps parsing, analysis, Steam Community and the 3D viewer but gates Windows-only services', () => {
  const c = capabilities({ platform: 'linux', parserSource: 'vendored', ffmpeg: false });
  assert.equal(c.windows, false);
  assert.equal(c.recording, false);
  assert.equal(c.hlae, false);
  assert.equal(c.steamGc, false);
  assert.equal(c.steamStorage, false);
  assert.equal(c.replay3d, true);
  assert.equal(c.updater, false);
  assert.equal(c.steamCommunity, true);
  assert.equal(c.parser, 'vendored');
  assert.equal(c.ffmpeg, false);
});
