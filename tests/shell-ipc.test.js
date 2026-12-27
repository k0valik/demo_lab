const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { registerShellIpc, GITHUB_URL } = require('../src/lib/shellIpc');

const root = path.join(__dirname, '..');

function setup({ windowResult = {}, imageEmpty = false, dialogResult = { canceled: true } } = {}) {
  const handlers = new Map();
  const calls = {
    dialogs: [],
    external: [],
    icons: [],
    openPath: [],
    revealed: [],
    appIcons: [],
    titles: []
  };
  const win = {
    destroyed: false,
    isDestroyed() {
      return this.destroyed;
    },
    setIcon(img) {
      calls.icons.push(img);
    }
  };
  registerShellIpc({
    handle: (name, fn) => {
      assert.equal(handlers.has(name), false, `duplicate handler ${name}`);
      handlers.set(name, fn);
    },
    dialog: {
      showOpenDialog: async (parent, options) => {
        calls.dialogs.push({ parent, options });
        return typeof dialogResult === 'function' ? dialogResult(options) : dialogResult;
      }
    },
    shell: {
      showItemInFolder: file => calls.revealed.push(file),
      openPath: async file => {
        calls.openPath.push(file);
        return windowResult.openPath ?? '';
      },
      openExternal: async url => {
        calls.external.push(url);
        return true;
      }
    },
    nativeImage: {
      createFromDataURL: png => ({ png, isEmpty: () => imageEmpty })
    },
    getWindow: () => win,
    trMain: text => {
      calls.titles.push(text);
      return `tr:${text}`;
    },
    setAppIcon: img => calls.appIcons.push(img)
  });
  const call = (name, ...args) => handlers.get(name)(...args);
  return { handlers, calls, call, win };
}

test('registers the shell, dialog and window-chrome channel set', () => {
  const { handlers } = setup();
  assert.deepEqual(
    [...handlers.keys()].sort(),
    ['dialog:file', 'dialog:folder', 'shell:github', 'shell:market', 'shell:open', 'shell:reveal', 'shell:steamProfile', 'window:icon']
  );
});

test('every shell/dialog/window channel is exposed by the preload bridge', () => {
  const { handlers } = setup();
  const preload = fs.readFileSync(path.join(root, 'src', 'preload.js'), 'utf8');
  for (const channel of handlers.keys()) {
    assert.ok(preload.includes(`call('${channel}'`), `preload exposes ${channel}`);
  }
  const main = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');
  assert.match(main, /registerShellIpc\(\{/);
  for (const channel of handlers.keys()) {
    assert.equal(main.includes(`handle('${channel}'`), false, `${channel} is registered only by shellIpc`);
  }
});

test('window:icon applies a valid data URL to the window and app icon, ignoring empty images', async () => {
  const { call, calls } = setup();
  await call('window:icon', 'data:image/png;base64,valid');
  assert.equal(calls.icons.length, 1);
  assert.deepEqual(calls.appIcons, calls.icons);
  assert.equal(calls.icons[0].png, 'data:image/png;base64,valid');

  const empty = setup({ imageEmpty: true });
  await empty.call('window:icon', 'data:image/png;base64,empty');
  assert.equal(empty.calls.icons.length, 0);
  assert.equal(empty.calls.appIcons.length, 0);

  const destroyed = setup();
  destroyed.win.destroyed = true;
  await destroyed.call('window:icon', 'data:image/png;base64,valid');
  assert.equal(destroyed.calls.appIcons.length, 1, 'app icon is still remembered');
  assert.equal(destroyed.calls.icons.length, 0, 'destroyed window is not touched');
});

test('dialog handlers translate titles, pass options and map cancellation to null', async () => {
  const { call, calls, win } = setup({ dialogResult: { canceled: false, filePaths: ['/tmp/picked'] } });
  assert.equal(await call('dialog:folder', 'Pick folder'), '/tmp/picked');
  assert.deepEqual(calls.dialogs[0], {
    parent: win,
    options: { title: 'tr:Pick folder', properties: ['openDirectory', 'createDirectory'] }
  });
  const filters = [{ name: 'Videos', extensions: ['mp4'] }];
  assert.equal(await call('dialog:file', 'Pick file', filters), '/tmp/picked');
  assert.deepEqual(calls.dialogs[1], {
    parent: win,
    options: { title: 'tr:Pick file', properties: ['openFile'], filters }
  });

  const cancelled = setup({ dialogResult: { canceled: true, filePaths: ['/ignored'] } });
  assert.equal(await cancelled.call('dialog:folder', 'Pick folder'), null);
  assert.equal(await cancelled.call('dialog:file', 'Pick file', filters), null);
});

test('shell handlers open fixed/validated targets and keep the existing URL contract', async () => {
  const { call, calls } = setup({ windowResult: { openPath: '' } });
  assert.equal(await call('shell:reveal', '/tmp/clip.mp4'), true);
  assert.deepEqual(calls.revealed, ['/tmp/clip.mp4']);
  assert.equal(await call('shell:open', '/tmp/clip.mp4'), '');
  assert.deepEqual(calls.openPath, ['/tmp/clip.mp4']);

  assert.equal(await call('shell:github'), true);
  assert.equal(calls.external.at(-1), GITHUB_URL);

  assert.equal(await call('shell:market', 'AK-47 | Redline (Field-Tested)'), true);
  assert.equal(
    calls.external.at(-1),
    'https://steamcommunity.com/market/listings/730/AK-47%20%7C%20Redline%20(Field-Tested)'
  );
  assert.equal(await call('shell:market', ''), false);
  assert.equal(await call('shell:market', 'x'.repeat(201)), false);
  assert.equal(await call('shell:market', { name: 'nope' }), false);

  assert.equal(await call('shell:steamProfile', '76561198000000000'), true);
  assert.equal(calls.external.at(-1), 'https://steamcommunity.com/profiles/76561198000000000');
  assert.equal(await call('shell:steamProfile', '123'), false);
  assert.equal(await call('shell:steamProfile', '7656119800000000x'), false);
  assert.equal(await call('shell:steamProfile', null), false);
});
