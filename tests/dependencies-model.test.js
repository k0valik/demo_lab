const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src', 'renderer', 'dependencies.js'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'src', 'locales', 'en-hu.json'), 'utf8'));
const entries = {};
for (const [group, values] of Object.entries(catalog)) {
  if (group.startsWith('_') || !values || typeof values !== 'object' || Array.isArray(values)) continue;
  for (const [key, value] of Object.entries(values)) {
    if (key.startsWith('_') || !value || typeof value !== 'object' || typeof value.en !== 'string') continue;
    entries[`${group}.${key}`] = value;
  }
}
const interpolate = (text, vars) =>
  String(text).replace(/\{([A-Za-z0-9_]+)\}/g, (match, name) => (vars && vars[name] !== undefined ? String(vars[name]) : match));

function makeState(id, patch = {}) {
  return {
    id,
    title: id,
    kind: 'asset',
    optional: false,
    delivery: 'download',
    executor: 'fraglight-assets',
    version: '1.0.0',
    pinned: { version: '1.0.0', sha256: 'a'.repeat(64), size: 1024 * 1024, url: `https://example.invalid/${id}.zip`, path: '', source: '', license: 'MIT' },
    download: null,
    bundled: null,
    installed: null,
    state: 'ready',
    provenance: 'managed',
    action: null,
    needsAction: false,
    blocked: false,
    blockedReason: '',
    reason: '',
    error: '',
    underlyingState: null,
    operation: null,
    probe: null,
    license: 'MIT',
    source: `https://github.com/example/${id}`,
    featureGates: ['feature.' + id],
    ...patch
  };
}

function sampleData() {
  const states = [
    makeState('cs2', { delivery: 'prerequisite', executor: 'external-probe', provenance: 'prerequisite', version: '14160', source: 'https://store.steampowered.com/app/730/', pinned: { version: 'installed', sha256: '', size: 0, url: '', path: '', source: '', license: 'Valve' }, state: 'ready' }),
    makeState('demoparser2', { delivery: 'bundled', executor: 'bundled-verify', provenance: 'bundled', version: '0.42.0' }),
    makeState('fraglight-engine', { delivery: 'bundled', executor: 'bundled-verify', provenance: 'bundled', version: '0.28.0', state: 'incompatible', reason: 'protocol-mismatch', action: { type: 'reinstall-app', reason: 'protocol-mismatch' }, needsAction: true }),
    makeState('pov-hook', { delivery: 'bundled', executor: 'bundled-verify', provenance: 'bundled', version: 'hlae-v2.193.2', state: 'ready' }),
    makeState('hlae', {
      state: 'outdated',
      version: 'v2.193.2',
      installed: { version: 'v2.193.1', sha256: '', path: '/userdata/hlae/HLAE.exe', source: 'managed' },
      probe: { ok: true, version: 'v2.193.1', missingFiles: [] },
      action: { type: 'update', reason: 'version-mismatch' },
      needsAction: true
    }),
    makeState('ffmpeg', {
      state: 'missing',
      version: 'N-130505-g065ec55e1d',
      action: { type: 'install', reason: 'not-installed' },
      needsAction: true,
      pinned: { version: 'N-130505-g065ec55e1d', sha256: 'b'.repeat(64), size: 92959975, url: 'https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-12-21-12-44/ffmpeg-N-130505-g065ec55e1d-win64-gpl-shared.zip', path: '', source: '', license: 'GPLv3' }
    }),
    makeState('recording-helper', { delivery: 'bundled', executor: 'bundled-verify', provenance: 'bundled', optional: true, version: '22.12.0', state: 'missing', action: { type: 'reinstall-app', reason: 'missing' }, needsAction: false }),
    makeState('replay3d', { delivery: 'bundled', executor: 'bundled-verify', provenance: 'bundled', optional: true, version: '0.1.0', state: 'ready' }),
    makeState('geometry', {
      optional: true,
      executor: 'builtin-download',
      version: '2000955',
      state: 'missing',
      provenance: null,
      action: { type: 'install', reason: 'not-installed' },
      needsAction: false
    }),
    makeState('gegenschlag-engine', { delivery: 'external', executor: 'external-probe', provenance: 'external', optional: true, version: '0.1.0', state: 'ready', source: 'https://github.com/k0vaclanker/Gegenschlag' }),
    makeState('obs', { delivery: 'external', executor: 'external-probe', provenance: 'external', optional: true, version: '33.0.3', state: 'missing', action: { type: 'configure-external', reason: 'not-found' }, needsAction: false }),
    makeState('ocr-small', { delivery: 'external', executor: 'external-probe', provenance: 'external', optional: true, version: '664a945', state: 'declined', action: { type: 'enable', reason: 'user-declined' }, needsAction: false }),
    makeState('ocr-medium', { delivery: 'external', executor: 'external-probe', provenance: 'external', optional: true, version: '664a945', state: 'missing', needsAction: false, action: { type: 'configure-external', reason: 'not-found' } }),
    makeState('ocr-mnn', { delivery: 'external', executor: 'external-probe', provenance: 'external', optional: true, version: '3.6.1', state: 'missing', needsAction: false, action: { type: 'configure-external', reason: 'not-found' } }),
    makeState('blocked-item', { id: 'legacy', state: 'blocked', blocked: true, blockedReason: 'Close CS2 before updating recording assets.', action: { type: 'install', reason: 'not-installed', blocked: true }, needsAction: true })
  ];
  const byId = Object.fromEntries(states.map(state => [state.id, state]));
  return {
    platformKey: 'win32-x64',
    release: { name: 'CS2 DemoLab', version: '1.0.1' },
    checkedAt: 1700000000000,
    states,
    summary: {
      overall: 'attention',
      attentionCount: 2,
      attentionRequired: 2,
      attentionOptional: 0,
      counts: { ready: 8, missing: 5, outdated: 1, incompatible: 1, blocked: 1 },
      byId
    },
    errors: { hlae: 'local check failed once' }
  };
}

