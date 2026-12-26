const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { toHighlightView, buildDemoCandidatePool } = require('../src/lib/highlightAnalysis');
const { buildRecordingMetadata } = require('../src/lib/recordingMetadata');
const { buildRecordingJob } = require('../src/lib/recordingJob');
const { buildRecordingRequest } = require('../src/lib/recordingEngine');
const { accountIdNumber } = require('../src/lib/playerIdentity');

const P1 = '76561197991925227'; // accountId 31659499
const V1 = '76561198000000000'; // accountId 39734272
const V2 = '76561198000000001'; // accountId 39734273

function settings() {
  return {
    hlae: { width: 1920, height: 1080, fps: 60 },
    keepRaw: false,
    commands: { setup: '' }
  };
}

function ctx(overrides = {}) {
  return {
    runId: 'run-meta',
    workDir: '/tmp/demolab-meta-run',
    hlaeDir: '/hlae',
    cs2Dir: '/CS2',
    csgoDir: '/CS2/game/csgo',
    ffmpegPath: '/ffmpeg',
    ...overrides
  };
}

function fixture() {
  const roster1 = {
    [P1]: { team: 'T', alive: true, name: 'Player One', userId: 0 }, // slot 1
    [V1]: { team: 'CT', alive: true, name: 'Victim One', userId: 6 }, // slot 7
    [V2]: { team: 'CT', alive: true, name: 'Victim Two', userId: 8 } // slot 9
  };
  const core = {
    version: 4,
    tickrate: 64,
    map: 'de_mirage',
    players: [
      { steamid: P1, name: 'Player One' },
      { steamid: V1, name: 'Victim One' },
      { steamid: V2, name: 'Victim Two' }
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
        roster: roster1
      },
      {
        num: 2,
        startTick: 3000,
        freezeEndTick: 3664,
        endTick: 5000,
        nextStartTick: null,
        winner: 'CT',
        reason: 'ct_win',
        roster: {
          [P1]: { team: 'CT', alive: true, name: 'Player One', userId: 1 },
          [V1]: { team: 'T', alive: true, name: 'Victim One', userId: 10 }
        }
      }
    ],
    kills: []
  };
  const events = {
    damage: [
      { tick: 1205, round: 1, attacker: P1, victim: V1, dmg: 40, hitgroup: 'head' },
      { tick: 1205, round: 1, attacker: P1, victim: V1, dmg: 15, hitgroup: 'chest' },
      { tick: 1300, round: 1, attacker: P1, victim: V2, dmg: 150, hitgroup: 'chest' },
      { tick: 1301, round: 1, attacker: P1, victim: P1, dmg: 10, hitgroup: 'chest' },
      { tick: 1400, round: 1, attacker: V1, victim: V2, dmg: 30, hitgroup: 'head' },
      { tick: 500, round: 1, attacker: P1, victim: V1, dmg: 20, hitgroup: 'chest' },
      { tick: 1450, round: 1, attacker: P1, victim: V1, dmg: 0, hitgroup: 'chest' },
      { tick: 1700, round: 1, attacker: P1, victim: V2, dmg: 25, hitgroup: 'chest' }
    ],
    shots: [
      [1100, 1, P1, 0, 0, 0, 'ak47'],
      [1100, 1, P1, 0, 0, 0, 'ak47'],
      [1220, 1, P1, 0, 0, 0, 'ak47'],
      [1250, 1, V2, 0, 0, 0, 'm4a1'],
      [900, 1, P1, 0, 0, 0, 'ak47'],
      [1500, 1, P1, 0, 0, 0, 'ak47'],
      [2000, 2, P1, 0, 0, 0, 'ak47']
    ]
  };
  const highlight = {
    round: 1,
    segments: [
      { start: 1000, end: 1400 },
      { start: 1400, end: 2600 }
    ],
    kills: [
      { tick: 1200, victim: 'Victim One', victimSteamid: V1, weapon: 'AK-47', headshot: true },
      { tick: 1800, victim: 'Victim Two', victimSteamid: V2, weapon: 'M4A4', headshot: false },
      { tick: 1900, victim: 'Ghost', victimSteamid: '76561198000000099', weapon: 'AWP', headshot: false }
    ]
  };
  const player = { steamid: P1, name: 'Player One', slot: 1, accountId: '31659499' };
  return { core, events, highlight, player };
}

