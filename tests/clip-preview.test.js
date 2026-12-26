const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ClipPreview = require('../src/lib/clipPreview');
const ClipPreviewRender = require('../src/lib/clipPreviewRender');
const presets = require('../src/lib/recordingPresets');
const { loadCatalog, flattenCatalog } = require('../src/lib/i18n');

const root = path.join(__dirname, '..');
const P1 = '76561190000000001';
const V1 = '76561190000000002';
const P2 = '76561190000000003';

function buildTrack({ firstTick = 960, lastTick = 1280, step = 8 } = {}) {
  const players = [P1, V1, P2];
  const samples = Math.floor((lastTick - firstTick) / step) + 1;
  const rec = 10;
  const buf = Buffer.alloc(samples * players.length * rec);
  const weapons = ['ak47', 'm4a1'];
  for (let s = 0; s < samples; s++) {
    const tick = firstTick + s * step;
    const t = (tick - firstTick) / 64;
    const rows = [
      { x: 100 + t * 40, y: 200 + t * 10, z: 64, yaw: 15 + t * 4, health: 100, alive: true, team: 'T' },
      { x: 260 + t * 8, y: 300 - t * 5, z: 64, yaw: 195, health: 100, alive: tick < 1100, team: 'CT' },
      { x: 60 - t * 12, y: 420 + t * 4, z: 64, yaw: 270, health: 100, alive: true, team: 'T' }
    ];
    rows.forEach((row, p) => {
      const o = (s * players.length + p) * rec;
      buf.writeInt16LE(Math.round(row.x), o);
      buf.writeInt16LE(Math.round(row.y), o + 2);
      buf.writeInt16LE(Math.round(row.z), o + 4);
      const yaw = ((((row.yaw % 360) + 360) % 360) / 360) * 256;
      buf[o + 6] = Math.round(yaw) & 255;
      buf[o + 7] = row.health;
      buf[o + 8] = p === 0 ? 0 : 1;
      buf[o + 9] = 1 | (row.alive ? 2 : 0) | (row.team === 'CT' ? 4 : 0);
    });
  }
  return {
    header: { version: 2, step, rec, firstTick, samples, players, weapons, extra: {} },
    data: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
  };
}

function anchorTrack(steamid, slot, role, { aliveAfter = Infinity } = {}) {
  const samples = [];
  for (let tick = 1000; tick <= 1300; tick += 2) {
    const t = (tick - 1000) / 64;
    const baseX = role === 'victim' ? 260 + t * 8 : role === 'killer' ? 100 + t * 40 : 90 + t * 35;
    const baseY = role === 'victim' ? 300 - t * 5 : 200 + t * 10;
    samples.push([
      tick,
      Math.round(baseX * 10) / 10,
      Math.round(baseY * 10) / 10,
      64,
      role === 'victim' ? 195 : 20,
      role === 'victim' ? -4 : 0,
      tick < aliveAfter ? 1 : 0,
      0
    ]);
  }
  return { steamid, slot, role, samples };
}

function cameraAnchors(overrides = {}) {
  return {
    version: 1,
    anchor: {
      killTick: 1100,
      attackerSteamid: P1,
      victimSteamid: V1,
      attackerSlot: 1,
      victimSlot: 7,
      killIndex: 0
    },
    round: { startTick: 640, freezeEndTick: 704, endTick: 2600, nextStartTick: 3000 },
    gameTimeOffset: 12.5,
    stepTicks: 2,
    players: [
      anchorTrack(P1, 1, 'pov'),
      anchorTrack(V1, 7, 'victim', { aliveAfter: 1100 }),
      anchorTrack(P1, 1, 'killer')
    ],
    ...overrides
  };
}

