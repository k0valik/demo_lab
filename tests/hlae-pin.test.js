const test = require('node:test');
const assert = require('node:assert/strict');
const { PINNED_RELEASE, latestRelease } = require('../src/lib/hlae');

test('HLAE update lookup returns the pinned, checksum-verified release without network access', async () => {
  assert.deepEqual(PINNED_RELEASE, {
    version: '2.193.2',
    published: '2026-11-24T03:15:52Z',
    url: 'https://github.com/advancedfx/advancedfx/releases/download/v2.193.2/hlae_2_193_2.zip',
    size: 9137061,
    sha256: '44eec643c4abbe2965b17a0b5e0a9afce5cb77f437b1907a5dd359c021e0dd86'
  });
  assert.deepEqual(await latestRelease(), PINNED_RELEASE);
});
