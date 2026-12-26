const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src', 'renderer', 'downloads-ui.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'src', 'renderer', 'index.html'), 'utf8');

function loadDownloadsUi() {
  const state = {};
  let onDownloads = null;
  const ctx = vm.createContext({
    state,
    api: { onDownloads: fn => (onDownloads = fn) },
    localStorage: { getItem: () => null }
  });
  vm.runInContext(
    `${source}\nthis.__dl = { loadDownloads, checkNow, steamSignIn, updateDlCount, renderDownloads };`,
    ctx
  );
  return { ctx, state, getHandler: () => onDownloads, dl: ctx.__dl };
}

test('downloads-ui.js loads after app.js with the download state and stream subscription', () => {
  assert.ok(html.indexOf('<script src="downloads-ui.js"></script>') > html.indexOf('<script src="app.js"></script>'));
  const { state, getHandler, dl } = loadDownloadsUi();
  assert.deepEqual(Object.keys(state.dl).sort(), [
    'checking',
    'community',
    'error',
    'lastCheck',
    'matches',
    'notes',
    'progress'
  ]);
  assert.equal(Array.isArray(state.dl.matches), true);
  assert.equal(state.dl.matches.length, 0);
  assert.equal(Array.isArray(state.dl.notes), true);
  assert.equal(state.dl.notes.length, 0);
  assert.equal(state.dl.checking, false);
  assert.equal(state.dl.community, 'unknown');
  for (const name of ['loadDownloads', 'checkNow', 'steamSignIn', 'updateDlCount', 'renderDownloads'])
    assert.equal(typeof dl[name], 'function', `${name} is a global function`);
  assert.equal(typeof getHandler(), 'function', 'api.onDownloads is subscribed at module load');
});