test('toHighlightView keeps raw victim/attacker steamids alongside display names', () => {
  const view = toHighlightView({
    id: 'cand-id',
    summary: 'kill',
    round: { num: 1, side: 'T' },
    score: 50,
    actionWindow: { startTick: 1000, endTick: 1100, startSec: 10, endSec: 11 },
    clipWindow: { startTick: 900, endTick: 1200, startSec: 9, endSec: 12 },
    members: [
      {
        tick: 1000,
        attacker: P1,
        attackerName: 'Player One',
        victim: V1,
        victimName: 'Victim One',
        weapon: 'ak47',
        weaponName: 'AK-47',
        headshot: true,
        wallbang: true,
        execution: {}
      },
      {
        tick: 1050,
        attacker: 'not-a-steamid',
        victimName: 'No Steamid',
        weapon: 'm4a1',
        weaponName: 'M4A4',
        execution: {}
      }
    ]
  });
  assert.equal(view.kills.length, 2);
  assert.equal(view.kills[0].victim, 'Victim One');
  assert.equal(view.kills[0].victimSteamid, V1);
  assert.equal(view.kills[0].attackerSteamid, P1);
  assert.equal(view.kills[0].weapon, 'AK-47');
  assert.equal(view.kills[0].headshot, true);
  assert(view.kills[0].flags.includes('Wallbang'));
  assert.equal('victimSteamid' in view.kills[1], false);
  assert.equal('attackerSteamid' in view.kills[1], false);
  assert.equal(view.kills[1].victim, 'No Steamid');
});

test('buildRecordingMetadata derives roster, kill slots, hits, shot ticks and round tail metadata', () => {
  const { core, events, highlight, player } = fixture();
  const meta = buildRecordingMetadata({ core, events, highlight, player });

  assert.deepEqual(meta.roster, [
    { steamid: P1, slot: 1, team: 2, accountId: 31659499 },
    { steamid: V1, slot: 7, team: 3, accountId: 39734272 },
    { steamid: V2, slot: 9, team: 3, accountId: 39734273 }
  ]);
  assert.deepEqual(meta.kills, [
    { tick: 1200, victimSteamid: V1, victim: 'Victim One', victimSlot: 7 },
    { tick: 1800, victimSteamid: V2, victim: 'Victim Two', victimSlot: 9 },
    { tick: 1900, victimSteamid: '76561198000000099', victim: 'Ghost' }
  ]);
  assert.equal(meta.clips.length, 2);
  assert.deepEqual(meta.clips[0].hits, [
    { tick: 1205, dmg: 55, head: true },
    { tick: 1300, dmg: 100, head: false }
  ]);
  assert.deepEqual(meta.clips[0].shotTicks, [1100, 1220]);
  assert.equal(meta.clips[0].endsRound, false);
  assert.equal('respawn' in meta.clips[0], false);
  assert.equal('nextStart' in meta.clips[0], false);

  assert.deepEqual(meta.clips[1].hits, [{ tick: 1700, dmg: 25, head: false }]);
  assert.deepEqual(meta.clips[1].shotTicks, [1500, 2000]);
  assert.equal(meta.clips[1].endsRound, true);
  assert.equal(meta.clips[1].respawn, 3000);
  assert.equal(meta.clips[1].nextStart, 3664);
});