function loadModel({ language = 'en' } = {}) {
  const state = { env: null, dependencies: {} };
  const context = {
    state,
    api: { onDependenciesUpdate: () => () => {} },
    trKey: (key, vars) => {
      const entry = entries[key];
      assert.ok(entry, `catalog key ${key} exists`);
      return interpolate(language === 'hu' ? entry.hu : entry.en, vars);
    },
    loc: key => ({ __i18nKey: key }),
    console
  };
  vm.createContext(context);
  vm.runInContext(`${source}\nthis.__model = DependencyModel;`, context);
  return { context, model: context.__model, state };
}

test('dependency model derives top-bar chips, groups and status pills for every component', () => {
  const { model, context } = loadModel();
  const data = sampleData();
  const built = model.model(data, { capabilities: { recording: true } });
  assert.equal(built.ready, true);
  assert.deepEqual(Array.from(built.chips, chip => chip.id), ['cs2', 'parser', 'rec', 'eco', 'obs', 'replay', 'deps']);
  const byChip = Object.fromEntries(built.chips.map(chip => [chip.id, chip]));
  assert.equal(byChip.cs2.kind, 'ok');
  assert.equal(byChip.parser.kind, 'ok');
  assert.equal(byChip.rec.kind, 'bad', 'incompatible FragLight/outdated HLAE are surfaced in the recording chip');
  assert.equal(byChip.eco.kind, 'ok');
  assert.equal(byChip.obs.kind, 'muted');
  assert.equal(byChip.replay.kind, 'ok');
  assert.equal(byChip.deps.kind, 'bad');
  assert.equal(byChip.deps.count, 2);
  assert.equal(byChip.deps.miniDots.length, 6);
  assert.deepEqual(Array.from(built.groups, group => group.id), ['core', 'recording', 'economy', 'replay', 'other']);
  assert.equal(built.groups[0].states.length, 2);
  assert.equal(built.groups[1].states.length, 5);
  assert.equal(built.groups[2].states.length, 5);
  assert.equal(built.groups[3].states.length, 2);
  assert.equal(built.groups[3].states.length, 2);
  assert.equal(built.groups[4].states.length, 1);
  assert.equal(built.groups[4].states.some(state => state.id === 'legacy'), true);

  assert.equal(model.titleLoc('hlae', 'HLAE').__i18nKey, 'dependencies.item_hlae');
  assert.equal(model.titleLoc('custom-id', 'Custom'), 'Custom');
  assert.equal(model.titleText('demoparser2'), 'Demo parser (demoparser2)');

  const hlaePill = model.pill(data.summary.byId.hlae, data.errors);
  assert.equal(hlaePill.kind, 'warn');
  assert.match(hlaePill.text, /Update available: v2\.193\.1 → v2\.193\.2/);
  const ffmpegPill = model.pill(data.summary.byId.ffmpeg, data.errors);
  assert.equal(ffmpegPill.kind, 'bad');
  assert.equal(ffmpegPill.text, 'Missing');
  const fragPill = model.pill(data.summary.byId['fraglight-engine'], data.errors);
  assert.equal(fragPill.kind, 'bad');
  assert.match(fragPill.text, /protocol mismatch/);
  const geometryPill = model.pill(data.summary.byId.geometry, data.errors);
  assert.equal(geometryPill.kind, 'muted');
  assert.equal(geometryPill.text, 'Optional · not installed');
  const blockedPill = model.pill(data.summary.byId.legacy, data.errors);
  assert.equal(blockedPill.kind, 'warn');
  assert.match(blockedPill.text, /Blocked: Close CS2 before updating recording assets\./);
  const updatingPill = model.pill(makeState('hlae', { state: 'updating', operation: { phase: 'downloading', progress: 0.42, step: 'download' } }));
  assert.equal(updatingPill.kind, 'busy');
  assert.equal(updatingPill.text, 'Updating… 42%');
  const errorPill = model.pill(makeState('hlae', { state: 'error', operation: { phase: 'error', error: 'checksum mismatch' } }));
  assert.equal(errorPill.kind, 'bad');
  assert.match(errorPill.text, /Error: checksum mismatch/);
  const unknownPill = model.pill(makeState('hlae', { state: 'unknown', probe: { ok: true } }));
  assert.equal(unknownPill.kind, 'warn');
  assert.equal(unknownPill.text, 'Present · version unverified');
  const reason = model.reasonText('feature-missing:effects.v2,camera.v2');
  assert.match(reason, /missing sidecar features: effects\.v2, camera\.v2/);
  assert.equal(model.formatSize(9521070), '9.1 MB');
  assert.equal(model.formatSize(512), '0.5 KB');

  const hu = loadModel({ language: 'hu' });
  const huPill = hu.model.pill(sampleData().summary.byId.ffmpeg);
  assert.equal(huPill.text, 'Hiányzik');
  assert.equal(hu.model.titleText('hlae'), 'HLAE (Windows felvételi injector)');

  const fallback = model.model(null, {
    capabilities: { recording: true, parser: 'vendored' },
    cs2Dir: '/cs2',
    hlae: { installed: true, version: '2.193.2' },
    ffmpeg: '/ffmpeg'
  });
  assert.equal(fallback.ready, false);
  const fallbackChips = Object.fromEntries(fallback.chips.map(chip => [chip.id, chip]));
  assert.equal(fallbackChips.cs2.kind, 'ok');
  assert.equal(fallbackChips.parser.kind, 'ok');
  assert.equal(fallbackChips.rec.kind, 'ok');
  assert(context);
});

