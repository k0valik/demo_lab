// Target/player mapping at the RecordingRequest contract boundary: DemoLab passes the resolved
// numeric slot and sanitized name fallback to the sidecar; HLAE spec ordering/lock lives in the
// FragLight fork sidecar tests.
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildRecordingRequest } = require('../src/lib/recordingEngine');

const SPECIAL_NAME = 'KÁZSÉ♿♿';
const STEAMID = '76561197991925227';

function requestFor(player, slot = null, extra = {}) {
  return buildRecordingRequest({
    jobs: [
      {
        demoPath: '/demos/match.dem',
        demoId: 'demo-1',
        demoDate: Date.UTC(2026, 0, 1),
        map: 'de_mirage',
        player: { steamid: STEAMID, accountId: 31659499, ...player, ...(slot === null ? {} : { slot }) },
        highlight: {
          id: 'cand-1',
          round: 7,
          title: '3K',
          segments: [{ start: 1000, end: 1200 }],
          kills: [{ tick: 1100, victim: 'Victim', weapon: 'ak47', headshot: true }]
        },
        ...extra
      }
    ],
    settings: {
      hlae: { width: 1920, height: 1080, fps: 60 },
      commands: { setup: 'cl_drawhud 1' }
    },
    ctx: {
      runId: 'run-1',
      workDir: '/tmp/work',
      hlaeDir: '/hlae',
      cs2Dir: '/CS2',
      csgoDir: '/CS2/game/csgo',
      ffmpegPath: '/ffmpeg/ffmpeg'
    }
  });
}

test('recording targets the numeric player slot instead of the display name', () => {
  const request = requestFor({ name: SPECIAL_NAME, slot: 3 });
  const player = request.jobs[0].player;
  assert.equal(player.slot, 3);
  assert.equal(typeof player.slot, 'number');
  assert.equal(player.steamid, STEAMID);
  assert.equal(player.accountId, 31659499);
  assert.equal(player.name, SPECIAL_NAME, 'the sidecar receives the sanitized fallback name, never console command text');
  assert.deepEqual(request.jobs[0].clips[0].preset, { id: 'pov-only', effects: {} });
});

test('recording presets pass through the request without altering targeting', () => {
  const request = requestFor({ name: SPECIAL_NAME, slot: 3 }, null, { preset: 'victim-pov' });
  assert.deepEqual(request.jobs[0].player, {
    steamid: STEAMID,
    name: SPECIAL_NAME,
    slot: 3,
    accountId: 31659499
  });
  assert.deepEqual(request.jobs[0].clips[0].preset, {
    id: 'victim-pov',
    effects: { camVictim: true, replayMark: true }
  });
});

test('slot may arrive as a numeric string and is validated to 1..64', () => {
  assert.equal(requestFor({ name: SPECIAL_NAME, slot: '3' }).jobs[0].player.slot, 3);
  assert.equal(requestFor({ name: SPECIAL_NAME, slot: 0 }).jobs[0].player.slot, 0);
  assert.equal(requestFor({ name: SPECIAL_NAME, slot: 65 }).jobs[0].player.slot, 0);
  assert.equal(requestFor({ name: SPECIAL_NAME, slot: null }).jobs[0].player.slot, 0);
});

test('name fallback sanitizes console-breaking characters and keeps Unicode', () => {
  const request = requestFor({ name: '  KÁZSÉ"; quit\r\n♿  ', slot: null });
  const player = request.jobs[0].player;
  assert.equal(player.slot, 0);
  assert.equal(player.name, 'KÁZSÉ quit ♿');
  assert.equal(player.name.includes('"'), false);
  assert.equal(/[;\r\n]/.test(player.name), false);
});

test('a target without a slot or usable name is rejected', () => {
  assert.throws(() => requestFor({ name: '"";', slot: null }), /no recording slot/);
  assert.throws(() => requestFor({ name: '', slot: 0 }), /no recording slot/);
});
