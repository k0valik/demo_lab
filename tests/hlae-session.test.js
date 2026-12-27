const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { HlaeSession, Cs2SessionManager, buildHlaeCmdLine, buildLaunchArgs, PRACTICE, GIVE, prepareWatchCommands, preparePracticeLoadCommands, preparePracticeServerCommands, preparePracticeGotoCommands } = require('../src/lib/hlaeSession');

function makeHlaeDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-session-'));
  fs.mkdirSync(path.join(dir, 'x64'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'HLAE.exe'), 'exe');
  fs.writeFileSync(path.join(dir, 'x64', 'AfxHookSource2.dll'), 'hook');
  return dir;
}

function fakeNet() {
  let failNext = 0;
  const connections = [];
  return {
    connections,
    failNext(count = 1) {
      failNext = count;
    },
    connect(port, host) {
      const s = new EventEmitter();
      s.port = port;
      s.host = host;
      s.writes = [];
      s.encoding = null;
      s.destroyed = false;
      s.setEncoding = encoding => {
        s.encoding = encoding;
      };
      s.write = chunk => {
        s.writes.push(chunk);
        s.onWrite?.(chunk, s);
        return true;
      };
      s.destroy = () => {
        if (s.destroyed) return;
        s.destroyed = true;
        s.emit('close');
      };
      connections.push(s);
      queueMicrotask(() => {
        if (failNext > 0) {
          failNext--;
          s.emit('error', new Error('connect ECONNREFUSED'));
        } else s.emit('connect');
      });
      return s;
    }
  };
}

function makeSession({ dir = makeHlaeDir(), port = 2121, netImpl = fakeNet(), platform = 'win32', ...overrides } = {}) {
  return new HlaeSession({
    dir,
    cs2Dir: 'C:\\CS2',
    port,
    width: 1280,
    height: 720,
    ffmpegPath: 'C:\\ffmpeg\\ffmpeg.exe',
    log: () => {},
    platform,
    net: netImpl,
    missingFiles: undefined,
    spawn: () => ({ unref() {} }),
    execFileSync: () => '',
    pids: () => [],
    sleep: async () => {},
    now: () => 0,
    ...overrides
  });
}

test('launch args and command line parity stays identical to the old HLAE session', () => {
  assert.equal(
    buildHlaeCmdLine({ port: 2121, width: 1920, height: 1080 }),
    '-steam -insecure -allow_third_party_software -afxFixNetCon -netconport 2121 -novid -console -window -w 1920 -h 1080 +sv_lan 1'
  );
  assert.deepEqual(buildLaunchArgs({ dir: 'C:\\hlae', cs2Dir: 'C:\\CS2', port: 2121, width: 1920, height: 1080 }), [
    '-customLoader',
    '-noGui',
    '-autoStart',
    '-hookDllPath',
    path.join('C:\\hlae', 'x64', 'AfxHookSource2.dll'),
    '-programPath',
    path.join('C:\\CS2', 'game', 'bin', 'win64', 'cs2.exe'),
    '-cmdLine',
    '-steam -insecure -allow_third_party_software -afxFixNetCon -netconport 2121 -novid -console -window -w 1920 -h 1080 +sv_lan 1'
  ]);
});

test('watch and practice command builders are pure and preserve the existing console commands', () => {
  assert.deepEqual(prepareWatchCommands({ tick: 1000, lead: 2, slot: 3, who: 'KÁZSÉ', pause: true }), [
    'demo_pause',
    'mirv_cmd clear',
    'demo_timescale 1',
    'mirv_cmd addAtTick 904 mirv_script_spec_lock 0',
    'mirv_cmd addAtTick 904 spec_mode 2',
    'mirv_cmd addAtTick 908 spec_player 3',
    'mirv_cmd addAtTick 908 mirv_script_spec_lock 3',
    'mirv_cmd addAtTick 1000 demo_pause',
    'demo_gototick 872',
    'demo_resume'
  ]);
  assert.deepEqual(prepareWatchCommands({ tick: 1, lead: 5, slot: 0, who: 'Player' }), [
    'demo_pause',
    'mirv_cmd clear',
    'demo_timescale 1',
    'mirv_cmd addAtTick 33 mirv_script_spec_lock 0',
    'mirv_cmd addAtTick 33 spec_mode 2',
    'mirv_cmd addAtTick 37 spec_player "Player"',
    'demo_gototick 1',
    'demo_resume'
  ]);
  assert.equal(PRACTICE.length, 13);
  assert.equal(GIVE.molotov, 'weapon_molotov');
  assert.deepEqual(preparePracticeLoadCommands(), ['game_type 0', 'game_mode 0']);
  assert.deepEqual(preparePracticeServerCommands('CT'), [...PRACTICE, 'jointeam 3 1']);
  assert.deepEqual(preparePracticeServerCommands('T'), [...PRACTICE, 'jointeam 2 1']);
  assert.deepEqual(
    preparePracticeGotoCommands({ from: [1, 2, 3], angle: [10.5, 90], type: 'molotov', side: 'CT' }),
    ['give weapon_incgrenade', 'use weapon_incgrenade', 'setpos_exact 1.00 2.00 3.00', 'noclip 0', 'setang_exact 10.5 90 0']
  );
  assert.deepEqual(preparePracticeGotoCommands({ from: [1, 2, 3], angle: null, type: 'smoke', side: 'T' }), [
    'give weapon_smokegrenade',
    'use weapon_smokegrenade',
    'setpos_exact 1.00 2.00 3.00',
    'noclip 0',
    'setang_exact 0 0 0'
  ]);
});

