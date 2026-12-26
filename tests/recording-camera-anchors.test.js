const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  ANCHORS_VERSION,
  STEP_TICKS,
  needsCameraAnchors,
  resolveAnchorWindow,
  sampleTicksForWindow,
  normalizeCameraSample,
  geometryMeshPath,
  resolveGeometryPath,
  normalizeCameraAnchors,
  extractCameraAnchors
} = require('../src/lib/recordingAnchors');
const { getBuiltinPreset, normalizeCamera } = require('../src/lib/recordingPresets');
const parserAdapter = require('../src/lib/parserAdapter');
const { buildDemoCandidatePool } = require('../src/lib/highlightAnalysis');
const { buildRecordingJob } = require('../src/lib/recordingJob');
const { buildRecordingRequest } = require('../src/lib/recordingEngine');

const P1 = '76561197991925227';
const V1 = '76561198000000000';

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function fixture() {
  const core = {
    tickrate: 64,
    map: 'de_mirage',
    players: [
      { steamid: P1, name: 'POV Player' },
      { steamid: V1, name: 'Victim' }
    ],
    rounds: [
      {
        num: 1,
        startTick: 640,
        freezeEndTick: 1280,
        endTick: 2600,
        nextStartTick: 3000,
        roster: {
          [P1]: { team: 'T', name: 'POV Player', userId: 0 },
          [V1]: { team: 'CT', name: 'Victim', userId: 6 }
        }
      },
      {
        num: 2,
        startTick: 3000,
        freezeEndTick: 3664,
        endTick: 5000,
        nextStartTick: null,
        roster: {
          [P1]: { team: 'CT', name: 'POV Player', userId: 1 },
          [V1]: { team: 'T', name: 'Victim', userId: 10 }
        }
      }
    ],
    kills: [
      {
        tick: 1200,
        round: 1,
        attacker: P1,
        attackerName: 'POV Player',
        victim: V1,
        victimName: 'Victim',
        weapon: 'ak47'
      }
    ]
  };
  const highlight = {
    round: 1,
    segments: [{ start: 1000, end: 1300 }],
    kills: [
      {
        tick: 1200,
        victim: 'Victim',
        victimSteamid: V1,
        attackerSteamid: P1,
        weapon: 'AK-47',
        headshot: true
      }
    ]
  };
  const player = { steamid: P1, name: 'POV Player', slot: 1 };
  return { core, highlight, player };
}

function makeParser({ withGameTime = true, throwAlways = false, throwOnGameTime = false } = {}) {
  const calls = [];
  return {
    calls,
    parseTicks(file, props, ticks) {
      calls.push({ file, props: [...props], ticks: [...ticks] });
      if (throwAlways) throw new Error('parse failed');
      if (throwOnGameTime && props.includes('game_time')) throw new Error('unknown property game_time');
      const rows = [];
      for (const tick of ticks) {
        for (const [steamid, slot] of [
          [P1, 0],
          [V1, 1]
        ]) {
          const row = {
            tick,
            steamid,
            X: tick + slot * 10,
            Y: 100.25 + slot,
            Z: 64,
            yaw: 12.34,
            pitch: -4.56,
            is_alive: tick < 1200 || steamid === P1,
            duck_amount: slot ? 0.5 : 0
          };
          if (withGameTime && props.includes('game_time')) row.game_time = tick / 64 + 0.125;
          rows.push(row);
        }
      }
      return rows;
    }
  };
}

test('needsCameraAnchors only asks for camera modes that need demo sample data', () => {
  assert.equal(needsCameraAnchors(getBuiltinPreset('pov-only')), false);
  assert.equal(needsCameraAnchors(getBuiltinPreset('frag-pop')), false);
  assert.equal(needsCameraAnchors({ id: 'x', effects: { slowmo: true } }), false);
  assert.equal(
    needsCameraAnchors({ id: 'x', camera: { mode: 'post-zoom', fovStart: 80, fovEnd: 80 } }),
    false,
    'removed post-zoom drops the camera bag'
  );
  for (const id of ['death-orbit', 'death-pan', 'kill-zoom', 'static-angle', 'killer-chase']) {
    assert.equal(needsCameraAnchors(getBuiltinPreset(id)), true, id);
  }
  assert.equal(needsCameraAnchors({ camera: { mode: 'bogus' } }), false);
  assert.equal(needsCameraAnchors({ camera: { phases: [] } }), false);
  assert.equal(needsCameraAnchors({ camera: { phases: [{ mode: 'post-zoom' }] } }), false);
  assert.equal(needsCameraAnchors({ camera: { phases: [{ mode: 'orbit' }, { mode: 'static' }] } }), true);
  assert.equal(needsCameraAnchors(null), false);
  assert.equal(needsCameraAnchors({ camera: normalizeCamera({ mode: 'orbit' }) }), true);
});

