const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { resolveDemoPaths, validateRealDemo, formatSummary } = require('../src/lib/realDemoValidation');
const { SNAPSHOT_VERSION } = require('../src/lib/highlightSnapshots');
const { MOVES_VERSION } = require('../src/lib/killMoves');

const P1 = '76561190000000001';
const V1 = '76561190000000002';

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function anchors(overrides = {}) {
  return {
    version: 1,
    anchor: {
      killTick: 1200,
      attackerSteamid: P1,
      victimSteamid: V1,
      attackerSlot: 1,
      victimSlot: 7,
      killIndex: 0
    },
    round: { startTick: 640, freezeEndTick: 1280, endTick: 2600, nextStartTick: 3000 },
    gameTimeOffset: 0.125,
    stepTicks: 2,
    players: [
      {
        steamid: P1,
        slot: 1,
        role: 'pov',
        samples: [
          [1200, 10.1, 20.2, 64, 0, 0, 1, 0],
          [1202, 10.2, 20.3, 64, 0, 0, 1, 0]
        ]
      },
      {
        steamid: V1,
        slot: 7,
        role: 'victim',
        samples: [
          [1200, 30.1, 40.2, 64, 90, 0, 1, 0.5],
          [1202, 30.2, 40.3, 64, 90, 0, 1, 0.5]
        ]
      }
    ],
    ...overrides
  };
}

function mockDeps(overrides = {}) {
  const core = {
    version: 5,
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
        winner: 'T',
        reason: 't_killed',
        roster: {
          [P1]: { team: 'T', alive: true, name: 'POV Player', userId: 0 },
          [V1]: { team: 'CT', alive: true, name: 'Victim', userId: 6 }
        }
      }
    ],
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
        weapon: 'ak47'
      }
    ]
  };
  const events = {
    damage: [{ tick: 1190, round: 1, attacker: P1, victim: V1, dmg: 50, hitgroup: 'chest' }],
    shots: [[1180, 1, P1, 0, 0, 0, 'ak47']],
    throws: [],
    blinds: [],
    grenades: [],
    bomb: [],
    bulletDamage: [],
    fireBullets: [{ tick: 1180, round: 1, attacker: P1, inaccuracy: 0.01 }]
  };
  const top = {
    id: 'demo-1-r1-cand',
    summary: '2K',
    round: { num: 1, side: 'T' },
    player: { steamid: P1, name: 'POV Player' },
    score: 88,
    actionWindow: { startTick: 1100, endTick: 1300 },
    clipWindow: { startTick: 1000, endTick: 1400 }
  };
  const deps = {
    parser: {
      parseHeader: () => ({ map: 'de_mirage', server: 'Test', patchVersion: '14202', gameDirectory: '/csgo', demoVersion: 'valve_demo_2' }),
      info: () => ({ source: 'mock', build: 'test' })
    },
    extractDemo: () => ({
      core,
      events,
      health: { level: 'ok', issues: [], header: { map: 'de_mirage' } }
    }),
    extractSnapshots: () => ({
      version: SNAPSHOT_VERSION,
      ticks: [1199],
      rows: [{ tick: 1199, steamid: P1, health: 100 }]
    }),
    extractKillMoves: () => ({
      version: MOVES_VERSION,
      sweep: [5],
      aim: [[1, 0, 0, 0.1, 0]]
    }),
    buildDemoCandidatePool: () => [top],
    rankForStack: pool => pool.map(candidate => ({ ...candidate, score: 88 })),
    buildRecordingJob: ({ item, data, raw, preset, demoId }) => {
      const camera = preset === 'death-orbit';
      const highlight = {
        id: raw.id,
        candidateId: raw.id,
        round: 1,
        tickrate: 64,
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
      const recordingMetadata = {
        roster: [
          { steamid: P1, accountId: 1, slot: 1, team: 2 },
          { steamid: V1, accountId: 2, slot: 7, team: 3 }
        ],
        kills: [{ tick: 1200, victimSteamid: V1, victim: 'Victim', victimSlot: 7 }],
        clips: [
          {
            hits: [{ tick: 1190, dmg: 50, head: false }],
            shotTicks: [1180],
            endsRound: false,
            ...(camera ? { cameraAnchors: anchors() } : {})
          }
        ]
      };
      const player = { steamid: P1, name: 'POV Player', slot: 1, accountId: 1 };
      const job = {
        demoPath: item.demoPath,
        demoId,
        demoDate: null,
        map: data.map,
        player,
        highlight,
        preset,
        recordingMetadata
      };
      return { job, player, highlight, recordingMetadata };
    },
    ...overrides
  };
  return { deps, top };
}