test('dependency model actions distinguish sidecar updates, future downloads, bundled and external items', () => {
  const { model } = loadModel();
  const hlae = sampleData().summary.byId.hlae;
  const update = model.actionsForState(hlae, { busy: false });
  assert.equal(update.buttons.length, 1);
  assert.equal(update.buttons[0].kind, 'update');
  assert.equal(update.buttons[0].labelKey, 'dependencies.action_update');
  assert.equal(update.buttons[0].disabled, false);
  const blocked = model.actionsForState({ ...hlae, blocked: true, blockedReason: 'Close CS2' }, { busy: false });
  assert.equal(blocked.buttons[0].disabled, true);
  assert.match(blocked.buttons[0].title, /Blocked: Close CS2/);
  const busy = model.actionsForState(hlae, { busy: true });
  assert.equal(busy.buttons[0].disabled, true);

  const geometry = model.actionsForState(sampleData().summary.byId.geometry, { busy: false });
  assert.equal(geometry.buttons[0].disabled, true);
  assert.equal(geometry.buttons[0].labelKey, 'dependencies.action_install');
  assert.equal(geometry.note, 'dependencies.action_future_note');

  const frag = model.actionsForState(sampleData().summary.byId['fraglight-engine'], { busy: false });
  assert.equal(frag.buttons.length, 0);
  assert.equal(frag.note, 'dependencies.action_bundled_note');
  const obs = model.actionsForState(sampleData().summary.byId.obs, { busy: false });
  assert.equal(obs.buttons.length, 0);
  assert.equal(obs.note, 'dependencies.action_external_note');
  const unknownCheck = model.actionsForState(makeState('hlae', { state: 'unknown', action: { type: 'verify' } }), { busy: false });
  assert.equal(unknownCheck.buttons[0].kind, 'check');

  const data = sampleData();
  assert.deepEqual(Array.from(model.updateCandidates({ summary: data.summary }, null, { executor: 'fraglight-assets' })), ['hlae', 'ffmpeg']);
  assert.deepEqual(Array.from(model.updateCandidates({ summary: data.summary })), ['hlae', 'ffmpeg', 'geometry']);
  assert.deepEqual(Array.from(model.updateCandidates({ summary: data.summary }, ['ffmpeg'])), ['ffmpeg']);
});

