const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ClipTiming = require('../src/lib/clipTiming');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src', 'renderer', 'recording-ui.js'), 'utf8');
const startSource = source.slice(source.indexOf('async function startRecord('), source.indexOf('function localizedRecordingStep('));

function loadStart(overrides = {}) {
  const calls = { record: [], gate: [], openForError: [], update: [], modal: [] };
  const state = {
    settings: { clipTiming: { beforeSec: 2, afterSec: 2 }, videoSize: { clip: 0 } },
    env: { capabilities: { recording: true } },
    demo: { path: '/demos/a.dem' },
    analysis: { player: { steamid: '76561198000000001' } },
    recording: null,
    recordStarting: false
  };
  const context = {
    state,
    ClipTiming,
    toast: () => {},
    loc: key => key,
    save: async () => {},
    refreshEnv: async () => {},
    renderRecording: () => {},
    modal: content => calls.modal.push(content),
    closeModal: () => {},
    hL: (tag, attrs = {}, ...children) => ({ tag, attrs, children: children.flat(Infinity).filter(Boolean) }),
    api: {
      record: async (...args) => {
        calls.record.push(args);
        if (overrides.recordError) throw overrides.recordError;
        return { count: args[0].length };
      }
    },
    console
  };
  context.globalThis = context;
  context.DependencyPreflight = {
    gate: async feature => {
      calls.gate.push(feature);
      return overrides.gate === undefined ? true : overrides.gate;
    },
    openForError: (error, opts) => {
      calls.openForError.push({ message: error.message, opts });
      return overrides.openForError === undefined ? true : overrides.openForError;
    }
  };
  vm.createContext(context);
  vm.runInContext(`${startSource}\nthis.__startRecord = startRecord;`, context);
  return { context, calls, state, startRecord: context.__startRecord };
}

test('startRecord gates highlight recording through DependencyPreflight before calling record', async () => {
  const blocked = loadStart({ gate: false });
  await blocked.startRecord([{ id: 'c1' }], 25, {}, [], null);
  assert.deepEqual(blocked.calls.gate, ['recording']);
  assert.equal(blocked.calls.record.length, 0, 'record does not start when preflight is cancelled');
  assert.equal(blocked.state.recordStarting, false);

  const ready = loadStart({ gate: true });
  await ready.startRecord([{ id: 'c1' }], 25, {}, [], null);
  assert.deepEqual(ready.calls.gate, ['recording']);
  assert.equal(ready.calls.record.length, 1);
  assert.equal(ready.calls.record[0][2].mb, 25);
});

test('startRecord routes HLAE/FFMPEG dependency errors to the shared preflight modal instead of old asset controls', async () => {
  const missing = loadStart({ gate: true, recordError: new Error('HLAE_MISSING: HLAE is not installed or incomplete') });
  await missing.startRecord([{ id: 'c1' }], 25, {}, [], null);
  assert.equal(missing.calls.openForError.length, 1);
  assert.equal(missing.calls.openForError[0].opts.feature, 'recording');
  assert.equal(missing.calls.modal.length, 0, 'handled by DependencyPreflight, not a duplicate error modal');
  assert.equal(missing.context.api.assetsUpdate, undefined, 'no legacy assetsUpdate path is called');
  assert.equal(missing.state.recordStarting, false);

  const unrelated = loadStart({ gate: true, recordError: new Error('Something else failed') });
  await unrelated.startRecord([{ id: 'c1' }], 25, {}, [], null);
  assert.equal(unrelated.calls.openForError.length, 0);
  assert.equal(unrelated.calls.modal.length, 1, 'generic error modal remains for unrelated failures');
});
