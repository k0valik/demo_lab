const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const EconomyShape = require('../src/renderer/economy-shape');
const { loadCatalog, flattenCatalog } = require('../src/lib/i18n');

const root = path.join(__dirname, '..');
const liveSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'economy-live.js'), 'utf8');
const liveSectionsSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'economy-live-sections.js'), 'utf8');
const liveDetailSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'economy-live-detail.js'), 'utf8');
const captureSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'economy-capture.js'), 'utf8');
const foundationSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'economy-live-foundation.js'), 'utf8');
const sessionSmoothSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'economy-live-session-smooth.js'), 'utf8');
const popoutSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'economy-popout.js'), 'utf8');
const appSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'app.js'), 'utf8');
const htmlSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'index.html'), 'utf8');
const NOW = 1766000005000;
const catalogEntries = flattenCatalog(loadCatalog());
function translateKey(key, vars) {
  const entry = catalogEntries[key];
  let text = entry ? entry.en : key;
  if (vars && typeof vars === 'object') {
    for (const [name, value] of Object.entries(vars)) text = text.split(`{${name}}`).join(String(value));
  }
  return text;
}

const slice2Records = fs
  .readFileSync(path.join(root, 'tests', 'fixtures', 'gegenschlag-protocol', 'slice2.jsonl'), 'utf8')
  .trim()
  .split('\n')
  .map(line => JSON.parse(line));
const slice2Response = id => slice2Records.find(record => record.dir === 's2c' && record.msg.id === id).msg.result;
const slice2Snapshot = slice2Response(4);
const slice2Replay = slice2Response(5);
const slice2SessionId = slice2Snapshot.sessionId;
const slice3Records = fs
  .readFileSync(path.join(root, 'tests', 'fixtures', 'gegenschlag-protocol', 'slice3.jsonl'), 'utf8')
  .trim()
  .split('\n')
  .map(line => JSON.parse(line));
const slice3Response = id => slice3Records.find(record => record.dir === 's2c' && record.msg.id === id).msg.result;
const slice5Records = fs
  .readFileSync(path.join(root, 'tests', 'fixtures', 'gegenschlag-protocol', 'slice5.jsonl'), 'utf8')
  .trim()
  .split('\n')
  .map(line => JSON.parse(line));
const slice5Response = id => slice5Records.find(record => record.dir === 's2c' && record.msg.id === id).msg.result;
const slice5Strategy = slice5Response(2);
const slice5Estimate = slice5Response(3);
const slice5Forecast = slice5Response(4);
const slice5Observe = slice5Response(5);
const slice5ObservationEvent = slice5Records.find(record => record.dir === 's2c' && record.msg.event === 'economy.observation').msg.params;
const slice6Records = fs
  .readFileSync(path.join(root, 'tests', 'fixtures', 'gegenschlag-protocol', 'slice6.jsonl'), 'utf8')
  .trim()
  .split('\n')
  .map(line => JSON.parse(line));
const slice6Response = id => slice6Records.find(record => record.dir === 's2c' && record.msg.id === id).msg.result;
const slice6Smooth = slice6Response(2);
const slice6ReplaySmoothing = slice6Response(3).postMatchSmoothing;
const iteration4Fixture = JSON.parse(
  fs.readFileSync(path.join(root, 'tests', 'fixtures', 'gegenschlag-iteration4', 'fixtures.json'), 'utf8')
);
const slice3CaptureStatus = slice3Response(2);
const slice3Preflight = slice3Response(3);
const slice3Frame = slice3Response(6);
const captureSampleData = `data:image/jpeg;base64,${fs
  .readFileSync(path.join(root, 'tests', 'fixtures', 'gegenschlag-capture', 'frame-sample.jpg'))
  .toString('base64')}`;

function tv(value, source = 'gsi', confidence = 'high', assumptions) {
  const out = { value, source, confidence };
  if (Array.isArray(assumptions) && assumptions.length) out.assumptions = assumptions;
  return out;
}

function sampleSnapshot(extra = {}) {
  const weapons = [
    { name: 'weapon_ak47', class: 'rifle' },
    { name: 'weapon_glock', class: 'pistol' },
    { name: 'weapon_flashbang', class: 'grenade' }
  ];
  return {
    rulesetVersion: 'cs2-2025.12',
    protocol: 0,
    engineVersion: '0.1.0',
    sessionId: 'sess-1',
    seq: 3,
    atMs: NOW - 500,
    gsi: {
      connected: true,
      lastPayloadAtMs: NOW - 7000,
      payloadCount: 12,
      payloadAgeMs: 7000
    },
    match: {
      map: tv('de_mirage'),
      mode: tv('competitive'),
      phase: tv('live'),
      round: tv(8),
      roundPhase: tv('live'),
      score: { ct: tv(3), t: tv(4) },
      lossStreak: {
        ct: tv(2, 'gsi', 'high', ['from map.team_ct.consecutive_round_losses']),
        t: tv(1, 'gsi', 'high', ['from map.team_t.consecutive_round_losses'])
      },
      winTeam: tv(null, 'unknown', 'unknown'),
      bomb: tv('none', 'gsi', 'medium', ['round.bomb is not populated for live players with default sections'])
    },
    localPlayer: {
      steamId: tv('76561198000000001'),
      name: tv('You'),
      side: tv('T'),
      watching: tv(false),
      alive: tv(true),
      health: tv(87),
      armor: tv(91),
      helmet: tv(true),
      defuseKit: tv(false),
      money: tv(2450),
      equipmentValue: tv(3100),
      roundKills: tv(0),
      roundHeadshotKills: tv(0),
      matchStats: tv({ kills: 5, assists: 1, deaths: 2, mvps: 1, score: 16 }),
      weapons: tv(weapons)
    },
    team: {
      side: tv('T'),
      players: [
        {
          steamId: '76561198000000001',
          name: tv('You'),
          source: 'gsi',
          side: tv('T'),
          alive: tv(true),
          money: tv(2450),
          equipmentValue: tv(3100),
          buyTag: tv('force', 'inferred', 'low', ['heuristic from observed equipmentValue/loadout']),
          weapons: tv(weapons)
        }
      ],
      knownPlayers: tv(1),
      unknownSlots: tv(4, 'inferred', 'medium', [
        'standard 5-player team; live GSI does not expose teammates without observer/allplayers sections'
      ]),
      averageMoney: tv(null, 'unknown', 'unknown'),
      equipmentValue: tv(3100, 'gsi', 'low', ['only local player observed']),
      buyTag: tv('force', 'inferred', 'low', ['single observed player; team average unknown'])
    },
    enemyTeam: {
      known: tv(false, 'unknown', 'unknown'),
      estimatedAverageMoney: tv(null, 'unknown', 'unknown'),
      estimatedEquipmentValue: tv(null, 'unknown', 'unknown'),
      buyTag: tv('unknown', 'unknown', 'unknown'),
      players: []
    },
    projection: {
      nextRound: {
        roundNumber: tv(9, 'rules', 'high'),
        isHalfStart: tv(false, 'rules', 'high'),
        startMoney: tv(null, 'rules', 'high', ['half-start reset money follows rules']),
        ifWin: {
          outcome: 'win',
          side: tv('T', 'gsi', 'high'),
          totalMoney: tv(5700, 'inferred', 'medium', [
            'uses current GSI money + projected income; unknown kill awards excluded'
          ]),
          lines: [
            {
              code: 'win.round',
              label: 'Round win (elimination/time)',
              amount: tv(3250, 'rules', 'high'),
              assumptions: ['assumes elimination/time win; objective win pays 3500']
            }
          ],
          assumptions: ['kill awards/plant/defuse not observable from live GSI in slice 1']
        },
        ifLoss: {
          outcome: 'loss',
          side: tv('T', 'gsi', 'high'),
          totalMoney: tv(4350, 'inferred', 'medium', ['uses current GSI money + projected loss income']),
          lines: [
            {
              code: 'loss.bonus',
              label: 'Loss bonus',
              amount: tv(1900, 'inferred', 'medium'),
              assumptions: ['first loss of the half pays the $1,900 override']
            }
          ],
          assumptions: ['assumes loss with no plant/defuse context; CT team kill bonus not projected']
        },
        expected: tv(null, 'unknown', 'unknown', ['no round outcome observed yet']),
        assumptions: ['projection is a rules-based estimate; unknown kill awards/objective details are called out per line']
      },
      ledger: [
        {
          round: 7,
          winner: tv('CT', 'gsi', 'medium', ['observed from round end/round_wins']),
          localSide: tv('T', 'gsi', 'medium'),
          localOutcome: tv('loss', 'gsi', 'medium'),
          observedMoneyDelta: tv(null, 'unknown', 'unknown'),
          estimatedIncome: tv(null, 'unknown', 'unknown'),
          notes: ['basic observed ledger entry; full per-player income breakdown follows in slice 2']
        }
      ]
    },
    suggestions: [
      {
        id: 'team-buy',
        kind: 'buy',
        target: 'team',
        title: 'Team buy guidance',
        recommendation: tv('force_buy', 'inferred', 'low', [
          'based on observed local player money/equipment only; teammates unknown'
        ]),
        rationale: 'Local player can afford a force buy; teammate and enemy economy are unknown.',
        assumptions: ['teammate and enemy economy unknown'],
        inputs: { enemyBuyTag: tv('unknown', 'unknown', 'unknown') }
      }
    ],
    enemyEstimates: {
      buyTag: tv('unknown', 'unknown', 'unknown'),
      averageMoney: tv(null, 'unknown', 'unknown'),
      equipmentValue: tv(null, 'unknown', 'unknown'),
      assumptions: ['live GSI does not expose enemy economy; add a manual estimate to feed calculations'],
      feedsInto: ['suggestions', 'projection']
    },
    overrides: { active: false, updatedAtMs: null, summary: {}, conflicts: [] },
    unknowns: [
      {
        path: 'enemyTeam.estimatedAverageMoney',
        reason: 'live GSI does not expose enemy economy',
        hint: 'Add a manual enemy estimate in the live UI'
      },
      {
        path: 'team.unknownSlots',
        reason: 'live GSI exposes only the local player by default',
        hint: 'Add manual teammate estimates or enable observer sections'
      }
    ],
    warnings: [],
    ...extra
  };
}

function runningStatus(extra = {}) {
  return {
    phase: 'running',
    running: true,
    starting: false,
    engineMissing: false,
    enginePath: '/engine/gegenschlag-engine',
    engineSource: 'settings.gegenschlagEnginePath',
    error: null,
    errorCode: null,
    cs2Dir: '/CS2',
    csgoDir: '/CS2/game/csgo',
    dataDir: '/userdata/gegenschlag',
    hello: { engine: 'gegenschlag-engine', engineVersion: '0.1.0', protocol: 0, rulesetVersion: 'cs2-2025.12' },
    engine: { rulesetVersion: 'cs2-2025.12' },
    gsi: {
      running: true,
      port: 3791,
      boundAddr: '127.0.0.1:3791',
      cfgPath: '/CS2/game/csgo/cfg/gamestate_integration_Gegenschlag.cfg',
      cfgInstalled: true,
      cfgMatchesCurrent: true,
      requiresCs2Restart: true,
      localPlayerSteamId: '76561198000000001',
      lastPayloadAtMs: NOW - 7000,
      payloadCount: 12,
      connected: true,
      warnings: []
    },
    warnings: [],
    restart: null,
    snapshotAtMs: NOW - 500,
    sessionId: 'sess-1',
    lastUpdateAtMs: NOW - 500,
    ...extra
  };
}

function treeText(node) {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string') return node;
  if (typeof node === 'number') return String(node);
  if (node.nodeType === 3) return node.text || '';
  return (node.children || []).map(treeText).join(' ');
}

function descendants(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  out.push(node);
  for (const child of node.children || []) descendants(child, out);
  return out;
}

function flattenChildren(nodes) {
  const out = [];
  for (const child of nodes || []) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) out.push(...flattenChildren(child));
    else out.push(child);
  }
  return out;
}

function loadLiveApi({ api = {}, initialView = 'economy' } = {}) {
  const toasts = [];
  const rendered = [];
  const state = { view: initialView };
  const h = (tag, attrs = {}, ...children) => ({
    tag,
    attrs: attrs || {},
    children: flattenChildren(children)
  });
  const context = vm.createContext({
    state,
    api,
    h,
    hL: h,
    loc: (key, vars) => translateKey(key, vars),
    trKey: translateKey,
    icon: () => ({ tag: 'svg', attrs: {}, children: [] }),
    spinner: () => ({ tag: 'span', attrs: { class: 'spinner' }, children: [] }),
    toast: (message, kind) => toasts.push({ message, kind }),
    guard: fn => fn(),
    renderContent: (el, key, node) => {
      rendered.push({ el, key, node });
    },
    $: () => ({ id: 'view-economy' }),
    mapName: m => ({ de_mirage: 'Mirage', de_inferno: 'Inferno' })[m] || String(m || '?'),
    EconomyShape,
    Date,
    setTimeout,
    console
  });
  vm.runInContext(
    `${foundationSource}\n${sessionSmoothSource}\n${captureSource}\n${liveDetailSource}\n${liveSectionsSource}\n${liveSource}\nthis.__live = EconomyLive; this.__renderEconomyLive = renderEconomyLive; this.__sessionSmooth = EconomySessionSmooth;`,
    context
  );
  return { live: context.__live, renderEconomyLive: context.__renderEconomyLive, state, toasts, rendered, sessionSmooth: context.__sessionSmooth };
}

function flush() {
  return new Promise(resolve => setTimeout(resolve, 0));
}

async function flushAsync(rounds = 4) {
  for (let i = 0; i < rounds; i++) await flush();
}

const plain = value => JSON.parse(JSON.stringify(value));

test('EconomyShape shapes protocol v0 snapshots, unknowns and provenance without invented certainty', () => {
  const shaped = EconomyShape.shapeSnapshot(sampleSnapshot(), { now: NOW });
  assert.equal(shaped.rulesetVersion, 'cs2-2025.12');
  assert.equal(shaped.match.map, 'de_mirage');
  assert.equal(shaped.match.round, 8);
  assert.deepEqual(shaped.match.score, { t: 4, ct: 3 });
  assert.equal(shaped.match.sideLossStreak, 1);
  assert.equal(shaped.local.money, 2450);
  assert.equal(shaped.local.equipmentValue, 3100);
  assert.equal(shaped.local.alive, true);
  assert.equal(shaped.local.kit, false);
  assert.equal(shaped.local.buyTag, 'force');
  assert.equal(shaped.local.fields.buyTag.source, 'inferred');
  assert.equal(shaped.local.info.source, 'gsi');
  assert.equal(shaped.local.info.confidence, 'high');
  assert.equal(shaped.local.fields.money.sourceLabel, 'GSI');
  assert.equal(shaped.local.fields.money.confidenceLabel, 'High');
  assert.equal(shaped.friendly.side, 'T');
  assert.equal(shaped.friendly.isEnemy, false);
  assert.equal(shaped.enemy.side, 'CT');
  assert.equal(shaped.enemy.isEnemy, true);
  assert.equal(shaped.friendly.knownEconomy, true);
  assert.equal(shaped.enemy.knownEconomy, false);
  assert.equal(shaped.friendly.fields.money.source, 'unknown');
  assert.equal(shaped.friendly.fields.buyTag.source, 'inferred');
  assert.equal(shaped.enemy.fields.money.source, 'unknown');
  assert.equal(shaped.unknowns.length, 2);
  assert.match(shaped.unknowns[0], /enemyTeam\.estimatedAverageMoney/);
  assert.equal(shaped.projection.nextRound.ifWin.totalMoney, 5700);
  assert.equal(shaped.projection.nextRound.ifLoss.totalMoney, 4350);
  assert.equal(shaped.projection.nextRound.ifWin.lines[0].amount, 3250);
  assert.equal(shaped.projection.nextRound.ifWin.lines[0].info.source, 'rules');
  assert.equal(shaped.projection.local.purchasingPower, 2450);
  assert.equal(shaped.projection.local.nextRoundMoneyIfWin, 5700);
  assert.equal(shaped.projection.local.nextRoundMoneyIfLoss, 4350);
  assert.equal(shaped.ledger[0].round, 7);
  assert.equal(shaped.ledger[0].lines[0].label, 'Winner');
  assert.equal(shaped.ledger[0].lines[0].text, 'CT');
  assert.equal(shaped.suggestions[0].title, 'Team buy guidance');
  assert.equal(shaped.suggestions[0].recommendation, 'force_buy');
  assert.equal(shaped.suggestions[0].info.source, 'inferred');
  assert.equal(shaped.suggestions[0].info.confidence, 'low');
  assert.equal(shaped.enemyEstimates[0].money, null);
  assert.equal(shaped.enemyEstimates[0].info.source, 'unknown');
  assert.equal(shaped.connection.ageMs, 7000);
  assert.equal(EconomyShape.formatAge(shaped.gsi.lastPayloadAtMs, NOW), '7s ago');

  const minimal = EconomyShape.shapeSnapshot({ localPlayer: {}, match: {} }, { now: NOW });
  assert.equal(minimal.match.map, '');
  assert.equal(minimal.match.phase, 'unknown');
  assert.equal(minimal.local.label, 'Local player');
  assert.equal(minimal.local.money, null);
  assert.equal(minimal.local.buyTag, '');
  assert.equal(minimal.local.fields.money.source, 'unknown');
  assert.equal(minimal.local.fields.money.confidence, 'unknown');
  assert.equal(minimal.teams.length, 2);
  assert.equal(minimal.teams[0].knownEconomy, false);
  assert.equal(minimal.projection, null);
  assert.deepEqual(minimal.ledger, []);
  assert.equal(EconomyShape.shapeSnapshot(null), null);
});