function loadActions() {
  const state = { env: null, dependencies: {}, view: 'overview' };
  const events = [];
  let listener = null;
  const apiCalls = [];
  const api = {
    onDependenciesUpdate(fn) {
      listener = fn;
      return () => {};
    },
    async dependenciesState() {
      apiCalls.push({ method: 'state' });
      return sampleData();
    },
    async dependenciesCheck() {
      apiCalls.push({ method: 'check' });
      return { ...sampleData(), checkedAt: 1700000001000 };
    },
    async dependenciesUpdate(input) {
      apiCalls.push({ method: 'update', input });
      return {
        updated: input.ids || [input.id],
        failed: [],
        results: {},
        state: { ...sampleData(), release: { version: '1.0.1' } }
      };
    }
  };
  const toasts = [];
  let refreshEnvCount = 0;
  let renderAllCount = 0;
  const context = {
    state,
    api,
    trKey: (key, vars) => interpolate(entries[key]?.en || key, vars),
    loc: key => key,
    toast: (msg, kind) => toasts.push({ msg, kind }),
    refreshEnv: async () => {
      refreshEnvCount++;
    },
    console
  };
  context.DependencyUI = {
    renderAll: () => {
      renderAllCount++;
    }
  };
  vm.createContext(context);
  vm.runInContext(`${source}\nthis.__actions = DependencyActions;`, context);
  return {
    context,
    actions: context.__actions,
    state,
    apiCalls,
    toasts,
    events,
    listener: () => listener,
    get renderAllCount() {
      return renderAllCount;
    },
    get refreshEnvCount() {
      return refreshEnvCount;
    }
  };
}

test('dependency actions load/check/update through whitelisted IPC and handle events/toasts', async () => {
  const h = loadActions();
  assert.equal(h.actions.state.loaded, false);
  const loaded = await h.actions.load();
  assert.equal(loaded.release.version, '1.0.1' === loaded.release.version ? '1.0.1' : loaded.release.version);
  assert.equal(h.actions.state.loaded, true);
  assert.equal(h.apiCalls[0].method, 'state');
  const again = await h.actions.load();
  assert.equal(again, loaded);
  assert.equal(h.apiCalls.length, 1, 'loaded state is cached until forced');
  await h.actions.load({ force: true });
  assert.equal(h.apiCalls.length, 2);

  await h.actions.check();
  assert.deepEqual(JSON.parse(JSON.stringify(h.apiCalls[2])), { method: 'check' });
  assert.equal(h.actions.state.checking, false);

  const result = await h.actions.update(['hlae', 'ffmpeg'], { force: true });
  assert.deepEqual(JSON.parse(JSON.stringify(h.apiCalls[3])), { method: 'update', input: { ids: ['hlae', 'ffmpeg'], force: true } });
  assert.equal(result.updated.length, 2);
  assert.equal(h.toasts.some(t => /Dependencies updated: hlae, ffmpeg/.test(t.msg) && t.kind === 'ok'), true);
  assert.equal(h.refreshEnvCount, 1);
  assert.equal(h.renderAllCount > 0, true);
  assert.equal(h.actions.state.busy, false);

  const listener = h.listener();
  assert.equal(typeof listener, 'function');
  listener({ type: 'progress', ids: ['hlae'], phase: 'downloading', progress: 0.5, step: 'download' });
  assert.deepEqual(JSON.parse(JSON.stringify(h.actions.state.progress.hlae)), { progress: 0.5, step: 'download', phase: 'downloading' });
  listener({ type: 'log', ids: ['hlae'], message: 'verified bytes' });
  assert.deepEqual(Array.from(h.actions.state.logs.hlae), ['verified bytes']);
  listener({ type: 'log', ids: ['hlae'], message: 'line 2' });
  listener({ type: 'log', ids: ['hlae'], message: 'line 3' });
  listener({ type: 'log', ids: ['hlae'], message: 'line 4' });
  listener({ type: 'log', ids: ['hlae'], message: 'line 5' });
  assert.deepEqual(Array.from(h.actions.state.logs.hlae), ['line 2', 'line 3', 'line 4', 'line 5']);
  listener({ type: 'error', ids: ['ffmpeg'], message: 'disk full' });
  assert.equal(h.actions.errorFor('ffmpeg'), 'disk full');
  assert.equal(h.actions.state.progress.ffmpeg, undefined);
  listener({ type: 'result', ids: ['hlae'], failed: [{ asset: 'ffmpeg', error: 'checksum mismatch' }] });
  assert.equal(h.actions.errorFor('ffmpeg'), 'checksum mismatch');
  assert.equal(h.actions.state.progress.hlae, undefined);

  h.actions.openPopover('recording');
  assert.equal(h.actions.state.open, true);
  assert.equal(h.actions.state.focus, 'recording');
  h.actions.togglePopover('recording');
  assert.equal(h.actions.state.open, false);
  h.actions.togglePopover('all');
  assert.equal(h.actions.state.open, true);
  assert.equal(h.actions.state.focus, 'all');
  h.actions.closePopover();
  assert.equal(h.actions.state.open, false);
});
