const test = require('node:test');
const assert = require('node:assert/strict');
const {
  accountIdOf,
  normalizeUserId,
  slotFromUserId,
  normalizeSlot,
  safeConsoleName,
  buildPlayerManifest,
  resolvePlayerIdentity
} = require('../src/lib/playerIdentity');

const KAZSE = '76561197991925227';
const OTHER = '76561198000000000';
const SPECIAL_NAME = 'KÁZSÉ♿♿';

test('SteamID64, account id and demo user ids resolve to the same player', () => {
  assert.equal(accountIdOf(KAZSE), '31659499');
  assert.equal(accountIdOf('76561197960265728'), '0');
  assert.equal(accountIdOf('not-a-steamid'), null);
  assert.equal(accountIdOf(''), null);

  assert.equal(normalizeUserId(0), 0);
  assert.equal(normalizeUserId(63), 63);
  assert.equal(normalizeUserId(64), null);
  assert.equal(normalizeUserId(-1), null);
  assert.equal(normalizeUserId(null), null);
  assert.equal(slotFromUserId(0), 1);
  assert.equal(slotFromUserId(9), 10);
  assert.equal(slotFromUserId(64), null);
  assert.equal(normalizeSlot(1), 1);
  assert.equal(normalizeSlot(64), 64);
  assert.equal(normalizeSlot(0), null);
  assert.equal(normalizeSlot(65), null);
});

test('the manifest maps SteamID64, account id, aliases, user ids and slots together', () => {
  const core = {
    players: [
      { steamid: KAZSE, name: SPECIAL_NAME, aliases: [SPECIAL_NAME, 'old-KÁZSÉ'], userId: 5, userIds: [2, 5] },
      { steamid: OTHER, name: 'Plain', aliases: ['Plain'], userId: 0, userIds: [0] }
    ],
    rounds: [
      { num: 1, roster: { [KAZSE]: { name: 'old-KÁZSÉ', userId: 2, team: 'T' }, [OTHER]: { name: 'Plain', userId: 0, team: 'CT' } } },
      { num: 2, roster: { [KAZSE]: { name: SPECIAL_NAME, userId: 5, team: 'CT' }, [OTHER]: { name: 'Plain', userId: 0, team: 'T' } } }
    ]
  };
  const manifest = buildPlayerManifest(core);
  const kazse = manifest.find(player => player.steamid === KAZSE);
  assert.equal(kazse.name, SPECIAL_NAME);
  assert.equal(kazse.accountId, '31659499');
  assert.equal(kazse.userId, 5);
  assert.equal(kazse.slot, 6);
  assert.deepEqual(
    kazse.userIds.sort((a, b) => a - b),
    [2, 5]
  );
  assert(kazse.aliases.includes(SPECIAL_NAME));
  assert(kazse.aliases.includes('old-KÁZSÉ'));
});

test('round-specific user ids win over the latest manifest slot (player reconnect)', () => {
  const core = {
    players: [{ steamid: KAZSE, name: SPECIAL_NAME, userId: 8, userIds: [2, 8] }],
    rounds: [
      { num: 1, roster: { [KAZSE]: { name: SPECIAL_NAME, userId: 2 } } },
      { num: 2, roster: { [KAZSE]: { name: SPECIAL_NAME, userId: 8 } } }
    ]
  };
  const first = resolvePlayerIdentity(core, { steamid: KAZSE }, 1);
  const second = resolvePlayerIdentity(core, { steamid: KAZSE }, 2);
  assert.equal(first.userId, 2);
  assert.equal(first.slot, 3);
  assert.equal(second.userId, 8);
  assert.equal(second.slot, 9);
  assert.equal(first.accountId, '31659499');
  assert.equal(first.name, SPECIAL_NAME);
});

test('special-character and emoji names resolve safely by steamid', () => {
  const core = {
    players: [{ steamid: KAZSE, name: SPECIAL_NAME, aliases: [SPECIAL_NAME], userId: 3, userIds: [3] }],
    rounds: [{ num: 4, roster: { [KAZSE]: { name: SPECIAL_NAME, userId: 3 } } }]
  };
  const viaSteamId = resolvePlayerIdentity(core, { steamid: KAZSE }, 4);
  assert.equal(viaSteamId.steamid, KAZSE);
  assert.equal(viaSteamId.slot, 4);
  assert.equal(viaSteamId.name, SPECIAL_NAME);

  const viaName = resolvePlayerIdentity(core, { name: SPECIAL_NAME }, 4);
  assert.equal(viaName.steamid, KAZSE);
  assert.equal(viaName.slot, 4);

  const unmatched = resolvePlayerIdentity(core, { name: 'Unknown"Name;quit' }, 4);
  assert.equal(unmatched.steamid, '');
  assert.equal(unmatched.slot, null);
  assert.equal(unmatched.name, 'Unknown"Name;quit');

  // A missing/unknown steamid falls back to the supplied display name instead of treating the
  // steamid string itself as the player name.
  const fallback = resolvePlayerIdentity(core, { steamid: OTHER, name: 'LegacyName' }, 4);
  assert.equal(fallback.slot, null);
  assert.equal(fallback.name, 'LegacyName');
  const matchedByName = resolvePlayerIdentity(core, { steamid: OTHER, name: SPECIAL_NAME }, 4);
  assert.equal(matchedByName.steamid, KAZSE);
  assert.equal(matchedByName.slot, 4);
});

test('missing user ids keep the player identifiable but leave the numeric slot empty', () => {
  const core = { players: [{ steamid: KAZSE, name: SPECIAL_NAME }], rounds: [] };
  const identity = resolvePlayerIdentity(core, { steamid: KAZSE });
  assert.equal(identity.steamid, KAZSE);
  assert.equal(identity.accountId, '31659499');
  assert.equal(identity.userId, null);
  assert.equal(identity.slot, null);
});

test('console name fallback cannot inject quotes, separators or control characters', () => {
  assert.equal(safeConsoleName('KÁZSÉ♿♿'), 'KÁZSÉ♿♿');
  assert.equal(safeConsoleName('  Bad"Name; quit\r\n  x  '), 'BadName quit x');
  assert.equal(safeConsoleName(null), '');
});
