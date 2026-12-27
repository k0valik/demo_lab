// Real-engine Linux smoke for the DemoLab live Economy integration (no CS2 required).
// Spawns the actual Gegenschlag binary through the DemoLab service/client, configures a temp GSI cfg
// dir + free localhost port, POSTs synthetic GSI fixtures with auth, and exercises snapshot events,
// manual overrides, replay, session files and no-session/historical-session edges.
//
// Usage:
//   DEMOLAB_GEGENSCHLAG_ENGINE=/path/to/gegenschlag-engine \
//   GEGENSCHLAG_GSI_FIXTURES=/path/to/Gegenschlag/fixtures/gsi \
//   node scripts/smoke-gegenschlag.js
//
// Never prints tokens/credentials; temp data/cfg dirs are removed on exit.
const assert = require('assert/strict');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { createGegenschlagService } = require('../src/lib/gegenschlagService');
const EconomyShape = require('../src/renderer/economy-shape');

const DEFAULT_ENGINE = path.join(__dirname, '..', '..', 'Gegenschlag', 'target', 'release', 'gegenschlag-engine');
const SIBLING_FIXTURES = path.join(__dirname, '..', '..', 'Gegenschlag', 'fixtures', 'gsi');
const MIRROR_FIXTURES = path.join(__dirname, '..', 'tests', 'fixtures', 'gegenschlag-gsi');
const enginePath = process.env.DEMOLAB_GEGENSCHLAG_ENGINE || DEFAULT_ENGINE;
const fixturesDir =
  process.env.GEGENSCHLAG_GSI_FIXTURES || (fs.existsSync(path.join(SIBLING_FIXTURES, 'live_player.json')) ? SIBLING_FIXTURES : MIRROR_FIXTURES);
// Strict default requires the pinned slice-6 engine (session.smooth + economy-smoothing). Set
// DEMOLAB_SMOKE_ALLOW_PRE_SLICE6=1 only for an older local binary (explicit skip below).
const allowPreSlice6 = process.env.DEMOLAB_SMOKE_ALLOW_PRE_SLICE6 === '1';

function waitFor(predicate, { timeoutMs = 5000, intervalMs = 20 } = {}) {
  return new Promise((resolve, reject) => {
    const until = Date.now() + timeoutMs;
    const tick = () => {
      try {
        const value = predicate();
        if (value) {
          resolve(value);
          return;
        }
      } catch {}
      if (Date.now() > until) {
        reject(new Error('smoke waitFor timed out'));
        return;
      }
      setTimeout(tick, intervalMs);
    };
    tick();
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function postGsi(port, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: '/',
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) }
      },
      res => {
        let out = '';
        res.on('data', chunk => (out += chunk));
        res.on('end', () => resolve({ status: res.statusCode, body: out }));
      }
    );
    req.on('error', reject);
    req.end(data);
  });
}

function assertNoTokenIn(value, token, label) {
  assert.equal(JSON.stringify(value).includes(token), false, `${label} must not contain the GSI token`);
}

async function waitForAsync(predicate, { timeoutMs = 8000, intervalMs = 30 } = {}) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await predicate();
    if (value) return value;
    if (Date.now() > until) throw new Error('smoke async waitFor timed out');
    await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
}