function fixture(overrides = {}) {
  const track = overrides.track !== undefined ? overrides.track : buildTrack();
  const replay = {
    map: 'de_mirage',
    tickrate: 64,
    players: [
      { steamid: P1, name: 'POV <One>' },
      { steamid: V1, name: 'Victim One' },
      { steamid: P2, name: 'Mate' }
    ],
    rounds: [{ num: 1, startTick: 640, freezeEndTick: 704, endTick: 2600, nextStartTick: 3000 }],
    kills: [
      {
        tick: 1100,
        round: 1,
        attacker: P1,
        victim: V1,
        attackerTeam: 'T',
        victimTeam: 'CT',
        weapon: 'AK-47',
        headshot: true,
        victimPos: [275, 292, 64]
      }
    ],
    shots: [
      [1080, 0, 155, 214, 64, 18],
      [1100, 0, 162, 215, 64, 22]
    ],
    nades: [
      {
        type: 'smoke',
        thrower: P1,
        t0: 1020,
        t1: 1120,
        path: [1020, 120, 210, 64, 1060, 150, 225, 80, 1120, 190, 250, 64]
      }
    ],
    damage: [],
    blinds: [],
    grenades: [],
    bomb: [],
    timers: {},
    track,
    ...(overrides.replay || {})
  };
  const highlight = {
    round: 1,
    tickrate: 64,
    segments: [{ start: 1000, end: 1256 }],
    kills: [
      {
        tick: 1100,
        victim: 'Victim One',
        victimSteamid: V1,
        attackerSteamid: P1,
        weapon: 'AK-47',
        headshot: true
      }
    ],
    ...(overrides.highlight || {})
  };
  const player = { steamid: P1, name: 'POV <One>', slot: 1, ...(overrides.player || {}) };
  const recordingMetadata = {
    roster: [
      { steamid: P1, slot: 1, team: 2 },
      { steamid: V1, slot: 7, team: 3 },
      { steamid: P2, slot: 2, team: 2 }
    ],
    clips: [
      {
        shotTicks: [1080, 1100],
        ...(overrides.omitAnchors ? {} : { cameraAnchors: overrides.anchors === undefined ? cameraAnchors() : overrides.anchors })
      }
    ]
  };
  return { replay, highlight, player, recordingMetadata };
}

function build(overrides = {}) {
  const f = fixture(overrides);
  return ClipPreview.buildPreviewPlan({
    replay: f.replay,
    highlight: f.highlight,
    player: f.player,
    recordingMetadata: f.recordingMetadata,
    preset: overrides.preset || presets.getBuiltinPreset('death-orbit')
  });
}

test('camera spec parsing mirrors sidecar defaults and clamping', () => {
  assert.equal(ClipPreview.parseCameraSpec(null), null);
  assert.equal(ClipPreview.parseCameraSpec({ mode: 'nope' }), null);
  const defaults = ClipPreview.parseCameraSpec({ mode: 'chase' });
  assert.equal(defaults.target, 'killer');
  assert.equal(defaults.anchor, 'last-kill');
  assert.equal(defaults.distance, 140);
  assert.equal(defaults.durationSec, 1.4);
  assert.equal(defaults.easing, 'ease-out');
  const clamped = ClipPreview.parseCameraSpec({
    mode: ' ORBIT ',
    startDelaySec: 99,
    durationSec: 0.01,
    distance: 1,
    height: -20,
    orbitDeg: 999,
    yawOffsetDeg: -999,
    panDeg: 5,
    fovStart: 1,
    fovEnd: 500,
    speed: 0.01,
    pushIn: 0.1
  });
  assert.equal(clamped.mode, 'orbit');
  assert.equal(clamped.startDelaySec, 1);
  assert.equal(clamped.durationSec, 0.4);
  assert.equal(clamped.distance, 40);
  assert.equal(clamped.height, 0);
  assert.equal(clamped.orbitDeg, 180);
  assert.equal(clamped.yawOffsetDeg, -90);
  assert.equal(clamped.panDeg, 30);
  assert.equal(clamped.fovStart, 40);
  assert.equal(clamped.fovEnd, 110);
  assert.equal(clamped.speed, 0.25);
  assert.equal(clamped.pushIn, 0.7);
});