test('resolveAnchorWindow and sampleTicksForWindow resolve deterministic 2-tick windows with exact ticks', () => {
  const camera = { mode: 'orbit', anchor: 'victim-death', startDelaySec: 0.5, durationSec: 1 };
  const round = { startTick: 640, freezeEndTick: 1280, endTick: 2600, nextStartTick: 3000 };
  const window = resolveAnchorWindow({
    camera,
    segment: { start: 1000, end: 1300 },
    round,
    anchorTick: 1200,
    tickrate: 64
  });
  assert.deepEqual(window, {
    windowStart: 1168,
    windowEnd: 1312,
    anchorTick: 1200,
    phaseStartTick: 1232,
    phaseEndTick: 1296
  });
  const ticks = sampleTicksForWindow(window.windowStart, window.windowEnd, [1200], STEP_TICKS);
  assert.equal(ticks[0], 1168);
  assert.equal(ticks.at(-1), 1312);
  for (let i = 1; i < ticks.length; i++) assert.equal(ticks[i] - ticks[i - 1], 2);
  assert(ticks.includes(1200));
  assert.equal(ticks.length, new Set(ticks).size);

  // An exact tick off the aligned cadence is still included.
  const exact = sampleTicksForWindow(1168, 1200, [1200, 1199], 2);
  assert(exact.includes(1200));
  assert(exact.includes(1199));
  assert(exact.includes(1169));
  assert.equal(exact.at(-1), 1200);

  // Non-kill anchors resolve from the round/segment bounds; respawn needs a next round start.
  const clipEnd = resolveAnchorWindow({ camera: { anchor: 'clip-end', durationSec: 0.4 }, segment: { start: 1000, end: 1300 }, round, tickrate: 64 });
  assert.equal(clipEnd.anchorTick, 1300);
  const roundEnd = resolveAnchorWindow({ camera: { anchor: 'round-end', durationSec: 0.4 }, segment: { start: 2400, end: 2600 }, round, tickrate: 64 });
  assert.equal(roundEnd.anchorTick, 2600);
  const respawn = resolveAnchorWindow({ camera: { anchor: 'respawn', durationSec: 0.4 }, segment: { start: 2400, end: 2600 }, round, tickrate: 64 });
  assert.equal(respawn.anchorTick, 3000);
  assert.equal(respawn.windowEnd >= 3000, true);
  assert.equal(
    resolveAnchorWindow({ camera: { anchor: 'respawn' }, segment: { start: 2400, end: 2600 }, round: { ...round, nextStartTick: null }, tickrate: 64 }),
    null
  );
  // Non-respawn windows are clamped before the next round starts.
  const clamped = resolveAnchorWindow({ camera: { anchor: 'last-kill', durationSec: 3 }, segment: { start: 2500, end: 2950 }, round, anchorTick: 2950, tickrate: 64 });
  assert(clamped.windowEnd <= 3000);
  assert.equal(resolveAnchorWindow({ camera: {}, segment: { start: 10, end: 10 }, anchorTick: 10 }), null);
  assert.deepEqual(sampleTicksForWindow(10, 5), []);
});

test('normalizeCameraSample produces the sidecar tuple format and drops invalid rows', () => {
  assert.deepEqual(
    normalizeCameraSample({
      tick: 1200,
      X: 10.123,
      Y: -20.04,
      Z: 64.06,
      yaw: 359.94,
      pitch: -12.345,
      is_alive: false,
      duck_amount: 1.234
    }),
    [1200, 10.1, -20, 64.1, 359.9, -12.3, 0, 1]
  );
  assert.deepEqual(
    normalizeCameraSample({ tick: 1201, X: 1, Y: 2, Z: 3, yaw: 0, pitch: 0, is_alive: true, duck_amount: 0.25 }),
    [1201, 1, 2, 3, 0, 0, 1, 0.25]
  );
  assert.equal(normalizeCameraSample({ tick: 1200, X: null, Y: 1, Z: 2 }), null);
  assert.equal(normalizeCameraSample({ tick: 'bad', X: 1, Y: 1, Z: 1 }), null);
  assert.equal(normalizeCameraSample(null), null);
});

