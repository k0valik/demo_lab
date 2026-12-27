const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DemoStore } = require('../src/lib/store');

test('DemoStore keeps a full 12-demo events corpus cached without re-reading files', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-store-cache-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const eventsDir = path.join(dir, 'demo-data');
  fs.mkdirSync(eventsDir, { recursive: true });
  const ids = Array.from({ length: 12 }, (_, i) => `demo${String(i).padStart(2, '0')}`);
  for (const [i, id] of ids.entries()) {
    fs.writeFileSync(path.join(eventsDir, `${id}.events.json`), JSON.stringify({ version: 'v1', n: i }));
  }
  const store = new DemoStore(dir, 'v1', 'build');
  for (const [i, id] of ids.entries()) assert.equal(store.readEvents(id).n, i);
  // Remove the backing files: a cache that still holds all 12 demos must keep serving the objects.
  for (const id of ids) fs.rmSync(path.join(eventsDir, `${id}.events.json`));
  for (const [i, id] of ids.entries()) {
    assert.equal(store.readEvents(id)?.n, i, `${id} stays cached across profile/lobby/weapons reads`);
  }
});
