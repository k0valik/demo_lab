const test = require('node:test');
const assert = require('node:assert/strict');
const PartyEstimate = require('../src/renderer/party');

const P1 = '76561190000000001',
  P2 = '76561190000000002',
  P3 = '76561190000000003',
  P4 = '76561190000000004';

function profileMatches() {
  return [
    {
      mates: [
        [P2, 'Two'],
        [P3, 'Three']
      ]
    },
    {
      mates: [
        [P2, 'Two'],
        [P3, 'Three']
      ]
    },
    {
      mates: [
        [P2, 'Two'],
        [P3, 'Three']
      ]
    },
    { mates: [[P2, 'Two']] }
  ];
}

test('togetherCounts counts recurring teammates across profile matches', () => {
  const counts = PartyEstimate.togetherCounts(profileMatches());
  assert.equal(counts.get(P2), 4);
  assert.equal(counts.get(P3), 3);
});

test('forMatch suggests the anchor and same-side recurring teammates only', () => {
  const participants = [
    { steamid: P1, name: 'One', team: 'T' },
    { steamid: P2, name: 'Two', team: 'T' },
    { steamid: P3, name: 'Three', team: 'CT' },
    { steamid: P4, name: 'Four', team: 'T' }
  ];
  const suggestion = PartyEstimate.forMatch({ profileMatches: profileMatches(), participants, anchorId: P1 });
  assert.deepEqual(suggestion.players, [P1, P2]);
  assert.equal(suggestion.together.get(P2), 4);
  assert.equal(PartyEstimate.forMatch({ profileMatches: profileMatches(), participants, anchorId: 'missing' }), null);
});

test('changing the together threshold changes which teammates are suggested', () => {
  const participants = [
    { steamid: P1, name: 'One', team: 'T' },
    { steamid: P2, name: 'Two', team: 'T' },
    { steamid: P3, name: 'Three', team: 'CT' }
  ];
  const matches = [{ mates: [[P2, 'Two']] }, { mates: [[P2, 'Two']] }];
  assert.deepEqual(PartyEstimate.forMatch({ profileMatches: matches, participants, anchorId: P1 }).players, [P1]);
  assert.deepEqual(PartyEstimate.forMatch({ profileMatches: matches, participants, anchorId: P1, minMatches: 2 }).players, [P1, P2]);
});
