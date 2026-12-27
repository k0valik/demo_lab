const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const preload = read('src/preload.js');
const economyPreload = read('src/economyPreload.js');
const main = read('src/main.js');
const libDir = path.join(root, 'src', 'lib');
const libFiles = fs.readdirSync(libDir).filter(name => name.endsWith('.js'));
const ipcFiles = libFiles.filter(name => name.endsWith('Ipc.js'));

const literalChannels = (source, fn) =>
  [...source.matchAll(new RegExp(`${fn}\\(\\s*['"]([^'"]+)['"]`, 'g'))].map(match => match[1]);
const unique = list => [...new Set(list)];

const preloadInvokes = unique([
  ...literalChannels(preload, 'call'),
  ...literalChannels(economyPreload, 'call')
]);
const preloadEvents = unique([
  ...literalChannels(preload, 'on'),
  ...literalChannels(economyPreload, 'on')
]);

function handlersByFile() {
  const entries = [];
  for (const [file, source] of [
    ['src/main.js', main],
    ...ipcFiles.map(name => [`src/lib/${name}`, read(`src/lib/${name}`)])
  ]) {
    for (const channel of literalChannels(source, 'handle')) entries.push({ file, channel });
  }
  return entries;
}

test('every preload invoke channel has exactly one main-process handler and every handler is exposed', () => {
  assert.ok(preloadInvokes.length >= 140, `preload exposes the invoke surface (${preloadInvokes.length} channels)`);
  const entries = handlersByFile();
  const byChannel = new Map();
  for (const entry of entries) {
    if (!byChannel.has(entry.channel)) byChannel.set(entry.channel, []);
    byChannel.get(entry.channel).push(entry.file);
  }
  const duplicates = [...byChannel].filter(([, files]) => files.length > 1);
  assert.deepEqual(duplicates, [], `duplicate IPC handlers: ${JSON.stringify(duplicates)}`);

  const handlers = [...byChannel.keys()];
  const missing = preloadInvokes.filter(channel => !byChannel.has(channel));
  const unexposed = handlers.filter(channel => !preloadInvokes.includes(channel));
  assert.deepEqual(missing, [], `invoke channels without a main handler: ${missing.join(', ')}`);
  assert.deepEqual(unexposed, [], `main handlers not exposed in preload: ${unexposed.join(', ')}`);
  assert.equal(handlers.length, preloadInvokes.length);
});

test('every pushed event channel is subscribed and has a literal main/lib sender', () => {
  assert.ok(preloadEvents.length >= 20, `preload subscribes the event surface (${preloadEvents.length} channels)`);
  const senderSources = [
    ['src/main.js', main],
    ...libFiles.map(name => [`src/lib/${name}`, read(`src/lib/${name}`)])
  ];
  // Senders use send('channel', ...) in main/registrars or emit('channel', ...) in lib services.
  const sendsChannel = (source, fn, channel) =>
    new RegExp(`${fn}\\(\\s*['"]${channel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]`).test(source);
  const mainSends = unique(literalChannels(main, 'send'));
  for (const channel of preloadEvents) {
    const fromMain = mainSends.includes(channel);
    const fromLib = senderSources.some(
      ([file, source]) => file !== 'src/main.js' && (sendsChannel(source, 'send', channel) || sendsChannel(source, 'emit', channel))
    );
    assert.ok(fromMain || fromLib, `event channel ${channel} has no sender`);
  }
  for (const channel of mainSends) assert.ok(preloadEvents.includes(channel), `main send channel ${channel} is not subscribed in preload`);
});

test('extracted IPC registrar modules stay Electron-free and export a register function', () => {
  assert.ok(ipcFiles.includes('shellIpc.js'));
  assert.ok(ipcFiles.includes('economyLiveIpc.js'));
  for (const name of ipcFiles) {
    const source = read(`src/lib/${name}`);
    assert.doesNotMatch(source, /require\(\s*['"]electron['"]\s*\)/, `${name} must not import Electron directly`);
    assert.match(source, /function register[A-Za-z0-9]*Ipc\s*\(/, `${name} exports a register*Ipc function`);
    assert.match(source, /module\.exports\s*=\s*\{[^}]*register[A-Za-z0-9]*Ipc/, `${name} exports its registrar`);
  }
});