async function runMultiPayloadSmoke() {
  const multiFile = path.join(fixturesDir, 'multi_round_session.jsonl');
  if (!fs.existsSync(multiFile)) {
    console.log('SKIP multi-payload fixture missing');
    return;
  }
  const payloads = fs
    .readFileSync(multiFile, 'utf8')
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => JSON.parse(line));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-gg-multi-'));
  const dataDir = path.join(root, 'data');
  const csgoDir = path.join(root, 'cs2', 'game', 'csgo');
  fs.mkdirSync(path.join(csgoDir, 'cfg'), { recursive: true });
  const port = await freePort();
  const events = [];
  const logs = [];
  const svc = createGegenschlagService({
    getSettings: () => ({ gegenschlagEnginePath: '', economyLive: { gsiPort: port } }),
    getEnv: () => ({ cs2Dir: path.join(root, 'cs2'), csgoDir }),
    getUserData: () => dataDir,
    getAppVersion: () => '1.0.1',
    log: (...parts) => logs.push(parts.join(' ')),
    emit: (channel, payload) => events.push({ channel, payload })
  });
  try {
    const started = await svc.start();
    assert.equal(started.phase, 'running');
    const cfg = await svc.configureGsi({ port, observerMode: false });
    assert.equal(cfg.cfgInstalled, true);
    const gsiSettings = JSON.parse(fs.readFileSync(path.join(dataDir, 'gegenschlag', 'gsi.json'), 'utf8'));
    const token = gsiSettings.token;
    for (const payload of payloads) {
      const response = await postGsi(port, { ...payload, auth: { token } });
      assert.equal(response.status, 200);
    }
    const sessionsResult = await waitForAsync(async () => {
      const list = await svc.sessionList();
      const listPayloads = list.sessions.reduce((sum, session) => sum + (session.payloadCount || 0), 0);
      return list.sessions.length >= 2 && listPayloads >= payloads.length ? list : null;
    });
    const mainSession = sessionsResult.sessions.find(session => session.payloadCount > 1);
    assert.ok(mainSession, 'multi-payload game session exists');
    assert.equal(mainSession.payloadCount, payloads.length - 1, 'warmup-after-gameover payload starts a new session boundary');
    assert.ok(mainSession.roundsSeen >= 8, 'multi-round transitions recorded');
    await waitForAsync(() => Promise.resolve(events.some(event => event.payload.type === 'snapshot')));
    const liveState = await svc.getState({});
    assert.ok(liveState.sessionId, 'newest session has live state');
    const replay1 = await svc.sessionReplay({ sessionId: mainSession.sessionId });
    const replay2 = await svc.sessionReplay({ sessionId: mainSession.sessionId });
    assert.equal(replay1.payloadCount, mainSession.payloadCount);
    assert.equal(replay1.frames.length, mainSession.payloadCount);
    assert.equal(replay1.summary.frames, mainSession.payloadCount);
    assert.ok(replay1.rounds.length >= 5, 'multi-round ledger history populated from payload transitions');
    assert.ok(replay1.snapshot.projection.ledger.length >= 5);
    assert.equal(replay1.snapshot.localPlayer.loadout.actual.tag.length > 0, true, 'loadout actual tag present');
    assert.equal(replay1.snapshot.localPlayer.loadout.affordability.tag.length > 0, true, 'affordability tag present');
    assert.equal(replay1.snapshot.team.buyMetrics.knownPlayers >= 1, true);
    assert.equal(replay1.snapshot.enemyTeam.priors.buyTag.source, 'inferred');
    assert.equal(replay1.snapshot.enemyEstimates.priors.buyTag.value.length > 0, true);
    const ids = replay1.snapshot.suggestions.map(item => item.id);
    assert.ok(ids.includes('team-buy') && ids.includes('team-drop') && ids.includes('team-force'), 'slice 2 suggestion cards present');
    assert.ok(replay1.snapshot.projection.summary.roundsRecorded.value >= 5);
    const shaped = EconomyShape.shapeSnapshot(replay1.snapshot);
    assert.equal(shaped.roundHistory.length, replay1.rounds.length);
    assert.ok(shaped.suggestions.length >= 3);
    assert.ok(shaped.enemyEstimates[0].priors);
    const shapedReplay = EconomyShape.shapeReplay(replay1);
    assert.equal(shapedReplay.frames.length, replay1.frames.length);
    assert.equal(shapedReplay.rounds.length, replay1.rounds.length);

    // Deterministic replay: repeated replays of stored payloads produce identical results.
    assert.deepEqual(JSON.parse(JSON.stringify(replay1.snapshot)), JSON.parse(JSON.stringify(replay2.snapshot)));
    assert.deepEqual(JSON.parse(JSON.stringify(replay1.summary)), JSON.parse(JSON.stringify(replay2.summary)));
    assert.deepEqual(JSON.parse(JSON.stringify(replay1.frames)), JSON.parse(JSON.stringify(replay2.frames)));
    assert.deepEqual(JSON.parse(JSON.stringify(replay1.events)), JSON.parse(JSON.stringify(replay2.events)));
    assert.deepEqual(JSON.parse(JSON.stringify(replay1.rounds)), JSON.parse(JSON.stringify(replay2.rounds)));
    assert.ok(replay1.events.some(event => event.type === 'session.created'));
    assert.ok(replay1.events.some(event => event.type === 'round.recorded'));
    assert.ok(replay1.events.some(event => event.type === 'half.start'));
    assert.ok(replay1.events.some(event => event.type === 'session.ended'));

    const sessionDir = path.join(dataDir, 'gegenschlag', 'sessions', mainSession.sessionId);
    const payloadLines = fs
      .readFileSync(path.join(sessionDir, 'payloads.ndjson'), 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean);
    assert.equal(payloadLines.length, mainSession.payloadCount);
    const eventsFile = fs
      .readFileSync(path.join(sessionDir, 'events.ndjson'), 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map(line => JSON.parse(line));
    assert.ok(eventsFile.some(event => event.type === 'session.created'));
    assert.ok(eventsFile.some(event => event.type === 'round.recorded'));
    assert.ok(eventsFile.some(event => event.type === 'half.start'));
    assert.equal(eventsFile.filter(event => event.type === 'payload.received').length, mainSession.payloadCount);
    assert.deepEqual(
      replay1.events.map(event => event.type),
      eventsFile.map(event => event.type),
      'events.ndjson is recomputable from stored payloads'
    );
    const roundEvents = replay1.events.filter(event => event.type === 'round.recorded').length;
    assert.ok(roundEvents >= 5, 'round.recorded transitions derived from payloads');

    // Slice 6: saved-session post-match smoothing + session.replay.postMatchSmoothing.
    try {
      const targetSide = replay1.snapshot.localPlayer.side.value || 'CT';
      const smoothRequest = {
        sessionId: mainSession.sessionId,
        side: targetSide,
        rounds: { from: 1, to: Math.min(4, replay1.rounds.length) },
        options: {
          playerMode: 'auto',
          playerAttribution: 'observed',
          causalPrior: 'prefix',
          useRawSnapshots: true,
          useLedgerObservations: true,
          includeManualObservations: true
        },
        config: { useIntervalCalibration: true, playerParticles: 64, playerTrajectories: 64 }
      };
      const smooth1 = await svc.sessionSmooth(smoothRequest);
      assert.equal(smooth1.sessionId, mainSession.sessionId);
      assert.equal(smooth1.postMatch, true);
      assert.equal(smooth1.causal, false);
      assert.equal(smooth1.deterministic, true);
      assert.ok(['CT', 'T'].includes(smooth1.side));
      assert.equal(typeof smooth1.method, 'string');
      assert.ok(smooth1.method.length > 0);
      assert.equal(typeof smooth1.playerMode, 'boolean');
      assert.equal(typeof smooth1.exactPlayerCaps, 'boolean');
      assert.ok(Array.isArray(smooth1.roster));
      assert.ok(Number.isInteger(smooth1.knownPlayers) && smooth1.knownPlayers >= 0 && smooth1.knownPlayers <= 5);
      assert.ok(Number.isInteger(smooth1.unknownSlots) && smooth1.unknownSlots >= 0 && smooth1.unknownSlots <= 5);
      assert.ok(Array.isArray(smooth1.segments) && smooth1.segments.length >= 1);
      assert.equal(smooth1.selection.mode, 'range');
      assert.ok(Array.isArray(smooth1.availableRounds) && smooth1.availableRounds.length >= 1);
      assert.ok(Array.isArray(smooth1.rounds) && smooth1.rounds.length >= 1);
      assert.ok(smooth1.rounds.every(round => round.postMatch === true && round.causal === false));
      for (const round of smooth1.rounds) {
        for (const field of ['preBuyMoney', 'postBuyMoney', 'spent', 'endCash']) {
          assert.ok(round[field].low <= round[field].point && round[field].point <= round[field].high, `smooth band ${field} ordered`);
          assert.ok(round[field].low >= 0 && round[field].high <= 80000, `team band ${field} physical clamp`);
        }
        for (const player of round.players || []) {
          for (const field of ['preBuyMoney', 'postBuyMoney', 'spent', 'endCash']) {
            assert.ok(player[field].low >= 0 && player[field].high <= 16000, `player band ${field} exact cap`);
          }
          assert.equal(typeof player.unknownSlot, 'boolean');
        }
      }
      assert.ok(smooth1.versions && smooth1.versions.rulesetVersion);
      assert.ok(smooth1.evidence && Array.isArray(smooth1.evidence.sources));
      assert.ok(Array.isArray(smooth1.assumptions) && smooth1.assumptions.length >= 1);
      assert.ok(Array.isArray(smooth1.unknowns));
      const shapedSmooth = EconomyShape.shapeSessionSmoothResult(smooth1);
      assert.equal(shapedSmooth.nonCausal, true);
      assert.equal(shapedSmooth.deterministic, true);
      assert.equal(shapedSmooth.causal, false);
      assert.ok(shapedSmooth.rounds.length >= 1);
      const smooth2 = await svc.sessionSmooth(smoothRequest);
      assert.deepEqual(JSON.parse(JSON.stringify(smooth1)), JSON.parse(JSON.stringify(smooth2)), 'session.smooth is deterministic');
      const replaySmooth = await svc.sessionReplay({ sessionId: mainSession.sessionId });
      assert.ok(replaySmooth.postMatchSmoothing && replaySmooth.postMatchSmoothing.available === true, 'replay postMatchSmoothing summary available');
      assert.equal(replaySmooth.postMatchSmoothing.postMatch, true);
      assert.equal(replaySmooth.postMatchSmoothing.causal, false);
      assert.ok(replaySmooth.postMatchSmoothing.roundCount >= 1);
      assert.ok(replaySmooth.postMatchSmoothing.latestRound);
      const shapedReplaySmooth = EconomyShape.shapeReplay(replaySmooth).postMatchSmoothing;
      assert.equal(shapedReplaySmooth.available, true);
      assert.equal(shapedReplaySmooth.nonCausal, true);
      assertNoTokenIn(smooth1, token, 'session.smooth result');
      assertNoTokenIn(replaySmooth.postMatchSmoothing, token, 'replay postMatchSmoothing summary');
      await assert.rejects(
        () => svc.sessionSmooth({ sessionId: mainSession.sessionId, rounds: { from: 9999, to: 9999 } }),
        error => error.code === 'INVALID_REQUEST'
      );
      await assert.rejects(
        () => svc.sessionSmooth({ sessionId: mainSession.sessionId, options: { playerMode: 'magic' } }),
        error => error.code === 'INVALID_REQUEST'
      );
      // Request validation/IPC normalizer rejects credential-like extras before the engine.
      await assert.rejects(
        () => svc.sessionSmooth({ sessionId: mainSession.sessionId, token: 'should-not-pass' }),
        error => error.code === 'INVALID_REQUEST'
      );
      console.log(
        `PASS saved-session post-match smoothing session.smooth (${shapedSmooth.rounds.length} rounds, ${shapedSmooth.method}, ${shapedSmooth.knownPlayers} known / ${shapedSmooth.unknownSlots} unknown slots, deterministic) + replay postMatchSmoothing summary`
      );
    } catch (error) {
      if (!allowPreSlice6) throw error;
      console.log(`SKIP slice-6 session.smooth/replay smoothing checks on pre-slice6 binary: ${error.message}`);
    }
    assertNoTokenIn(liveState, token, 'multi-payload live snapshot');
    assertNoTokenIn(replay1, token, 'multi-payload replay');
    assert.equal(fs.readFileSync(path.join(sessionDir, 'payloads.ndjson'), 'utf8').includes(token), false);
    assert.equal(fs.readFileSync(path.join(sessionDir, 'events.ndjson'), 'utf8').includes(token), false);
    assert.equal(fs.readFileSync(path.join(csgoDir, 'cfg', 'gamestate_integration_Gegenschlag.cfg'), 'utf8').includes(token), true);
    console.log(
      `PASS multi-payload round transitions (${payloads.length} payloads -> ${sessionsResult.sessions.length} sessions, main ${mainSession.payloadCount} frames / ${replay1.rounds.length} rounds / ${roundEvents} round.recorded, deterministic replay + events.ndjson recomputable)`
    );
  } finally {
    await svc.stop({ timeoutMs: 1000 }).catch(() => {});
    fs.rmSync(root, { recursive: true, force: true });
  }
}

