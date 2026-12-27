const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const harness = require('../scripts/validate-local-corpus');
const RadarMaps = require('../src/lib/radarMaps');

const root = path.join(__dirname, '..');
const maps = JSON.parse(fs.readFileSync(path.join(root, 'src', 'renderer', 'radar', 'maps.json'), 'utf8'));

test('local corpus radar metadata resolution matches maps.json (exact, fallback, unknown)', () => {
  assert.deepEqual(harness.radarMetaFor('de_nuke', maps), {
    resolved: true,
    key: 'de_nuke',
    fallback: false,
    lowerBelow: -495,
    rooms: 0
  });
  assert.equal(harness.radarMetaFor('rush_001', maps).rooms, 20);
  const fallback = harness.radarMetaFor('de_ancient_night', maps);
  assert.equal(fallback.resolved, true);
  assert.equal(fallback.key, 'de_ancient_night');
  assert.equal(fallback.fallback, false);
  const baseFallbackMaps = { de_mirage: { x: -3230, y: 1713, scale: 5 } };
  assert.deepEqual(harness.radarMetaFor('de_mirage_night', baseFallbackMaps), {
    resolved: true,
    key: 'de_mirage',
    fallback: true,
    lowerBelow: null,
    rooms: 0
  });
  assert.equal(harness.radarMetaFor('de_unknown', maps).resolved, false);
});

test('local corpus position check counts overview bounds and lower-level samples', () => {
  const info = { x: -3453, y: 2887, scale: 7, lowerBelow: -495 };
  const core = {
    kills: [
      { attackerPos: [-3400, 2800, 0], victimPos: [4000, 2800, 0] }, // second X out of bounds
      { attackerPos: [0, -5000, -600], victimPos: null } // Y out of bounds, lower
    ]
  };
  const events = {
    damage: [{ attackerPos: [0, 0, 0], victimPos: [0, 0, -600] }],
    shots: [[0, 1, 'p', 0, 0, -600, 'ak47']],
    throws: [],
    grenades: [{ pos: [0, 0, 0] }],
    bomb: [{ pos: [0, 0, 0] }, { pos: null }]
  };
  const result = harness.positionCheck(core, events, info);
  assert.equal(result.samples, 8);
  assert.equal(result.outOfBoundsX, 1);
  assert.equal(result.outOfBoundsY, 1);
  assert.equal(result.lowerSamples, 3);
  assert.deepEqual(harness.positionCheck(core, events, null), { samples: 8, outOfBoundsX: 0, outOfBoundsY: 0, lowerSamples: 0 });
});

test('local corpus editor handoff check builds all four renderers from top candidates', () => {
  const core = {
    map: 'de_dust2',
    tickrate: 64,
    players: [{ steamid: '1', name: 'Player' }]
  };
  const candidate = {
    id: 'cand-1',
    summary: '2K',
    round: { num: 3, side: 'T' },
    player: { steamid: '1', name: 'Player' },
    score: 90,
    confidence: 'medium',
    primary: 'frag',
    actionWindow: { startTick: 1000, endTick: 1200, startSec: 15.625, endSec: 18.75 },
    clipLimits: { startTick: 800, endTick: 1400 },
    clipWindow: { startTick: 900, endTick: 1300, startSec: 14.0625, endSec: 20.3125 },
    members: [
      { tick: 1100, victimName: 'V1', victim: 'V1', weaponName: 'AK-47', weapon: 'ak47', headshot: true, attackerSteamid: '1', victimSteamid: '2' }
    ],
    tags: ['multikill'],
    scoreBreakdown: { total: 90, reasons: ['2K'] }
  };
  const result = harness.handoffCheck({ ranked: [candidate], core, label: 'demo-01' });
  assert.equal(result.valid, true);
  assert.equal(result.clips, 1);
  assert.equal(result.csvRows, 1);
  assert.ok(result.markdownBytes > 100 && result.htmlBytes > 100 && result.jsonBytes > 100);
  assert.equal(harness.handoffCheck({ ranked: [], core, label: 'demo-01' }).clips, 0);
});

test('local corpus cache paths are stable per file and sanitize demo paths in messages', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-corpus-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'secret-match-name.dem');
  fs.writeFileSync(file, 'x');
  const paths = harness.cachePaths(dir, file);
  assert.ok(paths.core.startsWith(path.join(dir, 'secret-match-name.dem.')));
  assert.ok(paths.rounds.endsWith('.rounds.json'));
  assert.ok(paths.track.endsWith('.track.bin'));
  assert.equal(harness.cachePaths(null, file), null);
  const message = harness.sanitizeMessage(`failed reading ${file} (${path.basename(file)})`, file);
  assert.equal(message.includes('secret-match-name'), false);
  assert.equal(message.includes('<demo>'), true);
});

test('local corpus CLI skips cleanly without demos and prints help', () => {
  const script = path.join(root, 'scripts', 'validate-local-corpus.js');
  const { spawnSync } = require('node:child_process');
  const help = spawnSync(process.execPath, [script, '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Usage:/);
  const skip = spawnSync(process.execPath, [script, '--json'], { encoding: 'utf8', env: { ...process.env, DEMOLAB_REAL_DEMO: '', DEMOLAB_REAL_DEMOS: '' } });
  assert.equal(skip.status, 0, skip.stderr);
  const parsed = JSON.parse(skip.stdout);
  assert.equal(parsed.skipped, true);
  assert.equal(parsed.ok, true);
  const bad = spawnSync(process.execPath, [script, '--nope'], { encoding: 'utf8' });
  assert.equal(bad.status, 2);
});

test('local corpus report format summary stays sanitized', () => {
  const summary = harness.formatSummary({
    totals: { demos: 1, failed: 0 },
    errors: [],
    warnings: [],
    elapsedMs: 12,
    demos: [
      {
        label: 'demo-01',
        map: 'de_dust2',
        health: { level: 'ok', issues: 0 },
        core: { rounds: 20, kills: 100 },
        candidates: { pool: 50 },
        stats: { players: 10 },
        rounds: { rounds: 20 },
        handoff: { clips: 3 },
        totalMs: 12
      }
    ]
  });
  assert.match(summary, /Local corpus validation: 1 demo/);
  assert.match(summary, /demo-01: de_dust2/);
  assert.equal(summary.includes('Player'), false);
});
