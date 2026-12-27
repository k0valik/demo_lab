const test = require('node:test');
const assert = require('node:assert/strict');
const { registerRuntimeDependencyIpc, normalizeDependencyUpdateInput, normalizeDependencyPreferenceInput } = require('../src/lib/runtimeDependencyIpc');

test('dependency IPC registrar exposes local status/check/update only with whitelisted input', async () => {
  const handlers = new Map();
  const calls = [];
  const manager = {
    getState: async () => ({ states: [] }),
    check: async () => ({ states: [{ id: 'hlae' }] }),
    update: async params => {
      calls.push(params);
      return { updated: ['hlae'], failed: [] };
    },
    setPreference: params => {
      calls.push({ preference: params });
      return { preferences: params };
    }
  };
  registerRuntimeDependencyIpc({
    handle: (channel, fn) => handlers.set(channel, fn),
    manager,
    log: () => {}
  });
  assert.deepEqual([...handlers.keys()].sort(), ['dependencies:check', 'dependencies:setPreference', 'dependencies:state', 'dependencies:update']);
  assert.deepEqual(await handlers.get('dependencies:state')(), { states: [] });
  assert.deepEqual(await handlers.get('dependencies:check')(), { states: [{ id: 'hlae' }] });
  assert.deepEqual(await handlers.get('dependencies:update')({ id: 'hlae', ids: ['hlae', 'ffmpeg'], force: true, assetsDir: '/evil', target: { url: 'https://evil' }, extra: 1 }), {
    updated: ['hlae'],
    failed: []
  });
  assert.deepEqual(calls, [{ id: 'hlae', ids: ['hlae', 'ffmpeg'], force: true }]);

  assert.deepEqual(await handlers.get('dependencies:setPreference')({ id: 'geometry', declined: true, extra: 'ignored', url: 'https://evil' }), {
    preferences: { id: 'geometry', declined: true }
  });
  assert.deepEqual(await handlers.get('dependencies:setPreference')({ onboarded: true, releaseSeen: true, dismissRelease: true }), {
    preferences: { onboarded: true, releaseSeen: true, dismissRelease: true }
  });
  assert.deepEqual(calls.at(-1), { preference: { onboarded: true, releaseSeen: true, dismissRelease: true } });

  assert.deepEqual(normalizeDependencyPreferenceInput({ id: ' geometry ', declined: false }), { id: 'geometry', declined: false });
  assert.deepEqual(normalizeDependencyPreferenceInput({ onboarded: true }), { onboarded: true });
  assert.throws(() => normalizeDependencyPreferenceInput(null), error => error.code === 'INVALID_REQUEST');
  assert.throws(() => normalizeDependencyPreferenceInput([]), /Invalid dependency preference request/);
  assert.throws(() => normalizeDependencyPreferenceInput({}), /No dependency preference change/);
  assert.throws(() => normalizeDependencyPreferenceInput({ id: 'geometry' }), /requires both id and declined/);
  assert.throws(() => normalizeDependencyPreferenceInput({ declined: true }), /requires both id and declined/);
  assert.throws(() => normalizeDependencyPreferenceInput({ id: 4, declined: true }), /non-empty string/);
  assert.throws(() => normalizeDependencyPreferenceInput({ id: 'geometry', declined: 'yes' }), /true or false/);
  assert.throws(() => normalizeDependencyPreferenceInput({ onboarded: false }), /must be true/);
  assert.throws(() => normalizeDependencyPreferenceInput({ releaseSeen: 1 }), /must be true/);
  assert.throws(() => normalizeDependencyPreferenceInput({ dismissRelease: false }), /must be true/);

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