test('geometry helpers only use an already cached mesh and never create/download files', () => {
  const dir = tempDir('demolab-anchor-geo-');
  try {
    assert.equal(geometryMeshPath(dir, 'de_mirage'), null);
    fs.writeFileSync(path.join(dir, 'de_mirage.mesh'), 'AWMH');
    assert.equal(geometryMeshPath(dir, 'de_mirage'), path.join(dir, 'de_mirage.mesh'));
    assert.equal(geometryMeshPath(dir, 'DE_MIRAGE'), path.join(dir, 'de_mirage.mesh'));
    assert.equal(geometryMeshPath(dir, '../evil'), null);
    assert.equal(geometryMeshPath(dir, 'de_mirage'), path.join(dir, 'de_mirage.mesh'));
    assert.equal(geometryMeshPath('', 'de_mirage'), null);
    const explicit = path.join(dir, 'de_mirage.mesh');
    assert.equal(resolveGeometryPath({ geometryPath: explicit }), explicit);
    assert.equal(resolveGeometryPath({ geometryPath: path.join(dir, 'missing.mesh'), map: 'de_mirage', geometryDir: dir }), explicit);
    assert.equal(resolveGeometryPath({ geometryDir: dir, map: 'de_nuke' }), null);
    assert.deepEqual(fs.readdirSync(dir), ['de_mirage.mesh']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('extractCameraAnchors builds the exact sidecar request schema with samples around the kill tick', () => {
  const { core, highlight, player } = fixture();
  const parser = makeParser();
  const dir = tempDir('demolab-anchor-extract-');
  try {
    fs.writeFileSync(path.join(dir, 'de_mirage.mesh'), 'AWMH');
    const result = extractCameraAnchors({
      file: '/demos/match.dem',
      core,
      highlight,
      player,
      preset: getBuiltinPreset('death-orbit'),
      geometryDir: dir,
      parser,
      tickrate: 64
    });
    assert.equal(result.length, 1);
    const anchors = result[0];
    assert.equal(anchors.version, ANCHORS_VERSION);
    assert.equal(anchors.stepTicks, 2);
    assert.deepEqual(anchors.anchor, {
      killTick: 1200,
      attackerSteamid: P1,
      victimSteamid: V1,
      attackerSlot: 1,
      victimSlot: 7,
      killIndex: 0
    });
    assert.deepEqual(anchors.round, { startTick: 640, freezeEndTick: 1280, endTick: 2600, nextStartTick: 3000 });
    assert.equal(anchors.gameTimeOffset, 0.125);
    assert.equal(anchors.geometryPath, path.join(dir, 'de_mirage.mesh'));
    assert.deepEqual(
      anchors.players.map(entry => [entry.role, entry.steamid, entry.slot]),
      [
        ['pov', P1, 1],
        ['victim', V1, 7]
      ]
    );
    for (const entry of anchors.players) {
      assert(entry.samples.some(sample => sample[0] === 1200), `${entry.role} has the exact kill-tick sample`);
      assert(entry.samples.every(sample => sample.length === 8));
      const atKill = entry.samples.find(sample => sample[0] === 1200);
      assert.equal(atKill[4], 12.3, 'yaw is before pitch in the sample tuple');
      assert.equal(atKill[5], -4.6);
    }
    const ticks = parser.calls[0].ticks;
    assert(parser.calls[0].props.includes('game_time'));
    assert.equal(ticks.includes(1200), true);
    assert.equal(ticks.some(tick => tick === 1199 || tick === 1201), false, '2-tick cadence aligned to the kill tick');
    const sampled = anchors.players[0].samples.map(sample => sample[0]);
    for (let i = 1; i < sampled.length; i++) assert.equal(sampled[i] - sampled[i - 1], 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('extractCameraAnchors includes only required roles and omits geometry when no cached mesh exists', () => {
  const { core, highlight, player } = fixture();
  const dir = tempDir('demolab-anchor-nogeo-');
  try {
    const chase = extractCameraAnchors({
      file: '/demos/match.dem',
      core,
      highlight,
      player,
      preset: getBuiltinPreset('killer-chase'),
      geometryDir: dir,
      parser: makeParser(),
      tickrate: 64
    })[0];
    assert.deepEqual(
      chase.players.map(entry => entry.role),
      ['pov', 'killer']
    );
    assert.equal('geometryPath' in chase, false);
    assert.deepEqual(fs.readdirSync(dir), [], 'no geometry download/extraction is triggered');

    const pan = extractCameraAnchors({
      file: '/demos/match.dem',
      core,
      highlight,
      player,
      camera: { mode: 'pan', anchor: 'victim-death', target: 'victim' },
      parser: makeParser(),
      tickrate: 64
    })[0];
    assert.deepEqual(
      pan.players.map(entry => entry.role),
      ['pov', 'victim']
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('extractCameraAnchors retries without game_time and tolerates parser failures', () => {
  const { core, highlight, player } = fixture();
  const retryParser = makeParser({ throwOnGameTime: true });
  const retried = extractCameraAnchors({
    file: '/demos/match.dem',
    core,
    highlight,
    player,
    preset: getBuiltinPreset('death-orbit'),
    parser: retryParser,
    tickrate: 64
  })[0];
  assert(retried);
  assert.equal('gameTimeOffset' in retried, false);
  assert.equal(retryParser.calls.length, 2);
  assert(retryParser.calls[0].props.includes('game_time'));
  assert.equal(retryParser.calls[1].props.includes('game_time'), false);

  const failedParser = makeParser({ throwAlways: true });
  const failed = extractCameraAnchors({
    file: '/demos/missing.dem',
    core,
    highlight,
    player,
    preset: getBuiltinPreset('death-orbit'),
    parser: failedParser,
    tickrate: 64
  });
  assert.deepEqual(failed, [null]);

  // POV-only/effects-only and removed post-zoom clips never invoke the parser.
  let called = false;
  const spy = {
    parseTicks() {
      called = true;
      return [];
    }
  };
  for (const preset of [
    getBuiltinPreset('pov-only'),
    getBuiltinPreset('frag-pop'),
    { id: 'post', camera: { mode: 'post-zoom', fovStart: 80, fovEnd: 80 } }
  ]) {
    const out = extractCameraAnchors({
      file: '/demos/match.dem',
      core,
      highlight,
      player,
      preset,
      parser: spy,
      tickrate: 64
    });
    assert.deepEqual(out, [null]);
  }
  assert.equal(called, false);

  // Kill anchors without a kill or respawn on the last round stay absent.
  const noKill = extractCameraAnchors({
    file: '/demos/match.dem',
    core,
    highlight: { ...highlight, kills: [] },
    player,
    preset: getBuiltinPreset('death-orbit'),
    parser: spy,
    tickrate: 64
  });
  assert.deepEqual(noKill, [null]);
  const lastRoundRespawn = extractCameraAnchors({
    file: '/demos/match.dem',
    core,
    highlight: { round: 2, segments: [{ start: 4000, end: 5000 }], kills: [] },
    player,
    preset: { id: 'x', camera: { mode: 'static', anchor: 'respawn', target: 'victim' } },
    parser: spy,
    tickrate: 64
  });
  assert.deepEqual(lastRoundRespawn, [null]);
  assert.equal(called, false);
});

test('extractCameraAnchors resolves non-kill anchors and target-death behavior per segment', () => {
  const { core, highlight, player } = fixture();
  const multi = {
    ...highlight,
    segments: [
      { start: 1000, end: 1300 },
      { start: 1320, end: 1400 }
    ]
  };
  const result = extractCameraAnchors({
    file: '/demos/match.dem',
    core,
    highlight: multi,
    player,
    preset: { id: 'x', camera: { mode: 'static', anchor: 'victim-death', target: 'victim' } },
    parser: makeParser(),
    tickrate: 64
  });
  assert.equal(result.length, 2);
  assert(result[0]);
  assert.equal(result[1], null, 'second segment has no kill for victim-death');

  const clipEnd = extractCameraAnchors({
    file: '/demos/match.dem',
    core,
    highlight: { round: 1, segments: [{ start: 2400, end: 2600 }], kills: [] },
    player,
    preset: { id: 'x', camera: { mode: 'static', anchor: 'round-end', target: 'pov-player' } },
    parser: makeParser(),
    tickrate: 64
  })[0];
  assert(clipEnd);
  assert.equal(clipEnd.anchor.killTick, 2600);
  assert.equal(clipEnd.anchor.killIndex, -1);
  assert.deepEqual(
    clipEnd.players.map(entry => entry.role),
    ['pov']
  );
});

test('selectAnchor resolves target-death identity/role matrix including pov-player and core deaths', () => {
  const { core, highlight, player } = fixture();
  core.kills.push(
    {
      tick: 1260,
      round: 1,
      attacker: V1,
      attackerName: 'Victim',
      victim: P1,
      victimName: 'POV Player',
      weapon: 'ak47'
    },
    {
      tick: 1400,
      round: 1,
      attacker: V1,
      attackerName: 'Victim',
      victim: P1,
      victimName: 'POV Player',
      weapon: 'ak47'
    }
  );
  const expectedRoles = {
    victim: ['pov', 'victim'],
    killer: ['pov', 'killer'],
    'pov-player': ['pov'],
    world: ['pov', 'victim', 'killer']
  };
  const anchorTicks = {
    'last-kill': 1200,
    'victim-death': 1200,
    'clip-end': 1300,
    'round-end': 2600,
    respawn: 3000
  };
  const killContextTicks = {
    'last-kill': 1200,
    'victim-death': 1200,
    'clip-end': 1200,
    'round-end': 1200,
    respawn: 1200
  };
  const rolesFor = (anchor, target) => {
    const roles = new Set(expectedRoles[target]);
    if (anchor === 'victim-death') roles.add('victim');
    return ['pov', 'victim', 'killer'].filter(role => roles.has(role));
  };
  const cameras = [];
  for (const anchor of ['last-kill', 'victim-death', 'clip-end', 'round-end', 'respawn']) {
    for (const target of ['victim', 'killer', 'pov-player', 'world']) {
      cameras.push({
        anchor,
        target,
        expectedKillTick: killContextTicks[anchor],
        expectedAnchorTick: anchorTicks[anchor],
        expectedRoles: rolesFor(anchor, target),
        mode: 'static'
      });
    }
  }
  cameras.push(
    { anchor: 'target-death', target: 'victim', expectedKillTick: 1200, expectedAnchorTick: 1200, expectedRoles: ['pov', 'victim'], mode: 'static' },
    { anchor: 'target-death', target: 'killer', expectedKillTick: 1260, expectedAnchorTick: 1260, expectedRoles: ['pov', 'killer'], mode: 'static' },
    { anchor: 'target-death', target: 'pov-player', expectedKillTick: 1260, expectedAnchorTick: 1260, expectedRoles: ['pov'], mode: 'static' }
  );
  for (const item of cameras) {
    const parser = makeParser();
    const out = extractCameraAnchors({
      file: '/demos/match.dem',
      core,
      highlight,
      player,
      camera: { mode: item.mode, anchor: item.anchor, target: item.target },
      parser,
      tickrate: 64
    })[0];
    const label = `${item.anchor}+${item.target}`;
    assert(out, `${label} resolves anchors`);
    assert.equal(out.anchor.killTick, item.expectedKillTick, `${label} killTick context`);
    assert.equal(parser.calls[0].ticks.includes(item.expectedAnchorTick), true, `${label} samples around anchor tick`);
    assert.deepEqual(
      out.players.map(entry => entry.role),
      item.expectedRoles,
      `${label} roles`
    );
  }

  // target-death + pov-player uses the POV identity, not the last kill victim, and reports the
  // core death kill metadata (index -1 because it is not one of the request clip kills).
  const povDeath = extractCameraAnchors({
    file: '/demos/match.dem',
    core,
    highlight,
    player,
    camera: { mode: 'static', anchor: 'target-death', target: 'pov-player' },
    parser: makeParser(),
    tickrate: 64
  })[0];
  assert.equal(povDeath.anchor.killTick, 1260);
  assert.equal(povDeath.anchor.victimSteamid, P1);
  assert.equal(povDeath.anchor.attackerSteamid, V1);
  assert.equal(povDeath.anchor.killIndex, -1);
  assert.deepEqual(
    povDeath.players.map(entry => [entry.role, entry.steamid]),
    [['pov', P1]]
  );

  // target-death + world has no single target identity and overall fallback stays null.
  const world = extractCameraAnchors({
    file: '/demos/match.dem',
    core,
    highlight,
    player,
    camera: { mode: 'static', anchor: 'target-death', target: 'world' },
    parser: makeParser(),
    tickrate: 64
  });
  assert.deepEqual(world, [null]);

  // A death outside the clip/kill window is not used as the anchor.
  const outside = extractCameraAnchors({
    file: '/demos/match.dem',
    core,
    highlight: { ...highlight, segments: [{ start: 1000, end: 1250 }], kills: [] },
    player,
    camera: { mode: 'static', anchor: 'target-death', target: 'pov-player' },
    parser: makeParser(),
    tickrate: 64
  });
  assert.deepEqual(outside, [null]);
});

test('normalizeCameraAnchors validates/clones request metadata and rejects unusable data', () => {
  const { core, highlight, player } = fixture();
  const anchors = extractCameraAnchors({
    file: '/demos/match.dem',
    core,
    highlight,
    player,
    preset: getBuiltinPreset('death-orbit'),
    parser: makeParser(),
    tickrate: 64
  })[0];
  const normalized = normalizeCameraAnchors(anchors);
  assert.deepEqual(normalized, anchors);
  assert.equal(normalizeCameraAnchors(null), null);
  assert.equal(normalizeCameraAnchors({ anchor: {}, round: {} }), null);
  assert.equal(
    normalizeCameraAnchors({ ...anchors, players: [{ steamid: P1, role: 'bad', samples: [[1200, 0, 0, 0, 0, 0, 1, 0]] }] }),
    null
  );
  const cleaned = normalizeCameraAnchors({
    ...anchors,
    extra: 'strip me',
    anchor: { ...anchors.anchor, rawXml: '<x/>' },
    players: [
      { ...anchors.players[0], samples: [[1200, 1, 2, 3, 4, 5, 1, 0.5, 'extra']], bogus: true },
      { steamid: 'bad', role: 'pov', samples: [] },
      { ...anchors.players[1], samples: [[1201, 5, 6, 7, 8, 9, 0, 0.255]] }
    ]
  });
  assert.equal(cleaned.version, 1);
  assert.equal('extra' in cleaned, false);
  assert.equal('rawXml' in cleaned.anchor, false);
  assert.equal(cleaned.players.length, 2);
  assert.deepEqual(cleaned.players[0].samples, [[1200, 1, 2, 3, 4, 5, 1, 0.5]]);
  assert.deepEqual(cleaned.players[1].samples, [[1201, 5, 6, 7, 8, 9, 0, 0.26]]);
});

test('buildRecordingJob extracts anchors only for camera presets and main record:start uses cached geometry only', () => {
  const { core, player } = fixture();
  // The candidate builder needs a real kill + pre-kill snapshots; keep the same fixture shape as
  // recording-metadata.test.js so the job path mirrors production.
  const liveCore = {
    ...core,
    kills: [
      {
        tick: 1200,
        round: 1,
        attacker: P1,
        attackerName: 'POV Player',
        attackerTeam: 'T',
        victim: V1,
        victimName: 'Victim',
        victimTeam: 'CT',
        weapon: 'ak47',
        headshot: true,
        noscope: false,
        wallbang: false,
        smoke: false,
        blind: false,
        inAir: false,
        distance: 20,
        penetrated: 0
      }
    ]
  };
  const baseSnapshot = {
    health: 100,
    is_alive: true,
    active_weapon_name: 'AK-47',
    inventory: ['AK-47'],
    has_defuser: false,
    has_helmet: true,
    armor_value: 100,
    balance: 500,
    current_equip_value: 2700,
    team_num: 2,
    last_place_name: 'Test'
  };
  const snapshots = [
    { ...baseSnapshot, tick: 1199, steamid: P1 },
    { ...baseSnapshot, tick: 1199, steamid: V1, team_num: 3 }
  ];
  const pool = buildDemoCandidatePool({
    demoId: 'demo-job',
    core: liveCore,
    events: { damage: [], shots: [], blinds: [], grenades: [], bomb: [], throws: [] },
    snapshots
  });
  assert(pool.length >= 1);
  const raw = pool.find(candidate => candidate.player.steamid === P1);
  assert(raw);

  const originalParseTicks = parserAdapter.parseTicks;
  const calls = [];
  parserAdapter.parseTicks = (file, props, ticks) => {
    calls.push({ file, props: [...props], ticks: [...ticks] });
    return makeParser().parseTicks(file, props, ticks);
  };
  const dir = tempDir('demolab-anchor-job-');
  try {
    fs.writeFileSync(path.join(dir, 'de_mirage.mesh'), 'AWMH');
    const item = { demoPath: '/demos/fake.dem', candidateId: raw.id, presetId: 'death-orbit' };
    const built = buildRecordingJob({
      item,
      data: liveCore,
      events: { damage: [], shots: [] },
      raw,
      preset: 'death-orbit',
      demoId: 'demo-job',
      demoDate: 1767225600000,
      geometryDir: dir
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].file, '/demos/fake.dem');
    const anchors = built.recordingMetadata.clips[0].cameraAnchors;
    assert(anchors);
    assert.equal(anchors.geometryPath, path.join(dir, 'de_mirage.mesh'));
    assert.equal(anchors.anchor.killTick, 1200);

    const request = buildRecordingRequest({
      jobs: [built.job],
      settings: { hlae: { width: 1920, height: 1080, fps: 60 }, commands: { setup: '' } },
      ctx: { runId: 'run', workDir: '/tmp/work', hlaeDir: '/hlae', cs2Dir: '/CS2', csgoDir: '/CS2/game/csgo', ffmpegPath: '/ffmpeg' }
    });
    assert.equal(request.jobs[0].clips[0].preset.camera.mode, 'orbit');
    assert.equal(request.jobs[0].clips[0].cameraAnchors.anchor.killTick, 1200);

    // POV-only/effects-only jobs never invoke parseTicks.
    calls.length = 0;
    const pov = buildRecordingJob({
      item: { ...item, presetId: 'pov-only' },
      data: liveCore,
      events: { damage: [], shots: [] },
      raw,
      preset: 'pov-only',
      demoId: 'demo-job',
      demoDate: 1767225600000,
      geometryDir: dir
    });
    assert.equal(calls.length, 0);
    assert.equal('cameraAnchors' in pov.recordingMetadata.clips[0], false);

    // Custom camera presets resolve through the passed custom list and extract anchors too.
    calls.length = 0;
    const custom = buildRecordingJob({
      item: { ...item, presetId: 'my-custom-cam' },
      data: liveCore,
      events: { damage: [], shots: [] },
      raw,
      preset: 'my-custom-cam',
      demoId: 'demo-job',
      demoDate: 1767225600000,
      geometryDir: dir,
      customPresets: [{ id: 'my-custom-cam', camera: { mode: 'orbit', anchor: 'victim-death', target: 'victim' } }]
    });
    assert.equal(calls.length, 1);
    assert(custom.recordingMetadata.clips[0].cameraAnchors);

    // Multi-phase custom presets also extract anchors (union roles/windows) and map into request.
    calls.length = 0;
    const phasedPreset = {
      id: 'my-phase-cam',
      camera: {
        phases: [
          { mode: 'orbit', anchor: 'last-kill', target: 'victim', speed: 0.6 },
          { mode: 'static', anchor: 'clip-end', target: 'killer', durationSec: 0.5 }
        ]
      }
    };
    const phased = buildRecordingJob({
      item: { ...item, presetId: 'my-phase-cam' },
      data: liveCore,
      events: { damage: [], shots: [] },
      raw,
      preset: 'my-phase-cam',
      demoId: 'demo-job',
      demoDate: 1767225600000,
      geometryDir: dir,
      customPresets: [phasedPreset]
    });
    assert.equal(calls.length, 1);
    const phasedAnchors = phased.recordingMetadata.clips[0].cameraAnchors;
    assert(phasedAnchors);
    assert.equal(phasedAnchors.version, 1);
    const phasedRequest = buildRecordingRequest({
      jobs: [phased.job],
      settings: { hlae: { width: 1920, height: 1080, fps: 60 }, commands: { setup: '' } },
      ctx: {
        runId: 'run',
        workDir: '/tmp/work',
        hlaeDir: '/hlae',
        cs2Dir: '/CS2',
        csgoDir: '/CS2/game/csgo',
        ffmpegPath: '/ffmpeg',
        customPresets: [phasedPreset]
      }
    });
    assert.deepEqual(phasedRequest.jobs[0].clips[0].preset.camera.phases.map(phase => phase.mode), ['orbit', 'static']);
    assert.equal(phasedRequest.jobs[0].clips[0].cameraAnchors.anchor.killTick, 1200);

    // A failed parse leaves anchors absent without failing the job.
    parserAdapter.parseTicks = () => {
      throw new Error('boom');
    };
    const failed = buildRecordingJob({
      item,
      data: liveCore,
      events: { damage: [], shots: [] },
      raw,
      preset: 'death-orbit',
      demoId: 'demo-job',
      demoDate: 1767225600000,
      geometryDir: dir
    });
    assert.equal('cameraAnchors' in failed.recordingMetadata.clips[0], false);
  } finally {
    parserAdapter.parseTicks = originalParseTicks;
    fs.rmSync(dir, { recursive: true, force: true });
  }

  const main = fs.readFileSync(path.join(__dirname, '../src/lib/recordingIpc.js'), 'utf8');
  const start = main.slice(main.indexOf("handle('record:start'"), main.indexOf("handle('record:cancel'"));
  assert.match(start, /readCustomPresets\(\{ dir: app\.getPath\('userData'\) \}\)/);
  assert.match(start, /geometryDir: cachedGeometryDir/);
  assert.doesNotMatch(start, /ensureGeometry/);
  assert.doesNotMatch(start, /geometryDir\(/);
});


test('extractCameraAnchors unions roles and windows for camera.phases deterministically', () => {
  const { core, highlight, player } = fixture();
  const parser = makeParser();
  const phased = extractCameraAnchors({
    file: '/demos/match.dem',
    core,
    highlight: { ...highlight, segments: [{ start: 1000, end: 1300 }] },
    player,
    camera: {
      phases: [
        { mode: 'orbit', anchor: 'last-kill', target: 'victim', speed: 0.6 },
        { mode: 'static', anchor: 'clip-end', target: 'killer', startDelaySec: 0, durationSec: 0.5 }
      ]
    },
    parser,
    tickrate: 64
  });
  assert.equal(parser.calls.length, 1, 'one parser call covers the union sample grid');
  const anchors = phased[0];
  assert(anchors);
  assert.equal(anchors.version, 1);
  assert.equal(anchors.anchor.killTick, 1200);
  assert.equal(anchors.gameTimeOffset, 0.125);
  assert.deepEqual(
    anchors.players.map(entry => [entry.role, entry.steamid]),
    [
      ['pov', P1],
      ['victim', V1],
      ['killer', P1]
    ]
  );
  const ticks = parser.calls[0].ticks;
  // Covers phase 1 (last-kill window) and phase 2 (clip-end window up to 1348).
  assert(ticks.includes(1168));
  assert(ticks.includes(1300));
  assert(ticks.includes(1348));
  for (const entry of anchors.players) {
    const sampleTicks = entry.samples.map(sample => sample[0]);
    assert(sampleTicks.includes(1170) || sampleTicks.includes(1168) || sampleTicks.length > 0);
    assert(sampleTicks.includes(1300), `${entry.role} covers phase 2 anchor tick`);
    assert(sampleTicks.includes(1348), `${entry.role} covers phase 2 end window`);
  }
  // Deterministic output and no raw XML/commands leak through normalization.
  const again = extractCameraAnchors({
    file: '/demos/match.dem',
    core,
    highlight: { ...highlight, segments: [{ start: 1000, end: 1300 }] },
    player,
    camera: {
      phases: [
        { mode: 'orbit', anchor: 'last-kill', target: 'victim', speed: 0.6 },
        { mode: 'static', anchor: 'clip-end', target: 'killer', startDelaySec: 0, durationSec: 0.5 }
      ]
    },
    parser: makeParser(),
    tickrate: 64
  });
  assert.deepEqual(again[0], anchors);
  assert.equal(JSON.stringify(anchors).includes('xml'), false);
  assert.deepEqual(normalizeCameraAnchors(anchors), anchors);

  // Invalid phase entries are ignored; an all-invalid phase list with no top-level bag stays POV.
  const invalid = extractCameraAnchors({
    file: '/demos/match.dem',
    core,
    highlight,
    player,
    camera: { phases: [{ mode: 'bogus' }, { anchor: 'last-kill' }] },
    parser: makeParser(),
    tickrate: 64
  });
  assert.deepEqual(invalid, [null]);
});