test('preview plans span the full clip window for POV and every built-in camera preset', () => {
  const ids = ['pov-only', 'victim-pov', 'frag-pop', 'death-orbit', 'death-pan', 'kill-zoom', 'static-angle', 'killer-chase'];
  for (const id of ids) {
    const plan = build({ preset: presets.getBuiltinPreset(id) });
    assert.equal(plan.authority, 'preview-approximation');
    assert.equal(plan.previewOnly, true);
    assert.equal(plan.map, 'de_mirage');
    assert.equal(plan.clip.startTick, 1000);
    assert.equal(plan.clip.endTick, 1256);
    assert.equal(plan.frames.length, plan.frameCount);
    assert.ok(plan.frames.length >= ClipPreview.MIN_FRAMES && plan.frames.length <= ClipPreview.MAX_FRAMES, `${id} frame count`);
    assert.equal(plan.frames[0].tick, 1000);
    assert.equal(plan.frames.at(-1).tick, 1256);
    for (let i = 1; i < plan.frames.length; i++) {
      assert.ok(plan.frames[i].tick >= plan.frames[i - 1].tick, `${id} ticks increase`);
    }
    for (const frame of plan.frames) {
      for (const v of [...frame.camera.position, frame.camera.yaw, frame.camera.pitch, frame.camera.fov]) {
        assert.ok(Number.isFinite(v), `${id} finite camera values`);
      }
      assert.ok(frame.players.length >= 2);
      assert.ok(frame.players.some(p => p.isPov && p.steamid === P1));
      assert.ok(frame.players.some(p => p.steamid === V1 && p.team === 'CT'));
    }
    assert.ok(plan.notices.some(n => n.code === 'synthetic_map'));
    assert.ok(plan.notices.some(n => n.code === 'preview_approximation'));
    if (id === 'pov-only' || id === 'victim-pov' || id === 'frag-pop') {
      assert.equal(plan.cameraPlan.mode, 'pov');
      assert.equal(plan.cameraPlan.used, false);
      assert.ok(plan.frames.every(f => f.camera.source === 'pov'));
    } else {
      assert.equal(plan.cameraPlan.used, true, `${id} camera used`);
      assert.equal(plan.cameraPlan.fallback, false, `${id} no fallback`);
      assert.ok(plan.frames.some(f => f.camera.phase === 'preset'), `${id} uses preset phase`);
      assert.ok(plan.frames.some(f => f.camera.source === 'preset'));
      assert.ok(plan.frames.some(f => f.camera.source === 'pov'));
    }
  }
});

test('camera modes produce distinct deterministic motion and static stays fixed', () => {
  const orbit = build({ preset: presets.getBuiltinPreset('death-orbit') });
  const orbitPoses = orbit.frames.filter(f => f.camera.phase === 'preset').map(f => f.camera.position);
  assert.ok(orbitPoses.length > 1);
  assert.notDeepEqual(orbitPoses[0], orbitPoses.at(-1));

  const pan = build({ preset: presets.getBuiltinPreset('death-pan') });
  const panYaws = pan.frames.filter(f => f.camera.phase === 'preset').map(f => f.camera.yaw);
  assert.ok(panYaws.length > 1);
  assert.notEqual(panYaws[0], panYaws.at(-1));

  const zoom = build({ preset: presets.getBuiltinPreset('kill-zoom') });
  const zoomFovs = zoom.frames.filter(f => f.camera.phase === 'preset').map(f => f.camera.fov);
  assert.ok(zoomFovs.length > 1);
  assert.notEqual(zoomFovs[0], zoomFovs.at(-1));

  const shuffle = build({ preset: presets.getBuiltinPreset('killer-chase') });
  const chasePoses = shuffle.frames.filter(f => f.camera.phase === 'preset').map(f => f.camera.position);
  assert.ok(chasePoses.length > 1);
  assert.notDeepEqual(chasePoses[0], chasePoses.at(-1));

  const still = build({ preset: presets.getBuiltinPreset('static-angle') });
  const stillPoses = still.frames.filter(f => f.camera.phase === 'preset').map(f => f.camera.position);
  assert.ok(stillPoses.length > 1);
  for (const pose of stillPoses) assert.deepEqual(pose, stillPoses[0]);

  const again = build({ preset: presets.getBuiltinPreset('death-orbit') });
  assert.deepEqual(JSON.parse(JSON.stringify(again)), JSON.parse(JSON.stringify(orbit)));
});