test('HlaeSession launches HLAE on win32 with exact args, ffmpeg.ini and connects to the console port', async () => {
  const dir = makeHlaeDir();
  const netImpl = fakeNet();
  netImpl.failNext(1);
  const spawned = [];
  const logs = [];
  const session = makeSession({
    dir,
    netImpl,
    spawn: (exe, args, opts) => {
      spawned.push({ exe, args, opts });
      return {
        unref() {
          logs.push('unref');
        }
      };
    },
    startPollMs: 1,
    log: line => logs.push(line)
  });
  try {
    const result = await session.start();
    assert.deepEqual(result, { launched: true });
    assert.equal(session.launched, true);
    assert.equal(spawned.length, 1);
    assert.equal(spawned[0].exe, path.join(dir, 'HLAE.exe'));
    assert.deepEqual(spawned[0].args, buildLaunchArgs({ dir, cs2Dir: 'C:\\CS2', port: 2121, width: 1280, height: 720 }));
    assert.deepEqual(spawned[0].opts, { cwd: dir, detached: true, stdio: 'ignore' });
    assert.deepEqual(logs, ['unref']);
    assert.equal(fs.readFileSync(path.join(dir, 'ffmpeg', 'ffmpeg.ini'), 'utf8'), '[Ffmpeg]\r\nPath=C:\\ffmpeg\\ffmpeg.exe\r\n');
    assert.equal(session.sock, netImpl.connections[1]);
    assert.equal(netImpl.connections[0].encoding, 'utf8');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('HlaeSession reuses an answering console port without spawning HLAE', async () => {
  const dir = makeHlaeDir();
  const netImpl = fakeNet();
  const spawned = [];
  const logs = [];
  const session = makeSession({
    dir,
    netImpl,
    spawn: () => {
      spawned.push(1);
      return { unref() {} };
    },
    log: line => logs.push(line)
  });
  try {
    const result = await session.start();
    assert.deepEqual(result, { launched: false });
    assert.equal(spawned.length, 0);
    assert.equal(session.launched, false);
    assert.deepEqual(logs, ['Reusing the running HLAE CS2 session']);
    assert.equal(session.sock, netImpl.connections[0]);
    assert.equal(fs.existsSync(path.join(dir, 'ffmpeg', 'ffmpeg.ini')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('HlaeSession rejects non-win32, missing HLAE files and already running CS2', async () => {
  await assert.rejects(() => makeSession({ platform: 'linux' }).start(), /HLAE recording is only supported on Windows/);

  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-empty-'));
  try {
    await assert.rejects(() => makeSession({ dir: empty, platform: 'win32' }).start(), /HLAE not found in .*Install recording components from Settings → Dependencies/);
  } finally {
    fs.rmSync(empty, { recursive: true, force: true });
  }

  const dir = makeHlaeDir();
  const netImpl = fakeNet();
  netImpl.failNext(1);
  const spawned = [];
  try {
    const session = makeSession({
      dir,
      netImpl,
      pids: () => [4242],
      spawn: () => {
        spawned.push(1);
        return { unref() {} };
      }
    });
    await assert.rejects(() => session.start(), /CS2 is already running normally/);
    assert.equal(spawned.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('HlaeSession start supports cancellation and times out when the console port never answers', async () => {
  const dir = makeHlaeDir();
  const netImpl = fakeNet();
  netImpl.failNext(999);
  const spawned = [];
  try {
    const cancelled = makeSession({
      dir,
      netImpl,
      spawn: () => {
        spawned.push(1);
        return { unref() {} };
      }
    });
    assert.deepEqual(await cancelled.start(() => true), { launched: true });
    assert.equal(spawned.length, 1);

    let now = 0;
    const timed = makeSession({
      dir,
      netImpl,
      startTimeoutMs: 100,
      startPollMs: 500,
      now: () => now,
      sleep: async ms => {
        now += ms;
      }
    });
    await assert.rejects(() => timed.start(), /CS2 did not open its console port within 4 minutes/);
    assert.equal(now, 500);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('HlaeSession sends console commands and manages buf/seen/mark/since/waitFor/disconnect', async () => {
  const dir = makeHlaeDir();
  const netImpl = fakeNet();
  const session = makeSession({ dir, netImpl });
  try {
    await session.start();
    const sock = session.sock;
    sock.emit('data', 'hello');
    assert.equal(session.buf, 'hello');
    assert.equal(session.seen, 5);
    const from = session.seen;
    sock.emit('data', ' world');
    assert.equal(session.since(from), ' world');
    assert.equal(session.buf, 'hello world');
    assert.equal(session.since(0), 'hello world');
    assert.equal(session.since(999), '');

    session.mark();
    assert.equal(session.buf, '');
    sock.emit('data', 'abc');
    assert.equal(session.buf, 'abc');
    assert.equal(session.since(0), 'abc');
    assert.equal(session.since(5), 'abc');

    await session.send('echo one');
    await session.send(['echo two', 'echo three']);
    assert.deepEqual(sock.writes.slice(-3), ['echo one\r\n', 'echo two\r\n', 'echo three\r\n']);

    sock.emit('data', 'Demo is version 42');
    const match = await session.waitFor(/Demo is version (\d+)/, 500, () => false);
    assert.equal(match[1], '42');

    sock.destroy();
    assert.equal(session.sock, null);
    await assert.rejects(() => session.send('echo after close'), /Lost the connection to CS2/);
    await assert.rejects(() => session.waitFor(/x/, 500, () => false), /CS2 closed or crashed during recording/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('HlaeSession waitFor returns null on timeout or cancellation', async () => {
  const dir = makeHlaeDir();
  const netImpl = fakeNet();
  let now = 0;
  const session = makeSession({
    dir,
    netImpl,
    now: () => now,
    sleep: async ms => {
      now += ms;
    }
  });
  try {
    await session.start();
    assert.equal(await session.waitFor(/missing/, 500, () => false), null);
    assert.equal(now, 600);
    now = 0;
    assert.equal(await session.waitFor(/missing/, 500, () => true), null);
    assert.equal(now, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('HlaeSession query reads a cvar value and times out to null', async () => {
  const dir = makeHlaeDir();
  const netImpl = fakeNet();
  let now = 0;
  const session = makeSession({
    dir,
    netImpl,
    now: () => now,
    sleep: async ms => {
      now += ms;
    }
  });
  try {
    await session.start();
    session.sock.onWrite = (chunk, sock) => {
      if (chunk === 'sv_cheats\r\n') sock.emit('data', 'sv_cheats = 1\r\n');
    };
    assert.equal(await session.query('sv_cheats', 500), '1');
    assert(now > 0);

    now = 0;
    session.sock.onWrite = null;
    assert.equal(await session.query('mp_freezetime', 300), null);
    assert(now >= 300);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('HlaeSession works over a real local TCP console server', async () => {
  const dir = makeHlaeDir();
  const received = [];
  const server = net.createServer(socket => {
    socket.setEncoding('utf8');
    let buf = '';
    socket.on('data', chunk => {
      buf += chunk;
      for (const line of buf.split('\r\n').slice(0, -1)) {
        received.push(line);
        if (line === 'host_timescale') socket.write('host_timescale = 1.5\r\n');
      }
      buf = buf.slice(buf.lastIndexOf('\r\n') + 2);
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const session = new HlaeSession({
    dir,
    cs2Dir: 'C:\\CS2',
    port,
    width: 1280,
    height: 720,
    ffmpegPath: 'ffmpeg',
    platform: 'win32',
    missingFiles: () => [],
    spawn: () => ({ unref() {} }),
    pids: () => [],
    log: () => {},
    sleep: ms => new Promise(resolve => setTimeout(resolve, Math.min(ms, 2)))
  });
  try {
    assert.deepEqual(await session.start(), { launched: false });
    assert.equal(await session.query('host_timescale', 1000), '1.5');
    assert(received.includes('host_timescale'));
    await session.quit({ timeoutMs: 20 });
    assert.equal(session.sock, null);
  } finally {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('HlaeSession quit force-closes only the original hung PIDs and is idempotent on a closed socket', async () => {
  let now = 0,
    queries = 0;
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
    pids: () => (++queries === 1 ? [42] : [42, 99]),
    execFileSync: (exe, args, opts) => {
      assert.equal(exe, 'taskkill');
      assert.deepEqual(opts, { windowsHide: true });
      killed.push(args[1]);
    }
  });
  let destroyed = false;
  session.sock = {
    destroy: () => {
      destroyed = true;
    }
  };
  session.send = async cmds => commands.push(...cmds);
  await session.quit({ timeoutMs: 1000 });
  assert.deepEqual(commands, ['quit']);
  assert.deepEqual(killed, ['42']);
  assert.equal(now, 1000);
  assert(destroyed);
  assert.equal(session.sock, null);

  session.sock = null;
  await session.quit({ timeoutMs: 10 });
});

test('Cs2SessionManager lazily starts, reuses and stops with timeout', async () => {
  const waits = [];
  const sent = [];
  const quits = [];
  let starts = 0;
  const fake = {
    sock: null,
    async start() {
      starts++;
      this.sock = {};
      return { launched: true };
    },
    async send(cmds) {
      sent.push(...[].concat(cmds));
    },
    async quit(options) {
      quits.push(options);
      this.sock = null;
    }
  };
  const manager = new Cs2SessionManager({
    createSession: () => fake,
    startupWaitMs: 125,
    sleep: async ms => waits.push(ms)
  });
  assert.equal(manager.isActive(), false);
  assert.equal(manager.isBusy(), false);
  assert.equal(manager.invalidate, undefined);
  assert.equal(manager.loadMap, undefined);

  const session = await manager.session();
  assert.equal(session, fake);
  assert.equal(starts, 1);
  assert.deepEqual(waits, [125]);
  assert.deepEqual(sent, ['mirv_script_load "mirv_script_spec_lock.js"']);
  assert.equal(manager.isActive(), true);
  assert.equal(manager.isBusy(), true);
  assert.deepEqual(manager.viewer, { session: fake, demo: null, map: null });

  manager.viewer.demo = 'match.dem';
  manager.viewer.map = 'de_mirage';
  assert.equal(await manager.session(), fake);
  assert.equal(starts, 1);

  assert.equal(await manager.stop({ timeoutMs: 1500 }), true);
  assert.deepEqual(quits, [{ timeoutMs: 1500 }]);
  assert.equal(manager.isActive(), false);
  assert.equal(manager.isBusy(), false);
  assert.deepEqual(manager.viewer, { session: null, demo: null, map: null });
  assert.equal(await manager.stop(), false);
  assert.deepEqual(quits, [{ timeoutMs: 1500 }]);

  await manager.session();
  assert.equal(manager.isActive(), true);
  assert.equal(starts, 2);
});

test('Cs2SessionManager clears state on stop errors and reports starting as busy', async () => {
  let releaseStart;
  const ready = new Promise(resolve => {
    releaseStart = resolve;
  });
  const fake = {
    sock: null,
    async start() {
      await ready;
      this.sock = {};
      return { launched: false };
    },
    async send() {},
    async quit() {
      throw new Error('quit failed');
    }
  };
  const manager = new Cs2SessionManager({ createSession: () => fake, startupWaitMs: 0 });
  const starting = manager.session();
  assert.equal(manager.isBusy(), true);
  releaseStart();
  await starting;
  assert.equal(manager.isBusy(), true);
  await assert.rejects(() => manager.stop({ timeoutMs: 200 }), /quit failed/);
  assert.deepEqual(manager.viewer, { session: null, demo: null, map: null });
  assert.equal(manager.isActive(), false);
  assert.equal(manager.isBusy(), false);
});

test('Cs2SessionManager notifies onChange when session state becomes active or stops', async () => {
  const events = [];
  const fake = {
    sock: { write() {} },
    async start() {
      return { launched: false };
    },
    async send() {},
    async quit() {
      fake.sock = null;
    }
  };
  const manager = new Cs2SessionManager({
    createSession: () => fake,
    startupWaitMs: 0,
    onChange: () => events.push(manager.isActive())
  });
  const session = await manager.session();
  assert.equal(session, fake);
  assert.deepEqual(events, [true]);
  assert.equal(await manager.stop({ timeoutMs: 10 }), true);
  assert.deepEqual(events, [true, false]);
  assert.equal(manager.isActive(), false);
});

test('HlaeSession reports socket connect and close via onChange', async () => {
  const changes = [];
  const netImpl = fakeNet();
  const session = makeSession({ netImpl, onChange: () => changes.push(Boolean(session.sock)) });
  await session.start();
  assert.deepEqual(changes, [true]);
  netImpl.connections[0].destroy();
  assert.equal(session.sock, null);
  assert.deepEqual(changes, [true, false]);
});