async function main() {
  if (!fs.existsSync(enginePath)) throw new Error(`Gegenschlag engine binary not found: ${enginePath}`);
  if (!fs.existsSync(path.join(fixturesDir, 'live_player.json'))) {
    throw new Error(`Gegenschlag GSI fixtures not found: ${fixturesDir}`);
  }
  const liveFixture = JSON.parse(fs.readFileSync(path.join(fixturesDir, 'live_player.json'), 'utf8'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-gg-smoke-'));
  const dataDir = path.join(root, 'data');
  const csgoDir = path.join(root, 'cs2', 'game', 'csgo');
  fs.mkdirSync(path.join(csgoDir, 'cfg'), { recursive: true });
  const port = await freePort();
  const events = [];
  const logs = [];
  const savedEnv = process.env.DEMOLAB_GEGENSCHLAG_ENGINE;
  process.env.DEMOLAB_GEGENSCHLAG_ENGINE = enginePath;
  const svc = createGegenschlagService({
    getSettings: () => ({ gegenschlagEnginePath: '', economyLive: { gsiPort: port } }),
    getEnv: () => ({ cs2Dir: path.join(root, 'cs2'), csgoDir }),
    getUserData: () => dataDir,
    getAppVersion: () => '1.0.1',
    log: (...parts) => logs.push(parts.join(' ')),
    emit: (channel, payload) => events.push({ channel, payload })
  });

  try {
    // 1) Hello/status and no-payload/no-session edges.
    const started = await svc.start();
    assert.equal(started.phase, 'running');
    assert.equal(started.hello.engine, 'gegenschlag-engine');
    assert.equal(started.hello.protocol, 0);
    assert.equal(started.hello.rulesetVersion, 'cs2-2025.12');
    assert.equal(started.gsi.running, true);
    assert.equal(started.gsi.connected, false);
    assert.equal(started.gsi.sessionId, null);
    for (const feature of ['gsi', 'sessions', 'economy-ledger', 'suggestions', 'manual-overrides', 'vision-stub', 'rules-parity', 'replay-frames', 'enemy-priors', 'calibration', 'obs-capture', 'economy-foundation', 'economy-forecast', 'economy-observations', 'economy-adaptive']) {
      assert.ok(started.hello.features.includes(feature), `hello.features includes ${feature}`);
    }
    if (!allowPreSlice6) {
      assert.ok(started.hello.features.includes('economy-smoothing'), 'hello.features includes economy-smoothing (pinned slice-6 engine required)');
    }
    assert.equal(started.engine.calibration.version, 'calibration-2025.12');
    assert.equal(started.engine.calibration.source, 'builtin');
    assert.equal(started.engine.retention.maxSessions, null);
    assert.equal(await svc.getState({}), null);
    const preManual = await svc.manualGet({});
    assert.equal(preManual.sessionId, null);
    assert.deepEqual(preManual.overrides, {});
    assert.equal(preManual.snapshot, null);
    await assert.rejects(() => svc.manualSet({ overrides: { localPlayer: { money: 4000 } } }), /no active session/);
    await assert.rejects(() => svc.manualClear({}), /no active session/);
    console.log('PASS hello/status + no-payload edges');

    // 2) Configure GSI cfg in temp dir and verify cfg/config status.
    const configured = await svc.configureGsi({ port, observerMode: true });
    assert.equal(configured.running, true);
    assert.equal(configured.port, port);
    assert.equal(configured.observerMode, true);
    assert.equal(configured.cfgInstalled, true);
    assert.equal(configured.cfgMatchesCurrent, true);
    assert.equal(configured.cfgPath, path.join(csgoDir, 'cfg', 'gamestate_integration_Gegenschlag.cfg'));
    assert.equal(path.basename(configured.cfgPath), 'gamestate_integration_Gegenschlag.cfg');
    assert.equal(fs.existsSync(path.join(csgoDir, 'cfg', 'gamestate_integration_demolab.cfg')), false);
    const cfgBytes = fs.readFileSync(configured.cfgPath);
    assert.notEqual(cfgBytes[0], 0xef, 'cfg must have no UTF-8 BOM');
    const cfgText = cfgBytes.toString('utf8');
    assert.ok(cfgText.includes(`http://127.0.0.1:${port}/`));
    assert.ok(cfgText.includes('allplayers_id') && cfgText.includes('"bomb"'), 'observer mode writes spectator sections');
    const trainingCfg = path.join(csgoDir, 'cfg', 'gamestate_integration_demolab.cfg');
    fs.writeFileSync(trainingCfg, 'sentinel training cfg\n');
    const gsiSettings = JSON.parse(fs.readFileSync(path.join(dataDir, 'gegenschlag', 'gsi.json'), 'utf8'));
    const token = gsiSettings.token;
    assert.equal(typeof token, 'string');
    assert.ok(token.length >= 16);
    assert.ok(cfgText.includes(token), 'local cfg must contain the generated auth token');
    const uninstalled = await svc.uninstallGsi();
    assert.equal(uninstalled.removed, true);
    assert.equal(uninstalled.cfgInstalled, false);
    assert.equal(uninstalled.cfgMatchesCurrent, false);
    assert.equal(uninstalled.requiresCs2Restart, true);
    assert.equal(fs.existsSync(configured.cfgPath), false, 'uninstall removes only the unique Gegenschlag cfg');
    assert.equal(fs.readFileSync(trainingCfg, 'utf8').includes('sentinel training cfg'), true, 'training GSI cfg untouched');
    const reconfigured = await svc.configureGsi({ port, observerMode: true });
    assert.equal(reconfigured.cfgInstalled, true);
    assert.equal(reconfigured.cfgMatchesCurrent, true);
    assert.equal(reconfigured.observerMode, true);
    assert.equal(fs.existsSync(trainingCfg), true, 'training GSI cfg still untouched after repair');
    console.log('PASS gsi.configure/gsi.uninstall (observer sections, unique cfg, training cfg untouched, no BOM, loopback URI)');

    // 3) Wrong/missing auth is rejected without creating a session.
    const rejected = await postGsi(port, { ...liveFixture, auth: { token: 'wrong-token' } });
    assert.equal(rejected.status, 403);
    assert.equal(await svc.getState({}), null);
    const gsiAfterReject = await svc.client.gsiStatus({});
    assert.equal(gsiAfterReject.payloadCount, 0);
    assert.equal(gsiAfterReject.sessionId, null);
    console.log('PASS wrong auth rejected without state pollution');

    // 4) Send synthetic live GSI payload -> snapshot event + effective state.
    const accepted = await postGsi(port, { ...liveFixture, auth: { token } });
    assert.equal(accepted.status, 200);
    await waitFor(() => events.some(e => e.payload.type === 'snapshot' && e.payload.snapshot));
    const snapEvent = events.filter(e => e.payload.type === 'snapshot' && e.payload.snapshot).at(-1).payload.snapshot;
    const state = await svc.getState({});
    const sessionId = state.sessionId;
    assert.equal(snapEvent.sessionId, sessionId);
    assert.ok(/^[A-Za-z0-9_-]+$/.test(sessionId));
    assert.equal(state.match.map.value, 'de_dust2');
    assert.equal(state.localPlayer.name.value, 'alice');
    assert.equal(state.localPlayer.money.value, 3500);
    assert.equal(state.localPlayer.money.source, 'gsi');
    assert.equal(state.localPlayer.equipmentValue.value, 5000);
    assert.equal(state.localPlayer.buyTag.value, 'full');
    assert.equal(state.localPlayer.buyTag.source, 'inferred');
    assert.equal(state.localPlayer.buyTag.confidence, 'low');
    assert.equal(state.localPlayer.defuseKit.value, true);
    assert.equal(state.team.label.value, null);
    assert.equal(state.team.weapons.value, null);
    assert.equal(state.team.unknownSlots.value, 4);
    assert.equal(state.enemyTeam.known.value, false);
    assert.equal(state.enemyTeam.side.value, null);
    assert.equal(state.enemyEstimates.buyTag.value, null);
    assert.equal(state.projection.nextRound.roundNumber.value, 6);
    assert.equal(state.projection.nextRound.ifWin.totalMoney.value, 6750);
    assert.equal(state.projection.nextRound.ifLoss.totalMoney.value, 4900);
    const buySuggestion = state.suggestions.find(s => s.id === 'team-buy');
    assert.equal(buySuggestion.recommendation.value, 'half_buy');
    assert.equal(buySuggestion.recommendation.source, 'inferred');
    assert.equal(buySuggestion.recommendation.confidence, 'medium');
    const dropSuggestion = state.suggestions.find(s => s.id === 'team-drop');
    assert.equal(dropSuggestion.recommendation.value, null);
    assert.ok(state.unknowns.some(u => u.path === 'enemyTeam.estimatedAverageMoney'));
    assert.ok(state.unknowns.some(u => u.path === 'team.unknownSlots'));
    const gsiStatus = await svc.client.gsiStatus({});
    assert.equal(gsiStatus.connected, true);
    assert.equal(gsiStatus.payloadCount, 1);
    assert.equal(gsiStatus.sessionId, sessionId);

    const shaped = EconomyShape.shapeSnapshot(state);
    assert.equal(shaped.local.label, 'alice');
    assert.equal(shaped.local.money, 3500);
    assert.equal(shaped.local.buyTag, 'full');
    assert.equal(shaped.local.info.source, 'gsi');
    assert.equal(shaped.local.fields.buyTag.source, 'inferred');
    assert.equal(shaped.local.fields.buyTag.confidence, 'low');
    assert.equal(shaped.friendly.side, 'CT');
    assert.equal(shaped.enemy.side, 'T');
    assert.equal(shaped.enemy.knownEconomy, false);
    assert.equal(shaped.suggestions[0].recommendation, 'half_buy');
    assert.equal(shaped.suggestions[0].info.source, 'inferred');
    assert.equal(shaped.suggestions[0].info.confidence, 'medium');
    assert.equal(shaped.projection.nextRound.ifWin.totalMoney, 6750);
    assert.equal(shaped.projection.nextRound.ifLoss.totalMoney, 4900);

    const sessionDir = path.join(dataDir, 'gegenschlag', 'sessions', sessionId);
    for (const file of ['meta.json', 'payloads.ndjson', 'latest.json', 'events.ndjson']) {
      assert.equal(fs.existsSync(path.join(sessionDir, file)), true, `session file ${file} exists`);
    }
    const meta = JSON.parse(fs.readFileSync(path.join(sessionDir, 'meta.json'), 'utf8'));
    assert.equal(meta.mapName, 'de_dust2');
    assert.equal(meta.payloadCount, 1);
    assert.equal(meta.endedAtMs, null);
    const payloadLog = fs.readFileSync(path.join(sessionDir, 'payloads.ndjson'), 'utf8');
    assert.equal(payloadLog.includes(token), false, 'persisted raw payloads strip auth token');
    assert.equal(JSON.parse(payloadLog.trim().split('\n')[0]).raw.auth, undefined);
    console.log('PASS synthetic GSI POST -> snapshot event, provenance, session files');

    // 4a) Generic economy foundation: strategy/estimate/forecast/observe/smooth (slice 5).
    assert.equal(started.economyFeatures.foundation, true, 'pinned engine advertises economy-foundation');
    const strategyInfo = await svc.economyStrategy({});
    assert.equal(typeof strategyInfo.defaultEstimator, 'string');
    assert.ok(Array.isArray(strategyInfo.estimators) && strategyInfo.estimators.length >= 1);
    const estimate = await svc.economyEstimate({ subjects: ['ownTeam', 'enemyTeam', 'localPlayer'], strategy: 'generic-rules' });
    assert.ok(estimate.estimates.length >= 1, 'generic estimates returned');
    const shapedEstimate = EconomyShape.shapeEstimateResult(estimate);
    assert.ok(shapedEstimate.estimates[0].metrics.some(metric => metric.key === 'preBuyMoney' && metric.hasInterval));
    const allowPreIter2 = process.env.DEMOLAB_SMOKE_ALLOW_PRE_ITER2 === '1';
    let forecast;
    try {
      forecast = await svc.economyForecast({
        subjects: ['ownTeam', 'enemyTeam'],
        options: {
          horizon: 2,
          includeNextBuy: true,
          futureOutcomeModel: 'calibrated',
          expectedIntervalMode: 'quantile_mixture',
          useForecastIntervalCalibration: true
        }
      });
      assert.equal(forecast.forecasts[0].horizon, 2);
      assert.ok(Array.isArray(forecast.forecasts[0].horizonSteps) && forecast.forecasts[0].horizonSteps.length === 2);
      const calibratedForecast = EconomyShape.shapeForecastResult(forecast).forecasts[0];
      assert.equal(calibratedForecast.outcomeModelVersion, 'future-outcome-2025.12.2');
      assert.equal(calibratedForecast.calibrationMetadata.intervalMode, 'quantile_mixture');
      assert.ok(calibratedForecast.sixClassOutcome.classes.length === 6);
      assert.ok(calibratedForecast.sixClassOutcome.isCalibrated, 'calibrated branches marked calibrated_prior');
      assert.ok(calibratedForecast.hasPlantedEliminationBranch || calibratedForecast.hasUnplantedEliminationBranch, 'planted/unplanted elimination branch present');
      assert.ok(calibratedForecast.horizonSteps.every(step => step.sixClassOutcome.classes.length === 6));
      const speculativeForecast = await svc.economyForecast({
        subjects: ['enemyTeam'],
        options: {
          horizon: 1,
          includeNextBuy: true,
          futureOutcomeModel: 'speculative',
          defaultWinProbability: 0.55,
          defaultObjectiveProbability: 0.3
        }
      });
      const shapedSpeculative = EconomyShape.shapeForecastResult(speculativeForecast).forecasts[0];
      assert.equal(shapedSpeculative.outcomeModelVersion, '');
      assert.ok(shapedSpeculative.isSpeculative, 'speculative default mode stays explicitly speculative');
      const envelopeForecast = await svc.economyForecast({
        subjects: ['enemyTeam'],
        options: {
          horizon: 1,
          includeNextBuy: true,
          futureOutcomeModel: 'calibrated',
          expectedIntervalMode: 'envelope',
          useForecastIntervalCalibration: false
        }
      });
      const shapedEnvelope = EconomyShape.shapeForecastResult(envelopeForecast).forecasts[0];
      assert.equal(shapedEnvelope.calibrationMetadata.intervalMode, 'envelope');
      assert.equal(shapedEnvelope.calibrationMetadata.intervalCalibrated, false);
    } catch (error) {
      if (!allowPreIter2) throw error;
      console.log(`SKIP iteration3/4 calibrated forecast checks on pre-iteration4 binary: ${error.message}`);
      forecast = await svc.economyForecast({
        subjects: ['ownTeam', 'enemyTeam'],
        options: { horizon: 1, defaultWinProbability: 0.5, defaultObjectiveProbability: 0.3 }
      });
      assert.equal(forecast.forecasts[0].horizon, 1);
    }
    assert.ok(EconomyShape.shapeForecastResult(forecast).forecasts[0].branches.length >= 1);
    const observe = await svc.economyObserve({
      batches: [
        {
          batchId: `smoke-obs-${Date.now()}`,
          round: 5,
          moment: 'freeze_end',
          observedAtMs: Date.now(),
          source: 'vision',
          channel: 'gsi_scoreboard',
          confidence: 0.9,
          observations: [
            {
              type: 'scoreboardRow',
              moment: 'freeze_end',
              playerId: 'smoke-e1',
              name: 'smoke-enemy',
              side: 'T',
              money: 2400,
              equipmentValue: 3200,
              preBuyMoney: 3500,
              spent: 1100,
              source: 'vision',
              confidence: 0.9
            }
          ]
        }
      ]
    });
    assert.equal(observe.summary.batches, 1);
    assert.ok(observe.reports[0].accepted >= 1, 'observation row accepted');
    await waitForAsync(() => Promise.resolve(events.some(event => event.channel === 'economyLive:observation')), { timeoutMs: 5000 });
    assert.ok(svc.getStatus().lastObservation && svc.getStatus().lastObservation.summary.batches >= 1);
    const strategyAfterObserve = await svc.economyStrategy({});
    assert.ok(strategyAfterObserve.behaviorOverlay, 'behavior overlay active after observation');
    assert.ok(strategyAfterObserve.observationSummary.batches >= 1);
    let smooth = null;
    let playerSmooth = null;
    try {
      smooth = await svc.economySmooth({
        rounds: [
          { round: 5, teamIncome: 16000, spendRatioMean: 0.5, spendRatioSigma: 0.2, preReset: 4000, observedPostBuy: 8000, observationSigma: 400, postBuyPrior: 8200, postBuyPriorSigma: 900 },
          { round: 6, teamIncome: 15500, spendRatioMean: 0.55, spendRatioSigma: 0.22, preBuyPrior: 16000, preBuyPriorSigma: 2500 }
        ]
      });
      assert.equal(smooth.postMatch, true);
      assert.equal(smooth.causal, false);
      assert.equal(smooth.method, 'team_grid_map_smoother_v1');
      assert.equal(smooth.playerMode, false);
      assert.equal(smooth.exactPlayerCaps, false);
      for (const round of smooth.rounds) {
        assert.ok(['prior_only', 'observed', 'interpolated'].includes(round.evidenceClass));
        assert.equal(typeof round.statePrior, 'boolean');
        assert.equal(round.exactPlayerCaps, false);
      }
      const shapedTeamSmooth = EconomyShape.shapeSmoothResult(smooth);
      assert.equal(shapedTeamSmooth.nonCausal, true);
      assert.equal(shapedTeamSmooth.playerMode, false);
      assert.equal(shapedTeamSmooth.intervalCalibrationVersion, 'smoothing-interval-conformal-2025.12.2');

      const playerRounds = [
        {
          round: 5,
          teamIncome: 4000,
          spendRatioMean: 0.5,
          spendRatioSigma: 0.2,
          preReset: 4000,
          players: [0, 1, 2, 3, 4].map(i => ({
            playerId: `smoke-p${i + 1}`,
            name: `Smoke P${i + 1}`,
            income: 800,
            preReset: 800,
            spendRatioMean: 0.5 + i * 0.02,
            spendRatioSigma: 0.2,
            observedPostBuy: 420 - i * 20,
            observationSigma: 180,
            spendSigmaFloor: 50
          }))
        },
        {
          round: 6,
          teamIncome: 4000,
          spendRatioMean: 0.52,
          spendRatioSigma: 0.22,
          preBuyPrior: 1580,
          preBuyPriorSigma: 260,
          players: [0, 1, 2, 3, 4].map(i => ({
            playerId: `smoke-p${i + 1}`,
            name: `Smoke P${i + 1}`,
            income: 800,
            spendRatioMean: 0.52 + i * 0.02,
            spendRatioSigma: 0.22,
            preBuyPrior: 1500 + i * 20,
            preBuyPriorSigma: 260,
            spendSigmaFloor: 50
          }))
        }
      ];
      playerSmooth = await svc.economySmooth({
        rounds: playerRounds,
        config: { useIntervalCalibration: true, playerParticles: 32, playerTrajectories: 32, playerCashCap: 16000 }
      });
      assert.equal(playerSmooth.playerMode, true);
      assert.equal(playerSmooth.exactPlayerCaps, true);
      assert.equal(playerSmooth.method, 'player_factored_grid_smoother_v1');
      for (const round of playerSmooth.rounds) {
        assert.equal(round.players.length, 5);
        assert.equal(round.exactPlayerCaps, true);
        assert.ok(['prior_only', 'observed', 'interpolated'].includes(round.evidenceClass));
        for (const player of round.players) {
          for (const field of ['preBuyMoney', 'postBuyMoney', 'spent', 'endCash']) {
            assert.ok(player[field].low >= 0 && player[field].high <= 16000, 'player band clamped to exact cap');
          }
        }
      }
      const shapedPlayerSmooth = EconomyShape.shapeSmoothResult(playerSmooth);
      assert.equal(shapedPlayerSmooth.playerMode, true);
      assert.equal(shapedPlayerSmooth.exactPlayerCaps, true);
      assert.equal(shapedPlayerSmooth.rounds[0].players.length, 5);
      assert.equal(shapedPlayerSmooth.intervalCalibrationVersion, 'smoothing-interval-conformal-2025.12.2');

      const particleRounds = playerRounds.map((round, index) => ({
        ...round,
        preBuyPrior: round.preBuyPrior,
        players: round.players.map(({ observedPostBuy, observationSigma, ...player }) => player)
      }));
      const particleSmooth = await svc.economySmooth({
        rounds: particleRounds,
        config: { useIntervalCalibration: false, playerParticles: 32, playerTrajectories: 32 }
      });
      assert.equal(particleSmooth.playerMode, true);
      assert.equal(particleSmooth.method, 'player_particle_smoother_v1');
      assert.equal(particleSmooth.rounds[0].players.length, 5);
      assert.equal(
        EconomyShape.shapeSmoothResult(particleSmooth).intervalCalibrationVersion,
        '',
        'useIntervalCalibration=false emits no smoothing calibration note'
      );
    } catch (error) {
      if (!allowPreIter2) throw error;
      console.log(`SKIP iteration3/4 economy.smooth checks on pre-iteration4 binary: ${error.message}`);
    }
    assert.equal((await svc.visionStatus()).available, false);
    const shapedObserved = EconomyShape.shapeSnapshot(await svc.getState({}));
    assert.ok(shapedObserved.economyEstimates.length >= 1);
    assert.ok(shapedObserved.economyForecasts.length >= 1);
    assert.ok(shapedObserved.economyObservations.batches >= 1);
    assert.ok(shapedObserved.economyObservations.evidence.observationsAccepted >= 1);
    assert.ok(shapedObserved.economyAdaptive && Number.isFinite(shapedObserved.economyAdaptive.updates));
    assert.ok(shapedObserved.behaviorOverlay && shapedObserved.behaviorOverlay.observations >= 1);
    assert.ok(fs.existsSync(path.join(sessionDir, 'observations.ndjson')), 'observations persisted');
    assertNoTokenIn(await svc.getState({}), token, 'foundation live snapshot');
    console.log('PASS generic economy foundation strategy/estimate/forecast/observe/smooth (iteration3/4 calibrated forecast + player-aware smoothing)');

    // 4b) OBS display-capture protocol/service surface without launching OBS.
    assert.equal(started.captureSupported, true, 'pinned engine advertises obs-capture');
    const captureIdle = await svc.captureStatus();
    assert.equal(captureIdle.provider, 'obs-websocket-v5');
    const preflight = await svc.capturePreflight();
    assert.equal(typeof preflight.cleanGame, 'boolean');
    assert.equal(typeof preflight.launchMode, 'string');
    assert.equal(JSON.stringify(preflight).includes('webSocketPassword'), false);
    await assert.rejects(() => svc.captureConfigure({ sourceKind: 'game_capture' }), error => error.code === 'CAPTURE_CONFIG_INVALID');
    const configuredCapture = await svc.captureConfigure({
      launchMode: 'existing',
      obsWebSocketPort: await freePort(),
      displayIndex: 0,
      intervalMs: 500,
      imageFormat: 'jpg',
      imageWidth: 1280,
      imageCompressionQuality: 80,
      maxFrames: 5,
      skewToleranceMs: 500,
      captureOnTransitions: false,
      requireCleanGame: true
    });
    assert.equal(configuredCapture.launchMode, 'existing');
    assert.equal(configuredCapture.intervalMs, 500);
    assert.equal(configuredCapture.maxFrames, 5);
    assert.equal(configuredCapture.captureOnTransitions, false);
    assert.equal(svc.getStatus().capture.maxFrames, 5);
    const captureJsonPath = path.join(dataDir, 'gegenschlag', 'capture.json');
    assert.equal(fs.existsSync(captureJsonPath), true, 'capture config persisted');
    const captureJsonText = fs.readFileSync(captureJsonPath, 'utf8');
    assert.equal(captureJsonText.includes(token), false, 'capture.json never contains the GSI token');
    await assert.rejects(() => svc.captureScreenshot(), error => error.code === 'CAPTURE_NOT_RUNNING');
    const stoppedCapture = await svc.captureStop();
    assert.equal(stoppedCapture.state, 'stopped');
    const framesEmpty = await svc.captureFrames({});
    assert.equal(framesEmpty.sessionId, sessionId);
    assert.equal(framesEmpty.count, 0);
    await assert.rejects(() => svc.captureFrameGet({ frameId: 1 }), error => error.code === 'FRAME_NOT_FOUND');
    const replayWithCapture = await svc.sessionReplay({ sessionId });
    assert.deepEqual(replayWithCapture.captureFrames, []);
    assertNoTokenIn(events, token, 'capture events');
    assertNoTokenIn(logs, token, 'capture logs');
    assertNoTokenIn(svc.getStatus(), token, 'capture status');
    console.log('PASS capture status/preflight/configure/stop + session frame errors (no OBS launch)');

    if (process.env.DEMOLAB_OBS_SMOKE === '1') {
      const obsExe = process.env.DEMOLAB_OBS_EXE || '/usr/bin/obs';
      if (!process.env.DISPLAY) throw new Error('DEMOLAB_OBS_SMOKE=1 needs DISPLAY (use xvfb-run or an X11 session)');
      if (!fs.existsSync(obsExe)) throw new Error(`OBS executable not found: ${obsExe}`);
      const capturePort = await freePort();
      const realConfigured = await svc.captureConfigure({
        launchMode: 'managed',
        obsExecutable: obsExe,
        obsWebSocketPort: capturePort,
        displayIndex: 0,
        intervalMs: 1000,
        imageFormat: 'jpg',
        imageWidth: 0,
        imageCompressionQuality: 80,
        maxFrames: 5,
        skewToleranceMs: 500,
        captureOnTransitions: false,
        requireCleanGame: true
      });
      assert.equal(realConfigured.launchMode, 'managed');
      const realPreflight = await svc.capturePreflight();
      assert.equal(realPreflight.launchMode, 'managed');
      assert.equal(realPreflight.launchPlanError, null);
      assert.equal(typeof realPreflight.obsConfigRoot, 'string');
      const realRunning = await svc.captureStart();
      assert.equal(realRunning.state, 'running');
      assert.equal(realRunning.running, true);
      assert.equal(realRunning.connected, true);
      // Let OBS finish its first render/timed capture before requesting a manual screenshot.
      await waitForAsync(
        () => Promise.resolve(events.some(e => e.channel === 'economyLive:captureFrame' && e.payload?.sessionId === sessionId)),
        { timeoutMs: 8000 }
      ).catch(() => {});
      const realFrame = await svc.captureScreenshot();
      assert.ok(realFrame.frameId >= 1);
      assert.ok(realFrame.width > 0 && realFrame.height > 0);
      const realFrames = await svc.captureFrames({});
      assert.ok(realFrames.count >= 1);
      const realFrameGet = await svc.captureFrameGet({ frameId: realFrame.frameId, includeImage: true });
      assert.match(realFrameGet.imageData, /^data:image\/jpeg;base64,/);
      const realReplay = await svc.sessionReplay({ sessionId });
      assert.ok(realReplay.captureFrames.length >= 1);
      const realStopped = await svc.captureStop();
      assert.equal(realStopped.state, 'stopped');
      assertNoTokenIn(await svc.captureStatus(), token, 'real capture status');
      console.log(
        `PASS real OBS display capture (OBS ${realRunning.obsVersion} / obs-websocket ${realRunning.obsWebSocketVersion}, source ${realRunning.sourceKind}, ${realFrame.width}x${realFrame.height}, frame #${realFrame.frameId})`
      );
      // Restore existing-mode config for any later steps.
      await svc.captureConfigure({ launchMode: 'existing', obsExecutable: '' }).catch(() => {});
    }

    // 5) Manual override round-trip with additive fields, custom buy tag, notes/assumptions split.
    const overrideDoc = {
      localPlayer: {
        money: 4200,
        name: 'alice-override',
        buyTag: 'pistol',
        notes: 'local guess'
      },
      teammates: {
        '76561198000000002': {
          name: 'bob',
          side: 'CT',
          alive: true,
          money: 4000,
          equipmentValue: 4800,
          buyTag: 'CustomTag',
          weapons: ['weapon_m4a1'],
          notes: 'teammate note'
        }
      },
      team: {
        label: 'Stack',
        side: 'CT',
        averageMoney: 3000,
        equipmentValue: 4800,
        buyTag: 'eco',
        weapons: ['weapon_m4a1'],
        armor: 100,
        helmet: true,
        defuseKit: true,
        alive: true,
        notes: 'team estimate'
      },
      enemyTeam: {
        label: 'Enemy',
        side: 'T',
        averageMoney: 4500,
        equipmentValue: 5100,
        buyTag: 'CustomTag',
        weapons: ['weapon_ak47'],
        armor: 100,
        helmet: true,
        defuseKit: false,
        alive: true,
        notes: 'estimated from buy pattern'
      },
      assumptions: 'estimated enemy force'
    };
    const setResult = await svc.manualSet({ overrides: overrideDoc });
    const setSnap = setResult.snapshot;
    assert.equal(setSnap.localPlayer.money.value, 3500, 'GSI local money wins');
    assert.equal(setSnap.localPlayer.money.source, 'gsi');
    assert.equal(setSnap.localPlayer.name.value, 'alice');
    assert.equal(setSnap.localPlayer.buyTag.value, 'pistol');
    assert.equal(setSnap.localPlayer.buyTag.source, 'manual');
    assert.equal(setSnap.localPlayer.buyTag.confidence, 'high');
    assert.equal(setSnap.localPlayer.notes, 'local guess');
    assert.ok(setSnap.overrides.active);
    assert.ok(
      setSnap.overrides.conflicts.some(c => c.path === 'localPlayer.money' && c.gsi === 3500 && c.manual === 4200)
    );
    assert.ok(setSnap.overrides.conflicts.some(c => c.path === 'localPlayer.name' && c.gsi === 'alice' && c.manual === 'alice-override'));
    assert.equal(setSnap.team.label.value, 'Stack');
    assert.equal(setSnap.team.label.source, 'manual');
    assert.equal(setSnap.team.averageMoney.value, 3000);
    assert.equal(setSnap.team.averageMoney.source, 'manual');
    assert.equal(setSnap.team.buyTag.value, 'eco');
    assert.deepEqual(setSnap.team.weapons.value, ['weapon_m4a1']);
    assert.equal(setSnap.team.armor.value, 100);
    assert.equal(setSnap.team.helmet.value, true);
    assert.equal(setSnap.team.defuseKit.value, true);
    assert.equal(setSnap.team.alive.value, true);
    assert.equal(setSnap.team.notes, 'team estimate');
    assert.deepEqual(setSnap.team.assumptions, ['estimated enemy force']);
    assert.equal(setSnap.team.knownPlayers.value, 2);
    assert.equal(setSnap.team.unknownSlots.value, 3);
    const bob = setSnap.team.players.find(p => p.name.value === 'bob');
    assert.ok(bob, 'manual teammate bob added');
    assert.equal(bob.money.value, 4000);
    assert.equal(bob.money.source, 'manual');
    assert.equal(bob.buyTag.value, 'customtag');
    assert.equal(bob.notes, 'teammate note');
    assert.equal(setSnap.enemyTeam.known.value, true);
    assert.equal(setSnap.enemyTeam.side.value, 'T');
    assert.equal(setSnap.enemyTeam.side.source, 'manual');
    assert.equal(setSnap.enemyTeam.label.value, 'Enemy');
    assert.equal(setSnap.enemyTeam.estimatedAverageMoney.value, 4500);
    assert.equal(setSnap.enemyTeam.estimatedAverageMoney.source, 'manual');
    assert.equal(setSnap.enemyTeam.estimatedEquipmentValue.value, 5100);
    assert.equal(setSnap.enemyTeam.buyTag.value, 'customtag');
    assert.deepEqual(setSnap.enemyTeam.weapons.value, ['weapon_ak47']);
    assert.equal(setSnap.enemyTeam.armor.value, 100);
    assert.equal(setSnap.enemyTeam.helmet.value, true);
    assert.equal(setSnap.enemyTeam.defuseKit.value, false);
    assert.equal(setSnap.enemyTeam.alive.value, true);
    assert.equal(setSnap.enemyTeam.notes, 'estimated from buy pattern');
    assert.ok(setSnap.enemyTeam.assumptions.includes('estimated enemy force'));
    assert.equal(setSnap.enemyTeam.assumptions.includes('estimated from buy pattern'), false, 'notes stay separate from assumptions');
    assert.equal(setSnap.enemyEstimates.averageMoney.value, 4500);
    assert.equal(setSnap.enemyEstimates.averageMoney.source, 'manual');
    assert.equal(setSnap.enemyEstimates.buyTag.value, 'customtag');
    const setBuySuggestion = setSnap.suggestions.find(s => s.id === 'team-buy');
    assert.equal(setBuySuggestion.inputs.enemyBuyTag.value, 'customtag');
    assert.equal(setBuySuggestion.inputs.enemyBuyTag.source, 'manual');
    assert.equal(setSnap.unknowns.some(u => u.path === 'enemyTeam.estimatedAverageMoney'), false);
    assert.equal(setSnap.unknowns.some(u => u.path === 'team.unknownSlots'), true);

    const shapedSet = EconomyShape.shapeSnapshot(setSnap);
    assert.equal(shapedSet.local.label, 'alice');
    assert.equal(shapedSet.local.notes, 'local guess');
    assert.equal(shapedSet.local.fields.buyTag.source, 'manual');
    assert.equal(shapedSet.friendly.label, 'Stack');
    assert.equal(shapedSet.friendly.money, 3000);
    assert.equal(shapedSet.friendly.buyTag, 'eco');
    assert.deepEqual(shapedSet.friendly.weapons, ['weapon_m4a1']);
    assert.equal(shapedSet.friendly.notes, 'team estimate');
    assert.deepEqual(shapedSet.friendly.assumptions, ['estimated enemy force']);
    assert.equal(shapedSet.enemy.side, 'T');
    assert.equal(shapedSet.enemy.label, 'Enemy');
    assert.equal(shapedSet.enemy.money, 4500);
    assert.equal(shapedSet.enemy.buyTag, 'customtag');
    assert.deepEqual(shapedSet.enemy.weapons, ['weapon_ak47']);
    assert.equal(shapedSet.enemy.armor, 100);
    assert.equal(shapedSet.enemy.helmet, true);
    assert.equal(shapedSet.enemy.kit, false);
    assert.equal(shapedSet.enemy.alive, true);
    assert.equal(shapedSet.enemy.info.source, 'manual');
    assert.equal(shapedSet.enemy.info.confidence, 'high');
    assert.equal(shapedSet.enemy.notes, 'estimated from buy pattern');
    assert.equal(shapedSet.enemy.assumptions.includes('estimated from buy pattern'), false);
    assert.equal(shapedSet.enemy.assumptions.includes('estimated enemy force'), true);
    assert.ok(shapedSet.conflicts.some(line => /localPlayer\.money/.test(line) && /3500/.test(line) && /4200/.test(line)));

    const gotManual = await svc.manualGet({});
    assert.equal(gotManual.sessionId, sessionId);
    assert.equal(gotManual.overrides.assumptions, 'estimated enemy force');
    assert.equal(gotManual.overrides.enemyTeam.buyTag, 'customtag');
    assert.equal(gotManual.overrides.localPlayer.notes, 'local guess');
    assert.deepEqual(svc.getStatus().overrides.enemyTeam, {
      label: 'Enemy',
      side: 'T',
      averageMoney: 4500,
      equipmentValue: 5100,
      buyTag: 'customtag',
      weapons: ['weapon_ak47'],
      armor: 100,
      helmet: true,
      defuseKit: false,
      alive: true,
      notes: 'estimated from buy pattern'
    });
    assert.equal(fs.existsSync(path.join(sessionDir, 'overrides.json')), true);
    console.log('PASS manual override round-trip (additive fields, custom buy tag, assumptions string, notes split, conflicts)');

    // 6) Replay current session with active overrides (before clearing / session boundary).
    const replay = await svc.sessionReplay({ sessionId });
    assert.equal(replay.sessionId, sessionId);
    assert.equal(replay.meta.mapName, 'de_dust2');
    assert.equal(replay.payloadCount, 1);
    assert.equal(replay.snapshot.enemyTeam.estimatedAverageMoney.value, 4500);
    assert.equal(replay.snapshot.enemyTeam.estimatedAverageMoney.source, 'manual');
    assert.equal(replay.snapshot.overrides.active, true);
    assert.ok(replay.snapshot.overrides.conflicts.some(c => c.path === 'localPlayer.money'));
    const replayViaGetState = await svc.getState({ sessionId });
    assert.equal(replayViaGetState.sessionId, sessionId);
    assert.equal(replayViaGetState.match.map.value, 'de_dust2');
    assert.equal((await svc.getState({})).enemyTeam.estimatedAverageMoney.value, 4500, 'live cache intact after replay lookup');
    await assert.rejects(() => svc.sessionReplay({}), /sessionId is required/);
    await assert.rejects(() => svc.sessionReplay({ sessionId: 'bad id' }), error => error.code === 'SESSION_ID_INVALID');
    await assert.rejects(
      () => svc.sessionReplay({ sessionId: '19990101T000000000Z-abcdef' }),
      error => error.code === 'SESSION_NOT_FOUND'
    );
    console.log('PASS session.replay + explicit session lookup errors');

    // 7) Session boundary -> previous session becomes historical/read-only.
    const secondFixture = JSON.parse(JSON.stringify(liveFixture));
    secondFixture.map.name = 'de_mirage';
    const secondResp = await postGsi(port, { ...secondFixture, auth: { token } });
    assert.equal(secondResp.status, 200);
    const currentAfterBoundary = await waitFor(() => {
      const status = svc.getStatus();
      return status.sessionId && status.sessionId !== sessionId ? status : null;
    });
    const secondSessionId = currentAfterBoundary.sessionId;
    const sessions = await svc.sessionList();
    assert.equal(sessions.sessions.length, 2);
    assert.equal(sessions.sessions[0].sessionId, secondSessionId);
    assert.equal(sessions.sessions[0].mapName, 'de_mirage');
    assert.equal(sessions.sessions[0].endedAtMs, null);
    assert.equal(sessions.sessions[1].sessionId, sessionId);
    assert.equal(sessions.sessions[1].mapName, 'de_dust2');
    assert.equal(sessions.sessions[1].endedAtMs > 0, true);
    await assert.rejects(
      () => svc.manualSet({ sessionId, overrides: {} }),
      error => error.code === 'SESSION_NOT_FOUND' && /historical sessions are read-only/.test(error.message)
    );
    await assert.rejects(() => svc.manualClear({ sessionId }), error => error.code === 'SESSION_NOT_FOUND');
    const historicalManual = await svc.manualGet({ sessionId });
    assert.equal(historicalManual.sessionId, sessionId);
    assert.equal(historicalManual.overrides.enemyTeam.averageMoney, 4500);
    assert.equal(historicalManual.snapshot.match.map.value, 'de_dust2');
    assert.equal((await svc.manualGet({})).overrides.localPlayer, undefined, 'current session has no overrides');
    const histReplay = await svc.sessionReplay({ sessionId });
    assert.equal(histReplay.snapshot.enemyTeam.estimatedAverageMoney.value, 4500);
    const currentReplay = await svc.sessionReplay({ sessionId: secondSessionId });
    assert.equal(currentReplay.snapshot.match.map.value, 'de_mirage');
    assert.equal(currentReplay.snapshot.enemyTeam.estimatedAverageMoney.value, null);
    console.log('PASS session boundary, historical read-only reject, historical manual.get/replay');

    // 8) Clear current overrides and verify token never leaks outside local gsi.json/cfg.
    const cleared = await svc.manualClear({});
    assert.deepEqual(cleared.overrides, {});
    assert.equal(cleared.snapshot.overrides.active, false);
    assert.equal(cleared.snapshot.enemyTeam.estimatedAverageMoney.value, null);
    assert.equal(fs.readFileSync(path.join(csgoDir, 'cfg', 'gamestate_integration_Gegenschlag.cfg'), 'utf8').includes(token), true);
    assertNoTokenIn(events, token, 'service events');
    assertNoTokenIn(logs, token, 'service logs');
    assertNoTokenIn(svc.getStatus(), token, 'service status');
    assertNoTokenIn(await svc.getState({}), token, 'live snapshot');
    assertNoTokenIn(await svc.sessionReplay({ sessionId }), token, 'replay result');
    for (const file of ['meta.json', 'payloads.ndjson', 'overrides.json', 'latest.json', 'events.ndjson', 'observations.ndjson', 'adaptive_policy.json']) {
      const fullPath = path.join(sessionDir, file);
      if (fs.existsSync(fullPath)) {
        assert.equal(fs.readFileSync(fullPath, 'utf8').includes(token), false, `${file} must not contain the GSI token`);
      }
    }
    const stopped = await svc.stop();
    assert.equal(stopped.phase, 'stopped');
    assert.equal(stopped.running, false);
    console.log('PASS overrides clear, stop, no token leakage in renderer/log/session artifacts');
    await runMultiPayloadSmoke();
    console.log('SMOKE OK');
  } finally {
    await svc.stop({ timeoutMs: 1000 }).catch(() => {});
    if (savedEnv !== undefined) process.env.DEMOLAB_GEGENSCHLAG_ENGINE = savedEnv;
    else delete process.env.DEMOLAB_GEGENSCHLAG_ENGINE;
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error('SMOKE FAILED:', error.message || error);
  process.exit(1);
});