test('EconomyShape normalizes tracked provenance, manual conflicts and tolerant additive shapes', () => {
  const entry = {
    fields: {
      money: { source: 'Manual', confidence: 0.8, assumptions: ['manual guess'] },
      equipmentValue: 'rules',
      buyTag: { provenance: 'estimated', confidence: 'med' }
    },
    assumptions: ['entry assumption']
  };
  assert.equal(EconomyShape.fieldInfo(entry, 'money').source, 'manual');
  assert.equal(EconomyShape.fieldInfo(entry, 'money').confidence, 'high');
  assert.deepEqual(EconomyShape.fieldInfo(entry, 'money').assumptions, ['manual guess', 'entry assumption']);
  assert.equal(EconomyShape.fieldInfo(entry, 'equipmentValue').source, 'rules');
  assert.equal(EconomyShape.fieldInfo(entry, 'buyTag').source, 'inferred');
  assert.equal(EconomyShape.fieldInfo(entry, 'buyTag').confidence, 'medium');
  assert.equal(EconomyShape.fieldInfo(entry, 'unknownField').source, 'unknown');
  const trackedMoney = tv(3500, 'gsi', 0.9, ['tracked assumption']);
  assert.equal(EconomyShape.fieldInfo({ money: trackedMoney }, 'money').confidence, 'high');
  assert.equal(EconomyShape.fieldInfo({ money: trackedMoney }, 'money').source, 'gsi');
  assert.equal(EconomyShape.entryInfo({ provenance: { source: 'vision', confidence: 0.3 } }).source, 'vision');
  assert.equal(EconomyShape.entryInfo({ provenance: 'ocr' }).sourceLabel, 'Vision');
  assert.equal(EconomyShape.normalizeConfidence(0.4), 'low');
  assert.equal(EconomyShape.normalizeConfidence('MED'), 'medium');
  assert.equal(EconomyShape.sourceLabel('estimated'), 'Estimated');

  const snap = sampleSnapshot();
  const manual = EconomyShape.shapeSnapshot(
    {
      ...snap,
      enemyTeam: {
        known: tv(true, 'manual', 'medium'),
        estimatedAverageMoney: tv(3200, 'manual', 'medium', ['manual estimate']),
        estimatedEquipmentValue: tv(2500, 'manual', 'medium', ['manual estimate']),
        buyTag: tv('force', 'manual', 'medium', ['manual estimate']),
        players: []
      },
      enemyEstimates: {
        buyTag: tv('force', 'manual', 'medium'),
        averageMoney: tv(3200, 'manual', 'medium', ['manual estimate']),
        equipmentValue: tv(2500, 'manual', 'medium', ['manual estimate']),
        assumptions: ['manual estimate'],
        feedsInto: ['suggestions', 'projection']
      },
      overrides: {
        active: true,
        updatedAtMs: 123,
        summary: { localPlayer: { money: 3000 }, enemyTeam: { averageMoney: 3200 } },
        conflicts: [
          {
            path: 'localPlayer.money',
            gsi: 2450,
            manual: 3000,
            message: 'GSI direct fact takes precedence; manual value is ignored for this field'
          }
        ]
      },
      suggestions: {
        title: 'Drop suggestion',
        kind: 'drop',
        recommendation: tv('drop_to_entry', 'inferred', 'low', ['rule of thumb']),
        rationale: 'Drop the rifle to the entry player.'
      },
      warnings: ['Restart CS2 to load the GSI config.', { code: 'W2', message: 'Second warning' }]
    },
    { now: NOW }
  );
  assert.equal(manual.enemy.knownEconomy, true);
  assert.equal(manual.enemy.money, 3200);
  assert.equal(manual.enemy.info.source, 'manual');
  assert.equal(manual.enemy.fields.money.source, 'manual');
  assert.equal(manual.overrides.active.includes('local'), true);
  assert.equal(manual.overrides.active.includes('enemy'), true);
  assert.ok(
    manual.conflicts.some(
      line =>
        line.includes('localPlayer.money') &&
        line.includes('GSI direct fact takes precedence') &&
        line.includes('GSI: 2450') &&
        line.includes('manual: 3000')
    )
  );
  assert.equal(manual.enemyEstimates[0].money, 3200);
  assert.equal(manual.enemyEstimates[0].info.source, 'manual');
  assert.equal(manual.suggestions[0].title, 'Drop suggestion');
  assert.equal(manual.suggestions[0].recommendation, 'drop_to_entry');
  assert.equal(manual.suggestions[0].info.source, 'inferred');
  assert.equal(manual.warnings.length, 2);
  assert.equal(manual.warnings[0].message, 'Restart CS2 to load the GSI config.');
  assert.equal(manual.warnings[1].message, 'Second warning');

  const legacyArray = EconomyShape.shapeEnemyEstimates([
    {
      label: 'Enemy team',
      money: 3200,
      equipmentValue: 2500,
      buyTag: 'force',
      range: ['1000', 2000],
      confidence: 0.6,
      provenance: 'manual',
      assumptions: ['range guard']
    }
  ]);
  assert.equal(legacyArray[0].money, 3200);
  assert.equal(legacyArray[0].range.max, 2000);
  assert.equal(legacyArray[0].info.source, 'manual');
  assert.equal(legacyArray[0].info.confidence, 'medium');

  const legacySnapshot = EconomyShape.shapeSnapshot(
    {
      localPlayer: { money: 2000, equipmentValue: 1500, provenance: 'gsi', confidence: 'high' },
      match: { map: 'de_inferno', side: 'CT', score: { t: 1, ct: 2 }, phase: 'live', round: 3 },
      teams: {
        t: { side: 'T', money: null, buyTag: 'unknown', provenance: 'unknown', confidence: 'unknown' },
        ct: { side: 'CT', money: 1800, buyTag: 'eco', provenance: 'manual', confidence: 'medium' }
      },
      roundLedger: [{ round: 2, lines: [{ label: 'Kill awards', amount: 300, source: 'rules' }] }],
      conflicts: ['Engine conflict line']
    },
    { now: NOW }
  );
  assert.equal(legacySnapshot.local.money, 2000);
  assert.equal(legacySnapshot.friendly.side, 'CT');
  assert.equal(legacySnapshot.enemy.side, 'T');
  assert.equal(legacySnapshot.ledger[0].round, 2);
  assert.equal(legacySnapshot.ledger[0].lines[0].amount, 300);
  assert.equal(legacySnapshot.conflicts[0], 'Engine conflict line');

  assert.equal(EconomyShape.formatMoney(2450), '$2,450');
  assert.equal(EconomyShape.formatMoney(null), '—');
  assert.equal(EconomyShape.formatMoney(-300), '-$300');
  assert.equal(EconomyShape.formatAge(NOW - 500, NOW), 'just now');
  assert.equal(EconomyShape.formatAge(NOW - 185000, NOW), '3m ago');
  assert.equal(EconomyShape.weaponLabel('weapon_ak47'), 'AK-47');
  assert.equal(EconomyShape.weaponLabel('weapon_flashbang'), 'Flashbang');
  assert.equal(EconomyShape.normalizeBuyTag('FORCE'), 'force');
});

test('EconomyShape handles real engine value heuristics, additive fields, custom buy tags and notes/assumptions split', () => {
  const engineSnapshot = {
    rulesetVersion: 'cs2-2025.12',
    protocol: 0,
    engineVersion: '0.1.0',
    sessionId: '20261225T101500000Z-ab12cd',
    seq: 4,
    atMs: NOW,
    gsi: { connected: true, lastPayloadAtMs: NOW - 500, payloadCount: 12, payloadAgeMs: 500 },
    match: {
      map: tv('de_dust2'),
      mode: tv('competitive'),
      phase: tv('live'),
      round: tv(5),
      roundPhase: tv('live'),
      score: { ct: tv(3), t: tv(1) },
      lossStreak: {
        ct: tv(0, 'gsi', 'high', ['from map.team_ct.consecutive_round_losses']),
        t: tv(1, 'gsi', 'high', ['from map.team_t.consecutive_round_losses'])
      },
      winTeam: tv(null, 'unknown', 'unknown'),
      bomb: tv('none', 'gsi', 'medium', ['round.bomb is not populated for live players with default sections'])
    },
    localPlayer: {
      steamId: tv('76561198000000001'),
      name: tv('alice'),
      side: tv('CT'),
      watching: tv(false, 'gsi', 'high', ['watching=true means the player block is a spectated teammate/dead local player']),
      alive: tv(true),
      health: tv(100),
      armor: tv(100),
      helmet: tv(true),
      defuseKit: tv(true),
      money: tv(3500),
      equipmentValue: tv(5000),
      roundKills: tv(0),
      roundHeadshotKills: tv(0),
      matchStats: tv({ kills: 5, assists: 1, deaths: 2, mvps: 1, score: 16 }),
      weapons: tv([
        { name: 'weapon_knife', class: 'knife' },
        { name: 'weapon_glock', class: 'pistol' }
      ]),
      buyTag: tv('full', 'inferred', 'low', ['heuristic from observed equipmentValue/loadout'])
    },
    team: {
      side: tv('CT'),
      players: [
        {
          steamId: '76561198000000001',
          name: tv('alice'),
          source: 'gsi',
          side: tv('CT'),
          alive: tv(true),
          money: tv(3500),
          equipmentValue: tv(5000),
          buyTag: tv('full', 'inferred', 'low', ['heuristic from observed equipmentValue/loadout']),
          weapons: tv([
            { name: 'weapon_knife', class: 'knife' },
            { name: 'weapon_glock', class: 'pistol' }
          ])
        }
      ],
      knownPlayers: tv(1),
      unknownSlots: tv(4, 'inferred', 'medium', [
        'standard 5-player team; live GSI does not expose teammates without observer/allplayers sections'
      ]),
      averageMoney: tv(null, 'unknown', 'unknown'),
      equipmentValue: tv(5000, 'gsi', 'low', ['only local player observed']),
      buyTag: tv('full', 'inferred', 'low', ['single observed player; team average unknown']),
      label: tv(null, 'unknown', 'unknown'),
      weapons: tv(null, 'unknown', 'unknown'),
      armor: tv(null, 'unknown', 'unknown'),
      helmet: tv(null, 'unknown', 'unknown'),
      defuseKit: tv(null, 'unknown', 'unknown'),
      alive: tv(null, 'unknown', 'unknown'),
      assumptions: []
    },
    enemyTeam: {
      known: tv(false, 'unknown', 'unknown'),
      estimatedAverageMoney: tv(null, 'unknown', 'unknown'),
      estimatedEquipmentValue: tv(null, 'unknown', 'unknown'),
      buyTag: tv(null, 'unknown', 'unknown'),
      side: tv(null, 'unknown', 'unknown'),
      label: tv(null, 'unknown', 'unknown'),
      weapons: tv(null, 'unknown', 'unknown'),
      armor: tv(null, 'unknown', 'unknown'),
      helmet: tv(null, 'unknown', 'unknown'),
      defuseKit: tv(null, 'unknown', 'unknown'),
      alive: tv(null, 'unknown', 'unknown'),
      assumptions: ['live GSI does not expose enemy economy; add a manual estimate to feed calculations'],
      players: []
    },
    projection: {
      nextRound: {
        roundNumber: tv(6, 'rules', 'high'),
        isHalfStart: tv(false, 'rules', 'high'),
        startMoney: tv(null, 'rules', 'high'),
        ifWin: {
          outcome: 'win',
          side: tv('CT'),
          totalMoney: tv(6750, 'inferred', 'medium', ['uses current GSI/manual money + projected income; unknown kill awards excluded']),
          lines: [
            {
              code: 'win.round',
              label: 'Round win (elimination/time)',
              amount: tv(3250, 'rules', 'high'),
              assumptions: ['assumes elimination/time win; objective (bomb detonated/defused) win pays $3,500']
            }
          ],
          assumptions: ['kill awards/plant/defuse not observable from live GSI in slice 1']
        },
        ifLoss: {
          outcome: 'loss',
          side: tv('CT'),
          totalMoney: tv(4900, 'inferred', 'medium', ['uses current GSI/manual money + projected income; unknown kill awards excluded']),
          lines: [
            {
              code: 'loss.bonus',
              label: 'Loss bonus',
              amount: tv(1400, 'inferred', 'low', ['no completed-round history observed; uses reset-state loss-bonus fallback']),
              assumptions: ['loss state derived from GSI/observed history is incomplete in slice 1']
            }
          ],
          assumptions: ['assumes loss with no observed plant/defuse context; CT team bonus not projected']
        },
        expected: tv(null, 'unknown', 'unknown', ['no round outcome observed yet']),
        assumptions: ['projection is a rules-based estimate; unknown kill awards/objective details are called out per line']
      },
      ledger: []
    },
    suggestions: [
      {
        id: 'team-buy',
        kind: 'buy',
        target: 'team',
        title: 'Team buy guidance',
        recommendation: tv('half_buy', 'inferred', 'medium', [
          'classify_individual() affordability tag=half; remaining full-buy template cost=$3700'
        ]),
        rationale: 'Local player money $3500 supports a half buy suggestion based on remaining-cost templates. Enemy economy is unknown.',
        assumptions: [
          'affordability heuristic uses versioned template prices; it does not predict buy intent',
          'observed loadout and affordability are separate; manual overrides can correct unknown inputs'
        ],
        inputs: { enemyBuyTag: tv(null, 'unknown', 'unknown') }
      },
      {
        id: 'team-drop',
        kind: 'drop',
        target: 'team',
        title: 'Team drop guidance',
        recommendation: tv(null, 'unknown', 'unknown', ['no teammate donor/recipient pairing available']),
        rationale: 'Local player has $3500; teammate economy is not observed by default live GSI, so no drop is suggested yet.',
        assumptions: ['drop suggestions require teammate economy data (manual teammate overrides now, vision later)'],
        inputs: { enemyBuyTag: tv(null, 'unknown', 'unknown') }
      }
    ],
    enemyEstimates: {
      buyTag: tv(null, 'unknown', 'unknown'),
      averageMoney: tv(null, 'unknown', 'unknown'),
      equipmentValue: tv(null, 'unknown', 'unknown'),
      assumptions: ['live GSI does not expose enemy economy; add a manual estimate to feed calculations'],
      feedsInto: ['suggestions', 'projection']
    },
    overrides: { active: false, updatedAtMs: null, summary: {}, conflicts: [] },
    unknowns: [
      { path: 'enemyTeam.estimatedAverageMoney', reason: 'live GSI does not expose enemy economy', hint: 'Add a manual enemy estimate in the live UI' },
      { path: 'enemyTeam.buyTag', reason: 'live GSI does not expose enemy economy', hint: 'Add a manual enemy estimate in the live UI' },
      { path: 'team.unknownSlots', reason: 'live GSI exposes only the local player by default', hint: 'Add manual teammate estimates or enable observer sections' }
    ],
    warnings: []
  };

  const shaped = EconomyShape.shapeSnapshot(engineSnapshot, { now: NOW });
  assert.equal(shaped.local.label, 'alice');
  assert.equal(shaped.local.money, 3500);
  assert.equal(shaped.local.equipmentValue, 5000);
  assert.equal(shaped.local.buyTag, 'full');
  assert.equal(shaped.local.kit, true);
  assert.equal(shaped.local.fields.buyTag.source, 'inferred');
  assert.equal(shaped.local.fields.buyTag.confidence, 'low');
  assert.equal(shaped.local.info.source, 'gsi');
  assert.equal(shaped.local.info.confidence, 'high');
  assert.equal(shaped.friendly.side, 'CT');
  assert.equal(shaped.friendly.label, 'Counter-Terrorists');
  assert.equal(shaped.friendly.knownEconomy, true);
  assert.equal(shaped.friendly.fields.label.source, 'unknown');
  assert.equal(shaped.friendly.fields.weapons.source, 'unknown');
  assert.deepEqual(shaped.friendly.assumptions, [], 'field assumptions stay on field badges, not team assumptions');
  assert.equal(shaped.enemy.side, 'T');
  assert.equal(shaped.enemy.knownEconomy, false);
  assert.equal(shaped.enemy.fields.side.source, 'unknown');
  assert.equal(shaped.enemy.fields.buyTag.source, 'unknown');
  assert.equal(shaped.projection.nextRound.round, 6);
  assert.equal(shaped.projection.nextRound.ifWin.totalMoney, 6750);
  assert.equal(shaped.projection.nextRound.ifLoss.totalMoney, 4900);
  assert.equal(shaped.projection.nextRound.ifLoss.lines[0].amount, 1400);
  assert.equal(shaped.projection.nextRound.ifLoss.lines[0].info.source, 'inferred');
  assert.equal(shaped.projection.nextRound.ifLoss.lines[0].info.confidence, 'low');
  assert.equal(shaped.projection.local.purchasingPower, 3500);
  assert.equal(shaped.projection.local.savedEquipmentValue, 5000);
  assert.equal(shaped.projection.local.nextRoundMoneyIfWin, 6750);
  assert.equal(shaped.projection.local.nextRoundMoneyIfLoss, 4900);
  assert.deepEqual(shaped.ledger, []);
  assert.equal(shaped.suggestions.length, 2);
  assert.equal(shaped.suggestions[0].title, 'Team buy guidance');
  assert.equal(shaped.suggestions[0].recommendation, 'half_buy');
  assert.equal(shaped.suggestions[0].info.source, 'inferred');
  assert.equal(shaped.suggestions[0].info.confidence, 'medium');
  assert.equal(shaped.suggestions[1].title, 'Team drop guidance');
  assert.equal(shaped.suggestions[1].recommendation, '');
  assert.equal(shaped.suggestions[1].info.source, 'unknown');
  assert.equal(shaped.enemyEstimates[0].money, null);
  assert.equal(shaped.enemyEstimates[0].buyTag, '');
  assert.equal(shaped.enemyEstimates[0].info.source, 'unknown');
  assert.equal(shaped.unknowns.length, 3);
  assert.match(shaped.unknowns[1], /enemyTeam\.buyTag/);

  const manualDoc = {
    localPlayer: { money: 4200, notes: 'local guess' },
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
    assumptions: ['estimated enemy force', 'second note']
  };
  const manualSnapshot = {
    ...engineSnapshot,
    seq: 5,
    localPlayer: { ...engineSnapshot.localPlayer, notes: 'local guess' },
    team: {
      ...engineSnapshot.team,
      label: tv('Stack', 'manual', 'high', ['manual team label']),
      averageMoney: tv(3000, 'manual', 'high', ['manual team average money estimate']),
      equipmentValue: tv(4800, 'manual', 'high', ['manual team equipment value estimate']),
      buyTag: tv('eco', 'manual', 'high', ['manual team buy tag estimate']),
      weapons: tv(['weapon_m4a1'], 'manual', 'high', ['manual team weapons']),
      armor: tv(100, 'manual', 'high', ['manual team armor estimate']),
      helmet: tv(true, 'manual', 'high', ['manual team helmet estimate']),
      defuseKit: tv(true, 'manual', 'high', ['manual team defuse kit estimate']),
      alive: tv(true, 'manual', 'high', ['manual team alive estimate']),
      notes: 'team estimate',
      assumptions: ['estimated enemy force', 'second note']
    },
    enemyTeam: {
      known: tv(true, 'manual', 'high', ['enemy data supplied via manual overrides']),
      estimatedAverageMoney: tv(4500, 'manual', 'high', ['manual enemy average money estimate']),
      estimatedEquipmentValue: tv(5100, 'manual', 'high', ['manual enemy equipment value estimate']),
      buyTag: tv('customtag', 'manual', 'high', ['manual enemy buy tag estimate']),
      side: tv('T', 'manual', 'high', ['manual enemy side estimate']),
      label: tv('Enemy', 'manual', 'high', ['manual enemy label']),
      weapons: tv(['weapon_ak47'], 'manual', 'high', ['manual enemy weapons']),
      armor: tv(100, 'manual', 'high', ['manual enemy armor estimate']),
      helmet: tv(true, 'manual', 'high', ['manual enemy helmet estimate']),
      defuseKit: tv(false, 'manual', 'high', ['manual enemy defuse kit estimate']),
      alive: tv(true, 'manual', 'high', ['manual enemy alive estimate']),
      notes: 'estimated from buy pattern',
      assumptions: ['estimated enemy force', 'second note', 'enemy estimate comes from manual input and is fed into suggestions/projection as an inferred input; direct GSI facts are never overwritten'],
      players: []
    },
    enemyEstimates: {
      buyTag: tv('customtag', 'manual', 'high', ['manual enemy buy tag estimate']),
      averageMoney: tv(4500, 'manual', 'high', ['manual enemy average money estimate']),
      equipmentValue: tv(5100, 'manual', 'high', ['manual enemy equipment value estimate']),
      assumptions: ['estimated enemy force', 'second note', 'enemy estimate comes from manual input and is fed into suggestions/projection as an inferred input; direct GSI facts are never overwritten'],
      feedsInto: ['suggestions', 'projection']
    },
    overrides: {
      active: true,
      updatedAtMs: NOW,
      summary: manualDoc,
      conflicts: [
        {
          path: 'localPlayer.money',
          gsi: 3500,
          manual: 4200,
          message: 'GSI direct fact takes precedence; manual value is ignored for this field'
        }
      ]
    }
  };
  const shapedManual = EconomyShape.shapeSnapshot(manualSnapshot, { now: NOW });
  assert.equal(shapedManual.local.money, 3500);
  assert.equal(shapedManual.local.notes, 'local guess');
  assert.equal(shapedManual.local.fields.money.source, 'gsi');
  assert.equal(shapedManual.friendly.label, 'Stack');
  assert.equal(shapedManual.friendly.money, 3000);
  assert.equal(shapedManual.friendly.moneyInfo?.source || shapedManual.friendly.fields.money.source, 'manual');
  assert.equal(shapedManual.friendly.fields.money.confidence, 'high');
  assert.equal(shapedManual.friendly.buyTag, 'eco');
  assert.deepEqual(shapedManual.friendly.weapons, ['weapon_m4a1']);
  assert.equal(shapedManual.friendly.kit, true);
  assert.equal(shapedManual.friendly.notes, 'team estimate');
  assert.deepEqual(shapedManual.friendly.assumptions, ['estimated enemy force', 'second note']);
  assert.equal(shapedManual.enemy.side, 'T');
  assert.equal(shapedManual.enemy.label, 'Enemy');
  assert.equal(shapedManual.enemy.money, 4500);
  assert.equal(shapedManual.enemy.equipmentValue, 5100);
  assert.equal(shapedManual.enemy.buyTag, 'customtag');
  assert.deepEqual(shapedManual.enemy.weapons, ['weapon_ak47']);
  assert.equal(shapedManual.enemy.armor, 100);
  assert.equal(shapedManual.enemy.helmet, true);
  assert.equal(shapedManual.enemy.kit, false);
  assert.equal(shapedManual.enemy.alive, true);
  assert.equal(shapedManual.enemy.info.source, 'manual');
  assert.equal(shapedManual.enemy.info.confidence, 'high');
  assert.equal(shapedManual.enemy.fields.label.source, 'manual');
  assert.equal(shapedManual.enemy.fields.side.source, 'manual');
  assert.equal(shapedManual.enemy.fields.weapons.source, 'manual');
  assert.equal(shapedManual.enemy.fields.armor.source, 'manual');
  assert.equal(shapedManual.enemy.fields.helmet.source, 'manual');
  assert.equal(shapedManual.enemy.fields.kit.source, 'manual');
  assert.equal(shapedManual.enemy.fields.alive.source, 'manual');
  assert.equal(shapedManual.enemy.notes, 'estimated from buy pattern');
  assert.equal(shapedManual.enemy.assumptions.includes('estimated from buy pattern'), false);
  assert.equal(shapedManual.enemy.assumptions.includes('estimated enemy force'), true);
  assert.equal(shapedManual.overrides.active.includes('local'), true);
  assert.equal(shapedManual.overrides.active.includes('enemy'), true);
  assert.equal(shapedManual.overrides.active.includes('team'), true);
  assert.ok(shapedManual.conflicts.some(line => /localPlayer\.money/.test(line) && /3500/.test(line) && /4200/.test(line)));
  assert.equal(shapedManual.enemyEstimates[0].money, 4500);
  assert.equal(shapedManual.enemyEstimates[0].buyTag, 'customtag');
  assert.equal(shapedManual.enemyEstimates[0].fields.money.source, 'manual');
});