test('buildRecordingMetadata resolves per-round slots and omits unavailable facts', () => {
  const { core, events, player } = fixture();
  // Round 2 has a different userId for V1 (reconnect), and V2 is no longer in its roster.
  const meta = buildRecordingMetadata({
    core,
    events,
    highlight: {
      round: 2,
      segments: [{ start: 3000, end: 5000 }],
      kills: [
        { tick: 3200, victim: 'Victim One', victimSteamid: V1, weapon: 'AK-47', headshot: false },
        { tick: 3300, victim: 'Ghost', victimSteamid: '76561198000000099', weapon: 'M4A4', headshot: false }
      ]
    },
    player
  });
  assert.deepEqual(meta.roster, [
    { steamid: P1, slot: 2, team: 3, accountId: 31659499 },
    { steamid: V1, slot: 11, team: 2, accountId: 39734272 }
  ]);
  assert.equal(meta.kills[0].victimSlot, 11);
  assert.equal('victimSlot' in meta.kills[1], false);
  // Last round: clip reaches round end, but there is no next-round respawn/live tick.
  assert.equal(meta.clips[0].endsRound, true);
  assert.equal('respawn' in meta.clips[0], false);
  assert.equal('nextStart' in meta.clips[0], false);

  const noEvents = buildRecordingMetadata({
    core,
    events: null,
    highlight: { round: 1, segments: [{ start: 1000, end: 1200 }], kills: [] },
    player
  });
  assert.equal('hits' in noEvents.clips[0], false);
  assert.equal('shotTicks' in noEvents.clips[0], false);
  assert.equal(noEvents.clips[0].endsRound, false);

  const noRounds = buildRecordingMetadata({
    core: { players: [player], rounds: [] },
    events,
    highlight: { round: 1, segments: [{ start: 1000, end: 1400 }], kills: [] },
    player
  });
  assert.equal(noRounds.roster, undefined);
  assert.equal('endsRound' in noRounds.clips[0], false);
  assert.equal('respawn' in noRounds.clips[0], false);
  // Damage/shots still map without round facts.
  assert.deepEqual(noRounds.clips[0].hits, [
    { tick: 1205, dmg: 55, head: true },
    { tick: 1300, dmg: 100, head: false }
  ]);
  assert.deepEqual(noRounds.clips[0].shotTicks, [1100, 1220]);
  assert.equal(accountIdNumber('31659499'), 31659499);
  assert.equal(accountIdNumber('x'), null);
});

function requestFor(job) {
  return buildRecordingRequest({
    jobs: [job],
    settings: settings(),
    ctx: ctx()
  });
}

test('buildRecordingRequest maps enriched metadata and preserves per-clip presets', () => {
  const { core, events, highlight, player } = fixture();
  const metadata = buildRecordingMetadata({ core, events, highlight, player });
  const job = {
    demoPath: '/demos/match.dem',
    demoId: 'demo-1',
    demoDate: Date.UTC(2026, 0, 2),
    map: 'de_mirage',
    player,
    highlight: {
      id: 'cand-1',
      candidateId: 'cand-1',
      round: highlight.round,
      segments: highlight.segments,
      kills: highlight.kills
    },
    preset: 'victim-pov',
    recordingMetadata: metadata
  };
  const request = requestFor(job);
  const reqJob = request.jobs[0];
  assert.deepEqual(reqJob.player, {
    steamid: P1,
    name: 'Player One',
    slot: 1,
    accountId: 31659499
  });
  assert.deepEqual(reqJob.roster, metadata.roster);
  assert.equal(reqJob.clips.length, 2);

  const [clip0, clip1] = reqJob.clips;
  assert.deepEqual(clip0.kills, [
    {
      tick: 1200,
      victim: 'Victim One',
      weapon: 'AK-47',
      headshot: true,
      victimSteamid: V1,
      victimSlot: 7
    }
  ]);
  assert.deepEqual(clip0.killTicks, [1200]);
  assert.deepEqual(clip0.hits, [
    { tick: 1205, dmg: 55, head: true },
    { tick: 1300, dmg: 100, head: false }
  ]);
  assert.deepEqual(clip0.shotTicks, [1100, 1220]);
  assert.equal(clip0.endsRound, false);
  assert.equal('respawn' in clip0, false);
  assert.equal('nextStart' in clip0, false);
  assert.deepEqual(clip0.preset, { id: 'victim-pov', effects: { camVictim: true, replayMark: true } });

  assert.deepEqual(clip1.kills, [
    {
      tick: 1800,
      victim: 'Victim Two',
      weapon: 'M4A4',
      headshot: false,
      victimSteamid: V2,
      victimSlot: 9
    },
    {
      tick: 1900,
      victim: 'Ghost',
      weapon: 'AWP',
      headshot: false,
      victimSteamid: '76561198000000099'
    }
  ]);
  assert.deepEqual(clip1.hits, [{ tick: 1700, dmg: 25, head: false }]);
  assert.deepEqual(clip1.shotTicks, [1500, 2000]);
  assert.equal(clip1.endsRound, true);
  assert.equal(clip1.respawn, 3000);
  assert.equal(clip1.nextStart, 3664);
  assert.equal('tailSecs' in clip1, false, 'sidecar default tail length is used unless metadata supplies one');
});

