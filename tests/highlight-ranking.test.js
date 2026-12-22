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
        bombPressure: false,
        retake: false,
        postPlant: false
      },
      sequence: { killCount: 3, durationMs: 4300, fast: false, fastestGapMs: 1234 },
      impact: { opening: false, closing: true, roundWinningKill: true, roundWon: true, trade: null },
      spectacle: { flags: { headshots: 2 } }
    }
  });
  const scored = scoreCandidate(clutch);
  assert.equal(scored.scoreBreakdown.primaryLane, 'pressure');
  assert.equal(scored.scoreBreakdown.lanes.pressure.score, 88);
  assert.equal(scored.scoreBreakdown.lanes.sequence.score, 48);
  assert.equal(scored.scoreBreakdown.lanes.impact.score, 30);
  assert.equal(scored.scoreBreakdown.lanes.execution.score, 10);
  assert.equal(scored.scoreBreakdown.rawScore, 109.8);
  assert.equal(scored.score, 100);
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
  assert.equal(scored.scoreBreakdown.lanes.execution.score, 35);
  assert.equal(scored.scoreBreakdown.lanes.pressure.score, 0);
  assert.equal(scored.score, 35);
});

test('rankCandidates orders by raw score and keeps ties deterministic', () => {
  const a = candidate({ id: 'a', facets: { sequence: { killCount: 2, durationMs: 300, fast: true, fastestGapMs: 300 } } });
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
