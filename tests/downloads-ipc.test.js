const test = require('node:test');
const assert = require('node:assert/strict');
const { registerDownloadsIpc } = require('../src/lib/downloadsIpc');

function setup() {
  const handlers = new Map();
  const calls = [];
  const logs = [];
  let communityState = 'unknown';
  const downloader = {
    list: () => ({ matches: [{ id: 'm1' }], checking: false }),
    enqueue: id => calls.push(['enqueue', id])
  };
  registerDownloadsIpc({
    handle: (channel, fn) => handlers.set(channel, fn),
    log: (...parts) => logs.push(parts.join(' ')),
    getDownloader: () => downloader,
    checkMatches: manual => {
      calls.push(['checkMatches', manual]);
      return { matches: [], newCount: 0, community: communityState };
    },
    getCommunityState: () => communityState,
    setCommunityState: value => {
      communityState = value;
    },
    signIn: async (log, opts) => {
      calls.push(['signIn', opts]);
      return true;
    },
    signOut: async () => {
      calls.push(['signOut']);
    },
    autoStatus: () => ({ running: null, waiting: 0 })
  });
  return { handlers, calls, logs, getCommunityState: () => communityState };
}

test('registers the downloads, community and auto-status channel set', () => {
  const { handlers } = setup();
  assert.deepEqual([...handlers.keys()].sort(), [
    'auto:status',
    'community:signIn',
    'community:signInStore',
    'community:signOut',
    'downloads:check',
    'downloads:get',
    'downloads:list'
  ]);
});

test('downloads handlers preserve list/check/get payloads', async () => {
  const { handlers, calls } = setup();
  assert.deepEqual(await handlers.get('downloads:list')(), { matches: [{ id: 'm1' }], checking: false, community: 'unknown' });
  assert.deepEqual(await handlers.get('downloads:check')(), { matches: [], newCount: 0, community: 'unknown' });
  assert.deepEqual(await handlers.get('downloads:get')('m1'), { matches: [{ id: 'm1' }], checking: false });
  assert.deepEqual(calls, [['checkMatches', true], ['enqueue', 'm1']]);
  assert.deepEqual(await handlers.get('auto:status')(), { running: null, waiting: 0 });
});

test('community handlers update shared state and log sign-out', async () => {
  const { handlers, calls, logs, getCommunityState } = setup();
  assert.equal(await handlers.get('community:signIn')(), true);
  assert.equal(getCommunityState(), 'ok');
  assert.equal(await handlers.get('community:signInStore')(), true);
  assert.equal(await handlers.get('community:signOut')(), true);
  assert.equal(getCommunityState(), 'signedOut');
  assert.deepEqual(calls, [['signIn', undefined], ['signIn', { store: true }], ['signOut']]);
  assert.match(logs.join('\n'), /signed out of Steam Community \(button\)/);
});
