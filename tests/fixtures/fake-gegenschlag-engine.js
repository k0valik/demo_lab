// Scripted fake Gegenschlag sidecar for client/service/UI tests: newline-delimited JSON over stdio.
// Shapes mirror the Gegenschlag protocol v0 contract (docs/protocol.md + fixtures/protocol/slice1.jsonl).
// Usage: node fake-gegenschlag-engine.js [scenario] [--data-dir <dir>] [--cs2-dir <dir>] [--csgo-dir <dir>] [--port <n>]
// Scenarios: happy (default), events, crash-after-hello, crash-on-start, exit-on-hello, hello-error,
// hello-timeout, slow-hello, malformed-hello, oversized-hello, chunked, silent-after-hello, warning
// Env switches: FAKE_GEGENSCHLAG_SCENARIO, FAKE_GEGENSCHLAG_FAIL_METHOD, FAKE_GEGENSCHLAG_FAIL_CODE,
//   FAKE_GEGENSCHLAG_FAIL_MESSAGE, FAKE_GEGENSCHLAG_DUMP, FAKE_GEGENSCHLAG_EMPTY,
//   FAKE_GEGENSCHLAG_DISCONNECTED, FAKE_GEGENSCHLAG_LEAK_TOKEN, FAKE_GEGENSCHLAG_CRASH_ONCE_FILE,
//   FAKE_GEGENSCHLAG_CRASH_AFTER_MS, FAKE_GEGENSCHLAG_HELLO_DELAY_MS, FAKE_GEGENSCHLAG_FEATURES
const fs = require('fs');
const os = require('os');
const path = require('path');

const START_MS = Date.now();
const LOCAL_STEAMID = '76561198000000001';
const SESSION_ID = 'sess-fake-001';

function parseArgs(argv) {
  const out = { positional: [], flags: {} };
  const valued = new Set(['--data-dir', '--cs2-dir', '--csgo-dir', '--port', '--config', '--scenario']);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq > 0) {
        out.flags[arg.slice(0, eq)] = arg.slice(eq + 1);
      } else if (valued.has(arg)) {
        out.flags[arg] = argv[++i];
      } else {
        out.flags[arg] = true;
      }
    } else {
      out.positional.push(arg);
    }
  }
  return out;
}

const parsed = parseArgs(process.argv.slice(2));
const dataDir = parsed.flags['--data-dir'] || process.env.GEGENSCHLAG_DATA_DIR || path.join(os.tmpdir(), 'fake-gegenschlag');
const scenario =
  parsed.flags['--scenario'] || parsed.positional[0] || process.env.FAKE_GEGENSCHLAG_SCENARIO || 'happy';
const bootPort = Number(parsed.flags['--port']) || 3791;
const envFlag = name => process.env[name] === '1';
const envNumber = (name, fallback) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};
const clone = value => JSON.parse(JSON.stringify(value));

function tv(value, source = 'gsi', confidence = 'high', assumptions) {
  const out = { value, source, confidence };
  if (Array.isArray(assumptions) && assumptions.length) out.assumptions = [...assumptions];
  return out;
}

function unknown(assumptions) {
  return tv(null, 'unknown', 'unknown', assumptions);
}

