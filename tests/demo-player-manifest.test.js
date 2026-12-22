const test = require('node:test');
const assert = require('node:assert/strict');
const { resolvePlayerIdentity } = require('../src/lib/playerIdentity');

const KAZSE = '76561197991925227';
const VICTIM = '76561198068556159';
const SPECIAL_NAME = 'KÁZSÉ♿♿';

test('demo extraction stores user_id per round and resolves the recording slot', () => {
  const adapterPath = require.resolve('../src/lib/parserAdapter');
  const demoPath = require.resolve('../src/lib/demo');
  const previousAdapter = require.cache[adapterPath];
  delete require.cache[demoPath];
  let requestedProps = null;
  const rows = [
    { tick: 200, steamid: KAZSE, name: SPECIAL_NAME, team_num: 3, is_alive: true, user_id: 4 },
    { tick: 200, steamid: VICTIM, name: 'Victim', team_num: 2, is_alive: true, user_id: 7 }
  ];
  const events = [
    { event_name: 'begin_new_match', tick: 0 },
    { event_name: 'round_start', tick: 100 },
    { event_name: 'round_freeze_end', tick: 200 },
    { event_name: 'round_end', tick: 1000, winner: 'CT', reason: 'ct_killed' },
    {
      event_name: 'player_death',
      tick: 400,
      attacker_steamid: KAZSE,
      attacker_name: SPECIAL_NAME,
      attacker_team_num: 3,
      user_steamid: VICTIM,
      user_name: 'Victim',
      user_team_num: 2,
      weapon: 'usp_silencer'
    }
  ];
  require.cache[adapterPath] = {
    id: adapterPath,
    filename: adapterPath,
    loaded: true,
    exports: {
      parseHeader: () => ({ map: 'de_mirage', server: 'test', patchVersion: '1', gameDirectory: 'csgo' }),
      parseEvents: () => events,
      parseTicks: (_file, props) => {
        requestedProps = props;
        return rows;
      },
      parsePlayerInfo: () => [
        { steamid: KAZSE, name: SPECIAL_NAME, team_number: 3 },
        { steamid: VICTIM, name: 'Victim', team_number: 2 }
      ]
    }
  };
  try {
    const { extractDemo, DATA_VERSION } = require('../src/lib/demo');
    const { core } = extractDemo('fake.dem');
    assert(requestedProps.includes('user_id'), 'parseTicks must request user_id');
    assert.equal(core.version, DATA_VERSION);
    const player = core.players.find(entry => entry.steamid === KAZSE);
    assert.equal(player.name, SPECIAL_NAME);
    assert.equal(player.userId, 4);
    assert(core.rounds[0].roster[KAZSE].userId === 4);
    const identity = resolvePlayerIdentity(core, { steamid: KAZSE }, 1);
    assert.equal(identity.accountId, '31659499');
    assert.equal(identity.userId, 4);
    assert.equal(identity.slot, 5);
    assert.equal(identity.name, SPECIAL_NAME);
  } finally {
    delete require.cache[demoPath];
    if (previousAdapter) require.cache[adapterPath] = previousAdapter;
    else delete require.cache[adapterPath];
  }
});
