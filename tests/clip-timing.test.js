const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ClipTiming = require('../src/lib/clipTiming');
const { Settings } = require('../src/lib/settings');
const { toHighlightView } = require('../src/lib/highlightAnalysis');

const view = (id, tick, demoId = 'demo-1') =>
  toHighlightView(
    {
      id,
      summary: 'kill',
      round: { num: 1, side: 'T' },
      score: 50,
      demo: { id: demoId },
      actionWindow: { startTick: tick, endTick: tick, startSec: tick / 64, endSec: tick / 64 },
      clipWindow: { startTick: tick - 128, endTick: tick + 128, startSec: (tick - 128) / 64, endSec: (tick + 128) / 64 },
      clipLimits: { startTick: 0, endTick: 100000 },
      members: [{ tick, victimName: 'Victim', weapon: 'ak47', weaponName: 'AK-47' }]
    },
    { tickrate: 64 }
  );

test('clip timing clamps before/after independently to 1.5–5 seconds', () => {
  assert.equal(ClipTiming.MIN_SEC, 1.5);
  assert.equal(ClipTiming.MAX_SEC, 5);
  assert.equal(ClipTiming.DEFAULT_SEC, 2);
  assert.equal(ClipTiming.clampSec(1.5), 1.5);
  assert.equal(ClipTiming.clampSec(5), 5);
  assert.equal(ClipTiming.clampSec(0), 1.5);
  assert.equal(ClipTiming.clampSec(9), 5);
  assert.equal(ClipTiming.clampSec(3.55), 3.6);
  assert.equal(ClipTiming.clampSec('', 2.5), 2.5);
  assert.equal(ClipTiming.clampSec('nope', 3), 3);
  assert.deepEqual(ClipTiming.normalize(undefined), { beforeSec: 2, afterSec: 2 });
  assert.deepEqual(ClipTiming.normalize({ beforeSec: 0, afterSec: 9 }), { beforeSec: 1.5, afterSec: 5 });
});

test('clip timing recomputes candidate segments from the action window and round limits', () => {
  const candidate = {
    id: 'cand-1',
    summary: 'kill',
    round: { num: 1, side: 'T' },
    demo: { id: 'demo-1' },
    actionWindow: { startTick: 1000, endTick: 1200, startSec: 15.625, endSec: 18.75 },
    clipWindow: { startTick: 872, endTick: 1328, startSec: 13.625, endSec: 20.75 },
    clipLimits: { startTick: 900, endTick: 1800 },
    members: [{ tick: 1000, victimName: 'Victim', weapon: 'ak47', weaponName: 'AK-47' }]
  };
  const defaultView = toHighlightView(candidate, { tickrate: 64 });
  assert.deepEqual(defaultView.segments, [{ start: 872, end: 1328 }]);
  const timed = toHighlightView(candidate, { tickrate: 64, clipTiming: { beforeSec: 1.5, afterSec: 5 } });
  assert.deepEqual(timed.segments, [{ start: 904, end: 1520 }]);
  assert.equal(timed.duration, (1520 - 904) / 64);
  assert.deepEqual(timed.clipLimits, { startTick: 900, endTick: 1800 });

  const clamped = toHighlightView(
    { ...candidate, actionWindow: { startTick: 100, endTick: 200 }, clipLimits: { startTick: 90, endTick: 210 } },
    { tickrate: 64, clipTiming: { beforeSec: 5, afterSec: 5 } }
  );
  assert.deepEqual(clamped.segments, [{ start: 90, end: 210 }]);
});

test('recording risks flag same-demo clips that would require a backward seek', () => {
  const first = view('first', 1000, 'same-demo');
  const second = view('second', 1500, 'same-demo');
  assert.equal(ClipTiming.recordingRisks([first, second], { beforeSec: 2, afterSec: 2 }).length, 0);
  const risks = ClipTiming.recordingRisks([first, second], { beforeSec: 5, afterSec: 5 });
  assert.equal(risks.length, 1);
  assert.equal(risks[0].overlap, true);
  assert.equal(risks[0].current.id, 'second');
  assert.equal(ClipTiming.recordingRisks([first, { ...second, demoId: 'other' }], { beforeSec: 5, afterSec: 5 }).length, 0);
  const gapRisk = ClipTiming.recordingRisks([view('a', 1000, 'same'), view('b', 2200, 'same')], { beforeSec: 2, afterSec: 2 });
  assert.equal(gapRisk.length, 0);
  const closeGap = ClipTiming.recordingRisks([view('a', 1000, 'same'), view('b', 1500, 'same')], { beforeSec: 5, afterSec: 5 });
  assert.equal(closeGap.length, 1);
  assert.equal(closeGap[0].overlap, true);
});

test('saved settings inherit the default clip timing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-clip-timing-'));
  try {
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ montage: { fade: 0.5 } }));
    assert.deepEqual(new Settings(dir).get().clipTiming, { beforeSec: 2, afterSec: 2 });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