test('manual draft conversion uses protocol v0 override keys and preserves other targets', () => {
  const draft = EconomyShape.emptyManualDraft('enemy');
  Object.assign(draft, {
    label: 'Enemy team',
    side: 'ct',
    money: '3200',
    equipmentValue: '2500',
    buyTag: 'force',
    weapons: 'ak47, flashbang, ak47',
    armor: '100',
    helmet: 'yes',
    kit: 'no',
    alive: 'no',
    notes: 'estimated after eco'
  });
  const overrides = EconomyShape.draftToOverrides(draft, {
    localPlayer: { money: 3000 },
    assumptions: 'keep assumption'
  });
  assert.deepEqual(overrides, {
    localPlayer: { money: 3000 },
    assumptions: 'keep assumption',
    notes: 'estimated after eco',
    enemyTeam: {
      label: 'Enemy team',
      side: 'CT',
      averageMoney: 3200,
      equipmentValue: 2500,
      buyTag: 'force',
      weapons: ['ak47', 'flashbang'],
      armor: 100,
      helmet: true,
      defuseKit: false,
      alive: false,
      notes: 'estimated after eco'
    }
  });
  const roundtrip = EconomyShape.overridesToDraft(overrides, 'enemy');
  assert.equal(roundtrip.label, 'Enemy team');
  assert.equal(roundtrip.side, 'CT');
  assert.equal(roundtrip.money, '3200');
  assert.equal(roundtrip.helmet, 'yes');
  assert.equal(roundtrip.kit, 'no');
  assert.equal(roundtrip.alive, 'no');
  assert.equal(roundtrip.weapons, 'ak47, flashbang');
  const localDraft = EconomyShape.overridesToDraft({ localPlayer: { money: 3000, name: 'Me', defuseKit: true } }, 'local');
  assert.equal(localDraft.target, 'local');
  assert.equal(localDraft.label, 'Me');
  assert.equal(localDraft.money, '3000');
  assert.equal(localDraft.kit, 'yes');
  const cleared = EconomyShape.draftToOverrides({ ...EconomyShape.emptyManualDraft('enemy') }, {
    localPlayer: { money: 3000 },
    assumptions: 'keep assumption'
  });
  assert.deepEqual(cleared, { localPlayer: { money: 3000 }, assumptions: 'keep assumption' });
});

test('EconomyLive view renders loading, missing-engine and full live states with required controls', () => {
  const { live } = loadLiveApi();
  live.handleUpdate({ type: 'state', status: null, snapshot: null });
  let text = treeText(live.view());
  assert.match(text, /Economy/);
  assert.match(text, /No live GSI state yet/);
  assert.doesNotMatch(text, /GSI setup & connection[\s\S]*Running/);

  live.handleUpdate({
    type: 'state',
    status: {
      phase: 'error',
      running: false,
      engineMissing: true,
      error: 'Gegenschlag engine (gegenschlag-engine) was not found. Checked: /x',
      errorCode: 'GEGENSCHLAG_ENGINE_MISSING',
      gsi: null
    },
    snapshot: null
  });
  text = treeText(live.view());
  assert.match(text, /Gegenschlag engine binary not found/);
  assert.match(text, /Gegenschlag engine \(gegenschlag-engine\) was not found/);
  assert.match(text, /Retry start/);
  assert.match(text, /Engine missing/);

  const snapshot = sampleSnapshot();
  live.handleUpdate({ type: 'snapshot', status: runningStatus(), snapshot });
  const node = live.view();
  text = treeText(node);
  for (const expected of [
    'Live',
    'GSI setup & connection',
    'Install / repair GSI config',
    'Repair with defaults',
    'Restart CS2 to load the GSI config',
    'Live local state',
    'Mirage',
    '4 : 3',
    'Round',
    'Loss streak',
    '$2,450',
    '$3,100',
    'AK-47',
    'Health',
    'Armor',
    'Defuse kit',
    'Team & enemy state',
    'Terrorists',
    'Counter-Terrorists',
    'Unknown — live player GSI does not expose this team’s economy',
    'Manual estimate / override',
    'Player / team label',
    'Buy tag',
    'Weapons (comma separated)',
    'Apply override',
    'Reset overrides',
    'Economy projection & ledger',
    '$3,250',
    '$1,900',
    '$5,700',
    '$4,350',
    'If round won',
    'If round lost',
    'Buy / drop suggestions',
    'Team buy guidance',
    'force buy',
    'Enemy estimates',
    'Unknowns, warnings & assumptions',
    'sess-1',
    'Pop out companion',
    'exclusive fullscreen'
  ]) {
    assert.ok(text.includes(expected), `rendered page contains "${expected}"`);
  }
  const nodes = descendants(node);
  const buttonTexts = nodes.filter(n => n.tag === 'button').map(n => treeText(n));
  assert.ok(buttonTexts.some(t => /Install \/ repair GSI config/.test(t)));
  assert.ok(buttonTexts.some(t => /Pop out companion/.test(t)));
  assert.ok(buttonTexts.some(t => /Apply override/.test(t)));
  const inputs = nodes.filter(n => n.tag === 'input' || n.tag === 'select');
  const labels = inputs.map(n => n.attrs.type || n.tag);
  assert.ok(inputs.length >= 10, 'manual override form inputs exist');
  assert.ok(labels.includes('checkbox'), 'observer mode toggle exists');
  assert.ok(descendants(node).some(n => n.attrs['aria-checked'] === undefined && n.tag === 'select'));
  assert.ok(descendants(node).some(n => typeof n.attrs.onclick === 'function'));

  const watchingSnapshot = sampleSnapshot({
    localPlayer: { ...sampleSnapshot().localPlayer, alive: tv(false), watching: tv(true) },
    gsi: { connected: false, lastPayloadAtMs: NOW - 40000, payloadCount: 0, payloadAgeMs: 40000 }
  });
  live.handleUpdate({ type: 'snapshot', status: runningStatus({ gsi: { ...runningStatus().gsi, connected: false } }), snapshot: watchingSnapshot });
  const warningText = treeText(live.view());
  assert.match(warningText, /Spectating another player/);
  assert.match(warningText, /You are dead/);
  assert.match(warningText, /Waiting for CS2/);
});

test('EconomyLive actions configure GSI, apply/reset overrides and toggle the pop-out', async () => {
  const calls = [];
  const snapshot = sampleSnapshot();
  const updatedSnapshot = sampleSnapshot({
    seq: 4,
    overrides: {
      active: true,
      updatedAtMs: 1,
      summary: { localPlayer: { money: 3000 }, enemyTeam: { averageMoney: 3200 } },
      conflicts: []
    }
  });
  const clearedSnapshot = sampleSnapshot({ seq: 5 });
  let currentSnapshot = snapshot;
  const api = {
    economyLiveConfigureGsi: async input => {
      calls.push(['configureGsi', input]);
      return { ...runningStatus().gsi, port: input.port, changed: true, requiresCs2Restart: true };
    },
    economyLiveStatus: async () => runningStatus(),
    economyLiveManualSet: async input => {
      calls.push(['manualSet', input]);
      currentSnapshot = updatedSnapshot;
      return { overrides: input.overrides, snapshot: updatedSnapshot };
    },
    economyLiveManualClear: async input => {
      calls.push(['manualClear', input]);
      currentSnapshot = clearedSnapshot;
      return { overrides: {}, snapshot: clearedSnapshot };
    },
    economyLiveGetState: async input => {
      calls.push(['getState', input]);
      return currentSnapshot;
    },
    economyLivePopout: async input => {
      calls.push(['popout', input]);
      return { open: true, alwaysOnTop: true, bounds: { x: 0, y: 0, width: 420, height: 560 } };
    },
    economyLivePopoutState: async () => ({ open: false, alwaysOnTop: true, bounds: null }),
    economyLiveManualGet: async () => ({ overrides: {}, snapshot }),
    economyLiveSessionList: async () => ({ sessions: [] })
  };
  const { live, state, toasts } = loadLiveApi({ api });
  live.handleUpdate({ type: 'snapshot', status: runningStatus(), snapshot });

  state.economyLive.config.port = '3794';
  state.economyLive.config.observerMode = true;
  state.economyLive.configTouched = true;
  live.configureGsi();
  await flushAsync();
  assert.deepEqual(plain(calls.find(c => c[0] === 'configureGsi')[1]), { port: 3794, observerMode: true });
  assert.match(state.economyLive.notice, /Restart CS2/);
  assert.equal(state.economyLive.config.port, '3794');

  calls.length = 0;
  state.economyLive.config.port = 'bad';
  state.economyLive.configTouched = true;
  live.configureGsi();
  assert.match(state.economyLive.error, /GSI port must be an integer/);
  assert.equal(calls.length, 0);

  state.economyLive.error = '';
  state.economyLive.form = {
    target: 'enemy',
    label: 'Enemy team',
    side: 'CT',
    money: '3200',
    equipmentValue: '',
    buyTag: 'force',
    weapons: 'ak47, flashbang',
    armor: '100',
    helmet: 'yes',
    kit: '',
    alive: 'yes',
    notes: 'manual estimate'
  };
  state.economyLive.overrides = { localPlayer: { money: 3000 }, active: ['local'], count: 1 };
  live.applyManual();
  await flushAsync();
  const manualSet = calls.find(c => c[0] === 'manualSet');
  assert.ok(manualSet);
  assert.deepEqual(plain(manualSet[1].overrides.localPlayer), { money: 3000 });
  assert.deepEqual(plain(manualSet[1].overrides.enemyTeam), {
    label: 'Enemy team',
    side: 'CT',
    averageMoney: 3200,
    buyTag: 'force',
    weapons: ['ak47', 'flashbang'],
    armor: 100,
    helmet: true,
    alive: true,
    notes: 'manual estimate'
  });
  assert.equal(manualSet[1].overrides.notes, 'manual estimate');
  assert.equal(state.economyLive.snapshot.seq, 4);
  assert.ok(toasts.some(t => t.message === 'Manual overrides applied.'));
  assert.ok(calls.some(c => c[0] === 'getState' && c[1].sessionId === undefined));

  calls.length = 0;
  live.resetManual();
  await flushAsync();
  assert.ok(calls.some(c => c[0] === 'manualClear'));
  assert.equal(state.economyLive.overrides.active.length, 0);
  assert.ok(toasts.some(t => t.message === 'Manual overrides cleared.'));

  calls.length = 0;
  live.togglePopout();
  await flushAsync();
  assert.equal(calls.find(c => c[0] === 'popout')[1], 'toggle');
  assert.equal(state.economyLive.popoutState.open, true);
  assert.match(treeText(live.view()), /Focus pop-out/);
});

test('EconomyLive syncs overrides from snapshot summaries, keeps dirty drafts and supports notes + custom buy tags', async () => {
  const calls = [];
  const base = sampleSnapshot();
  const summarySnapshot = {
    ...base,
    localPlayer: { ...base.localPlayer, notes: 'local guess' },
    team: { ...base.team, notes: 'team estimate', assumptions: ['assumption one'] },
    enemyTeam: {
      ...base.enemyTeam,
      label: tv('Enemy', 'manual', 'high'),
      side: tv('T', 'manual', 'high'),
      estimatedAverageMoney: tv(4500, 'manual', 'high'),
      estimatedEquipmentValue: tv(5100, 'manual', 'high'),
      buyTag: tv('customtag', 'manual', 'high'),
      notes: 'estimated from buy pattern',
      assumptions: ['assumption one']
    },
    overrides: {
      active: true,
      updatedAtMs: NOW,
      summary: {
        localPlayer: { money: 4200, notes: 'local guess' },
        enemyTeam: { averageMoney: 4500, buyTag: 'customtag', notes: 'estimated from buy pattern' },
        team: { label: 'Stack', averageMoney: 3000 },
        assumptions: ['assumption one']
      },
      conflicts: []
    }
  };
  const api = {
    economyLiveManualSet: async input => {
      calls.push(input);
      return { overrides: input.overrides, snapshot: summarySnapshot };
    },
    economyLiveManualGet: async () => ({ overrides: summarySnapshot.overrides.summary, snapshot: summarySnapshot }),
    economyLiveGetState: async () => summarySnapshot
  };
  const { live, state } = loadLiveApi({ api });
  live.handleUpdate({ type: 'snapshot', status: runningStatus(), snapshot: summarySnapshot });
  assert.equal(state.economyLive.overrides.count, 3);
  assert.equal(state.economyLive.overrides.active.includes('local'), true);
  assert.equal(state.economyLive.overrides.active.includes('enemy'), true);
  assert.equal(state.economyLive.overrides.active.includes('team'), true);
  assert.equal(state.economyLive.form.money, '4200');
  assert.equal(state.economyLive.form.notes, 'local guess');

  state.economyLive.formDirty = true;
  state.economyLive.form.money = '9999';
  live.handleUpdate({
    type: 'snapshot',
    status: runningStatus(),
    snapshot: { ...summarySnapshot, overrides: { ...summarySnapshot.overrides, summary: { enemyTeam: { averageMoney: 5000 } } } }
  });
  assert.equal(state.economyLive.overrides.enemyTeam.averageMoney, 5000);
  assert.equal(state.economyLive.form.money, '9999', 'dirty manual draft is not overwritten by snapshot sync');

  state.economyLive.formDirty = false;
  live.handleUpdate({ type: 'snapshot', status: runningStatus(), snapshot: { ...base, overrides: { active: false, updatedAtMs: null, summary: {}, conflicts: [] } } });
  assert.equal(state.economyLive.overrides.count, 0);
  assert.equal(state.economyLive.form.money, '');

  const viewNode = live.view();
  const nodes = descendants(viewNode);
  assert.ok(nodes.some(n => n.tag === 'datalist' && n.attrs.id === 'econ-buy-tags'));
  assert.ok(nodes.some(n => n.tag === 'input' && n.attrs.list === 'econ-buy-tags'));
  const viewText = treeText(viewNode);
  assert.match(viewText, /Buy tag \(lowercase, custom allowed\)/);

  live.handleUpdate({ type: 'snapshot', status: runningStatus(), snapshot: summarySnapshot });
  const notesText = treeText(live.view());
  assert.match(notesText, /Notes:\s+local guess/);
  assert.match(notesText, /Notes:\s+team estimate/);
  assert.match(notesText, /Notes:\s+estimated from buy pattern/);
  assert.match(notesText, /Assumption:\s+assumption one/);

  state.economyLive.form = {
    target: 'enemy',
    label: 'Enemy',
    side: 'T',
    money: '4500',
    equipmentValue: '5100',
    buyTag: 'CustomTag',
    weapons: 'weapon_ak47',
    armor: '100',
    helmet: 'yes',
    kit: 'no',
    alive: 'yes',
    notes: 'custom estimate'
  };
  state.economyLive.overrides = { ...EconomyShape.shapeOverrides({ localPlayer: { money: 4200 } }), assumptions: ['keep me'] };
  state.economyLive.formDirty = true;
  live.applyManual();
  await flushAsync();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].overrides.enemyTeam.buyTag, 'customtag');
  assert.deepEqual(plain(calls[0].overrides.enemyTeam.weapons), ['weapon_ak47']);
  assert.equal(calls[0].overrides.enemyTeam.notes, 'custom estimate');
  assert.equal(calls[0].overrides.notes, 'custom estimate');
  assert.deepEqual(plain(calls[0].overrides.assumptions), ['keep me']);
  assert.equal(calls[0].overrides.localPlayer.money, 4200);
});

