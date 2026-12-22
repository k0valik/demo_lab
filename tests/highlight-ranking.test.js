const test = require('node:test');
const assert = require('node:assert/strict');
const { scoreCandidate, rankCandidates, selectCandidates, overlapRatio } = require('../src/lib/highlightRanking');

function candidate(overrides = {}) {
  return {
    id: overrides.id || 'cand-1',
    primary: 'kill',
    demo: { id: overrides.demoId || 'demo-1' },
    round: { num: overrides.round || 1 },
    player: { steamid: overrides.steamid || 'p1', person: overrides.person || 'P1' },
    clipWindow: overrides.clipWindow || { startTick: 100, endTick: 300 },
    facets: overrides.facets || {},
    members: overrides.members || [],
    ...overrides
  };
}

test('scoring uses the strongest lane plus capped independent bonuses with a breakdown', () => {
  const clutch = candidate({
    id: 'clutch',
    primary: 'clutch',
    facets: {
      clutch: {
        initialEnemies: 3,
        killsDuring: 3,
        won: true,
        lostWithKills: false,
        minHp: 6,
        hasDefuser: false,
        retake: false,
        postPlant: false,
        minBombRemainingSec: null,
        bombRemainingSec: null,
        enemiesAtStart: [],
        initialEquipment: null
      },
      sequence: { killCount: 3, durationMs: 4300, fastestGapMs: 1234 },
      impact: { opening: false, closing: true, roundWinningKill: true, roundWon: true, trade: null },
      spectacle: { flags: { headshots: 2 } },
      execution: { provenance: null }
    }
  });
  const scored = scoreCandidate(clutch);
  assert.equal(scored.scoreBreakdown.primaryLane, 'pressure');
  assert.equal(scored.scoreBreakdown.lanes.pressure.score, 78);
  assert.equal(scored.scoreBreakdown.lanes.sequence.score, 48);
  assert.equal(scored.scoreBreakdown.lanes.impact.score, 26);
  assert.equal(scored.scoreBreakdown.lanes.execution.score, 8);
  assert.equal(scored.scoreBreakdown.rawScore, 99.1);
  assert.equal(scored.score, 99);
  assert.equal(scored.scoreBreakdown.contributions[0].lane, 'pressure');
  assert(scored.scoreBreakdown.reasons.some(r => r.startsWith('pressure:')));
});

test('a single-lane candidate keeps its lane score with no hidden baseline', () => {
  const single = candidate({
    facets: {
      spectacle: { flags: { wallbang: true, headshots: 1 } }
    }
  });
  const scored = scoreCandidate(single);
  assert.equal(scored.scoreBreakdown.lanes.execution.score, 34);
  assert.equal(scored.scoreBreakdown.lanes.pressure.score, 0);
  assert.equal(scored.score, 34);
});

test('thresholds are read-time: changing config changes labels and score without mutating the candidate', () => {
  const raw = candidate({
    facets: {
      sequence: { killCount: 2, durationMs: 1200, gapsMs: [1200], fastestGapMs: 1200 },
      pressure: {
        minHp: 30,
        outnumbered: false,
        lastAlive: false,
        minBombRemainingSec: null
      },
      impact: { opening: false, closing: false, roundWinningKill: false, roundWon: true, trade: null },
      spectacle: { flags: { headshots: 0 } },
      execution: { provenance: null }
    }
  });
  const defaults = scoreCandidate(raw);
  assert(defaults.tags.includes('low_hp'));
  assert(!defaults.tags.includes('critical_hp'));
  assert(!defaults.tags.includes('fast_2k'));
  assert.equal(defaults.scoreBreakdown.lanes.impact.score, 0);
  assert.equal(defaults.scoreBreakdown.lanes.pressure.score, 12);
  assert.equal(defaults.score, 32);
  assert.equal(raw.score, undefined);

  const tuned = scoreCandidate(raw, { lowHp: 20, criticalHp: 10, fastSequenceMs: { 2: 1500 } });
  assert(!tuned.tags.includes('low_hp'));
  assert(!tuned.tags.includes('critical_hp'));
  assert(tuned.tags.includes('fast_2k'));
  assert(tuned.scoreBreakdown.lanes.sequence.score > defaults.scoreBreakdown.lanes.sequence.score);
  assert.equal(raw.score, undefined);
});

