const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Updater, cmpVersion } = require('../src/lib/updater');

const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');

function releaseResponse({ digest, size, installer }) {
  return new Response(
    JSON.stringify({
      tag_name: 'v1.1.0',
      body: 'Release notes',
      published_at: '2026-12-22T00:00:00Z',
      html_url: 'https://github.com/k0valik/demo_lab/releases/tag/v1.1.0',
      assets: [
        {
          name: 'CS2-DemoLab-Setup-1.1.0.exe',
          size,
          digest: digest === undefined ? undefined : `sha256:${digest}`,
          browser_download_url: 'https://example.invalid/CS2-DemoLab-Setup-1.1.0.exe'
        }
      ]
    }),
    { status: 200, headers: { 'content-type': 'application/json' } }
  );
}

test('updater downloads and verifies the GitHub sha256 digest', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-updater-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const installer = Buffer.from('fake installer bytes');
  const digest = sha256(installer);
  const fetch = async url =>
    String(url).includes('/releases/latest')
      ? releaseResponse({ digest, size: installer.length, installer })
      : new Response(installer, { status: 200 });
  const updater = new Updater({ dir, version: '1.0.0', installed: true, fetch });
  const checked = await updater.check();
  assert.equal(checked.status, 'available');
  assert.equal(checked.latest, '1.1.0');
  const downloaded = await updater.download();
  assert.equal(downloaded.status, 'ready');
  assert.deepEqual(fs.readFileSync(path.join(dir, 'CS2-DemoLab-Setup-1.1.0.exe')), installer);
});

test('updater refuses a release without a SHA-256 digest', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-updater-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const installer = Buffer.from('fake installer bytes');
  const fetch = async url =>
    String(url).includes('/releases/latest')
      ? releaseResponse({ size: installer.length, installer })
      : new Response(installer, { status: 200 });
  const updater = new Updater({ dir, version: '1.0.0', installed: true, fetch });
  assert.equal((await updater.check()).status, 'available');
  await assert.rejects(() => updater.download(), /SHA-256/);
  assert.equal(updater.state().status, 'available');
  assert(!fs.existsSync(path.join(dir, 'CS2-DemoLab-Setup-1.1.0.exe')));
});

test('updater rejects a tampered installer', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-updater-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const expected = Buffer.from('expected installer');
  const tampered = Buffer.from('tampered installer');
  const fetch = async url =>
    String(url).includes('/releases/latest')
      ? releaseResponse({ digest: sha256(expected), size: expected.length, installer: expected })
      : new Response(tampered, { status: 200 });
  const updater = new Updater({ dir, version: '1.0.0', installed: true, fetch });
  await updater.check();
  await assert.rejects(() => updater.download(), /checksum/);
  assert.equal(updater.state().status, 'available');
  assert(!fs.existsSync(path.join(dir, 'CS2-DemoLab-Setup-1.1.0.exe')));
});

test('release versions compare numerically', () => {
  assert(cmpVersion('1.10.2', '1.9.7') > 0);
  assert(cmpVersion('1.0.0', '1.0.0') === 0);
  assert(cmpVersion('1.0.0', '1.0.1') < 0);
});
