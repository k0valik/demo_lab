const test = require('node:test');
const assert = require('node:assert/strict');
const { registerRuntimeDependencyIpc, normalizeDependencyUpdateInput } = require('../src/lib/runtimeDependencyIpc');

test('dependency IPC registrar exposes local status/check/update only with whitelisted input', async () => {
  const handlers = new Map();
  const calls = [];
  const manager = {
    getState: async () => ({ states: [] }),
    check: async () => ({ states: [{ id: 'hlae' }] }),
    update: async params => {
      calls.push(params);
      return { updated: ['hlae'], failed: [] };
    }
  };
  registerRuntimeDependencyIpc({
    handle: (channel, fn) => handlers.set(channel, fn),
    manager,
    log: () => {}
  });
  assert.deepEqual([...handlers.keys()].sort(), ['dependencies:check', 'dependencies:state', 'dependencies:update']);
  assert.deepEqual(await handlers.get('dependencies:state')(), { states: [] });
  assert.deepEqual(await handlers.get('dependencies:check')(), { states: [{ id: 'hlae' }] });
  assert.deepEqual(await handlers.get('dependencies:update')({ id: 'hlae', ids: ['hlae', 'ffmpeg'], force: true, assetsDir: '/evil', target: { url: 'https://evil' }, extra: 1 }), {
    updated: ['hlae'],
    failed: []
  });
  assert.deepEqual(calls, [{ id: 'hlae', ids: ['hlae', 'ffmpeg'], force: true }]);

  assert.deepEqual(normalizeDependencyUpdateInput(null), {});
  assert.throws(() => normalizeDependencyUpdateInput('hlae'), error => error.code === 'INVALID_REQUEST');
  assert.throws(() => normalizeDependencyUpdateInput([]), error => error.code === 'INVALID_REQUEST');
  assert.throws(() => normalizeDependencyUpdateInput({ id: 4 }), /non-empty string/);
  assert.throws(() => normalizeDependencyUpdateInput({ ids: 'hlae' }), /bounded list/);
  assert.throws(() => normalizeDependencyUpdateInput({ ids: [1] }), /non-empty strings/);
  assert.throws(() => normalizeDependencyUpdateInput({ force: 'yes' }), /true or false/);
  assert.throws(() => registerRuntimeDependencyIpc({ handle: 'x', manager }), /IPC handle/);
  assert.throws(() => registerRuntimeDependencyIpc({ handle: () => {}, manager: null }), /dependency manager/);
});