test('EconomyLive activates lazily once, subscribes to updates and refreshes state without localStorage', async () => {
  let updateListener;
  let popoutListener;
  const calls = [];
  const api = {
    economyLiveStatus: async () => {
      calls.push('status');
      return { ...runningStatus(), phase: 'idle', running: false };
    },
    economyLiveStart: async () => {
      calls.push('start');
      return runningStatus();
    },
    economyLiveGetState: async () => {
      calls.push('getState');
      return sampleSnapshot();
    },
    economyLiveManualGet: async () => {
      calls.push('manualGet');
      return { overrides: {}, snapshot: sampleSnapshot() };
    },
    economyLiveSessionList: async () => {
      calls.push('sessionList');
      return { sessions: [{ sessionId: 'sess-1', active: true, map: 'de_mirage', payloadCount: 12 }] };
    },
    economyLivePopoutState: async () => ({ open: false, alwaysOnTop: true, bounds: null }),
    onEconomyLiveUpdate: fn => {
      updateListener = fn;
      return () => {};
    },
    onEconomyLivePopoutState: fn => {
      popoutListener = fn;
      return () => {};
    }
  };
  const { live, state, rendered } = loadLiveApi({ api });
  live.activate();
  live.activate();
  await flushAsync(6);
  assert.equal(calls.filter(c => c === 'start').length, 1);
  assert.ok(calls.includes('getState'));
  assert.ok(calls.includes('manualGet'));
  assert.ok(calls.includes('sessionList'));
  assert.equal(state.economyLive.snapshot.sessionId, 'sess-1');
  assert.equal(state.economyLive.sessions.length, 1);
  assert.equal(typeof updateListener, 'function');
  assert.equal(typeof popoutListener, 'function');
  assert.ok(rendered.length > 0);

  updateListener({
    type: 'snapshot',
    status: runningStatus({ gsi: { ...runningStatus().gsi, connected: false } }),
    snapshot: sampleSnapshot({ seq: 9, gsi: { connected: false } })
  });
  assert.equal(state.economyLive.snapshot.seq, 9);
  popoutListener({ open: true, alwaysOnTop: false });
  assert.equal(state.economyLive.popoutState.open, true);
  assert.equal(state.economyLive.popoutState.alwaysOnTop, false);
  const route = live.render();
  assert.ok(route);
  assert.match(liveSource, /renderEconomyLive/);
  assert.doesNotMatch(liveSource, /localStorage/);
  assert.doesNotMatch(liveSource, /\brequire\s*\(|child_process|writeFileSync|readFileSync/);
});

test('economy-live popout renderer draws compact live state, pin/close controls and caveat', async () => {
  const rootEl = {
    children: [],
    replaceChildren(...nodes) {
      this.children = nodes;
    }
  };
  function makeEl(tag) {
    return {
      tag,
      nodeType: 1,
      className: '',
      attrs: {},
      events: {},
      children: [],
      disabled: false,
      value: '',
      append(...nodes) {
        this.children.push(...nodes);
      },
      addEventListener(type, fn) {
        this.events[type] = fn;
      },
      setAttribute(key, value) {
        this.attrs[key] = value;
      }
    };
  }
  const listeners = [];
  const document = {
    readyState: 'loading',
    addEventListener: (type, fn) => listeners.push([type, fn]),
    createElement: makeEl,
    createTextNode: text => ({ nodeType: 3, text: String(text) }),
    getElementById: id => (id === 'popout-root' ? rootEl : null)
  };
  const calls = [];
  let updateListener;
  let popoutListener;
  const api = {
    status: async () => runningStatus(),
    start: async () => runningStatus(),
    getState: async () => sampleSnapshot(),
    popoutState: async () => ({ open: true, alwaysOnTop: true, bounds: { x: 10, y: 10, width: 420, height: 560 } }),
    popout: async input => {
      calls.push(input);
      if (typeof input === 'object' && input.action === 'setAlwaysOnTop') {
        return { open: true, alwaysOnTop: input.alwaysOnTop, bounds: null };
      }
      return { open: false, alwaysOnTop: true, bounds: null };
    },
    onUpdate: fn => {
      updateListener = fn;
    },
    onPopoutState: fn => {
      popoutListener = fn;
    }
  };
  const context = vm.createContext({
    document,
    economyApi: api,
    EconomyShape,
    console,
    Date,
    setTimeout
  });
  vm.runInContext(
    `${popoutSource}\nthis.__popout = EconomyPopoutUI;`,
    context
  );
  const ui = context.__popout;
  assert.equal(listeners.length, 1);
  ui.init();
  await flushAsync(6);
  const text = treeText({ children: rootEl.children });
  for (const expected of [
    'Economy',
    'Live',
    'Pinned',
    'Live local state',
    'Mirage',
    '4:3',
    '$2,450',
    '$3,100',
    'AK-47',
    'Teams',
    'Terrorists',
    'Counter-Terrorists',
    'Economy unknown from live GSI',
    'Economy & estimates',
    'Purchasing power',
    'Team buy guidance',
    'Enemy economy unknown',
    'Unknowns & warnings',
    'exclusive fullscreen'
  ]) {
    assert.ok(text.includes(expected), `popout contains "${expected}"`);
  }
  assert.equal(typeof updateListener, 'function');
  assert.equal(typeof popoutListener, 'function');

  ui.togglePin();
  await flushAsync();
  const pinCall = calls.find(c => typeof c === 'object' && c.action === 'setAlwaysOnTop');
  assert.equal(pinCall.action, 'setAlwaysOnTop');
  assert.equal(pinCall.alwaysOnTop, false);
  assert.match(treeText({ children: rootEl.children }), /Pin/);
  ui.closePopout();
  await flushAsync();
  assert.equal(calls.at(-1), 'close');

  updateListener({
    type: 'snapshot',
    status: runningStatus(),
    snapshot: sampleSnapshot({ localPlayer: { ...sampleSnapshot().localPlayer, money: 9999 } })
  });
  assert.match(treeText({ children: rootEl.children }), /\$9,999/);

  updateListener({
    type: 'snapshot',
    status: runningStatus({
      engine: {
        rulesetVersion: 'cs2-2025.12',
        calibration: { version: 'calibration-2025.12', source: 'builtin' },
        retention: { maxSessions: null }
      }
    }),
    snapshot: slice2Snapshot
  });
  const slice2Text = treeText({ children: rootEl.children });
  for (const expected of [
    'Actual loadout',
    'Affordability',
    'Team force / save guidance',
    'Prior buy',
    'Prior money',
    'Inferred/manual feeds calculations',
    'calibration-2025.12',
    'retention all'
  ]) {
    assert.ok(slice2Text.includes(expected), `popout slice 2 contains "${expected}"`);
  }
});

test('index.html and app.js register the top-level Economy view without touching the match Economy tab', () => {
  assert.match(htmlSource, /<link rel="stylesheet" href="economy-live\.css" \/>/);
  assert.match(htmlSource, /<button class="nav-btn" data-view="economy"[^>]*>[\s\S]*?data-i18n="nav\.economy">Economy<\/span>/);
  assert.match(htmlSource, /<section class="view" id="view-economy"><\/section>/);
  const appIndex = htmlSource.indexOf('src="app.js"');
  const shapeIndex = htmlSource.indexOf('src="economy-shape.js"');
  const liveIndex = htmlSource.indexOf('src="economy-live.js"');
  assert.ok(appIndex > 0 && shapeIndex > appIndex && liveIndex > shapeIndex, 'economy scripts load after app.js');
  assert.match(appSource, /Pages\.render\(v\);/);
  assert.match(appSource, /Pages\.repaint\(state\.view\);/);
  const economyPage = appSource.slice(appSource.indexOf("Pages.define('economy'"), appSource.indexOf('// ---------- Boot ----------'));
  assert.match(economyPage, /render: \(\) => renderEconomyLive\(\), repaint: \(\) => renderEconomyLive\(\)/);
  const matchDetailSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'match-detail.js'), 'utf8');
  assert.match(matchDetailSource, /\['economy', 'Economy'\]/, 'match-tab Economy stays untouched');
  assert.match(matchDetailSource, /state\.tab = 'scoreboard'/);
});

test('EconomyShape shapes Slice 2 loadout, round ledger/players, priors, suggestions inputs and replay frames', () => {
  const shaped = EconomyShape.shapeSnapshot(slice2Snapshot, { now: NOW });
  assert.equal(shaped.calibrationVersion, 'calibration-2025.12');
  assert.equal(shaped.local.loadout.actual.tag, 'full');
  assert.equal(shaped.local.loadout.actual.primaryCount, 0);
  assert.equal(shaped.local.loadout.affordability.tag, 'half');
  assert.equal(shaped.local.loadout.affordability.remainingFullCost, 3700);
  assert.deepEqual(shaped.local.loadout.affordability.ownedItems, ['Defuse Kit', 'Helmet', 'Kevlar']);
  assert.equal(shaped.friendly.actualBuyTag, 'full');
  assert.equal(shaped.friendly.affordabilityBuyTag, 'half');
  assert.equal(shaped.friendly.buyMetrics.knownPlayers, 1);
  assert.equal(shaped.friendly.buyMetrics.actualTeamTag, 'full');
  assert.equal(shaped.friendly.members[0].actualBuyTag, 'full');
  assert.equal(shaped.friendly.members[0].affordabilityBuyTag, 'half');

  assert.equal(shaped.projection.summary.roundsRecorded, 1);
  assert.equal(shaped.projection.summary.totalEstimatedIncome, 3500);
  assert.equal(shaped.projection.local.savedEquipmentValue, 5000);
  assert.equal(shaped.projection.local.purchasingPower, 8500);
  assert.equal(shaped.roundHistory.length, 1);
  const round = shaped.roundHistory[0];
  assert.equal(round.round, 5);
  assert.equal(round.reason, 'bomb_defused');
  assert.equal(round.planted, true);
  assert.equal(round.defused, true);
  assert.equal(round.bombState, 'defused');
  assert.equal(round.players.length, 1);
  assert.equal(round.players[0].label, 'alice');
  assert.equal(round.players[0].estimatedIncome, 3500);
  assert.equal(round.players[0].estimatedNextMoney, 7000);
  assert.equal(round.players[0].reconciliation.difference, -2100);
  assert.equal(round.reconciliation.difference, -1850);
  assert.equal(round.incomeLines[0].label, 'Round win (bomb objective)');
  assert.equal(round.assumptions.length, 1);

  assert.equal(shaped.suggestions.length, 3);
  assert.equal(shaped.suggestions[2].id, 'team-force');
  assert.equal(shaped.suggestions[2].recommendation, 'half_buy');
  assert.ok(shaped.suggestions[0].inputList.some(item => item.key === 'enemyPriorBuyTag' && item.value === 'force'));
  assert.equal(shaped.suggestions[1].safetyBuffer, 4000);
  assert.ok(shaped.suggestions[1].weaponPriority.includes('AWP'));

  const estimate = shaped.enemyEstimates[0];
  assert.equal(estimate.feedsCalculations, true);
  assert.ok(estimate.feedsInto.includes('suggestions'));
  assert.equal(estimate.priors.buyTag, 'force');
  assert.equal(estimate.priors.averageMoney, 3600);
  assert.equal(estimate.priors.moneyRange.min, 2400);
  assert.equal(estimate.priors.moneyRange.max, 4800);
  assert.equal(estimate.priors.buyProbabilities.length, 4);
  assert.ok(estimate.priors.buyProbabilities.some(prob => prob.key === 'full' && prob.value === 0.35));
  assert.equal(estimate.priors.modelVersion, 'calibration-2025.12');
  assert.equal(shaped.enemy.priors.averageMoney, 3600);

  const replay = EconomyShape.shapeReplay(slice2Replay, { now: NOW });
  assert.equal(replay.sessionId, slice2SessionId);
  assert.equal(replay.meta.mapName, 'de_dust2');
  assert.equal(replay.payloadCount, 12);
  assert.equal(replay.summary.frames, 12);
  assert.equal(replay.summary.rounds.roundsObserved, 1);
  assert.equal(replay.summary.rounds.totalEstimatedIncome, 3500);
  assert.equal(replay.frames.length, 1);
  assert.equal(replay.frames[0].seq, 1);
  assert.equal(replay.frames[0].localSide, 'CT');
  assert.deepEqual(replay.frames[0].events, ['payload.received', 'round.started']);
  assert.equal(replay.events.length, 3);
  assert.equal(replay.events[0].type, 'session.created');
  assert.equal(replay.events[2].type, 'round.recorded');
  assert.equal(replay.rounds.length, 1);
  assert.equal(replay.snapshot.local.money, 3500);
  assert.equal(replay.snapshot.roundHistory[0].players[0].label, 'alice');
});

test('EconomyShape manual drafts support teammate/enemyPlayer members, health and assumptions', () => {
  const teammateDraft = EconomyShape.emptyManualDraft('teammate');
  Object.assign(teammateDraft, {
    playerKey: '76561198000000002',
    label: 'bob',
    side: 'CT',
    money: '4100',
    equipmentValue: '3000',
    buyTag: 'full',
    health: '85',
    helmet: 'yes',
    alive: 'yes',
    notes: 'second entry',
    assumptions: 'assumes rifle\nassumes armor'
  });
  const overrides = EconomyShape.draftToOverrides(teammateDraft, { localPlayer: { money: 3000 } });
  assert.deepEqual(overrides.localPlayer, { money: 3000 });
  assert.deepEqual(overrides.assumptions, ['assumes rifle', 'assumes armor']);
  assert.equal(overrides.teammates['76561198000000002'].name, 'bob');
  assert.equal(overrides.teammates['76561198000000002'].money, 4100);
  assert.equal(overrides.teammates['76561198000000002'].health, 85);
  assert.equal(overrides.teammates['76561198000000002'].defuseKit, undefined);
  const roundtrip = EconomyShape.overridesToDraft(overrides, 'teammate', '76561198000000002');
  assert.equal(roundtrip.target, 'teammate');
  assert.equal(roundtrip.playerKey, '76561198000000002');
  assert.equal(roundtrip.label, 'bob');
  assert.equal(roundtrip.health, '85');
  assert.equal(roundtrip.assumptions, 'assumes rifle\nassumes armor');

  const enemyDraft = EconomyShape.emptyManualDraft('enemyPlayer');
  Object.assign(enemyDraft, { playerKey: 'enemy-1', label: 'enemy-1', money: '4500', buyTag: 'force' });
  const withEnemy = EconomyShape.draftToOverrides(enemyDraft, overrides);
  assert.equal(withEnemy.enemyTeam.players['enemy-1'].name, 'enemy-1');
  assert.equal(withEnemy.enemyTeam.players['enemy-1'].money, 4500);
  assert.equal(withEnemy.teammates['76561198000000002'].name, 'bob');
  const enemyRoundtrip = EconomyShape.overridesToDraft(withEnemy, 'enemyPlayer', 'enemy-1');
  assert.equal(enemyRoundtrip.label, 'enemy-1');
  assert.equal(enemyRoundtrip.money, '4500');
});

test('EconomyLive renders and drives Slice 2 depth: loadout, round history, replay, priors, force/drop and uninstall', async () => {
  const calls = [];
  const sessions = {
    sessions: [
      {
        sessionId: slice2SessionId,
        mapName: 'de_dust2',
        mode: 'competitive',
        createdAtMs: NOW - 60000,
        updatedAtMs: NOW,
        lastPayloadAtMs: NOW,
        payloadCount: 12,
        roundsSeen: 5,
        endedAtMs: null
      }
    ]
  };
  let uninstalled = false;
  const api = {
    economyLiveSessionReplay: async input => {
      calls.push(['replay', input]);
      return slice2Replay;
    },
    economyLiveUninstallGsi: async () => {
      calls.push(['uninstall']);
      uninstalled = true;
      return { ...runningStatus().gsi, cfgInstalled: false, cfgMatchesCurrent: false, requiresCs2Restart: true, removed: true };
    },
    economyLiveStatus: async () => statusWithSlice2(uninstalled),
    economyLiveSessionList: async () => sessions,
    economyLivePopoutState: async () => ({ open: false, alwaysOnTop: true, bounds: null })
  };
  const status = statusWithSlice2();
  const { live, state } = loadLiveApi({ api });
  live.handleUpdate({ type: 'snapshot', status, snapshot: slice2Snapshot });
  state.economyLive.sessions = sessions.sessions;
  state.economyLive.sessionsLoaded = true;
  const view = live.view();
  const text = treeText(view);
  for (const expected of [
    'Observed loadout vs affordability',
    'Actual loadout tag',
    'Affordability tag',
    'Remaining full buy',
    'Round history & player ledger',
    '1 rounds · 1W/0L',
    'Round 5',
    'bomb defused',
    'Reconciliation diff',
    'Buy / drop suggestions',
    'Team force / save guidance',
    'Team drop guidance',
    'Inputs used',
    'Enemy estimates',
    'Calibrated prior (inferred)',
    'Inferred/manual feeds calculations',
    'Buy probabilities',
    'Session retention',
    'Keep all local sessions',
    'Calibration',
    'calibration-2025.12 (builtin)',
    'Uninstall GSI config',
    'Team member override',
    'Enemy player override',
    'Health (0–100)',
    'Assumptions (one per line)',
    'Recent sessions',
    'Replay'
  ]) {
    assert.ok(text.includes(expected), `slice2 page contains "${expected}"`);
  }

  live.openReplay(slice2SessionId);
  await flushAsync();
  assert.deepEqual(plain(calls.find(call => call[0] === 'replay')[1]), { sessionId: slice2SessionId });
  const replayText = treeText(live.view());
  for (const expected of ['Session replay', 'Payload frames (1)', 'Derived events (3)', 'session.created', 'round.recorded']) {
    assert.ok(replayText.includes(expected), `replay view contains "${expected}"`);
  }

  live.openMemberEditor('teammate', '76561198000000002');
  assert.equal(state.economyLive.form.target, 'teammate');
  assert.equal(state.economyLive.form.playerKey, '76561198000000002');
  assert.match(treeText(live.view()), /Player key \(SteamID or label\)/);

  live.uninstallGsi();
  await flushAsync();
  assert.ok(calls.some(call => call[0] === 'uninstall'));
  assert.equal(state.economyLive.status.gsi.cfgInstalled, false);
  assert.match(state.economyLive.notice, /GSI config removed/);

  live.closeReplay();
  assert.equal(state.economyLive.replay, null);
});