test('buildRecordingRequest keeps default pov-only request shape when metadata is absent', () => {
  const request = requestFor({
    demoPath: '/demos/plain.dem',
    demoId: 'demo-2',
    map: 'de_inferno',
    player: { steamid: P1, name: 'P1', slot: 2, accountId: '31659499' },
    highlight: {
      id: 'cand-2',
      round: 1,
      segments: [{ start: 1000, end: 1300 }],
      kills: [{ tick: 1100, victim: 'Victim', victimSteamid: V1, weapon: 'AK-47', headshot: true }]
    }
  });
  const reqJob = request.jobs[0];
  assert.equal(reqJob.player.accountId, 31659499);
  assert.equal('roster' in reqJob, false);
  const clip = reqJob.clips[0];
  assert.deepEqual(clip.preset, { id: 'pov-only', effects: {} });
  assert.deepEqual(clip.kills, [
    { tick: 1100, victim: 'Victim', weapon: 'AK-47', headshot: true, victimSteamid: V1 }
  ]);
  for (const key of ['hits', 'shotTicks', 'endsRound', 'respawn', 'nextStart', 'tailSecs']) {
    assert.equal(key in clip, false, `${key} omitted without metadata`);
  }
  assert.equal('victimSlot' in clip.kills[0], false);
});

test('buildRecordingRequest sanitizes metadata, filters clip windows and tolerates invalid data', () => {
  const request = requestFor({
    demoPath: '/demos/odd.dem',
    demoId: 'demo-3',
    map: 'de_ancient',
    player: { steamid: P1, name: 'P1', slot: 1, accountId: null },
    highlight: {
      id: 'cand-3',
      round: 1,
      segments: [{ start: 1000, end: 1200 }],
      kills: [
        { tick: 1100, victim: 'Victim', victimSteamid: V1, weapon: 'AK-47', headshot: true, victimSlot: 0 },
        { tick: 1150, victim: 'Other', victimSteamid: V2, weapon: 'AWP', headshot: false }
      ]
    },
    recordingMetadata: {
      roster: [
        { steamid: V1, slot: 65, team: 2 },
        { steamid: 'bad', slot: 2, team: 2 },
        { steamid: V2, slot: 4, team: 'nope' },
        { steamid: V1, slot: 7, team: 3, accountId: '39734272' }
      ],
      kills: [
        { tick: 1100, victimSteamid: V1, victimSlot: 65 },
        { tick: 1150, victimSteamid: V2, victimSlot: 12 }
      ],
      clips: [
        {
          hits: [
            { tick: 1100, dmg: 0, head: false },
            { tick: 1100, dmg: 999, head: true },
            { tick: 1201, dmg: 20, head: false },
            { tick: 1150, dmg: '40', head: false },
            { tick: 'bad', dmg: 10, head: false }
          ],
          shotTicks: [1150, 1100, 1100, 500, 1300, 'x'],
          endsRound: 'yes',
          respawn: -5,
          nextStart: 999999999999,
          tailSecs: 20
        }
      ]
    }
  });
  const reqJob = request.jobs[0];
  assert.deepEqual(reqJob.roster, [{ steamid: V1, slot: 7, team: 3, accountId: 39734272 }]);
  assert.equal(reqJob.clips[0].kills[0].victimSlot, undefined, 'out-of-range metadata slot is ignored');
  assert.equal(reqJob.clips[0].kills[1].victimSlot, 12);
  assert.deepEqual(reqJob.clips[0].hits, [
    { tick: 1100, dmg: 100, head: true },
    { tick: 1150, dmg: 40, head: false }
  ]);
  assert.deepEqual(reqJob.clips[0].shotTicks, [1100, 1150]);
  assert.equal('endsRound' in reqJob.clips[0], false);
  assert.equal('respawn' in reqJob.clips[0], false);
  assert.equal('nextStart' in reqJob.clips[0], false);
  assert.equal(reqJob.clips[0].tailSecs, 12);

  // Completely malformed metadata is ignored rather than throwing.
  const tolerant = requestFor({
    demoPath: '/demos/tolerant.dem',
    demoId: 'demo-4',
    map: 'de_nuke',
    player: { steamid: P1, name: 'P1', slot: 1 },
    highlight: { id: 'cand-4', round: 1, segments: [{ start: 1, end: 2 }], kills: [] },
    recordingMetadata: 'broken'
  });
  assert.equal('roster' in tolerant.jobs[0], false);
  assert.deepEqual(tolerant.jobs[0].clips[0].preset, { id: 'pov-only', effects: {} });
  assert.equal(requestFor({ demoPath: '/demos/x.dem', demoId: 'd', map: 'm', player: { steamid: P1, name: 'P1', slot: 1 }, highlight: { id: 'c', round: 1, segments: [{ start: 1, end: 2 }], kills: [] }, recordingMetadata: { clips: null } }).jobs[0].clips[0].hits, undefined);
});