function dumpRequest(method, params) {
  const file = process.env.FAKE_GEGENSCHLAG_DUMP;
  if (!file) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify({ method, params })}\n`);
  } catch {}
}

function send(payload, callback) {
  const line = `${JSON.stringify(payload)}\n`;
  if (scenario === 'chunked' && payload.id === 1) {
    process.stdout.write(line.slice(0, 11));
    setTimeout(() => process.stdout.write(line.slice(11), callback), 10);
    return;
  }
  if (callback) process.stdout.write(line, callback);
  else process.stdout.write(line);
}

function ok(id, result = {}) {
  send({ id, ok: true, result });
}

function fail(id, code, message, details) {
  const error = { code, message };
  if (details !== undefined) error.details = details;
  send({ id, ok: false, error });
}

function emitEvent(event, params, seq) {
  const message = { event, params };
  if (seq !== undefined) message.seq = seq;
  send(message);
}

function maybeFail(id, method) {
  if (process.env.FAKE_GEGENSCHLAG_FAIL_METHOD !== method) return false;
  fail(
    id,
    process.env.FAKE_GEGENSCHLAG_FAIL_CODE || 'FAKE_ERROR',
    process.env.FAKE_GEGENSCHLAG_FAIL_MESSAGE || `simulated failure for ${method}`,
    { method }
  );
  return true;
}

const gsiState = {
  running: true,
  port: bootPort,
  boundAddr: `127.0.0.1:${bootPort}`,
  cfgPath: path.join(
    parsed.flags['--csgo-dir'] ? path.join(parsed.flags['--csgo-dir'], 'cfg') : dataDir,
    'gamestate_integration_Gegenschlag.cfg'
  ),
  cfgInstalled: false,
  cfgMatchesCurrent: false,
  requiresCs2Restart: false,
  localPlayerSteamId: LOCAL_STEAMID,
  lastPayloadAtMs: envFlag('FAKE_GEGENSCHLAG_DISCONNECTED') ? null : Date.now() - 500,
  payloadCount: envFlag('FAKE_GEGENSCHLAG_DISCONNECTED') ? 0 : 12,
  connected: !envFlag('FAKE_GEGENSCHLAG_DISCONNECTED'),
  sessionId: SESSION_ID,
  warnings: []
};
const configureState = {
  port: gsiState.port,
  observerMode: false,
  cs2Dir: parsed.flags['--cs2-dir'] || null,
  cfgDir: parsed.flags['--csgo-dir'] ? path.join(parsed.flags['--csgo-dir'], 'cfg') : null
};
let snapshotSeq = 1;
let overrides = {};
let overridesUpdatedAtMs = null;
if (process.env.FAKE_GEGENSCHLAG_OVERRIDES_FILE) {
  try {
    overrides = JSON.parse(fs.readFileSync(process.env.FAKE_GEGENSCHLAG_OVERRIDES_FILE, 'utf8')) || {};
    overridesUpdatedAtMs = Date.now();
  } catch {}
}

function localOverrideDoc() {
  return overrides?.localPlayer && typeof overrides.localPlayer === 'object' ? overrides.localPlayer : null;
}

function enemyOverrideDoc() {
  return overrides?.enemyTeam && typeof overrides.enemyTeam === 'object' ? overrides.enemyTeam : null;
}

function teamOverrideDoc() {
  return overrides?.team && typeof overrides.team === 'object' ? overrides.team : null;
}

function teammateOverrideDocs() {
  return overrides?.teammates && typeof overrides.teammates === 'object' && !Array.isArray(overrides.teammates)
    ? Object.entries(overrides.teammates)
    : [];
}

function localObservedValues() {
  return {
    name: 'You',
    side: 'T',
    alive: true,
    health: 87,
    armor: 91,
    helmet: true,
    defuseKit: false,
    money: 2450,
    equipmentValue: 3100,
    weapons: ['weapon_ak47', 'weapon_glock', 'weapon_flashbang']
  };
}

function buildSnapshot(seq = snapshotSeq) {
  const now = Date.now();
  const observed = localObservedValues();
  const localOv = localOverrideDoc();
  const enemyOv = enemyOverrideDoc();
  const teamOv = teamOverrideDoc();
  const conflicts = [];
  const assumptions = [];
  if (Array.isArray(overrides.assumptions)) assumptions.push(...overrides.assumptions);
  else if (typeof overrides.assumptions === 'string' && overrides.assumptions.trim()) assumptions.push(overrides.assumptions.trim());
  if (overrides.notes) assumptions.push(String(overrides.notes).trim());

  const compareLocal = (field, actual, manual) => {
    if (manual === undefined || manual === null) return;
    const differs = Array.isArray(actual) ? [...actual].sort().join(',') !== [...manual].sort().join(',') : actual !== manual;
    if (differs) {
      conflicts.push({
        path: `localPlayer.${field}`,
        gsi: actual,
        manual,
        message: 'GSI direct fact takes precedence; manual value is ignored for this field'
      });
    }
  };
  if (localOv) {
    for (const field of ['name', 'side', 'alive', 'health', 'armor', 'helmet', 'defuseKit', 'money', 'equipmentValue']) {
      if (localOv[field] !== undefined) compareLocal(field, observed[field], localOv[field]);
    }
    if (localOv.weapons !== undefined) compareLocal('weapons', observed.weapons, Array.isArray(localOv.weapons) ? localOv.weapons : []);
  }

  const localMoney = observed.money;
  const localEquip = observed.equipmentValue;
  const inferredBuyTag = localMoney >= 4000 && localEquip >= 3500 ? 'full' : localEquip >= 1500 ? 'force' : 'eco';
  const localManualBuyTag = localOv?.buyTag ? String(localOv.buyTag).toLowerCase() : null;
  const localBuyTag = localManualBuyTag || inferredBuyTag;
  const localBuyTagValue = localManualBuyTag
    ? tv(localManualBuyTag, 'manual', 'medium', assumptions)
    : tv(inferredBuyTag, 'inferred', 'low', ['heuristic from observed equipmentValue/loadout']);

  const localPlayer = {
    steamId: tv(LOCAL_STEAMID, 'gsi', 'high'),
    name: tv(observed.name, 'gsi', 'high'),
    side: tv(observed.side, 'gsi', 'high'),
    watching: tv(false, 'gsi', 'high', ['watching=true means the player block is a spectated teammate/dead local player']),
    alive: tv(observed.alive, 'gsi', 'high'),
    health: tv(observed.health, 'gsi', 'high'),
    armor: tv(observed.armor, 'gsi', 'high'),
    helmet: tv(observed.helmet, 'gsi', 'high'),
    defuseKit: tv(observed.defuseKit, 'gsi', 'high'),
    money: tv(localMoney, 'gsi', 'high'),
    equipmentValue: tv(localEquip, 'gsi', 'high'),
    roundKills: tv(0, 'gsi', 'high'),
    roundHeadshotKills: tv(0, 'gsi', 'high'),
    matchStats: tv({ kills: 5, assists: 1, deaths: 2, mvps: 1, score: 16 }, 'gsi', 'high'),
    weapons: tv(
      [
        { name: 'weapon_ak47', class: 'rifle' },
        { name: 'weapon_glock', class: 'pistol' },
        { name: 'weapon_flashbang', class: 'grenade' }
      ],
      'gsi',
      'high'
    )
  };
  if (localManualBuyTag) localPlayer.buyTag = localBuyTagValue;

  const localTeamPlayer = {
    steamId: LOCAL_STEAMID,
    name: tv(observed.name, 'gsi', 'high'),
    source: 'gsi',
    side: tv(observed.side, 'gsi', 'high'),
    alive: tv(observed.alive, 'gsi', 'high'),
    money: tv(localMoney, 'gsi', 'high'),
    equipmentValue: tv(localEquip, 'gsi', 'high'),
    buyTag: localBuyTagValue,
    weapons: localPlayer.weapons
  };
  const extraTeamPlayers = teammateOverrideDocs().map(([key, doc]) => ({
    steamId: /^7656\d{13}$/.test(key) ? key : `manual-${key}`,
    name: tv(doc.name || key, 'manual', 'medium', assumptions),
    source: 'manual',
    side: tv(doc.side || 'T', 'manual', 'medium'),
    alive: doc.alive !== undefined ? tv(doc.alive, 'manual', 'medium') : tv(null, 'unknown', 'unknown'),
    money: doc.money !== undefined ? tv(doc.money, 'manual', 'medium') : tv(null, 'unknown', 'unknown'),
    equipmentValue: doc.equipmentValue !== undefined ? tv(doc.equipmentValue, 'manual', 'medium') : tv(null, 'unknown', 'unknown'),
    buyTag: doc.buyTag ? tv(String(doc.buyTag).toLowerCase(), 'manual', 'medium') : tv('unknown', 'unknown', 'unknown'),
    ...(Array.isArray(doc.weapons) ? { weapons: tv(doc.weapons.map(name => ({ name })), 'manual', 'medium') } : {})
  }));

  const teamAverageMoney = teamOv?.averageMoney !== undefined
    ? tv(teamOv.averageMoney, 'manual', 'medium', assumptions)
    : unknown();
  const teamEquip = teamOv?.equipmentValue !== undefined
    ? tv(teamOv.equipmentValue, 'manual', 'medium', assumptions)
    : tv(localEquip, 'gsi', 'low', ['only local player observed']);
  const teamBuyTag = teamOv?.buyTag
    ? tv(String(teamOv.buyTag).toLowerCase(), 'manual', 'medium', assumptions)
    : tv(inferredBuyTag, 'inferred', 'low', ['single observed player; team average unknown']);
  if (teamOv?.label) {
    teamAverageMoney.assumptions = [...(teamAverageMoney.assumptions || []), `label: ${teamOv.label}`];
  }
  const team = {
    side: tv('T', 'gsi', 'high'),
    players: [localTeamPlayer, ...extraTeamPlayers],
    knownPlayers: tv(1 + extraTeamPlayers.length, 'gsi', 'high'),
    unknownSlots: tv(Math.max(0, 4 - extraTeamPlayers.length), 'inferred', 'medium', [
      'standard 5-player team; live GSI does not expose teammates without observer/allplayers sections'
    ]),
    averageMoney: teamAverageMoney,
    equipmentValue: teamEquip,
    buyTag: teamBuyTag
  };
  if (teamOv?.label) team.label = String(teamOv.label);

  const enemyEstimatesUnknown = {
    buyTag: tv('unknown', 'unknown', 'unknown'),
    averageMoney: unknown(),
    equipmentValue: unknown(),
    assumptions: ['live GSI does not expose enemy economy; add a manual estimate to feed calculations'],
    feedsInto: ['suggestions', 'projection']
  };
  let enemyTeam;
  let enemyEstimates;
  if (enemyOv) {
    const enemyAssumptions = ['manual enemy estimate; not observed from GSI', ...assumptions];
    const enemyKnown = enemyOv.averageMoney !== undefined || enemyOv.equipmentValue !== undefined || enemyOv.buyTag !== undefined;
    const enemyMoney = enemyOv.averageMoney !== undefined ? tv(enemyOv.averageMoney, 'manual', 'medium', enemyAssumptions) : unknown();
    const enemyEquip = enemyOv.equipmentValue !== undefined ? tv(enemyOv.equipmentValue, 'manual', 'medium', enemyAssumptions) : unknown();
    const enemyBuy = enemyOv.buyTag ? tv(String(enemyOv.buyTag).toLowerCase(), 'manual', 'medium', enemyAssumptions) : tv('unknown', 'unknown', 'unknown');
    enemyTeam = {
      known: tv(!!enemyKnown, enemyKnown ? 'manual' : 'unknown', enemyKnown ? 'medium' : 'unknown'),
      estimatedAverageMoney: enemyMoney,
      estimatedEquipmentValue: enemyEquip,
      buyTag: enemyBuy,
      players: Array.isArray(enemyOv.players)
        ? enemyOv.players
        : enemyOv.players && typeof enemyOv.players === 'object'
          ? Object.entries(enemyOv.players).map(([key, doc]) => ({
              steamId: `enemy-${key}`,
              name: tv(doc.name || key, 'manual', 'medium'),
              source: 'manual',
              side: tv(doc.side || 'CT', 'manual', 'medium'),
              alive: doc.alive !== undefined ? tv(doc.alive, 'manual', 'medium') : unknown(),
              money: doc.money !== undefined ? tv(doc.money, 'manual', 'medium') : unknown(),
              equipmentValue: doc.equipmentValue !== undefined ? tv(doc.equipmentValue, 'manual', 'medium') : unknown(),
              buyTag: doc.buyTag ? tv(String(doc.buyTag).toLowerCase(), 'manual', 'medium') : tv('unknown', 'unknown', 'unknown')
            }))
          : []
    };
    if (enemyOv.label) enemyTeam.label = String(enemyOv.label);
    if (enemyOv.side) enemyTeam.side = tv(String(enemyOv.side).toUpperCase(), 'manual', 'medium');
    enemyEstimates = {
      buyTag: enemyBuy,
      averageMoney: enemyMoney,
      equipmentValue: enemyEquip,
      assumptions: enemyAssumptions,
      feedsInto: ['suggestions', 'projection']
    };
  } else {
    enemyTeam = {
      known: tv(false, 'unknown', 'unknown'),
      estimatedAverageMoney: unknown(),
      estimatedEquipmentValue: unknown(),
      buyTag: tv('unknown', 'unknown', 'unknown'),
      players: []
    };
    enemyEstimates = enemyEstimatesUnknown;
  }

  const lossIncome = 1900;
  const winIncome = 3250;
  const nextRound = 9;
  const projection = {
    nextRound: {
      roundNumber: tv(nextRound, 'rules', 'high'),
      isHalfStart: tv(false, 'rules', 'high'),
      startMoney: unknown(['half-start reset money follows rules']),
      ifWin: {
        outcome: 'win',
        side: tv('T', 'gsi', 'high'),
        totalMoney: tv(localMoney + winIncome, 'inferred', 'medium', [
          'uses current GSI money + projected income; unknown kill awards excluded'
        ]),
        lines: [
          {
            code: 'win.round',
            label: 'Round win (elimination/time)',
            amount: tv(winIncome, 'rules', 'high'),
            assumptions: ['assumes elimination/time win; objective win pays 3500']
          }
        ],
        assumptions: ['kill awards/plant/defuse not observable from live GSI in slice 1']
      },
      ifLoss: {
        outcome: 'loss',
        side: tv('T', 'gsi', 'high'),
        totalMoney: tv(localMoney + lossIncome, 'inferred', 'medium', [
          'uses current GSI money + projected loss income'
        ]),
        lines: [
          {
            code: 'loss.bonus',
            label: 'Loss bonus',
            amount: tv(lossIncome, 'inferred', 'medium'),
            assumptions: ['first loss of the half pays the $1,900 override']
          }
        ],
        assumptions: ['assumes loss with no plant/defuse context; CT team kill bonus not projected']
      },
      expected: unknown(['no round outcome observed yet']),
      assumptions: ['projection is a rules-based estimate; unknown kill awards/objective details are called out per line']
    },
    ledger: [
      {
        round: 7,
        winner: tv('CT', 'gsi', 'medium', ['observed from round end/round_wins']),
        localSide: tv('T', 'gsi', 'medium'),
        localOutcome: tv('loss', 'gsi', 'medium'),
        observedMoneyDelta: unknown(),
        estimatedIncome: unknown(),
        notes: ['basic observed ledger entry; full per-player income breakdown follows in slice 2']
      }
    ]
  };

  const recommendationValue = localMoney >= 4000 ? 'full_buy' : localMoney >= 2000 ? 'force_buy' : 'eco_save';
  const suggestions = [
    {
      id: 'team-buy',
      kind: 'buy',
      target: 'team',
      title: 'Team buy guidance',
      recommendation: tv(recommendationValue, 'inferred', 'low', [
        'based on observed local player money/equipment only; teammates unknown'
      ]),
      rationale:
        recommendationValue === 'full_buy'
          ? 'Local player can afford a full buy; teammate economy is unknown.'
          : recommendationValue === 'force_buy'
            ? 'Local player can afford a force buy; teammate and enemy economy are unknown.'
            : 'Local player likely needs to save; teammate and enemy economy are unknown.',
      assumptions: ['teammate and enemy economy unknown'],
      inputs: { enemyBuyTag: observerCopy(enemyEstimates.buyTag) }
    }
  ];

  const unknowns = [
    {
      path: 'team.unknownSlots',
      reason: 'live GSI exposes only the local player by default',
      hint: 'Add manual teammate estimates or enable observer sections'
    }
  ];
  if (!enemyOv) {
    unknowns.unshift({
      path: 'enemyTeam.estimatedAverageMoney',
      reason: 'live GSI does not expose enemy economy',
      hint: 'Add a manual enemy estimate in the live UI'
    });
  }

  const overridesActive = Object.keys(overrides).some(key => ['localPlayer', 'enemyTeam', 'team', 'teammates'].includes(key));
  return {
    rulesetVersion: 'cs2-2025.12',
    protocol: 0,
    engineVersion: '0.1.0',
    sessionId: SESSION_ID,
    seq,
    atMs: now,
    gsi: {
      connected: gsiState.connected,
      lastPayloadAtMs: gsiState.lastPayloadAtMs,
      payloadCount: gsiState.payloadCount,
      payloadAgeMs: gsiState.lastPayloadAtMs ? Math.max(0, now - gsiState.lastPayloadAtMs) : null
    },
    match: {
      map: tv('de_mirage', 'gsi', 'high'),
      mode: tv('competitive', 'gsi', 'high'),
      phase: tv('live', 'gsi', 'high'),
      round: tv(8, 'gsi', 'high'),
      roundPhase: tv('live', 'gsi', 'high'),
      score: { ct: tv(3, 'gsi', 'high'), t: tv(4, 'gsi', 'high') },
      lossStreak: {
        ct: tv(2, 'gsi', 'high', ['from map.team_ct.consecutive_round_losses']),
        t: tv(1, 'gsi', 'high', ['from map.team_t.consecutive_round_losses'])
      },
      winTeam: unknown(),
      bomb: tv('none', 'gsi', 'medium', ['round.bomb is not populated for live players with default sections'])
    },
    localPlayer,
    team,
    enemyTeam,
    projection,
    suggestions,
    enemyEstimates,
    overrides: {
      active: overridesActive,
      updatedAtMs: overridesUpdatedAtMs,
      summary: clone(overrides),
      conflicts
    },
    unknowns,
    warnings: []
  };
}

function observerCopy(value) {
  return clone(value);
}

function gsiStatusView() {
  return { ...gsiState, warnings: [...gsiState.warnings] };
}

function engineStatusView() {
  const result = {
    engineVersion: '0.1.0',
    protocol: 0,
    rulesetVersion: 'cs2-2025.12',
    dataDir,
    gsi: gsiStatusView(),
    session: { currentSessionId: SESSION_ID, sessionCount: 2 },
    warnings: []
  };
  if (envFlag('FAKE_GEGENSCHLAG_LEAK_TOKEN')) {
    result.auth = { token: 'fake-secret-token-12345' };
    result.gsi.token = 'fake-secret-token-12345';
  }
  return result;
}

function sessionList() {
  const now = Date.now();
  return {
    sessions: [
      {
        sessionId: SESSION_ID,
        mapName: 'de_mirage',
        mode: 'competitive',
        createdAtMs: START_MS - 60000,
        updatedAtMs: now,
        lastPayloadAtMs: gsiState.lastPayloadAtMs,
        payloadCount: gsiState.payloadCount,
        roundsSeen: 8,
        localSteamId: LOCAL_STEAMID,
        side: 'T',
        endedAtMs: null,
        rulesetVersion: 'cs2-2025.12',
        engineVersion: '0.1.0'
      },
      {
        sessionId: 'sess-fake-old',
        mapName: 'de_inferno',
        mode: 'competitive',
        createdAtMs: START_MS - 3600000,
        updatedAtMs: START_MS - 2400000,
        lastPayloadAtMs: START_MS - 2400000,
        payloadCount: 412,
        roundsSeen: 24,
        localSteamId: LOCAL_STEAMID,
        side: 'CT',
        endedAtMs: START_MS - 2400000,
        rulesetVersion: 'cs2-2025.12',
        engineVersion: '0.1.0'
      }
    ]
  };
}

function currentSnapshot() {
  if (envFlag('FAKE_GEGENSCHLAG_EMPTY') && !Object.keys(overrides || {}).length) return null;
  return buildSnapshot();
}

function emitEventsAfterGsiStatus() {
  setTimeout(() => {
    const status = gsiStatusView();
    status.payloadCount += 1;
    status.lastPayloadAtMs = Date.now();
    emitEvent('gsi.status', status, ++snapshotSeq);
    gsiState.payloadCount = status.payloadCount;
    gsiState.lastPayloadAtMs = status.lastPayloadAtMs;
    emitEvent('economy.snapshot', buildSnapshot(++snapshotSeq), snapshotSeq);
    emitEvent('warning', { code: 'GSI_CFG_RESTART_NEEDED', message: 'Restart CS2 to load the GSI config' });
  }, 10);
}

function crashOnceIfNeeded() {
  const marker = process.env.FAKE_GEGENSCHLAG_CRASH_ONCE_FILE;
  if (!marker) return false;
  try {
    if (fs.existsSync(marker)) return false;
    fs.writeFileSync(marker, 'crashed');
  } catch {
    return false;
  }
  setTimeout(() => process.exit(9), envNumber('FAKE_GEGENSCHLAG_CRASH_DELAY_MS', 20));
  return true;
}

if (scenario === 'crash-on-start') process.exit(9);
if (process.env.FAKE_GEGENSCHLAG_CRASH_AFTER_MS) {
  setTimeout(() => process.exit(9), envNumber('FAKE_GEGENSCHLAG_CRASH_AFTER_MS', 20));
}
const crashOnceArmed = crashOnceIfNeeded();
if (process.env.FAKE_GEGENSCHLAG_LEAK_TOKEN) process.stderr.write('debug token=fake-secret-token-12345\n');

process.stdin.setEncoding('utf8');
let buffer = '';
process.stdin.on('data', chunk => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (line) handleLine(line);
  }
});
process.stdin.on('end', () => process.exit(0));

function handleLine(line) {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  const { id, method, params = {} } = message;
  dumpRequest(method, params);
  if (scenario === 'silent-after-hello' && method !== 'hello') return;
  if (method === 'hello') {
    if (scenario === 'exit-on-hello') {
      process.exit(7);
      return;
    }
    if (scenario === 'hello-timeout') return;
    if (scenario === 'hello-error') {
      fail(id, 'HELLO_FAILED', 'fake hello failed');
      return;
    }
    if (scenario === 'malformed-hello') process.stdout.write('this is not json\n');
    if (scenario === 'oversized-hello') process.stdout.write(`${'x'.repeat(4096)}\n`);
    if (scenario === 'warning') {
      emitEvent('warning', { code: 'GSI_CFG_RESTART_NEEDED', message: 'Restart CS2 to load the GSI config' }, 1);
    }
    const features = (
      process.env.FAKE_GEGENSCHLAG_FEATURES ||
      'gsi,sessions,economy-ledger,suggestions,manual-overrides,vision-stub'
    )
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);
    const result = {
      engine: 'gegenschlag-engine',
      engineVersion: '0.1.0',
      protocol: 0,
      rulesetVersion: 'cs2-2025.12',
      features,
      modes: ['live']
    };
    if (crashOnceArmed) {
      ok(id, result);
      return;
    }
    if (scenario === 'crash-after-hello') {
      ok(id, result);
      setTimeout(() => process.exit(9), 15);
      return;
    }
    const delay = envNumber('FAKE_GEGENSCHLAG_HELLO_DELAY_MS', scenario === 'slow-hello' ? 500 : 0);
    if (delay > 0) setTimeout(() => ok(id, result), delay);
    else ok(id, result);
    return;
  }
  if (maybeFail(id, method)) return;
  if (method === 'engine.status') {
    ok(id, engineStatusView());
    return;
  }
  if (method === 'gsi.status') {
    const result = gsiStatusView();
    ok(id, result);
    if (scenario === 'events') emitEventsAfterGsiStatus();
    return;
  }
  if (method === 'gsi.configure') {
    const nextPort = params.port === undefined || params.port === null ? configureState.port : Number(params.port);
    if (!Number.isInteger(nextPort) || nextPort < 0 || nextPort > 65535) {
      fail(id, 'INVALID_REQUEST', 'port must be 1..65535');
      return;
    }
    const next = {
      port: nextPort || configureState.port,
      observerMode: params.observerMode === undefined ? configureState.observerMode : !!params.observerMode,
      cs2Dir: params.cs2Dir ?? configureState.cs2Dir,
      cfgDir: params.cfgDir ?? configureState.cfgDir
    };
    const changed = JSON.stringify(next) !== JSON.stringify(configureState);
    Object.assign(configureState, next);
    gsiState.port = next.port;
    gsiState.boundAddr = `127.0.0.1:${next.port}`;
    if (next.cfgDir) gsiState.cfgPath = path.join(next.cfgDir, 'gamestate_integration_Gegenschlag.cfg');
    gsiState.cfgInstalled = true;
    gsiState.cfgMatchesCurrent = true;
    gsiState.requiresCs2Restart = changed;
    if (changed) gsiState.warnings = [{ code: 'GSI_CFG_RESTART_NEEDED', message: 'Restart CS2 to load the GSI config' }];
    ok(id, { ...gsiStatusView(), changed });
    return;
  }
  if (method === 'gsi.uninstall') {
    const removed = gsiState.cfgInstalled;
    gsiState.cfgInstalled = false;
    gsiState.cfgMatchesCurrent = false;
    gsiState.requiresCs2Restart = removed;
    ok(id, { ...gsiStatusView(), removed });
    return;
  }
  if (method === 'economy.getState') {
    ok(id, currentSnapshot());
    return;
  }
  if (method === 'manual.get') {
    ok(id, { sessionId: SESSION_ID, overrides: clone(overrides), updatedAtMs: overridesUpdatedAtMs });
    return;
  }
  if (method === 'manual.set') {
    if (params.overrides === null || params.overrides === undefined) {
      fail(id, 'INVALID_REQUEST', 'overrides is required');
      return;
    }
    if (typeof params.overrides !== 'object' || Array.isArray(params.overrides)) {
      fail(id, 'INVALID_REQUEST', 'overrides must be an object');
      return;
    }
    overrides = clone(params.overrides);
    overridesUpdatedAtMs = Date.now();
    snapshotSeq++;
    ok(id, buildSnapshot(snapshotSeq));
    return;
  }
  if (method === 'manual.clear') {
    overrides = {};
    overridesUpdatedAtMs = Date.now();
    snapshotSeq++;
    ok(id, buildSnapshot(snapshotSeq));
    return;
  }
  if (method === 'session.list') {
    ok(id, sessionList());
    return;
  }
  if (method === 'session.replay') {
    const meta = sessionList().sessions.find(s => s.sessionId === params.sessionId) || sessionList().sessions[0];
    ok(id, {
      sessionId: meta.sessionId,
      meta,
      payloadCount: meta.payloadCount,
      snapshot: buildSnapshot()
    });
    return;
  }
  if (method === 'rules.get') {
    ok(id, { rulesetVersion: 'cs2-2025.12', sources: {}, constants: {}, prices: {}, templates: {} });
    return;
  }
  if (method === 'vision.status') {
    ok(id, { available: false, provider: 'stub', capabilities: [] });
    return;
  }
  if (method === 'shutdown') {
    ok(id, { shuttingDown: true });
    setTimeout(() => process.exit(0), 5);
    return;
  }
  fail(id, 'UNKNOWN_METHOD', `Unknown method: ${method}`);
}