test('resolveDemoPaths reads args/dirs/local demos and env without touching real demos', () => {
  const root = tempDir('demolab-real-demo-paths-');
  try {
    const repo = path.join(root, 'repo');
    const local = path.join(repo, 'demos');
    const extra = path.join(root, 'extra');
    fs.mkdirSync(local, { recursive: true });
    fs.mkdirSync(extra, { recursive: true });
    const a = path.join(local, 'm1.dem');
    const b = path.join(local, 'm2.dem');
    const c = path.join(extra, 'm3.DEM');
    const ignored = path.join(extra, 'notes.txt');
    for (const file of [a, b, c, ignored]) fs.writeFileSync(file, 'x');

    assert.deepEqual(resolveDemoPaths({ argv: ['--local-demos'], env: {}, repoRoot: repo }), [a, b].sort());
    assert.deepEqual(resolveDemoPaths({ argv: ['--demo', c], env: {}, repoRoot: repo }), [c]);
    assert.deepEqual(resolveDemoPaths({ argv: [extra], env: {}, repoRoot: repo }), [c]);
    assert.deepEqual(resolveDemoPaths({ argv: [a, '--demo', a], env: {}, repoRoot: repo }), [a]);
    assert.deepEqual(resolveDemoPaths({ argv: [], env: { DEMOLAB_REAL_DEMOS: 'local' }, repoRoot: repo }), [a, b].sort());
    assert.deepEqual(resolveDemoPaths({ argv: [], env: { DEMOLAB_REAL_DEMO: a }, repoRoot: repo }), [a]);
    assert.deepEqual(
      resolveDemoPaths({ argv: [], env: { DEMOLAB_REAL_DEMOS: [a, c].join(path.delimiter) }, repoRoot: repo }),
      [a, c]
    );
    assert.deepEqual(resolveDemoPaths({ argv: [], env: {}, repoRoot: repo }), []);
    assert.throws(() => resolveDemoPaths({ argv: [path.join(root, 'missing.dem')], env: {}, repoRoot: repo }), /not found/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('validateRealDemo runs the full mocked pipeline and formats a concise summary', () => {
  const root = tempDir('demolab-real-demo-mock-');
  try {
    const file = path.join(root, 'fake-match.dem');
    fs.writeFileSync(file, 'not a real demo');
    const { deps } = mockDeps();
    const result = validateRealDemo(file, { deps, demoId: 'demo-1' });
    assert.equal(result.header.map, 'de_mirage');
    assert.equal(result.health.level, 'ok');
    assert.equal(result.core.kills, 1);
    assert.equal(result.events.fireBullets, 1);
    assert.deepEqual(result.snapshots, { ticks: 1, rows: 1 });
    assert.deepEqual(result.killMoves, { sweep: 1, aim: 1 });
    assert.equal(result.candidates.top.score, 88);
    assert.equal(result.pov.slot, 1);
    assert.equal(result.camera.mode, 'orbit');
    assert.deepEqual(result.camera.roles, ['pov', 'victim']);
    assert.deepEqual(result.camera.sampleCounts, { pov: 2, victim: 2 });
    assert.equal(result.camera.gameTimeOffset, 0.125);
    assert.match(result.summary, /fake-match\.dem: de_mirage/);
    assert.match(result.summary, /health ok/);
    assert.match(result.summary, /orbit t1200 pov\+victim 2\/2/);
    assert.equal(formatSummary(result), result.summary);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('validateRealDemo fails clearly on unhealthy facts or missing camera anchors', () => {
  const root = tempDir('demolab-real-demo-fail-');
  try {
    const file = path.join(root, 'fake-match.dem');
    fs.writeFileSync(file, 'not a real demo');
    const unhealthy = mockDeps({
      extractDemo: () => ({
        core: { map: 'de_mirage', players: [], rounds: [], kills: [] },
        events: {},
        health: { level: 'warn', issues: [{ code: 'no_players' }] }
      })
    });
    assert.throws(() => validateRealDemo(file, { deps: unhealthy.deps }), /parseHealth is not ok/i);

    const noAnchors = mockDeps();
    const original = noAnchors.deps.buildRecordingJob;
    noAnchors.deps.buildRecordingJob = args => {
      const result = original(args);
      if (args.preset === 'death-orbit') delete result.job.recordingMetadata.clips[0].cameraAnchors;
      return result;
    };
    assert.throws(() => validateRealDemo(file, { deps: noAnchors.deps }), /cameraAnchors/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

const realFiles = resolveDemoPaths({ argv: [], env: process.env, repoRoot: path.resolve(__dirname, '..') });
test(
  'opt-in real-demo validation passes on supplied demos',
  {
    skip: realFiles.length ? false : 'Set DEMOLAB_REAL_DEMO or DEMOLAB_REAL_DEMOS (use "local" for repo demos/) to run against real demos',
    timeout: 900000
  },
  t => {
    assert(realFiles.length > 0);
    const started = Date.now();
    for (const file of realFiles) {
      const result = validateRealDemo(file);
      t.diagnostic(result.summary);
      assert(result.health.level === 'ok');
      assert(result.candidates.pool > 0);
      assert(result.camera.gameTimeOffset !== null);
    }
    assert(Date.now() - started < 900000, 'real-demo validation exceeded 15 min');
  }
);