test('buildRecordingJob attaches sidecar metadata and preserves preset/video from the queue item', () => {
  const { core, events } = fixture();
  const snapshots = [
    { tick: 1199, steamid: P1, health: 100, is_alive: true, active_weapon_name: 'AK-47', inventory: ['AK-47'], has_defuser: false, has_helmet: true, armor_value: 100, balance: 500, current_equip_value: 2700, team_num: 2, last_place_name: 'Test' },
    { tick: 1199, steamid: V1, health: 100, is_alive: true, active_weapon_name: 'AK-47', inventory: ['AK-47'], has_defuser: false, has_helmet: true, armor_value: 100, balance: 500, current_equip_value: 2700, team_num: 3, last_place_name: 'Test' }
  ];
  const liveCore = {
    ...core,
    kills: [
      {
        tick: 1200,
        round: 1,
        attacker: P1,
        attackerName: 'Player One',
        attackerTeam: 'T',
        victim: V1,
        victimName: 'Victim One',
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
  // The candidate pool derives its own kills/events; give it the minimal consistent facts it needs.
  const pool = buildDemoCandidatePool({ demoId: 'demo-job', core: liveCore, events, snapshots });
  assert.equal(pool.length, 1);
  const raw = pool[0];
  const item = {
    demoPath: '/demos/match.dem',
    candidateId: raw.id,
    presetId: 'frag-pop',
    video: { height: 720 }
  };
  const built = buildRecordingJob({
    item,
    data: liveCore,
    events,
    raw,
    preset: item.presetId,
    demoId: 'demo-job',
    demoDate: 1767225600000
  });
  assert.equal(built.player.slot, 1);
  assert.equal(built.player.accountId, '31659499');
  assert.equal(built.highlight.kills[0].victimSteamid, V1);
  assert.equal(built.highlight.kills[0].attackerSteamid, P1);
  assert.deepEqual(built.job.video, { height: 720 });
  assert.equal(built.job.preset, 'frag-pop');
  assert(built.job.recordingMetadata);
  const request = requestFor(built.job);
  const reqJob = request.jobs[0];
  assert.equal(reqJob.player.accountId, 31659499);
  assert.deepEqual(
    reqJob.clips[0].preset,
    { id: 'frag-pop', effects: { slowmo: true, killFlash: true, flashColor: 'pink', hsZoom: true } }
  );
  assert.equal(reqJob.clips[0].kills[0].victimSlot, 7);
  assert(reqJob.clips[0].kills[0].victimSteamid, V1);
  assert(reqJob.clips[0].kills[0].victim, 'Victim One');
  assert(Array.isArray(reqJob.clips[0].hits) && reqJob.clips[0].hits.length > 0);
  assert(Array.isArray(reqJob.clips[0].shotTicks) && reqJob.clips[0].shotTicks.length > 0);
  assert.equal(reqJob.clips[0].endsRound, false);
  assert(reqJob.roster.some(member => member.steamid === V1 && member.slot === 7 && member.team === 3));
});

test('main record:start uses the metadata-enriched recording job path and preset directory', () => {
  const main = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');
  const recIpc = fs.readFileSync(path.join(__dirname, '../src/lib/recordingIpc.js'), 'utf8');
  assert.match(main, /require\('\.\/lib\/recordingJob'\)/);
  const start = recIpc.slice(recIpc.indexOf("handle('record:start'"), recIpc.indexOf("handle('record:cancel'"));
  assert.match(start, /buildRecordingJob\(/);
  assert.match(start, /store\.readEvents\(/);
  assert.match(start, /buildRecordingJob|recordingMetadata/);
  assert.match(start, /presetDir: app\.getPath\('userData'\)/);
  assert.doesNotMatch(start, /new Recorder/);
});
