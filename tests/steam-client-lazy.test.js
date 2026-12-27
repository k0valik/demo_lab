const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');

test('main startup does not load the heavy Steam protocol stack until a Steam action runs', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-steam-lazy-'));
  try {
    const script = `
      const fs = require('fs');
      const os = require('os');
      const path = require('path');
      const { SteamClient } = require(${JSON.stringify(path.join(root, 'src', 'lib', 'steamClient.js'))});
      const dir = ${JSON.stringify(dir)};
      const client = new SteamClient(dir, { encrypt: v => v, decrypt: v => v });
      const loaded = Object.keys(require.cache).filter(p => /node_modules[\\\\/](steam-user|globaloffensive|steam-session)[\\\\/]/.test(p));
      console.log(JSON.stringify({ status: client.status(), loaded }));
    `;
    const result = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', cwd: root, timeout: 20000 });
    assert.equal(result.status, 0, result.stderr);
    const out = JSON.parse(result.stdout.trim());
    assert.deepEqual(out.status, { signedIn: false, account: null, steamid: null, busy: false });
    assert.deepEqual(out.loaded, [], 'Steam protocol modules stay out of the startup module graph');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