test('execution lane uses flick, reaction, first-bullet, penetration and relative range facts', () => {
  const single = candidate({
    facets: {
      pressure: { minHp: 100, outnumbered: false, lastAlive: false, minBombRemainingSec: null },
      impact: { opening: false, closing: false, roundWinningKill: false, roundWon: false, trade: null },
      spectacle: { flags: { headshots: 1 } },
      execution: {
        maxSweepDeg: 42,
        minReactionMs: 170,
        firstBulletKills: 1,
        firstBulletHeadshots: 1,
        maxPenetrations: 2,
        maxInaccuracy: 0.1,
        provenance: 'estimated'
      }
    },
    members: [
      {
        weapon: 'ak47',
        weaponName: 'AK-47',
        distance: 30,
        execution: {
          crosshair: { miss: 0, above: 0, side: 0, turn: 0.5 },
          bulletIndex: 0
        }
      }
    ]
  });
  const scored = scoreCandidate(single);
  assert(scored.tags.includes('flick'));
  assert(scored.tags.includes('fast_reaction'));
  assert(scored.tags.includes('first_bullet_kill'));
  assert(scored.tags.includes('first_bullet_headshot'));
  assert(scored.tags.includes('long_range'));
  assert.equal(scored.scoreBreakdown.lanes.execution.score, 59);
});

test('lost clutches score lower than won clutches with the same raw facts', () => {
  const base = {
    initialEnemies: 3,
    killsDuring: 2,
    lostWithKills: true,
    minHp: 20,
    hasDefuser: false,
    retake: false,
    postPlant: false,
    minBombRemainingSec: null,
    bombRemainingSec: null,
    enemiesAtStart: [],
    initialEquipment: null
  };
  const lost = candidate({
    facets: {
      clutch: { ...base, won: false },
      pressure: {},
      impact: {},
      spectacle: { flags: { headshots: 1 } },
      execution: { provenance: null }
    }
  });
  const won = candidate({
    facets: {
      clutch: { ...base, won: true, lostWithKills: false },
      pressure: {},
      impact: {},
      spectacle: { flags: { headshots: 1 } },
      execution: { provenance: null }
    }
  });
  const lostScore = scoreCandidate(lost);
  const wonScore = scoreCandidate(won);
  assert(wonScore.score > lostScore.score);
  assert(lostScore.score > 0);
});

test('rankCandidates orders by raw score and keeps ties deterministic', () => {
  const a = candidate({
    id: 'a',
    facets: { sequence: { killCount: 2, durationMs: 300, gapsMs: [300], fastestGapMs: 300 } }
  });
  const b = candidate({ id: 'b', facets: { spectacle: { flags: { knife: true } } } });
  const ranked = rankCandidates([a, b]);
  assert.deepEqual(
    ranked.map(c => c.id),
    ['b', 'a']
  );
  assert(ranked[0].score > ranked[1].score);
});

test('selectCandidates deduplicates overlapping clips and spreads picks', () => {
  const candidates = [
    candidate({ id: 'a1', score: 90, scoreBreakdown: { rawScore: 90 }, clipWindow: { startTick: 100, endTick: 300 } }),
    candidate({ id: 'a2', score: 89, scoreBreakdown: { rawScore: 89 }, clipWindow: { startTick: 110, endTick: 310 } }),
    candidate({
      id: 'b1',
      score: 80,
      scoreBreakdown: { rawScore: 80 },
      demoId: 'demo-2',
      steamid: 'p2',
      person: 'P2',
      clipWindow: { startTick: 100, endTick: 300 }
    }),
    candidate({
      id: 'b2',
      score: 70,
      scoreBreakdown: { rawScore: 70 },
      demoId: 'demo-2',
      steamid: 'p2',
      person: 'P2',
      clipWindow: { startTick: 500, endTick: 700 }
    })
  ];
  const selected = selectCandidates(candidates, { limit: 2 });
  assert.deepEqual(
    selected.map(c => c.id),
    ['a1', 'b1']
  );
  assert.equal(overlapRatio(candidates[0], candidates[1]), 0.95);
});
