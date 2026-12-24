const test = require('node:test');
const assert = require('node:assert/strict');
const { HlaeSession } = require('../src/lib/hlaeSession');

async function shutdown(hung) {
  let now = 0,
    queries = 0,
    destroyed = false;
  const commands = [],
    killed = [];
  const session = new HlaeSession({
    dir: 'C:\\hlae',
    cs2Dir: 'C:\\CS2',
    port: 2121,
    width: 1280,
    height: 720,
    ffmpegPath: 'ffmpeg',
    platform: 'win32',
    missingFiles: () => [],
    now: () => now,
    sleep: async ms => {
      now += ms;
    },
    pids: () => (++queries === 1 ? [42] : hung ? [42, 99] : []),
    execFileSync: (exe, args) => {
      assert.equal(exe, 'taskkill');
      killed.push(args[1]);
    }
  });
  session.sock = {
    destroy: () => {
      destroyed = true;
    }
  };
  session.send = async cmds => commands.push(...cmds);
  session.log = () => {};
  await session.quit({ timeoutMs: 1000 });
  assert.deepEqual(commands, ['quit']);
  assert(destroyed);
  assert.equal(session.sock, null);
  return { now, killed };
}

test('scenario shutdown force-closes a hung session after one second, leaving new processes alone', async () => {
  const { now, killed } = await shutdown(true);
  assert.equal(now, 1000);
  assert.deepEqual(killed, ['42']);
});

test('scenario shutdown returns immediately when CS2 exits normally', async () => {
  const { now, killed } = await shutdown(false);
  assert.equal(now, 0);
  assert.deepEqual(killed, []);
});
