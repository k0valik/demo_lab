const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src', 'renderer', 'match-detail.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'src', 'renderer', 'index.html'), 'utf8');

test('match-detail.js loads after app.js with renderDetail, tab list and highlights view', () => {
  assert.ok(html.indexOf('<script src="match-detail.js"></script>') > html.indexOf('<script src="app.js"></script>'));
  const ctx = vm.createContext({ state: {} });
  vm.runInContext(
    `${source}\nthis.__detail = { PENCIL, MATCH_TABS, renderDetail, highlightsView };`,
    ctx
  );
  assert.equal(typeof ctx.__detail.renderDetail, 'function');
  assert.equal(typeof ctx.__detail.highlightsView, 'function');
  assert.match(ctx.__detail.PENCIL, /<path /);
  const tabs = Array.from(ctx.__detail.MATCH_TABS, ([id]) => id);
  assert.ok(tabs.includes('scoreboard'));
  assert.ok(tabs.includes('radar'));
  assert.ok(tabs.includes('highlights'));
});