function statusWithSlice2(uninstalled = false) {
  return runningStatus({
    gsi: {
      ...runningStatus().gsi,
      ...(uninstalled ? { cfgInstalled: false, cfgMatchesCurrent: false, requiresCs2Restart: true } : {})
    },
    engine: {
      rulesetVersion: 'cs2-2025.12',
      calibration: { version: 'calibration-2025.12', source: 'builtin', rulesetVersion: 'cs2-2025.12' },
      retention: { maxSessions: null }
    },
    hello: {
      engine: 'gegenschlag-engine',
      engineVersion: '0.1.0',
      protocol: 0,
      rulesetVersion: 'cs2-2025.12',
      features: [
        'gsi',
        'sessions',
        'economy-ledger',
        'suggestions',
        'manual-overrides',
        'vision-stub',
        'rules-parity',
        'replay-frames',
        'enemy-priors',
        'calibration'
      ]
    }
  });
}

test('EconomyShape shapes OBS capture status/preflight/frames, config forms and error messages', () => {
  const status = EconomyShape.shapeCaptureStatus(slice3CaptureStatus);
  assert.equal(status.state, 'running');
  assert.equal(status.provider, 'obs-websocket-v5');
  assert.equal(status.captureMethod, 'obs-display-capture');
  assert.equal(status.launchMode, 'existing');
  assert.equal(status.obsVersion, '33.0.3');
  assert.equal(status.obsWebSocketVersion, '5.7.6');
  assert.equal(status.displaySelected, 'Display 1');
  assert.equal(status.sourceKind, 'xshm_input_v2');
  assert.equal(status.maxFrames, 300);
  assert.equal(status.guard.cleanGame, true);
  assert.equal(status.safety.displayCaptureOnly, true);
  assert.equal(status.safety.gameInjection, false);
  assert.equal(status.safety.hlaeIntegration, false);
  assert.equal(status.obsVersionUnexpected, false);
  const warningStatus = EconomyShape.shapeCaptureStatus({
    ...slice3CaptureStatus,
    warnings: [{ code: 'OBS_VERSION_UNEXPECTED', message: 'OBS 32.1.0 observed' }]
  });
  assert.equal(warningStatus.obsVersionUnexpected, true);
  assert.equal(warningStatus.warnings[0].text, 'OBS version differs from the pinned target (33.0.3).');

  const preflight = EconomyShape.shapeCapturePreflight({
    ...slice3Preflight,
    config: { ...slice3Preflight.config, passwordConfigured: true }
  });
  assert.equal(preflight.cleanGame, true);
  assert.equal(preflight.launchPlanError, null);
  assert.equal(preflight.config.passwordConfigured, true);
  assert.equal(preflight.limitations.length, 2);

  const frame = EconomyShape.shapeCaptureFrame({ ...slice3Frame, imageData: captureSampleData });
  assert.equal(frame.frameId, 1);
  assert.equal(frame.trigger, 'timed');
  assert.equal(frame.correlation.matchQuality, 'within_tolerance');
  assert.equal(frame.correlation.deltaMs, 10);
  assert.equal(frame.correlation.skewToleranceMs, 250);
  assert.equal(frame.hasImage, true);
  assert.equal(EconomyShape.isSafeImageDataUri(frame.imageData), true);
  assert.equal(EconomyShape.isSafeImageDataUri('javascript:alert(1)'), false);
  assert.equal(EconomyShape.isSafeImageDataUri('data:text/html;base64,QQ=='), false);
  assert.equal(EconomyShape.shapeCaptureFrame({ ...slice3Frame, imageData: 'nope' }).hasImage, false);

  const list = EconomyShape.shapeCaptureFrames({ sessionId: 'sess-1', count: 1, frames: [slice3Frame] });
  assert.equal(list.count, 1);
  assert.equal(list.frames[0].width, 1920);

  const form = EconomyShape.captureFormFromStatus(status);
  assert.equal(form.launchMode, 'existing');
  assert.equal(form.obsWebSocketPort, '4460');
  assert.equal(form.intervalMs, '1000');
  assert.equal(form.sourceKind, 'xshm_input_v2');
  assert.equal(form.imageWidth, '1280');
  // Preflight top-level obsExecutable fills the form when the status has none (e.g. managed OBS launch plan).
  const preflightForm = EconomyShape.captureFormFromStatus(
    { ...status, obsExecutable: null },
    { ...preflight, obsExecutable: '/opt/obs/bin/obs' }
  );
  assert.equal(preflightForm.obsExecutable, '/opt/obs/bin/obs');
  const parsed = EconomyShape.captureFormToInput({ ...form, intervalMs: '750', imageWidth: '0', maxFrames: '40' });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.input.intervalMs, 750);
  assert.equal(parsed.input.imageWidth, 0);
  assert.equal(parsed.input.maxFrames, 40);
  const bad = EconomyShape.captureFormToInput({ ...form, intervalMs: '10', sourceKind: 'game_capture' });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some(item => /Interval \(ms\) must be between 250 and 60000/.test(item)));
  assert.ok(bad.errors.some(item => /Source kind must be an allowed display-capture kind/.test(item)));
  assert.match(bad.message, /Source kind|Interval/);

  assert.equal(
    EconomyShape.captureErrorMessage({ code: 'CAPTURE_HLAE_DETECTED', message: 'raw' }),
    'HLAE was detected; close HLAE and start CS2 cleanly before using OBS display capture.'
  );
  assert.equal(EconomyShape.captureErrorMessage({ code: 'CAPTURE_UNSUPPORTED' }), 'OBS capture is not supported by this sidecar build (obs-capture feature missing).');
  assert.equal(EconomyShape.captureErrorMessage({ message: 'custom failure' }), 'custom failure');
  assert.equal(EconomyShape.captureStateLabel('running'), 'Running');
  assert.equal(EconomyShape.captureStateLabel('blocked'), 'Blocked');
});