test('missing anchors or track fall back to POV with clear warnings and still render frames', () => {
  const fallback = build({ preset: presets.getBuiltinPreset('death-orbit'), omitAnchors: true });
  assert.equal(fallback.cameraPlan.used, false);
  assert.equal(fallback.cameraPlan.fallback, true);
  assert.ok(fallback.warnings.some(w => w.code === 'anchors_missing'));
  assert.ok(fallback.warnings.some(w => w.code === 'camera_fallback_pov'));
  assert.ok(fallback.frames.every(f => f.camera.source === 'pov' && f.camera.phase === 'pov-fallback'));
  assert.ok(fallback.frames.length >= ClipPreview.MIN_FRAMES);

  const noTrack = build({ preset: presets.getBuiltinPreset('death-orbit'), track: null });
  assert.ok(noTrack.warnings.some(w => w.code === 'track_missing'));
  assert.ok(noTrack.frames.length >= ClipPreview.MIN_FRAMES);
  assert.ok(noTrack.frames.every(f => Array.isArray(f.camera.position)));
  assert.ok(noTrack.frames.at(0).players.length >= 1, 'anchor fallback players included');

  const noMap = build({ preset: presets.getBuiltinPreset('pov-only'), replay: { map: '' } });
  assert.ok(noMap.warnings.some(w => w.code === 'map_missing'));
  assert.equal(noMap.map, 'unknown');
  const rendered = ClipPreviewRender.renderFrames(noMap, { width: 480, height: 270 });
  assert.equal(rendered.length, noMap.frames.length);
  assert.ok(rendered.every(frame => frame.svg.includes('<svg') && frame.svg.includes('unknown')));
});

test('preview frames include kill, tracer and grenade markers across the clip', () => {
  const plan = build({ preset: presets.getBuiltinPreset('pov-only') });
  assert.equal(plan.summary.kills, 1);
  assert.ok(plan.events.shots.length >= 1);
  assert.ok(plan.events.nades.length >= 1);
  assert.ok(plan.frames.some(frame => frame.markers.kills.length > 0), 'kill marker appears');
  assert.ok(plan.frames.some(frame => frame.markers.tracers.length > 0), 'tracer appears');
  assert.ok(plan.frames.some(frame => frame.markers.grenades.some(g => g.phase === 'flight')), 'grenade flight appears');
  assert.ok(plan.frames.some(frame => frame.markers.grenades.some(g => g.phase === 'effect')), 'grenade effect appears');
});

