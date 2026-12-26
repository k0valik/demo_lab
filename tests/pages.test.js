const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');

function freshPages() {
  const resolved = require.resolve('../src/renderer/pages');
  delete require.cache[resolved];
  return require(resolved).Pages;
}

const pagesSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'pages.js'), 'utf8');
const stateSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'state.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'src', 'renderer', 'index.html'), 'utf8');

test('page registry defines, renders, repaints and ignores unknown pages', () => {
  const Pages = freshPages();
  const calls = [];
  Pages.define('test-alpha', {
    render: () => {
      calls.push('render:alpha');
      return 'rendered';
    },
    repaint: () => {
      calls.push('repaint:alpha');
      return 'repainted';
    }
  });
  Pages.define('test-beta', {
    render: () => {
      calls.push('render:beta');
      return 'beta';
    }
  });

  assert.equal(Pages.has('test-alpha'), true);
  assert.equal(Pages.has('missing'), false);
  assert.equal(Pages.render('test-alpha'), 'rendered');
  assert.equal(Pages.repaint('test-alpha'), 'repainted');
  assert.equal(Pages.render('test-beta'), 'beta');
  assert.equal(Pages.repaint('test-beta'), undefined, 'pages without repaint are a no-op');
  assert.equal(Pages.render('missing'), undefined);
  assert.equal(Pages.repaint('missing'), undefined);
  assert.deepEqual(calls, ['render:alpha', 'repaint:alpha', 'render:beta']);
  assert.deepEqual(Pages.names(), ['test-alpha', 'test-beta']);
  assert.deepEqual(Pages.diagnostics(), { count: 2, defines: 2, replaces: 0, names: ['test-alpha', 'test-beta'] });
});

test('page registry validates definitions, supports replacement and invalidate hooks', () => {
  const Pages = freshPages();
  assert.throws(() => Pages.define('', { render() {} }), TypeError);
  assert.throws(() => Pages.define('x', null), TypeError);
  assert.throws(() => Pages.define('x', {}), TypeError);
  assert.throws(() => Pages.define('x', { render() {}, repaint: true }), TypeError);
  assert.throws(() => Pages.define('x', { render() {}, invalidate: 'no' }), TypeError);

  const calls = [];
  Pages.define('clips', { render: () => calls.push('v1'), repaint: () => calls.push('r1') });
  Pages.define('clips', {
    render: () => calls.push('v2'),
    repaint: () => calls.push('r2'),
    invalidate: () => calls.push('inv')
  });
  Pages.render('clips');
  Pages.repaint('clips');
  Pages.invalidate('clips');
  Pages.invalidate('missing');
  assert.deepEqual(calls, ['v2', 'r2', 'inv']);
  assert.equal(Pages.diagnostics().defines, 2);
  assert.equal(Pages.diagnostics().replaces, 1);
  assert.deepEqual(Pages.names(), ['clips']);
});

test('pages.js is a pure classic script that exposes the Pages global', () => {
  // No document/window/state in the context: loading must not touch DOM or app state.
  const context = vm.createContext({});
  vm.runInContext(`${pagesSource}\nthis.__Pages = Pages;`, context);
  assert.equal(typeof context.__Pages.define, 'function');
  assert.equal(context.__Pages.has('missing'), false);
});

test('root state module exposes the documented shell state shape', () => {
  const context = vm.createContext({});
  vm.runInContext(`${stateSource}\nthis.__state = state;`, context);
  const state = context.__state;
  assert.equal(state.view, 'overview');
  assert.equal(Array.isArray(state.demos), true);
  assert.equal(state.demos.length, 0);
  assert.equal(Array.isArray(state.clips), true);
  assert.equal(state.clips.length, 0);
  assert.equal(state.clipFilter, 'all');
  assert.equal(Array.isArray(state.montageSel), true);
  assert.equal(state.montageSel.length, 0);
  assert.equal(state.recording, null);
  assert.equal(Object.prototype.toString.call(state.selected), '[object Set]');
  assert.equal(state.nav.stack.length, 0);
  assert.equal(state.nav.index, -1);
  assert.equal(state.nav.applying, false);
  assert.equal(state.nav.suppress, 0);
  assert.equal(state.nav.pendingScroll, null);
  assert.equal(state.i18n, null);
});

test('index.html loads state and pages before app.js and keeps page modules after it', () => {
  const at = file => html.indexOf(`src="${file}"`);
  assert.ok(at('ui-kit.js') > 0 && at('format.js') > at('ui-kit.js'));
  assert.ok(at('state.js') > at('format.js'));
  assert.ok(at('pages.js') > at('state.js'));
  assert.ok(at('app.js') > at('pages.js'));
  assert.ok(at('editor-handoff.js') < at('app.js'));
  assert.ok(at('community-baseline.js') > at('app.js'));
});
test('index.html defers every renderer script so loads overlap while execution order stays intact', () => {
  const tags = [...html.matchAll(/<script\b([^>]*)>/g)].map(m => m[1]);
  assert.ok(tags.length > 50, 'renderer still loads the module files');
  for (const attrs of tags) {
    assert.match(attrs, /\bsrc="/, 'external script only (no inline script)');
    assert.match(attrs, /\bdefer\b/, 'all renderer scripts are deferred');
  }
});
