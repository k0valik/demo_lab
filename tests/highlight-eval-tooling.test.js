const test = require('node:test');
const assert = require('node:assert/strict');
const { parseArgs, dossierMarkdown, evidenceSample } = require('../scripts/highlight-eval');

function stub(id, demoId, primary, score) {
  return {
    id,
    primary,
    demo: { id: demoId, map: 'de_test' },
    match: { map: 'de_test', scoreBefore: { T: 0, CT: 0 } },
    round: { num: 1, side: 'T', winner: 'T', reason: 't_killed' },
    player: { steamid: 'p1', name: 'P1', person: 'P1' },
    summary: `moment ${id}`,
    tags: ['headshot'],
    actionWindow: { startTick: 100, endTick: 200, startSec: 1, endSec: 2 },
    clipWindow: { startTick: 50, endTick: 250, startSec: 0.5, endSec: 2.5 },
    facets: { pressure: { minHp: 100 }, impact: {}, spectacle: { flags: {} } },
    evidence: { kills: 'direct', state: 'reconstructed', bomb: 'reconstructed' },
    members: [{ tick: 150, attackerName: 'P1', weaponName: 'AK-47', victimName: 'E1' }],
    score,
    scoreBreakdown: { contributions: [{ lane: 'execution', points: score }], reasons: ['execution: test'] }
  };
}

test('parseArgs accepts the evidence sample size and rejects invalid values', () => {
  const args = parseArgs(['--top', '10', '--review', '5', '--evidence', '12']);
  assert.equal(args.top, 10);
  assert.equal(args.review, 5);
  assert.equal(args.evidence, 12);
  assert.throws(() => parseArgs(['--evidence', '0']), /--evidence must be a positive integer/);
});

test('evidenceSample is deterministic, stratified and independent of input order', () => {
  const candidates = [];
  for (const demo of ['d1', 'd2'])
    for (const primary of ['kill', 'sequence', 'clutch'])
      for (let i = 0; i < 5; i++) candidates.push(stub(`${demo}-${primary}-${i}`, demo, primary, 90 - i));
  const a = evidenceSample(candidates, 12);
  const b = evidenceSample([...candidates].reverse(), 12);
  assert.deepEqual(
    a.map(c => c.id),
    b.map(c => c.id)
  );
  assert.equal(a.length, 12);
  assert.equal(new Set(a.map(c => `${c.demo.id}|${c.primary}`)).size, 6);
});

test('evidence dossier hides ranker score and order while review dossier keeps score', () => {
  const roster = { people: [{ name: 'P1', accounts: ['p1'] }] };
  const demos = [{ id: 'd1', map: 'de_test' }];
  const candidate = stub('hidden-score', 'd1', 'kill', 87);
  const evidence = dossierMarkdown([candidate], roster, demos, 1, { showScore: false });
  assert(evidence.includes('moment hidden-score'));
  assert(!evidence.includes('[score'));
  assert(!evidence.includes('**score:**'));
  assert(!evidence.includes('**why:**'));
  const ranked = dossierMarkdown([candidate], roster, demos, 1);
  assert(ranked.includes('[score 87]'));
  assert(ranked.includes('**score:** 87'));
});
