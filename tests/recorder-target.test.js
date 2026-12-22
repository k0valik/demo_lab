const test = require('node:test');
const assert = require('node:assert/strict');
const { segmentSpecCommands, playerTarget } = require('../src/lib/recorder');

const SPECIAL_NAME = 'KÁZSÉ♿♿';
const STEAMID = '76561197991925227';

test('recording targets the numeric player slot instead of the display name', () => {
  const commands = segmentSpecCommands({ name: SPECIAL_NAME, steamid: STEAMID, slot: 3 }, { start: 1000, end: 1200 });
  assert.equal(commands.join('\n').includes(SPECIAL_NAME), false, 'the display name must not reach spec_player');
  assert(commands.includes('mirv_cmd addAtTick 936 mirv_script_spec_lock 0'));
  assert(commands.includes('mirv_cmd addAtTick 936 spec_mode 2'));
  assert(commands.includes('mirv_cmd addAtTick 940 spec_player 3'));
  assert(commands.includes('mirv_cmd addAtTick 940 mirv_script_spec_lock 3'));
  assert(commands.indexOf('mirv_cmd addAtTick 936 spec_mode 2') < commands.indexOf('mirv_cmd addAtTick 940 spec_player 3'));
  assert(
    commands.indexOf('mirv_cmd addAtTick 936 mirv_script_spec_lock 0') < commands.indexOf('mirv_cmd addAtTick 940 mirv_script_spec_lock 3')
  );
});

test('slot may arrive as a numeric string and is validated to 1..64', () => {
  assert.equal(playerTarget({ name: SPECIAL_NAME, slot: '3' }).slot, 3);
  assert.equal(playerTarget({ name: SPECIAL_NAME, slot: 0 }).slot, null);
  assert.equal(playerTarget({ name: SPECIAL_NAME, slot: 65 }).slot, null);
  const fallback = segmentSpecCommands({ name: SPECIAL_NAME, steamid: STEAMID, slot: 65 }, { start: 1000, end: 1200 });
  assert(fallback.some(cmd => cmd.endsWith(`spec_player "${SPECIAL_NAME}"`)));
  assert(!fallback.some(cmd => cmd.includes('mirv_script_spec_lock 65')));
});

test('name fallback sanitizes console-breaking characters and never locks without a slot', () => {
  const commands = segmentSpecCommands({ name: '  KÁZSÉ"; quit\r\n♿  ', steamid: STEAMID, slot: null }, { start: 1000, end: 1200 });
  assert(commands.includes('mirv_cmd addAtTick 940 spec_player "KÁZSÉ quit ♿"'));
  assert(!commands.some(cmd => /[\r\n;]/.test(cmd)));
  assert(!commands.some(cmd => /mirv_script_spec_lock \d+$/.test(cmd) && !cmd.endsWith('mirv_script_spec_lock 0')));
});

test('a target without a slot or usable name is rejected', () => {
  assert.throws(() => segmentSpecCommands({ name: '"";', steamid: STEAMID }, { start: 1000, end: 1200 }), /no recording slot/);
});