test('EconomyLive renders OBS capture status, settings, frames and confirmation/ownership/unsupported states', async () => {
  const idleCapture = {
    ...slice3CaptureStatus,
    state: 'idle',
    running: false,
    connected: false,
    obsRunning: false,
    obsVersion: null,
    obsWebSocketVersion: null,
    displaySelected: null,
    framesCaptured: 0,
    warnings: []
  };
  const runningCapture = {
    ...slice3CaptureStatus,
    state: 'running',
    running: true,
    connected: true,
    obsRunning: true,
    framesCaptured: 1
  };
  const stoppedCapture = { ...idleCapture, state: 'stopped' };
  let currentCapture = idleCapture;
  const frames = [{ ...slice3Frame, frameId: 1, sessionId: 'sess-1' }];
  const calls = [];
  const liveStatus = capture => ({
    ...runningStatus({
      platform: 'linux',
      captureSupported: true,
      capture,
      captureGuard: { recordingActive: false, cs2Owner: 'idle', startBlocked: false, reasonCode: null, reason: null },
      hello: {
        engine: 'geggenschlag-engine',
        engineVersion: '0.1.0',
        protocol: 0,
        rulesetVersion: 'cs2-2025.12',
        features: ['gsi', 'sessions', 'obs-capture']
      }
    })
  });
  const api = {
    economyLiveStatus: async () => liveStatus(currentCapture),
    economyLiveGetState: async () => sampleSnapshot({ sessionId: 'sess-1' }),
    economyLiveManualGet: async () => ({ overrides: {}, snapshot: sampleSnapshot({ sessionId: 'sess-1' }) }),
    economyLiveSessionList: async () => ({ sessions: [] }),
    economyLivePopoutState: async () => ({ open: false, alwaysOnTop: true, bounds: null }),
    economyLiveCaptureStatus: async () => {
      calls.push(['captureStatus']);
      return currentCapture;
    },
    economyLiveCapturePreflight: async () => {
      calls.push(['preflight']);
      return slice3Preflight;
    },
    economyLiveCaptureConfigure: async input => {
      calls.push(['configure', input]);
      currentCapture = { ...idleCapture, ...input, sourceKind: input.sourceKind || 'xshm_input_v2' };
      return { ...currentCapture, changed: true };
    },
    economyLiveCaptureStart: async () => {
      calls.push(['start']);
      currentCapture = runningCapture;
      return currentCapture;
    },
    economyLiveCaptureStop: async () => {
      calls.push(['stop']);
      currentCapture = stoppedCapture;
      return currentCapture;
    },
    economyLiveCaptureScreenshot: async () => {
      calls.push(['screenshot']);
      const frame = { ...slice3Frame, frameId: 2, sessionId: 'sess-1', trigger: 'manual' };
      frames.push(frame);
      currentCapture = { ...runningCapture, framesCaptured: 2, lastFrame: frame };
      return frame;
    },
    economyLiveCaptureFrames: async () => {
      calls.push(['frames']);
      return { sessionId: 'sess-1', count: frames.length, frames };
    },
    economyLiveCaptureFrameGet: async input => {
      calls.push(['frameGet', input]);
      const frame = frames.find(item => item.frameId === input.frameId) || frames[0];
      return { ...frame, imageData: captureSampleData };
    }
  };
  const { live, state, toasts } = loadLiveApi({ api });
  live.handleUpdate({ type: 'snapshot', status: liveStatus(currentCapture), snapshot: sampleSnapshot({ sessionId: 'sess-1' }) });
  await live.captureRefresh();
  await flushAsync(8);

  assert.equal(state.economyLive.capture.supported, true);
  assert.equal(state.economyLive.capture.status.state, 'idle');
  assert.equal(state.economyLive.capture.frames.length, 1);
  assert.equal(state.economyLive.capture.selectedImage, captureSampleData);

  const view = live.view();
  const text = treeText(view);
  for (const expected of [
    'OBS display capture',
    'Local-only OBS display capture through an external OBS process',
    'Linux: managed mode uses an isolated XDG_CONFIG_HOME OBS config',
    'Capture status',
    'Preflight',
    'Refresh capture',
    'Interval (ms)',
    'Image format',
    'Image width (px)',
    'Image quality',
    'Max frames (retention)',
    'Skew tolerance (ms)',
    'Capture on transitions',
    'Require clean game (HLAE guard)',
    'Apply capture settings',
    'Start capture',
    'Stop capture',
    'Take screenshot',
    'Captured frames',
    'Within skew tolerance',
    'GSI delta',
    'GSI payload',
    'Trigger',
    'Timed',
    'Assumption:'
  ]) {
    assert.ok(text.includes(expected), `capture page contains "${expected}"`);
  }
  assert.match(text, /Frame\s+#1\s+·\s+Timed\s+·\s+1920×1080/);
  const nodes = descendants(view);
  assert.ok(nodes.some(n => n.tag === 'img' && n.attrs.class === 'econ-capture-preview-img' && n.attrs.src === captureSampleData));
  assert.ok(nodes.some(n => n.tag === 'button' && /^Start capture$/.test(treeText(n)) && n.attrs.disabled !== true));
  const captureConfigInputs = nodes.filter(n => n.tag === 'input' || n.tag === 'select').length;
  assert.ok(captureConfigInputs >= 20, 'capture config form inputs exist');

  // Preflight
  await live.capturePreflight();
  await flushAsync(2);
  assert.equal(state.economyLive.capture.preflight.cleanGame, true);
  const pfText = treeText(live.view());
  assert.match(pfText, /Clean-game guard/);
  assert.match(pfText, /Preflight complete: no known HLAE markers detected/);

  // Config form
  state.economyLive.capture.form = {
    ...state.economyLive.capture.form,
    intervalMs: '750',
    imageFormat: 'png',
    maxFrames: '40',
    captureOnTransitions: false,
    requireCleanGame: true
  };
  state.economyLive.capture.formDirty = true;
  live.captureApplyConfig();
  await flushAsync(4);
  const configureCall = calls.find(call => call[0] === 'configure');
  assert.ok(configureCall);
  assert.equal(configureCall[1].intervalMs, 750);
  assert.equal(configureCall[1].imageFormat, 'png');
  assert.equal(configureCall[1].maxFrames, 40);
  assert.equal(configureCall[1].captureOnTransitions, false);
  assert.equal(state.economyLive.capture.formDirty, false);
  assert.match(state.economyLive.capture.notice, /configuration saved/);

  // Start with explicit confirmation
  live.captureRequestAction('start');
  assert.equal(state.economyLive.capture.pendingConfirm.action, 'start');
  assert.equal(calls.some(call => call[0] === 'start'), false, 'start waits for confirmation');
  const confirmText = treeText(live.view());
  assert.match(confirmText, /Confirm start capture/);
  assert.match(confirmText, /Confirm/);
  live.captureCancelAction();
  assert.equal(state.economyLive.capture.pendingConfirm, null);
  live.captureRequestAction('start');
  live.captureConfirmAction();
  await flushAsync(6);
  assert.ok(calls.some(call => call[0] === 'start'));
  assert.equal(state.economyLive.capture.status.running, true);
  assert.match(state.economyLive.capture.notice, /OBS display capture started/);

  // Screenshot with confirmation + preview of new frame
  live.captureRequestAction('screenshot');
  assert.equal(state.economyLive.capture.pendingConfirm.action, 'screenshot');
  assert.equal(calls.some(call => call[0] === 'screenshot'), false);
  live.captureConfirmAction();
  await flushAsync(8);
  assert.ok(calls.some(call => call[0] === 'screenshot'));
  assert.equal(state.economyLive.capture.selectedFrameId, 2);
  assert.equal(state.economyLive.capture.selectedImage, captureSampleData);
  assert.match(treeText(live.view()), /Frame\s+#2\s+·\s+Manual/);

  // Stop with confirmation
  live.captureRequestAction('stop');
  live.captureConfirmAction();
  await flushAsync(6);
  assert.ok(calls.some(call => call[0] === 'stop'));
  assert.equal(state.economyLive.capture.status.state, 'stopped');

  // Recording/CS2 ownership guard blocks start in UI as well as service.
  const blockedStatus = {
    ...liveStatus(stoppedCapture),
    captureGuard: {
      recordingActive: true,
      cs2Owner: 'recording',
      startBlocked: true,
      reasonCode: 'CAPTURE_BLOCKED_RECORDING',
      reason: 'Recording is active'
    }
  };
  live.handleUpdate({ type: 'snapshot', status: blockedStatus, snapshot: sampleSnapshot({ sessionId: 'sess-1' }) });
  live.captureRequestAction('start');
  assert.equal(state.economyLive.capture.pendingConfirm, null);
  assert.match(state.economyLive.capture.error, /Recording is active/);
  const blockedText = treeText(live.view());
  assert.match(blockedText, /Recording is active; stop the recording before starting OBS capture/);
  const startButton = descendants(live.view()).find(n => n.tag === 'button' && /^Start capture$/.test(treeText(n)));
  assert.equal(startButton.attrs.disabled, true);

  // Windows platform note
  live.handleUpdate({
    type: 'snapshot',
    status: { ...blockedStatus, platform: 'win32', captureGuard: { startBlocked: false, cs2Owner: 'idle' } },
    snapshot: sampleSnapshot({ sessionId: 'sess-1' })
  });
  assert.match(treeText(live.view()), /Windows target: use a writable portable OBS 33\.0\.3 ZIP/);

  // Unsupported sidecar feature state.
  live.handleUpdate({
    type: 'snapshot',
    status: { ...liveStatus(stoppedCapture), captureSupported: false },
    snapshot: sampleSnapshot({ sessionId: 'sess-1' })
  });
  const unsupportedText = treeText(live.view());
  assert.match(unsupportedText, /does not advertise the obs-capture feature/);
  const unsupportedStart = descendants(live.view()).find(n => n.tag === 'button' && /^Start capture$/.test(treeText(n)));
  assert.equal(unsupportedStart, undefined, 'unsupported capture card does not render start controls');

  // Error mapping on failed action.
  live.handleUpdate({ type: 'snapshot', status: liveStatus(stoppedCapture), snapshot: sampleSnapshot({ sessionId: 'sess-1' }) });
  api.economyLiveCaptureStart = async () => {
    throw Object.assign(new Error('raw engine failure'), { code: 'CAPTURE_OBS_NOT_FOUND' });
  };
  live.captureRequestAction('start');
  live.captureConfirmAction();
  await flushAsync(4);
  assert.match(state.economyLive.capture.error, /OBS executable not found/);
  assert.ok(toasts.some(t => /OBS executable not found/.test(t.message)));
});

test('economy-live compact pop-out renders capture status/latest frame and confirms quick actions', async () => {
  const rootEl = {
    children: [],
    replaceChildren(...nodes) {
      this.children = nodes;
    }
  };
  function makeEl(tag) {
    return {
      tag,
      nodeType: 1,
      className: '',
      attrs: {},
      events: {},
      children: [],
      disabled: false,
      value: '',
      append(...nodes) {
        this.children.push(...nodes);
      },
      addEventListener(type, fn) {
        this.events[type] = fn;
      },
      setAttribute(key, value) {
        this.attrs[key] = value;
      }
    };
  }
  const listeners = [];
  const document = {
    readyState: 'loading',
    addEventListener: (type, fn) => listeners.push([type, fn]),
    createElement: makeEl,
    createTextNode: text => ({ nodeType: 3, text: String(text) }),
    getElementById: id => (id === 'popout-root' ? rootEl : null)
  };
  const idleCapture = {
    ...slice3CaptureStatus,
    state: 'idle',
    running: false,
    connected: false,
    obsRunning: false,
    obsVersion: null,
    obsWebSocketVersion: null,
    displaySelected: null
  };
  const runningCapture = { ...slice3CaptureStatus, state: 'running', running: true, connected: true, obsRunning: true };
  let currentCapture = idleCapture;
  const frame = { ...slice3Frame, sessionId: 'sess-1', frameId: 1 };
  const popoutFrames = [frame];
  const calls = [];
  const status = {
    ...runningStatus({
      platform: 'linux',
      captureSupported: true,
      capture: idleCapture,
      captureGuard: { startBlocked: false, recordingActive: false, cs2Owner: 'idle' }
    }),
    hello: { engine: 'gegenschlag-engine', engineVersion: '0.1.0', protocol: 0, rulesetVersion: 'cs2-2025.12', features: ['obs-capture'] }
  };
  let updateListener;
  let captureStatusListener;
  let captureFrameListener;
  const api = {
    status: async () => ({ ...status, capture: currentCapture }),
    start: async () => ({ ...status, capture: currentCapture }),
    getState: async () => sampleSnapshot({ sessionId: 'sess-1' }),
    popoutState: async () => ({ open: true, alwaysOnTop: true, bounds: { x: 10, y: 10, width: 420, height: 560 } }),
    popout: async input => ({ open: true, alwaysOnTop: true, bounds: null }),
    captureStatus: async () => currentCapture,
    capturePreflight: async () => {
      calls.push(['preflight']);
      return slice3Preflight;
    },
    captureFrames: async () => ({ sessionId: 'sess-1', count: popoutFrames.length, frames: popoutFrames.slice() }),
    captureFrameGet: async input => {
      calls.push(['frameGet', input]);
      const found = popoutFrames.find(item => item.frameId === input.frameId) || frame;
      return { ...found, imageData: captureSampleData };
    },
    captureStart: async () => {
      calls.push(['start']);
      currentCapture = runningCapture;
      return currentCapture;
    },
    captureStop: async () => {
      calls.push(['stop']);
      currentCapture = { ...idleCapture, state: 'stopped' };
      return currentCapture;
    },
    captureScreenshot: async () => {
      calls.push(['screenshot']);
      const next = { ...frame, frameId: 2, trigger: 'manual' };
      popoutFrames.push(next);
      return next;
    },
    onUpdate: fn => {
      updateListener = fn;
    },
    onPopoutState: () => {},
    onCaptureStatus: fn => {
      captureStatusListener = fn;
    },
    onCaptureFrame: fn => {
      captureFrameListener = fn;
    }
  };
  const context = vm.createContext({ document, economyApi: api, EconomyShape, console, Date, setTimeout });
  vm.runInContext(`${popoutSource}\nthis.__popout = EconomyPopoutUI;`, context);
  const ui = context.__popout;
  ui.init();
  await flushAsync(10);
  const text = treeText({ children: rootEl.children });
  for (const expected of [
    'OBS capture',
    'Idle',
    'Format / width',
    'Frames / max',
    'Trigger',
    'Timed',
    '#1',
    'GSI corr.',
    'Within tolerance',
    'Local OBS display capture only',
    'Windows/CS2 validation pending',
    'Preflight',
    'Start',
    'Stop',
    'Shot'
  ]) {
    assert.ok(text.includes(expected), `popout capture contains "${expected}"`);
  }
  const nodes = descendants({ children: rootEl.children });
  assert.ok(nodes.some(n => n.tag === 'img' && (n.className === 'pop-capture-img' || n.attrs.class === 'pop-capture-img') && n.attrs.src === captureSampleData));
  assert.equal(typeof updateListener, 'function');
  assert.equal(typeof captureStatusListener, 'function');
  assert.equal(typeof captureFrameListener, 'function');

  await ui.runCapturePreflight();
  assert.ok(calls.some(call => call[0] === 'preflight'));
  assert.match(treeText({ children: rootEl.children }), /Preflight: clean-game guard OK/);

  ui.requestCaptureAction('start');
  assert.equal(ui.state.capture.pendingConfirm.action, 'start');
  assert.equal(calls.some(call => call[0] === 'start'), false);
  assert.match(treeText({ children: rootEl.children }), /Confirm/);
  ui.confirmCaptureAction();
  await flushAsync(8);
  assert.ok(calls.some(call => call[0] === 'start'));
  assert.equal(ui.state.capture.status.state, 'running');
  assert.match(treeText({ children: rootEl.children }), /Capture started/);

  ui.requestCaptureAction('screenshot');
  ui.confirmCaptureAction();
  await flushAsync(8);
  assert.ok(calls.some(call => call[0] === 'screenshot'));
  assert.equal(ui.state.capture.selectedFrameId, 2);

  ui.requestCaptureAction('stop');
  ui.confirmCaptureAction();
  await flushAsync(8);
  assert.ok(calls.some(call => call[0] === 'stop'));

  // Live capture events update the pop-out without a refresh.
  captureStatusListener({ ...runningCapture, framesCaptured: 5 });
  assert.equal(ui.state.capture.status.framesCaptured, 5);
  captureFrameListener({ ...frame, frameId: 7, trigger: 'transition' });
  assert.equal(ui.state.capture.frames.some(item => item.frameId === 7), true);

  ui.applyStatus({ ...status, captureSupported: false });
  ui.render();
  assert.match(treeText({ children: rootEl.children }), /Not supported by this sidecar build/);
});


function foundationSnapshot(extra = {}) {
  return {
    ...sampleSnapshot(),
    enemyEconomy: {
      round: 5,
      enemySide: 'CT',
      phase: 'freeze_end',
      teamPreBuyMoney: { point: 18600, low: 12100, high: 25100, source: 'inferred', confidence: 'low' },
      teamPostBuyMoney: { point: 6900, low: 2100, high: 13700, source: 'inferred', confidence: 'low' },
      teamSpent: { point: 11700, low: 5200, high: 18900, source: 'inferred', confidence: 'low' },
      teamEquipValue: { point: 17800, low: 10800, high: 24800, source: 'inferred', confidence: 'low' },
      teamNextPreBuyMoney: { point: 9300, low: 4400, high: 15200, source: 'inferred', confidence: 'low' },
      teamBuyTag: { point: 'full', distribution: { full: 0.71, half: 0.18, force: 0.07, eco: 0.04 }, source: 'inferred', confidence: 'low' },
      players: [],
      evidence: { sources: ['public', 'local_player'], roundsCommitted: 4, killsObserved: 0, scoreboardRowsObserved: 0, moneyRowsAssimilated: 0, directRowsAssimilated: 0 },
      assumptions: ['live GSI does not expose enemy cash'],
      unknowns: [{ path: 'enemyTeam.teamPreBuyMoney', reason: 'hidden', hint: 'capture scoreboard' }],
      estimatorVersion: 'enemy-economy-2025.12.1',
      calibrationVersion: 'behavior-2025.12.1',
      rulesetVersion: 'cs2-2025.12',
      method: 'particle_filter',
      intervalNominalCoverage: 0.8,
      confidence: 'low'
    },
    economyEstimates: slice5Estimate.estimates.map(estimate => ({ ...estimate, resolved: { ...estimate.resolved, side: estimate.resolved.side || 'T' } })),
    economyForecasts: slice5Forecast.forecasts,
    economyObservations: slice5Observe.summary,
    economyAdaptive: slice5Observe.adaptivePolicy,
    behaviorOverlay: slice5Observe.behaviorOverlay,
    ...extra
  };
}

function foundationStatus(extra = {}) {
  return runningStatus({
    hello: {
      engine: 'gegenschlag-engine',
      engineVersion: '0.1.0',
      protocol: 0,
      rulesetVersion: 'cs2-2025.12',
      features: ['gsi', 'sessions', 'economy-foundation', 'economy-forecast', 'economy-observations', 'economy-adaptive']
    },
    economyFeatures: { foundation: true, forecast: true, observations: true, adaptive: true, smooth: true },
    vision: { available: false, provider: 'stub', capabilities: [] },
    ...extra
  });
}

test('EconomyShape shapes slice 5 foundation estimates/forecasts/observations/adaptive/overlay and legacy enemyEconomy', () => {
  const shaped = EconomyShape.shapeSnapshot(foundationSnapshot(), { now: NOW });
  assert.equal(shaped.economyEstimates.length, 1);
  const estimate = shaped.economyEstimates[0];
  assert.equal(estimate.subjectKind, 'ownTeam');
  assert.equal(estimate.basis, 'calibrated_prior');
  assert.equal(estimate.basisLabel, 'Calibrated prior');
  assert.ok(estimate.metrics.some(metric => metric.key === 'preBuyMoney' && metric.point === 18650 && metric.hasInterval));
  assert.ok(estimate.tags.some(tag => tag.key === 'teamBuyTag' && tag.distribution[0].tag === 'full'));
  assert.ok(estimate.versions.estimatorVersion.length > 0);
  assert.ok(estimate.evidence.sources.includes('public'));

  assert.equal(shaped.economyForecasts.length, 1);
  const forecast = shaped.economyForecasts[0];
  assert.equal(forecast.subjectKind, 'enemyTeam');
  assert.equal(forecast.horizon, 1);
  assert.equal(forecast.branches.length, 1);
  assert.equal(forecast.branches[0].scenario.label, 'unit_win');
  assert.equal(forecast.branches[0].isSpeculative, true);
  assert.ok(forecast.branches[0].metrics.some(metric => metric.key === 'nextRoundPreBuyMoney' && metric.low === 7000));
  assert.ok(forecast.expected && forecast.expected.metrics.some(metric => metric.key === 'nextRoundPreBuyMoney'));
  assert.equal(forecast.adaptiveContext.side, 'T');

  assert.equal(shaped.economyObservations.rounds, 1);
  assert.equal(shaped.economyObservations.evidence.scoreboardRowsObserved, 1);
  assert.equal(shaped.economyObservations.latestRound, 5);
  assert.equal(shaped.economyAdaptive.updates, 1);
  assert.equal(shaped.economyAdaptive.arms.length, 4);
  assert.equal(shaped.economyAdaptive.global[0].arm, 'generic-rules');
  assert.equal(shaped.behaviorOverlay.observations, 1);
  assert.equal(shaped.behaviorOverlay.buckets[0].key, '*');
  assert.equal(shaped.enemyEconomy.enemySide, 'CT');
  assert.ok(shaped.enemyEconomy.metrics.some(metric => metric.key === 'teamPreBuyMoney' && metric.point === 18600));
  // Legacy slices remain shaped unchanged.
  assert.ok(shaped.suggestions.length >= 1);
  assert.ok(shaped.ledger.length >= 1);

  const strategy = EconomyShape.shapeStrategyResult(slice5Strategy);
  assert.equal(strategy.defaultEstimator, 'generic-rules');
  assert.equal(strategy.estimators[0].basisLabel, 'Calibrated prior');
  assert.ok(strategy.selectedArms.some(arm => arm.context === 'own:CT'));

  const observed = EconomyShape.shapeObserveResult(slice5Observe);
  assert.equal(observed.reports[0].accepted, 1);
  assert.equal(observed.summary.batches, 1);
  assert.equal(observed.updatesScored, 1);

  const smoothed = EconomyShape.shapeSmoothResult({
    postMatch: true,
    causal: false,
    method: 'team_grid_map_smoother_v1',
    version: 'economy-postmatch-smoothing-2025.12.1',
    rounds: [
      {
        round: 5,
        preBuyMoney: { point: 24000, low: 22000, high: 26000 },
        postBuyMoney: { point: 8000, low: 7500, high: 8500 },
        spent: { point: 16000, low: 14500, high: 17500 },
        endCash: { point: 24000, low: 23800, high: 24200 },
        teamIncome: 16000,
        hasObservation: true,
        postMatch: true,
        causal: false,
        method: 'team_grid_map_smoother_v1',
        version: 'economy-postmatch-smoothing-2025.12.1',
        intervalNominalCoverage: 0.8,
        assumptions: ['non-causal']
      }
    ]
  });
  assert.equal(smoothed.nonCausal, true);
  assert.equal(smoothed.causal, false);
  assert.equal(smoothed.rounds[0].causal, false);
  assert.equal(smoothed.rounds[0].preBuyMoney.point, 24000);
});

test('EconomyLive renders slice 5 foundation cards and drives estimate/forecast/observe/smoothing actions', async () => {
  const calls = [];
  const snapshot = foundationSnapshot();
  const api = {
    economyLiveStatus: async () => foundationStatus(),
    economyLiveStart: async () => foundationStatus(),
    economyLiveGetState: async () => snapshot,
    economyLiveManualGet: async () => ({ overrides: {}, snapshot }),
    economyLiveSessionList: async () => ({ sessions: [] }),
    economyLivePopoutState: async () => ({ open: false, alwaysOnTop: true, bounds: null }),
    economyLiveStrategy: async input => {
      calls.push(['strategy', input]);
      return slice5Strategy;
    },
    economyLiveVisionStatus: async () => ({ available: false, provider: 'stub', capabilities: [] }),
    economyLiveEstimate: async input => {
      calls.push(['estimate', input]);
      return slice5Estimate;
    },
    economyLiveForecast: async input => {
      calls.push(['forecast', input]);
      const calibrated = input.options.futureOutcomeModel !== 'speculative';
      const source = calibrated
        ? iteration4Fixture.calibratedForecastResult.forecasts.find(forecast => forecast.subject.kind === 'enemyTeam') ||
          iteration4Fixture.calibratedForecastResult.forecasts[0]
        : slice5Forecast.forecasts[0];
      const forecast = {
        ...source,
        horizon: input.options.horizon,
        targetRound: source.fromRound + input.options.horizon,
        horizonSteps: [
          {
            step: 1,
            targetRound: 6,
            branches: source.branches,
            expected: source.expected,
            assumptions: ['current round outcome not observed'],
            unknowns: []
          },
          {
            step: 2,
            targetRound: 7,
            branches: source.branches.map(branch => ({
              ...branch,
              scenario: { ...branch.scenario, label: `${branch.scenario.label}>step2` }
            })),
            expected: source.expected,
            assumptions: [calibrated ? 'future outcome probabilities use calibrated outcome model (causal estimates)' : 'future round outcome probabilities are speculative'],
            unknowns: []
          }
        ]
      };
      if (calibrated && input.options.expectedIntervalMode === 'envelope') {
        forecast.expected = {
          ...source.expected,
          assumptions: ['probability-weighted mixture of scenario branch point estimates; interval envelope spans branch scenarios (nominal coverage 1.00)']
        };
      }
      return {
        ...slice5Forecast,
        assumptions: source.assumptions || slice5Forecast.assumptions,
        forecasts: [forecast]
      };
    },
    economyLiveObserve: async input => {
      calls.push(['observe', input]);
      return {
        ...slice5Observe,
        snapshot: { ...sampleSnapshot(), ...foundationSnapshot(), seq: 9, economyObservations: slice5Observe.summary }
      };
    },
    economyLiveSmooth: async input => {
      calls.push(['smooth', input]);
      const hasPlayers = Array.isArray(input.rounds) && input.rounds.some(round => Array.isArray(round?.players) && round.players.length > 0);
      if (hasPlayers) return iteration4Fixture.playerSmoothingResult;
      return iteration4Fixture.teamSmoothingResult;
    }
  };
  const { live, state, toasts } = loadLiveApi({ api });
  live.handleUpdate({ type: 'snapshot', status: foundationStatus(), snapshot });
  live.activate();
  await flushAsync(8);
  let text = treeText(live.view());
  for (const expected of [
    'Generic estimates & forecast',
    'Foundation ready',
    'Snapshot estimates',
    'Own team',
    'Calibrated prior',
    'Pre-buy money',
    '$18,650',
    '$18,100 – $19,200',
    'Causal forecasts & scenarios',
    'Snapshot forecasts',
    'unit_win',
    'Speculative',
    'Expected (probability-weighted mixture)',
    'Post-match smoothing (non-causal)',
    'Non-causal offline refinement preview',
    'Adaptive strategy, overlay & observations',
    'Adaptive policy',
    'Observation ledger status',
    'Online behavior overlay',
    'Vision bridge',
    'No (stub)',
    'Observation ingestion',
    'Ingest sample scoreboard row',
    'Ingest sample vision batch',
    'Custom observation batch JSON',
    'Send observation JSON'
  ]) {
    assert.ok(text.includes(expected), `foundation page contains "${expected}"`);
  }
  assert.ok(calls.some(call => call[0] === 'strategy'));
  assert.equal(state.economyLive.foundation.strategy.defaultEstimator, 'generic-rules');
  assert.equal(state.economyLive.foundation.vision.available, false);

  // Estimate action uses the subject selector and renders the latest result.
  state.economyLive.foundation.subject = 'enemyTeam';
  await live.foundationEstimate();
  assert.deepEqual(plain(calls.find(call => call[0] === 'estimate')[1]), { subjects: ['enemyTeam'] });
  text = treeText(live.view());
  assert.ok(text.includes('Requested estimate'));
  assert.ok(text.includes('Enemy team'));

  // Forecast horizon 2 defaults to calibrated future-outcome model + quantile mixture + interval calibration.
  state.economyLive.foundation.horizon = 2;
  await live.foundationForecast();
  const forecastCall = calls.find(call => call[0] === 'forecast')[1];
  assert.deepEqual(plain(forecastCall.options), {
    horizon: 2,
    includeNextBuy: true,
    futureOutcomeModel: 'calibrated',
    expectedIntervalMode: 'quantile_mixture',
    useForecastIntervalCalibration: true
  });
  text = treeText(live.view());
  for (const expected of [
    'Requested forecast',
    'Horizon steps',
    'Step 1 → Round 6',
    'Step 2 → Round 7',
    'Outcome model future-outcome-2025.12.2',
    'Quantile mixture',
    'Interval calibration forecast-interval-conformal-2025.12.2',
    '6-class outcome distribution',
    'Win · objective',
    'Win · elimination (planted)',
    'Loss · elimination (no plant)',
    'Calibrated prior'
  ]) {
    assert.ok(text.includes(expected), `calibrated forecast UI contains "${expected}"`);
  }

  // A selected local-player subject is forwarded to forecast instead of being silently replaced.
  state.economyLive.foundation.subject = 'localPlayer';
  await live.foundationForecast();
  assert.deepEqual(plain(calls.filter(call => call[0] === 'forecast').at(-1)[1].subjects), ['localPlayer']);
  state.economyLive.foundation.subject = 'both';

  // Speculative mode sends explicit default probabilities and keeps speculative branches.
  state.economyLive.foundation.outcomeModel = 'speculative';
  state.economyLive.foundation.winProbability = 0.55;
  state.economyLive.foundation.objectiveProbability = 0.25;
  await live.foundationForecast();
  assert.deepEqual(plain(calls.filter(call => call[0] === 'forecast').at(-1)[1].options), {
    horizon: 2,
    includeNextBuy: true,
    futureOutcomeModel: 'speculative',
    expectedIntervalMode: 'quantile_mixture',
    useForecastIntervalCalibration: true,
    defaultWinProbability: 0.55,
    defaultObjectiveProbability: 0.25
  });
  text = treeText(live.view());
  assert.ok(text.includes('unit_win'));
  assert.ok(text.includes('Speculative'));

  // Invalid probability is rejected client-side in speculative mode without an engine call.
  const forecastCallsBefore = calls.filter(call => call[0] === 'forecast').length;
  state.economyLive.foundation.winProbability = '1.5';
  await live.foundationForecast();
  assert.equal(calls.filter(call => call[0] === 'forecast').length, forecastCallsBefore);
  assert.match(state.economyLive.foundation.forecastError, /probabilities must be numbers between 0 and 1/);
  state.economyLive.foundation.winProbability = 0.5;
  state.economyLive.foundation.outcomeModel = 'calibrated';

  // Envelope interval mode disables forecast interval calibration in the request.
  state.economyLive.foundation.expectedIntervalMode = 'envelope';
  state.economyLive.foundation.useForecastIntervalCalibration = false;
  await live.foundationForecast();
  const envelopeOptions = plain(calls.filter(call => call[0] === 'forecast').at(-1)[1].options);
  assert.equal(envelopeOptions.expectedIntervalMode, 'envelope');
  assert.equal(envelopeOptions.useForecastIntervalCalibration, false);
  state.economyLive.foundation.expectedIntervalMode = 'quantile_mixture';
  state.economyLive.foundation.useForecastIntervalCalibration = true;

  // Observation ingestion via sample scoreboard row updates ledger/notice and snapshot.
  state.economyLive.foundation.observeRound = '5';
  await live.foundationObserveSample('scoreboard');
  const observeCall = calls.find(call => call[0] === 'observe')[1];
  assert.equal(observeCall.batches.length, 1);
  assert.equal(observeCall.batches[0].round, 5);
  assert.equal(observeCall.batches[0].observations[0].type, 'scoreboardRow');
  text = treeText(live.view());
  assert.ok(text.includes('1 accepted'));
  assert.ok(toasts.some(toast => /1 accepted/.test(toast.message)));

  await live.foundationObserveSample('vision');
  const visionCall = calls.filter(call => call[0] === 'observe').at(-1)[1];
  assert.ok(Array.isArray(visionCall.visionBatches) && visionCall.visionBatches[0].batch.observations[0].killfeedKill);
  assert.equal(visionCall.visionBatches[0].batch.observations[1].scoreboardRow.money, 3500);

  // Custom observation JSON validation + send.
  state.economyLive.foundation.observeJson = '{not json';
  await live.foundationObservePayloadFromJson();
  assert.match(state.economyLive.foundation.observeError, /not valid JSON/);
  state.economyLive.foundation.observeJson = JSON.stringify({
    batches: [
      {
        batchId: 'custom-ui-1',
        round: 5,
        moment: 'freeze_end',
        source: 'vision',
        channel: 'gsi_scoreboard',
        confidence: 0.95,
        observations: [{ type: 'scoreboardRow', playerId: 'e1', side: 'CT', money: 2100, equipmentValue: 2900, source: 'vision', confidence: 0.9 }]
      }
    ]
  });
  const observeCallsBefore = calls.filter(call => call[0] === 'observe').length;
  await live.foundationObservePayloadFromJson();
  assert.equal(calls.filter(call => call[0] === 'observe').length, observeCallsBefore + 1);
  assert.deepEqual(plain(calls.filter(call => call[0] === 'observe').at(-1)[1].batches[0].batchId), 'custom-ui-1');

  // Observation event updates the last-observation status even without a snapshot event.
  live.handleUpdate({ type: 'observation', status: foundationStatus(), snapshot, observation: slice5ObservationEvent });
  assert.equal(state.economyLive.foundation.observeLast.summary.rounds, 1);
  assert.ok(treeText(live.view()).includes('Last observation event'));

  // Smoothing preview is explicitly labelled non-causal (team channel first).
  await live.foundationSmoothSample();
  const smoothCall = calls.find(call => call[0] === 'smooth')[1];
  assert.equal(smoothCall.rounds.length, 3);
  assert.equal(smoothCall.rounds[0].preReset, 4000);
  assert.equal(smoothCall.config.useIntervalCalibration, true);
  text = treeText(live.view());
  assert.ok(text.includes('postMatch · causal=false'));
  assert.ok(text.includes('Smoothed sample bands'));
  assert.ok(text.includes('Round 1'));
  assert.ok(text.includes('Team grid'));
  assert.ok(text.includes('Team total channel'));
  assert.ok(text.includes('Smoothing calibration smoothing-interval-conformal-2025.12.2'));

  // Player-aware smoothing sample carries per-player inputs/config and renders both channels.
  state.economyLive.foundation.smoothMode = 'player_factored';
  state.economyLive.foundation.smoothCausalPriors = true;
  state.economyLive.foundation.smoothParticles = '64';
  state.economyLive.foundation.smoothTrajectories = '32';
  state.economyLive.foundation.smoothSeed = '7';
  await live.foundationSmoothSample();
  const playerSmoothCall = calls.filter(call => call[0] === 'smooth').at(-1)[1];
  assert.equal(playerSmoothCall.rounds.length, 3);
  assert.equal(playerSmoothCall.rounds[0].players.length, 5);
  assert.equal(playerSmoothCall.rounds[0].players[0].preReset, 800);
  assert.equal(playerSmoothCall.rounds[0].players[0].observedPostBuy, 420);
  assert.equal(playerSmoothCall.rounds[1].preBuyPrior, 4300);
  assert.equal(playerSmoothCall.rounds[1].players[0].preBuyPrior, 1580);
  assert.deepEqual(plain(playerSmoothCall.config), {
    useIntervalCalibration: true,
    playerParticles: 64,
    playerTrajectories: 32,
    playerCashCap: 16000,
    playerSeed: 7
  });
  text = treeText(live.view());
  for (const expected of [
    'Player-aware',
    'Exact $16k player caps',
    'Team total channel',
    'Per-player channel',
    'Sample P1',
    'income $800',
    'player snapshot',
    'Evidence: observed',
    'Evidence: interpolated',
    'state prior',
    'Smoothing calibration smoothing-interval-conformal-2025.12.2',
    'Per-player snapshots improve individual accuracy'
  ]) {
    assert.ok(text.includes(expected), `player smoothing UI contains "${expected}"`);
  }

  // Invalid player config is rejected client-side, then custom smoothing JSON is validated/sent.
  state.economyLive.foundation.smoothParticles = '8';
  const smoothCallsBefore = calls.filter(call => call[0] === 'smooth').length;
  await live.foundationSmoothSample();
  assert.equal(calls.filter(call => call[0] === 'smooth').length, smoothCallsBefore);
  assert.match(state.economyLive.foundation.smoothError, /Player particles must be an integer between 16 and 4096/);
  state.economyLive.foundation.smoothParticles = '256';
  state.economyLive.foundation.smoothJson = '{not json';
  await live.foundationSmoothFromJson();
  assert.match(state.economyLive.foundation.smoothError, /not valid JSON/);
  state.economyLive.foundation.smoothJson = JSON.stringify({
    rounds: [{ round: 1, teamIncome: 4000, spendRatioMean: 0.5, spendRatioSigma: 0.2, preReset: 4000 }]
  });
  await live.foundationSmoothFromJson();
  assert.equal(calls.filter(call => call[0] === 'smooth').length, smoothCallsBefore + 1);
  assert.ok(treeText(live.view()).includes('custom smoothing payload'));

  // Missing feature is gated in UI/controller without calling the sidecar.
  live.handleUpdate({
    type: 'state',
    status: foundationStatus({ economyFeatures: { foundation: false, forecast: false, observations: false, adaptive: false, smooth: false }, vision: null }),
    snapshot
  });
  text = treeText(live.view());
  assert.ok(text.includes('Feature missing'));
  assert.ok(text.includes('does not advertise economy-foundation/economy-forecast'));
  const estimateCallsBefore = calls.filter(call => call[0] === 'estimate').length;
  await live.foundationEstimate();
  assert.equal(calls.filter(call => call[0] === 'estimate').length, estimateCallsBefore);
  assert.match(state.economyLive.foundation.estimateError, /does not advertise economy-foundation/);
});

test('economy-live compact pop-out renders slice 5 estimates/forecast/adaptive summary', async () => {
  const rootEl = {
    children: [],
    replaceChildren(...nodes) {
      this.children = nodes;
    }
  };
  function makeEl(tag) {
    return {
      tag,
      nodeType: 1,
      className: '',
      attrs: {},
      events: {},
      children: [],
      disabled: false,
      value: '',
      append(...nodes) {
        this.children.push(...nodes);
      },
      addEventListener(type, fn) {
        this.events[type] = fn;
      },
      setAttribute(key, value) {
        this.attrs[key] = value;
      }
    };
  }
  const document = {
    readyState: 'loading',
    addEventListener: () => {},
    createElement: makeEl,
    createTextNode: text => ({ nodeType: 3, text: String(text) }),
    getElementById: id => (id === 'popout-root' ? rootEl : null)
  };
  const api = {
    status: async () => foundationStatus(),
    start: async () => foundationStatus(),
    getState: async () => foundationSnapshot(),
    popoutState: async () => ({ open: true, alwaysOnTop: true, bounds: null }),
    onUpdate: () => {},
    onPopoutState: () => {}
  };
  const context = vm.createContext({ document, economyApi: api, EconomyShape, console, Date, setTimeout });
  vm.runInContext(`${popoutSource}\nthis.__popout = EconomyPopoutUI;`, context);
  const ui = context.__popout;
  ui.init();
  await flushAsync(8);
  const text = treeText({ children: rootEl.children });
  for (const expected of [
    'Generic estimates & forecast',
    'Own team',
    'Pre-buy money',
    'Causal forecasts & scenarios',
    'unit_win',
    'Default scenario probabilities are speculative',
    'Adaptive policy',
    'Policy version',
    'Rounds',
    'Online behavior overlay',
    'Calibrated priors are transparent',
    'Saved-session post-match smoothing runs from the main Economy page (deterministic, read-only, non-causal).'
  ]) {
    assert.ok(text.includes(expected), `popout foundation contains "${expected}"`);
  }
});

test('EconomyShape shapes iteration 3/4 calibrated forecasts, 6-class outcomes, calibration metadata and player smoothing', () => {
  const forecastResult = EconomyShape.shapeForecastResult(iteration4Fixture.calibratedForecastResult);
  assert.equal(forecastResult.forecasts.length, 2);
  const enemy = forecastResult.forecasts.find(forecast => forecast.subjectKind === 'enemyTeam');
  assert.equal(enemy.outcomeModelVersion, 'future-outcome-2025.12.2');
  assert.equal(enemy.basis, 'calibrated_prior');
  assert.equal(enemy.isSpeculative, false);
  assert.equal(enemy.sixClassOutcome.classes.length, 6);
  assert.equal(enemy.sixClassOutcome.complete, true);
  assert.ok(Math.abs(enemy.sixClassOutcome.totalProbability - 1) < 0.001);
  assert.equal(enemy.sixClassOutcome.isCalibrated, true);
  assert.equal(enemy.sixClassOutcome.classes.find(item => item.key === 'win_elimination_planted').probability > 0, true);
  assert.equal(enemy.sixClassOutcome.classes.find(item => item.key === 'win_elimination_no_plant').probability > 0, true);
  assert.equal(enemy.hasPlantedEliminationBranch, true);
  assert.equal(enemy.hasUnplantedEliminationBranch, true);
  assert.equal(enemy.branches.find(branch => branch.scenario.label === 'target_win_objective').outcomeClass, 'win_objective');
  assert.equal(
    enemy.branches.find(branch => branch.scenario.label === 'target_win_elimination_planted').isPlantedElimination,
    true
  );
  assert.equal(
    enemy.branches.find(branch => branch.scenario.label === 'target_win_elimination_no_plant').isUnplantedElimination,
    true
  );
  assert.equal(enemy.calibrationMetadata.intervalMode, 'quantile_mixture');
  assert.equal(enemy.calibrationMetadata.forecastIntervalCalibrationVersion, 'forecast-interval-conformal-2025.12.2');
  assert.equal(enemy.calibrationMetadata.intervalCalibrated, true);

  const speculative = EconomyShape.shapeForecastResult(iteration4Fixture.speculativeForecastResult);
  assert.equal(speculative.forecasts[0].outcomeModelVersion, '');
  assert.equal(speculative.forecasts[0].isSpeculative, true);
  assert.equal(speculative.forecasts[0].sixClassOutcome.isSpeculative, true);

  const playerSmooth = EconomyShape.shapeSmoothResult(iteration4Fixture.playerSmoothingResult);
  assert.equal(playerSmooth.playerMode, true);
  assert.equal(playerSmooth.exactPlayerCaps, true);
  assert.equal(playerSmooth.nonCausal, true);
  assert.equal(playerSmooth.method, 'player_factored_grid_smoother_v1');
  assert.equal(playerSmooth.intervalCalibrationVersion, 'smoothing-interval-conformal-2025.12.2');
  assert.equal(playerSmooth.rounds[0].players.length, 5);
  assert.equal(playerSmooth.rounds[0].players[0].label, 'Sample P1');
  assert.equal(playerSmooth.rounds[0].players[0].preBuyMoney.point, 800);
  assert.ok(playerSmooth.rounds[0].players[0].hasObservation);
  assert.equal(playerSmooth.rounds[1].evidenceClass, 'interpolated');
  assert.equal(playerSmooth.rounds[1].statePrior, true);
  for (const round of playerSmooth.rounds) {
    for (const player of round.players) {
      for (const field of ['preBuyMoney', 'postBuyMoney', 'spent', 'endCash']) {
        assert.ok(player[field].low >= 0 && player[field].high <= 16000);
      }
    }
  }

  const particleSmooth = EconomyShape.shapeSmoothResult(iteration4Fixture.playerParticleSmoothingResult);
  assert.equal(particleSmooth.playerMode, true);
  assert.equal(particleSmooth.method, 'player_particle_smoother_v1');
  assert.equal(particleSmooth.rounds[0].players.length, 5);

  const teamSmooth = EconomyShape.shapeSmoothResult(iteration4Fixture.teamSmoothingResult);
  assert.equal(teamSmooth.playerMode, false);
  assert.equal(teamSmooth.exactPlayerCaps, false);
  assert.equal(teamSmooth.rounds[0].players.length, 0);
  assert.equal(teamSmooth.rounds[0].evidenceClass, 'observed');
  assert.equal(teamSmooth.rounds[1].evidenceClass, 'interpolated');
  assert.equal(teamSmooth.rounds[1].statePrior, true);
  assert.equal(teamSmooth.intervalCalibrationVersion, 'smoothing-interval-conformal-2025.12.2');

  const shapedSnapshot = EconomyShape.shapeSnapshot(foundationSnapshot({ economyForecasts: iteration4Fixture.calibratedForecastResult.forecasts }), { now: NOW });
  assert.equal(shapedSnapshot.economyForecasts[0].outcomeModelVersion, 'future-outcome-2025.12.2');
  assert.equal(shapedSnapshot.economyForecasts[0].sixClassOutcome.classes.length, 6);
});

test('economy-live compact pop-out renders calibrated iteration 3/4 forecast metadata and 6-class outcomes', async () => {
  const rootEl = {
    children: [],
    replaceChildren(...nodes) {
      this.children = nodes;
    }
  };
  function makeEl(tag) {
    return {
      tag,
      nodeType: 1,
      className: '',
      attrs: {},
      events: {},
      children: [],
      disabled: false,
      value: '',
      append(...nodes) {
        this.children.push(...nodes);
      },
      addEventListener(type, fn) {
        this.events[type] = fn;
      },
      setAttribute(key, value) {
        this.attrs[key] = value;
      }
    };
  }
  const document = {
    readyState: 'loading',
    addEventListener: () => {},
    createElement: makeEl,
    createTextNode: text => ({ nodeType: 3, text: String(text) }),
    getElementById: id => (id === 'popout-root' ? rootEl : null)
  };
  const snapshot = foundationSnapshot({ economyForecasts: iteration4Fixture.calibratedForecastResult.forecasts });
  const api = {
    status: async () => foundationStatus(),
    start: async () => foundationStatus(),
    getState: async () => snapshot,
    popoutState: async () => ({ open: true, alwaysOnTop: true, bounds: null }),
    onUpdate: () => {},
    onPopoutState: () => {}
  };
  const context = vm.createContext({ document, economyApi: api, EconomyShape, console, Date, setTimeout });
  vm.runInContext(`${popoutSource}\nthis.__popout = EconomyPopoutUI;`, context);
  const ui = context.__popout;
  ui.init();
  await flushAsync(8);
  const text = treeText({ children: rootEl.children });
  for (const expected of [
    'Causal forecasts & scenarios',
    'Outcome model',
    'future-outcome-2025.12.2',
    'Outcome class probabilities',
    'Win · objective',
    'Loss · elimination (planted)',
    'planted',
    'no plant',
    'Calibrated outcome model probabilities are causal corpus-calibrated estimates'
  ]) {
    assert.ok(text.includes(expected), `calibrated popout contains "${expected}"`);
  }
  assert.equal(text.includes('Default scenario probabilities are speculative'), false);
});


function sessionSmoothStatus(extra = {}) {
  return runningStatus({
    hello: {
      engine: 'gegenschlag-engine',
      engineVersion: '0.1.0',
      protocol: 0,
      rulesetVersion: 'cs2-2025.12',
      features: [
        'gsi',
        'sessions',
        'economy-ledger',
        'suggestions',
        'manual-overrides',
        'vision-stub',
        'rules-parity',
        'replay-frames',
        'enemy-priors',
        'calibration',
        'economy-foundation',
        'economy-forecast',
        'economy-observations',
        'economy-adaptive',
        'economy-smoothing'
      ]
    },
    economyFeatures: { foundation: true, forecast: true, observations: true, adaptive: true, smooth: true, smoothing: true },
    vision: { available: false, provider: 'stub', capabilities: [] },
    ...extra
  });
}

test('EconomyShape and EconomySessionSmooth shape slice 6 session.smooth/replay smoothing and validate requests', () => {
  const shaped = EconomyShape.shapeSessionSmoothResult(slice6Smooth);
  assert.equal(shaped.nonCausal, true);
  assert.equal(shaped.deterministic, true);
  assert.equal(shaped.side, 'CT');
  assert.equal(shaped.playerMode, true);
  assert.equal(shaped.exactPlayerCaps, true);
  assert.equal(shaped.roster[0].label, 'alice');
  assert.equal(shaped.knownPlayers, 5);
  assert.equal(shaped.unknownSlots, 0);
  assert.equal(shaped.hasUnknownSlots, false);
  assert.equal(shaped.segments[0].fromRound, 1);
  assert.equal(shaped.selection.mode, 'range');
  assert.deepEqual(shaped.availableRounds, [1, 2, 3, 4]);
  assert.equal(shaped.versions.smoothingMethod, 'player_factored_grid_smoother_v1');
  assert.equal(shaped.evidence.rawPayloadCount, 12);
  assert.equal(shaped.evidence.manualOverrideActive, true);
  assert.equal(shaped.inputs[0].prior.source, 'prefix_rules');
  assert.equal(shaped.rounds[0].preBuyMoney.point, 4000);
  assert.equal(shaped.rounds[0].players[0].unknownSlot, false);
  assert.equal(shaped.rounds[0].players[0].label, 'alice');
  assert.match(shaped.unknowns[0], /session\.smooth\.inputs/);

  const replaySmooth = EconomyShape.shapeReplayPostMatchSmoothing(slice6ReplaySmoothing);
  assert.equal(replaySmooth.available, true);
  assert.equal(replaySmooth.postMatch, true);
  assert.equal(replaySmooth.causal, false);
  assert.equal(replaySmooth.nonCausal, true);
  assert.equal(replaySmooth.roundCount, 4);
  assert.equal(replaySmooth.latestRound.round, 4);
  assert.equal(replaySmooth.latestRound.preBuyMoney.point, 12000);
  assert.equal(replaySmooth.exactPlayerCaps, true);
  assert.equal(replaySmooth.unknownCount, 0);
  const unavailable = EconomyShape.shapeReplayPostMatchSmoothing({
    available: false,
    postMatch: true,
    causal: false,
    reason: 'session has no completed recorded rounds'
  });
  assert.equal(unavailable.available, false);
  assert.equal(unavailable.nonCausal, true);
  assert.match(unavailable.reason, /no completed recorded rounds/);

  const partial = EconomyShape.shapeSessionSmoothResult({
    ...slice6Smooth,
    knownPlayers: 2,
    unknownSlots: 3,
    distinctKnownPlayers: 2,
    segments: [{ ...slice6Smooth.segments[0], knownPlayers: 2, unknownSlots: 3 }],
    rounds: [
      {
        ...slice6Smooth.rounds[0],
        players: [
          ...slice6Smooth.rounds[0].players,
          {
            preBuyMoney: { point: 800, low: 700, high: 900 },
            postBuyMoney: { point: 600, low: 500, high: 700 },
            spent: { point: 200, low: 100, high: 300 },
            endCash: { point: 2600, low: 2400, high: 2800 },
            income: 2000,
            hasObservation: false,
            unknownSlot: true
          }
        ]
      }
    ]
  });
  assert.equal(partial.hasUnknownSlots, true);
  assert.equal(partial.unknownSlots, 3);
  assert.equal(partial.rounds[0].players.at(-1).unknownSlot, true);
  assert.equal(partial.rounds[0].players.at(-1).label, 'Anonymous slot');

  const { sessionSmooth, state } = loadLiveApi();
  state.economyLive = { status: sessionSmoothStatus(), shaped: EconomyShape.shapeSnapshot(sampleSnapshot(), { now: NOW }) };
  const built = sessionSmooth.buildRequest(state.economyLive);
  assert.deepEqual(plain(built.payload), {
    sessionId: 'sess-1',
    options: {
      useLedgerObservations: true,
      useRawSnapshots: true,
      includeManualObservations: true,
      playerMode: 'auto',
      playerAttribution: 'observed',
      causalPrior: 'prefix'
    },
    config: { useIntervalCalibration: true }
  });
  state.economyLive.sessionSmooth = {
    ...sessionSmooth.defaultState(),
    side: 'CT',
    roundsMode: 'range',
    roundsFrom: '2',
    roundsTo: '4',
    playerMode: 'player',
    playerAttribution: 'anonymous',
    causalPrior: 'none',
    useRawSnapshots: false,
    useLedgerObservations: false,
    includeManualObservations: false,
    useCalibration: false,
    teamObservationSigma: '500',
    customJson: JSON.stringify({
      priors: [{ round: 2, preBuyPrior: 19000, preBuyPriorSigma: 1500 }],
      observations: [{ round: 2, teamPostBuy: 12000, teamSigma: 450 }],
      config: { playerParticles: 64 }
    })
  };
  const customBuilt = sessionSmooth.buildRequest(state.economyLive);
  assert.equal(customBuilt.payload.side, 'CT');
  assert.deepEqual(plain(customBuilt.payload.rounds), { from: 2, to: 4 });
  assert.equal(customBuilt.payload.options.useRawSnapshots, false);
  assert.equal(customBuilt.payload.options.useLedgerObservations, false);
  assert.equal(customBuilt.payload.options.includeManualObservations, false);
  assert.equal(customBuilt.payload.options.playerMode, 'player');
  assert.equal(customBuilt.payload.options.playerAttribution, 'anonymous');
  assert.equal(customBuilt.payload.options.causalPrior, 'none');
  assert.equal(customBuilt.payload.options.teamObservationSigma, 500);
  assert.deepEqual(plain(customBuilt.payload.priors), [{ round: 2, preBuyPrior: 19000, preBuyPriorSigma: 1500 }]);
  assert.deepEqual(plain(customBuilt.payload.observations), [{ round: 2, teamPostBuy: 12000, teamSigma: 450 }]);
  assert.deepEqual(plain(customBuilt.payload.config), { useIntervalCalibration: false, playerParticles: 64 });
  state.economyLive.sessionSmooth.roundsMode = 'list';
  state.economyLive.sessionSmooth.roundsList = '4, 2, 2';
  assert.deepEqual(plain(sessionSmooth.buildRequest(state.economyLive).payload.rounds), [2, 4]);
  state.economyLive.sessionSmooth.roundsList = '';
  assert.equal(sessionSmooth.buildRequest(state.economyLive).error, 'error_round_list_empty');
  state.economyLive.sessionSmooth.roundsMode = 'range';
  state.economyLive.sessionSmooth.roundsFrom = '';
  state.economyLive.sessionSmooth.roundsTo = '';
  assert.equal(sessionSmooth.buildRequest(state.economyLive).error, 'error_round_range');
  state.economyLive.sessionSmooth.roundsMode = 'all';
  state.economyLive.sessionSmooth.customJson = '{bad';
  assert.equal(sessionSmooth.buildRequest(state.economyLive).error, 'error_custom_json_invalid');
  state.economyLive.sessionSmooth.customJson = JSON.stringify({ rounds: [] });
  assert.equal(sessionSmooth.buildRequest(state.economyLive).error, 'error_custom_json_keys');
  state.economyLive.sessionSmooth.customJson = '';
  state.economyLive.sessionSmooth.teamObservationSigma = '-5';
  assert.equal(sessionSmooth.buildRequest(state.economyLive).error, 'error_sigma');
  state.economyLive.sessionSmooth.teamObservationSigma = '';
  state.economyLive.sessionSmooth.sessionId = 'bad id';
  assert.equal(sessionSmooth.buildRequest(state.economyLive).error, 'error_session_id');
  assert.equal(sessionSmooth.isHistorical(state.economyLive, 'sess-old'), true);
  assert.equal(sessionSmooth.isHistorical(state.economyLive, 'sess-1'), false);
  assert.equal(sessionSmooth.parseRoundList('1, 2, 2, 4').rounds.join(','), '1,2,4');
});

test('EconomyLive renders saved-session post-match smoothing, drives session.smooth, unknown slots, replay summary and edge states', async () => {
  const calls = [];
  const sessions = {
    sessions: [
      { sessionId: 'sess-1', mapName: 'de_dust2', mode: 'competitive', endedAtMs: null, payloadCount: 12, roundsSeen: 4 },
      { sessionId: 'sess-old', mapName: 'de_inferno', mode: 'competitive', endedAtMs: NOW - 1000, payloadCount: 8, roundsSeen: 3 }
    ]
  };
  let nextSmooth = slice6Smooth;
  const api = {
    economyLiveStatus: async () => sessionSmoothStatus(),
    economyLiveStart: async () => sessionSmoothStatus(),
    economyLiveGetState: async () => sampleSnapshot(),
    economyLiveManualGet: async () => ({ overrides: {}, snapshot: sampleSnapshot() }),
    economyLiveSessionList: async () => sessions,
    economyLivePopoutState: async () => ({ open: false, alwaysOnTop: true, bounds: null }),
    economyLiveSessionSmooth: async input => {
      calls.push(['sessionSmooth', input]);
      return nextSmooth;
    },
    economyLiveSessionReplay: async input => {
      calls.push(['replay', input]);
      return { ...slice2Replay, postMatchSmoothing: slice6ReplaySmoothing };
    }
  };
  const { live, state, toasts, sessionSmooth } = loadLiveApi({ api });
  const status = sessionSmoothStatus();
  live.handleUpdate({ type: 'snapshot', status, snapshot: sampleSnapshot() });
  state.economyLive.sessions = sessions.sessions;
  state.economyLive.sessionsLoaded = true;
  live.activate();
  await flushAsync(8);
  let text = treeText(live.view());
  for (const expected of [
    'Saved-session post-match smoothing (non-causal)',
    'post-match · non-causal',
    'Post-match (non-causal) saved-session smoothing',
    'Read-only deterministic path',
    'Active session: smoothing is deterministic and read-only',
    'Session id (blank = active current session)',
    'Target side',
    'Round selection',
    'Player mode',
    'Player attribution',
    'Causal priors',
    'Use raw GSI snapshots',
    'Use ledger observations',
    'Use manual override fallback',
    'Apply saved-session interval calibration',
    'Run saved-session smoothing',
    'Reset form'
  ]) {
    assert.ok(text.includes(expected), `session smoothing card contains "${expected}"`);
  }
  assert.equal(sessionSmooth.featuresOf({ status: { ...status, economyFeatures: null } }).smoothing, true, 'fallback feature helper checks hello feature');
  assert.equal(sessionSmooth.featuresOf({ status: { ...status, economyFeatures: null, hello: { features: ['gsi'] } } }).smoothing, false);

  // Default run uses the active session id, no explicit side/rounds and default options/config.
  state.economyLive.sessionSmooth.sessionId = '';
  await live.sessionSmoothRun();
  assert.deepEqual(plain(calls.find(call => call[0] === 'sessionSmooth')[1]), {
    sessionId: 'sess-1',
    options: {
      useLedgerObservations: true,
      useRawSnapshots: true,
      includeManualObservations: true,
      playerMode: 'auto',
      playerAttribution: 'observed',
      causalPrior: 'prefix'
    },
    config: { useIntervalCalibration: true }
  });
  text = treeText(live.view());
  for (const expected of [
    'Post-match saved-session smoothing result',
    'postMatch · causal=false',
    'deterministic replay',
    'Player-aware',
    'Exact $16k player caps',
    'Interval calibration smoothing-interval-conformal-2025.12.2',
    'player_factored_grid_smoother_v1',
    'Segments (reset-bounded)',
    'Segment 1: rounds 1–4',
    'Derived roster',
    'alice',
    'ledger_scoreboard',
    'Team-total bands',
    'Pre-buy cash band',
    '$4,000 ($4,000 – $4,000)',
    'Per-player bands',
    'snapshot observation',
    'Class: observed',
    'Smoothing assumptions',
    'Explicit unknowns',
    'session.smooth.inputs'
  ]) {
    assert.ok(text.includes(expected), `session smoothing result contains "${expected}"`);
  }
  assert.ok(toasts.some(toast => /Saved-session smoothing completed/.test(toast.message)));

  // Options/range/custom JSON/sigmas and unknown-slot player rows.
  const partialResult = {
    ...slice6Smooth,
    side: 'T',
    knownPlayers: 2,
    unknownSlots: 3,
    distinctKnownPlayers: 2,
    segments: [{ ...slice6Smooth.segments[0], knownPlayers: 2, unknownSlots: 3 }],
    rounds: [
      {
        ...slice6Smooth.rounds[0],
        players: [
          ...slice6Smooth.rounds[0].players,
          {
            preBuyMoney: { point: 800, low: 700, high: 900 },
            postBuyMoney: { point: 600, low: 500, high: 700 },
            spent: { point: 200, low: 100, high: 300 },
            endCash: { point: 2600, low: 2400, high: 2800 },
            income: 2000,
            hasObservation: false,
            unknownSlot: true
          }
        ]
      }
    ],
    unknowns: [
      { path: 'session.smooth.inputs', reason: 'round 1: 3 of 5 roster slots are unknown; anonymous slots share residual team income' }
    ]
  };
  nextSmooth = partialResult;
  Object.assign(state.economyLive.sessionSmooth, {
    sessionId: 'sess-old',
    side: 'T',
    roundsMode: 'range',
    roundsFrom: '1',
    roundsTo: '3',
    playerMode: 'player',
    playerAttribution: 'anonymous',
    causalPrior: 'none',
    useRawSnapshots: false,
    useLedgerObservations: false,
    includeManualObservations: false,
    useCalibration: false,
    teamObservationSigma: '500',
    customJson: JSON.stringify({
      priors: [{ round: 2, preBuyPrior: 19000, preBuyPriorSigma: 1500 }],
      observations: [{ round: 2, teamPostBuy: 12000, teamSigma: 450 }],
      config: { playerParticles: 64 }
    })
  });
  text = treeText(live.view());
  assert.ok(text.includes('Saved/historical session selected'));
  await live.sessionSmoothRun();
  const customCall = plain(calls.filter(call => call[0] === 'sessionSmooth').at(-1)[1]);
  assert.equal(customCall.sessionId, 'sess-old');
  assert.equal(customCall.side, 'T');
  assert.deepEqual(customCall.rounds, { from: 1, to: 3 });
  assert.equal(customCall.options.useRawSnapshots, false);
  assert.equal(customCall.options.useLedgerObservations, false);
  assert.equal(customCall.options.includeManualObservations, false);
  assert.equal(customCall.options.playerMode, 'player');
  assert.equal(customCall.options.playerAttribution, 'anonymous');
  assert.equal(customCall.options.causalPrior, 'none');
  assert.equal(customCall.options.teamObservationSigma, 500);
  assert.deepEqual(customCall.priors, [{ round: 2, preBuyPrior: 19000, preBuyPriorSigma: 1500 }]);
  assert.deepEqual(customCall.observations, [{ round: 2, teamPostBuy: 12000, teamSigma: 450 }]);
  assert.deepEqual(customCall.config, { useIntervalCalibration: false, playerParticles: 64 });
  text = treeText(live.view());
  for (const expected of ['3 unknown slot(s)', 'Anonymous slot', 'Unknown slot (anonymous)']) {
    assert.ok(text.includes(expected), `partial roster result contains "${expected}"`);
  }

  // Client-side validation errors never reach IPC.
  const callCount = calls.length;
  state.economyLive.sessionSmooth.roundsFrom = '3';
  state.economyLive.sessionSmooth.roundsTo = '1';
  await live.sessionSmoothRun();
  assert.equal(calls.length, callCount);
  assert.match(state.economyLive.sessionSmooth.error, /From round must be less than or equal/);
  assert.ok(treeText(live.view()).includes('From round must be less than or equal'));
  state.economyLive.sessionSmooth.roundsMode = 'list';
  state.economyLive.sessionSmooth.roundsList = 'abc';
  await live.sessionSmoothRun();
  assert.equal(calls.length, callCount);
  assert.match(state.economyLive.sessionSmooth.error, /Round numbers must be positive integers/);
  state.economyLive.sessionSmooth.roundsMode = 'all';
  state.economyLive.sessionSmooth.customJson = '{not json';
  await live.sessionSmoothRun();
  assert.equal(calls.length, callCount);
  assert.match(state.economyLive.sessionSmooth.error, /not valid JSON/);
  state.economyLive.sessionSmooth.customJson = JSON.stringify({ rounds: [] });
  await live.sessionSmoothRun();
  assert.match(state.economyLive.sessionSmooth.error, /only accepts priors, observations and config/);
  state.economyLive.sessionSmooth.customJson = '';
  state.economyLive.sessionSmooth.teamObservationSigma = '0';
  await live.sessionSmoothRun();
  assert.equal(calls.length, callCount);
  assert.match(state.economyLive.sessionSmooth.error, /positive numbers/);
  state.economyLive.sessionSmooth.teamObservationSigma = '';

  // Replay summary integrates postMatchSmoothing and the "Use this session" action.
  await live.openReplay('sess-1');
  await flushAsync(4);
  text = treeText(live.view());
  for (const expected of [
    'Saved-session post-match smoothing summary',
    'Read-only non-causal summary',
    'Summary side',
    'Summary rounds',
    'Summary method',
    'Use this session'
  ]) {
    assert.ok(text.includes(expected), `replay summary contains "${expected}"`);
  }
  const useButton = descendants(live.view()).find(
    node => node.tag === 'button' && typeof node.attrs?.onclick === 'function' && treeText(node).includes('Use this session')
  );
  assert.ok(useButton, 'replay summary use-session button exists');
  useButton.attrs.onclick();
  assert.equal(state.economyLive.sessionSmooth.sessionId, 'sess-1');

  // Reset clears the result and form state.
  live.sessionSmoothReset();
  assert.equal(state.economyLive.sessionSmooth.result, null);
  assert.equal(state.economyLive.sessionSmooth.sessionId, '');
  assert.equal(treeText(live.view()).includes('Post-match saved-session smoothing result'), false);

  // Feature missing is gated without calling IPC.
  const missingStatus = sessionSmoothStatus({
    hello: {
      engine: 'gegenschlag-engine',
      engineVersion: '0.1.0',
      protocol: 0,
      rulesetVersion: 'cs2-2025.12',
      features: ['gsi', 'sessions', 'economy-foundation']
    },
    economyFeatures: { foundation: true, forecast: true, observations: true, adaptive: true, smooth: true, smoothing: false }
  });
  live.handleUpdate({ type: 'state', status: missingStatus, snapshot: sampleSnapshot() });
  text = treeText(live.view());
  assert.ok(text.includes('Feature missing'));
  assert.ok(text.includes('does not advertise economy-smoothing'));
  const beforeMissing = calls.length;
  await live.sessionSmoothRun();
  assert.equal(calls.length, beforeMissing);
  assert.match(state.economyLive.sessionSmooth.error, /does not advertise economy-smoothing/);

  // No-session state is explained and refused client-side.
  live.closeReplay();
  live.handleUpdate({
    type: 'state',
    status: sessionSmoothStatus({ sessionId: null, economyFeatures: { foundation: true, smoothing: true } }),
    snapshot: null
  });
  state.economyLive.sessions = [];
  state.economyLive.sessionSmooth.sessionId = '';
  live.sessionSmoothReset();
  text = treeText(live.view());
  assert.ok(text.includes('No active or stored session available yet'));
  const beforeNoSession = calls.length;
  await live.sessionSmoothRun();
  assert.equal(calls.length, beforeNoSession);
  assert.match(state.economyLive.sessionSmooth.error, /No active or stored session available/);
});