test('SVG blockout renderer is deterministic, animated and readable', () => {
  const plan = build({ preset: presets.getBuiltinPreset('death-orbit') });
  const a = ClipPreviewRender.renderFrames(plan, { width: 720, height: 405 });
  const b = ClipPreviewRender.renderFrames(plan, { width: 720, height: 405 });
  assert.equal(a.length, plan.frames.length);
  assert.deepEqual(
    a.map(f => f.svg),
    b.map(f => f.svg)
  );
  assert.ok(new Set(a.map(f => f.svg)).size > 1, 'frames animate');
  for (const frame of a) {
    assert.match(frame.svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
    assert.match(frame.svg, /<\/svg>$/);
    assert.ok(frame.svg.includes('APPROX BLOCKOUT'));
    assert.ok(frame.svg.includes('2D radar'));
    assert.ok(frame.svg.includes('POV &lt;One&gt;') || frame.svg.includes('POV'));
    assert.ok(frame.svg.length > 1500, 'non-empty render data');
    assert.ok(frame.svg.includes('KILL') || frame.svg.includes('polygon') || frame.svg.includes('line'));
  }
  assert.ok(a.some(f => f.svg.includes('KILL')));
  assert.ok(a.some(f => f.svg.includes('#ffd166')), 'tracer color present');
  assert.deepEqual(ClipPreviewRender.renderFrames({ frames: null }), []);
});

test('map blockout provider hook isolates synthetic fallback from future local mesh input', () => {
  const plan = build({ preset: presets.getBuiltinPreset('pov-only') });
  const fallback = ClipPreviewRender.resolveMapBlockout(plan, {
    mapProvider: () => {
      throw new Error('future provider unavailable');
    }
  });
  assert.equal(fallback.kind, 'synthetic');
  assert.ok(fallback.stats && Number.isFinite(fallback.stats.x0));
  assert.equal(fallback.walls, null);
  const custom = ClipPreviewRender.resolveMapBlockout(plan, {
    mapProvider: {
      resolve: (_plan, { stats }) => ({
        kind: 'local-mesh',
        label: 'Local map.bin',
        stats: { ...stats, floorZ: -32 },
        walls: [
          [
            [0, 0],
            [256, 0]
          ]
        ],
        triangles: [
          [
            [0, 0, 0],
            [128, 0, 0],
            [0, 128, 0]
          ]
        ]
      })
    }
  });
  assert.equal(custom.kind, 'local-mesh');
  assert.equal(custom.stats.floorZ, -32);
  assert.equal(custom.walls.length, 1);
  const frames = ClipPreviewRender.renderFrames(plan, { width: 480, height: 270, mapProvider: { resolve: () => custom } });
  assert.ok(frames.length > 0);
  assert.ok(frames[0].svg.includes('<polygon'));
});

test('renderer module exposes localized warning keys and stays read-only on the queue item', () => {
  const entries = flattenCatalog(loadCatalog());
  const source = fs.readFileSync(path.join(root, 'src', 'renderer', 'clip-preview.js'), 'utf8');
  for (const match of source.matchAll(/trKey\(\s*['"](clipPreview\.[^'"]+)['"]/g)) {
    const entry = entries[match[1]];
    assert.ok(entry, `locale key ${match[1]} exists`);
    assert.ok(entry.en.trim().length > 0, `${match[1]} has English`);
    assert.ok(entry.hu.trim().length > 0, `${match[1]} has Hungarian`);
  }
  for (const [code, key] of Object.entries(ClipPreviewUIWarnings())) {
    assert.ok(entries[key], `warning ${code} key ${key} exists`);
  }
  for (const key of ['recordingDirector.preview', 'recordingDirector.preview_title']) {
    assert.ok(entries[key], `button key ${key} exists`);
    assert.ok(entries[key].en.trim() && entries[key].hu.trim());
  }
  assert.doesNotMatch(source, /api\.record\b|api\.watchDemo\b|replay3dOpen|trainingStart|scenarioRecord|record:start/);
  const directorSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'recording-director.js'), 'utf8');
  const highlightsSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'highlights.js'), 'utf8');
  assert.match(directorSource, /ClipPreviewUI\.open\(/);
  assert.match(highlightsSource, /ClipPreviewUI\.open\(/);
  const mainSource = fs.readFileSync(path.join(root, 'src', 'lib', 'previewIpc.js'), 'utf8');
  const handler = mainSource.slice(mainSource.indexOf("handle('preview:plan'"));
  assert.match(handler, /buildRecordingJob\(/);
  assert.match(handler, /replayPayload\(/);
  assert.doesNotMatch(handler, /runRecording|requireCapability|record:start|hlae/);
  const preloadSource = fs.readFileSync(path.join(root, 'src', 'preload.js'), 'utf8');
  assert.match(preloadSource, /previewPlan:/);
});

const ClipPreviewUI = require('../src/renderer/clip-preview');
const { createTranslator } = require('../src/lib/i18n');

test('preview UI helpers localize warnings and frame status text', () => {
  const entries = flattenCatalog(loadCatalog());
  const translator = createTranslator({ catalog: loadCatalog(), language: 'hu' });
  const tr = (key, vars) => translator.t(key, vars);
  assert.equal(ClipPreviewUI.formatSeconds(1.234), '1.23');
  assert.equal(
    ClipPreviewUI.frameStatusText(0, 12, 0, 4, (key, vars) =>
      key
        .replace('clipPreview.frame_status', '{frame}/{total} {time}/{duration}')
        .replace(/\{(\w+)\}/g, (m, name) => (name in vars ? vars[name] : m))
    ),
    '1/12 0.00/4.00'
  );
  const text = ClipPreviewUI.warningText({ code: 'anchors_missing' }, tr);
  assert.equal(text, entries['clipPreview.warn_anchors_missing'].hu);
  assert.notEqual(text, entries['clipPreview.warn_anchors_missing'].en);
  assert.equal(
    ClipPreviewUI.warningText({ code: 'unknown_code', message: 'fallback message' }, tr),
    'fallback message'
  );
});

// Small helper so the test can inspect the renderer module's warning map without loading browser globals.
function ClipPreviewUIWarnings() {
  const source = fs.readFileSync(path.join(root, 'src', 'renderer', 'clip-preview.js'), 'utf8');
  const map = {};
  const block = source.slice(
    source.indexOf('const PREVIEW_WARNING_KEYS ='),
    source.indexOf('});', source.indexOf('const PREVIEW_WARNING_KEYS ='))
  );
  for (const match of block.matchAll(/([a-z_]+):\s*'(clipPreview\.warn_[a-z_]+)'/g)) map[match[1]] = match[2];
  assert.ok(Object.keys(map).length >= 12);
  return map;
}

const { resolveDemoPaths } = require('../src/lib/realDemoValidation');
const { validateDemo: validatePreviewDemo } = require('../scripts/validate-clip-preview');
const realPreviewFiles = resolveDemoPaths({ argv: [], env: process.env, repoRoot: path.resolve(__dirname, '..') });
test(
  'opt-in real-demo preview builds deterministic animated frames',
  {
    skip: realPreviewFiles.length
      ? false
      : 'Set DEMOLAB_REAL_DEMO or DEMOLAB_REAL_DEMOS (use "local" for repo demos/) to run against real demos',
    timeout: 3600000
  },
  t => {
    assert(realPreviewFiles.length > 0);
    for (const file of realPreviewFiles) {
      const result = validatePreviewDemo(file, { presets: ['pov-only', 'death-orbit', 'kill-zoom', 'killer-chase'] });
      t.diagnostic(`${path.basename(file)}: ${result.presets.map(p => `${p.preset}:${p.frames}f/${p.cameraMode}`).join(' ')}`);
      assert(result.presets.every(p => p.frames >= 8));
      assert(result.presets.some(p => p.cameraMode === 'orbit' && p.cameraUsed));
      assert(result.presets.every(p => p.notices.includes('synthetic_map')));
    }
  }
);

test('preview modal drives animated frames, preset regeneration, scrubber and apply without recording', async () => {
  const vm = require('node:vm');
  const source = fs.readFileSync(path.join(root, 'src', 'renderer', 'clip-preview.js'), 'utf8');
  const RecordingDirector = require('../src/renderer/recording-director');
  const catalogEntry = flattenCatalog(loadCatalog());
  const translator = createTranslator({ catalog: loadCatalog(), language: 'en' });
  const trKey = (key, vars) => translator.t(key, vars);
  const calls = [];
  const timers = new Set();
  function fakeNode(tag, attrs = {}, ...children) {
    const node = {
      tag,
      attrs: { ...attrs },
      children: [],
      textContent: '',
      value: attrs.value,
      src: attrs.src,
      setAttribute(key, value) {
        this.attrs[key] = value;
      },
      querySelector(sel) {
        const cls = sel.startsWith('.') ? sel.slice(1) : sel;
        const stack = [...this.children];
        while (stack.length) {
          const item = stack.shift();
          if (item && typeof item === 'object') {
            const classes = String(item.attrs?.class || '').split(/\s+/);
            if (classes.includes(cls)) return item;
            if (Array.isArray(item.children)) stack.push(...item.children);
          }
        }
        return null;
      },
      replaceChildren(...next) {
        this.children = next.flat(Infinity).filter(child => child != null && child !== false);
      }
    };
    node.children = children.flat(Infinity).filter(child => child != null && child !== false);
    return node;
  }
  const allNodes = node => {
    if (!node || typeof node !== 'object') return [];
    return [node, ...(node.children || []).filter(child => typeof child === 'object').flatMap(allNodes)];
  };
  let lastModal = null;
  let closedCount = 0;
  let applied = null;
  const context = vm.createContext({
    state: { view: 'highlights', hl: { presetCatalog: null } },
    h: fakeNode,
    hL: fakeNode,
    loc: (key, vars) => trKey(key, vars),
    locFn: fn => fn(),
    icon: svg => fakeNode('svg', { svg }),
    ICONS: { x: 'x', check: 'check', play: 'play' },
    toast: () => {},
    spinner: px => fakeNode('span', { class: 'spinner', size: px }),
    modal: content => {
      lastModal = content;
      return content;
    },
    closeModal: cb => {
      closedCount++;
      if (typeof cb === 'function') cb();
    },
    trKey,
    renderHighlights: () => {},
    RecordingDirector,
    ClipPreview,
    ClipPreviewRender,
    api: {
      presetsList: async () => ({
        presets: presets.listBuiltinPresets(),
        builtinIds: presets.BUILTIN_PRESETS.map(p => p.id),
        defaultPresetId: 'pov-only'
      }),
      previewPlan: async ({ item, preset }) => {
        calls.push({ item, preset });
        const f = fixture();
        return {
          replay: f.replay,
          highlight: f.highlight,
          player: f.player,
          recordingMetadata: f.recordingMetadata,
          preset: presets.getBuiltinPreset(preset)
        };
      },
      record: () => {
        throw new Error('preview must never call api.record');
      }
    },
    setTimeout: (fn, ms) => {
      const timer = setTimeout(fn, ms);
      timers.add(timer);
      return timer;
    },
    clearTimeout: timer => {
      timers.delete(timer);
      clearTimeout(timer);
    },
    console
  });
  vm.runInContext(`${source}\nthis.__previewUI = ClipPreviewUI;`, context);
  const ClipPreviewUI = context.__previewUI;
  const item = { demo: { id: 'demo-1', path: '/tmp/demo.dem' }, highlight: { id: 'cand-1', round: 1 }, map: 'de_mirage' };
  try {
    await ClipPreviewUI.open({
      item,
      presetId: 'death-orbit',
      catalog: {
        presets: presets.listBuiltinPresets(),
        builtinIds: presets.BUILTIN_PRESETS.map(p => p.id),
        defaultPresetId: 'pov-only',
        effectFields: presets.EFFECT_FIELDS,
        cameraFields: presets.CAMERA_FIELDS
      },
      onApply: id => {
        applied = id;
      }
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].preset, 'death-orbit');
    assert.ok(lastModal, 'modal opened');
    const nodes = allNodes(lastModal);
    const img = nodes.find(node => node.attrs?.class === 'clip-preview-frame');
    assert.ok(img && String(img.src).startsWith('data:image/svg+xml'), 'first frame is an SVG data URL');
    const slider = nodes.find(node => node.attrs?.class === 'clip-preview-slider');
    assert.ok(slider && Number(slider.attrs.max) >= 8, 'simple frame scrubber rendered');
    const select = nodes.find(
      node => node.tag === 'select' && String(node.attrs.class).includes('clip-preview-preset-select')
    );
    assert.ok(select && select.children.length === presets.BUILTIN_PRESETS.length, 'preset selector rendered');
    assert.ok(nodes.some(node => String(node.attrs?.class || '').includes('clip-preview-badge')));
    assert.ok(
      nodes.some(node => ['clip-preview-warning-list', 'clip-preview-notice-list'].includes(node.attrs?.class)),
      'warnings/notes rendered'
    );

    // Scrub to a different frame and ensure the frame image updates.
    const before = img.src;
    slider.attrs.oninput({ target: { value: '4' } });
    assert.notEqual(img.src, before, 'scrubber moves to another rendered frame');

    // Changing preset regenerates the preview.
    select.attrs.onchange({ target: { value: 'kill-zoom' } });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(calls.length, 2);
    assert.equal(calls[1].preset, 'kill-zoom');
    const refreshed = allNodes(lastModal);
    const refreshedNodes = refreshed.filter(node => node && typeof node === 'object');
    assert.ok(refreshedNodes.some(node => node.attrs?.class === 'clip-preview-frame'));

    // Apply writes the queue selection callback and closes, never recording.
    const applyButton = refreshed.find(
      node => node.tag === 'button' && String(node.attrs?.class || '').includes('primary')
    );
    assert.ok(applyButton, 'apply button rendered');
    applyButton.attrs.onclick();
    assert.equal(applied, 'kill-zoom');
    assert.ok(closedCount >= 1);
    assert.ok(catalogEntry['clipPreview.applied']);
  } finally {
    ClipPreviewUI.close();
    for (const timer of timers) clearTimeout(timer);
  }
});
