const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { rating2, impact2, RATING2, TRADE_SECONDS, buildMatchStats } = require('../src/lib/stats');

const P = {
  A: '76561190000000001',
  B: '76561190000000002',
  C: '76561190000000003',
  D: '76561190000000004',
  E: '76561190000000005',
  F: '76561190000000006'
};

function matchCore(rounds, kills = []) {
  return {
    tickrate: 64,
    players: Object.entries(P).map(([key, steamid]) => ({ steamid, name: key })),
    rounds,
    kills
  };
}
function round(num, teams, winner = 'T') {
  const roster = {};
  for (const id of teams.T) roster[id] = { team: 'T', alive: true };
  for (const id of teams.CT) roster[id] = { team: 'CT', alive: true };
  return { num, startTick: 0, freezeEndTick: 100, endTick: 5000, winner, roster };
}
const events = { damage: [], blinds: [], throws: [] };
const kill = (roundNum, tick, attacker, attackerTeam, victim, victimTeam, extra = {}) => ({
  round: roundNum,
  tick,
  attacker,
  attackerTeam,
  victim,
  victimTeam,
  assister: null,
  assisterTeam: null,
  flashAssist: false,
  headshot: false,
  weapon: 'ak47',
  ...extra
});
const find = (st, steamid) => st.teams.flatMap(t => t.players).find(p => p.steamid === steamid);

test('rating2 matches the flashed.gg Rating 2.0 regression and Impact approximation', () => {
  assert.equal(RATING2.kast, 0.0073);
  assert.equal(RATING2.kpr, 0.3591);
  assert.equal(RATING2.dpr, -0.5329);
  assert.equal(RATING2.impact, 0.2372);
  assert.equal(RATING2.adr, 0.0032);
  assert.equal(RATING2.intercept, 0.1587);
  assert.deepEqual({ ...RATING2 }, {
    kast: 0.0073,
    kpr: 0.3591,
    dpr: -0.5329,
    impact: 0.2372,
    adr: 0.0032,
    intercept: 0.1587,
    impactKpr: 2.13,
    impactApr: 0.42,
    impactIntercept: -0.41
  });

  // KPR 0.8, DPR 0.6, APR 0.2, KAST 75, ADR 80 => Impact 1.378, Rating 1.2566016.
  const s = { rounds: 20, kills: 16, deaths: 12, assists: 4, kast: 75, adr: 80 };
  assert.ok(Math.abs(impact2(0.8, 0.2) - 1.378) < 1e-12);
  assert.equal(rating2(s), 1.2566016);
  assert.equal(rating2({ ...s, rounds: 0 }), null);
  assert.equal(rating2(s) >= 1.0, true);
  assert.equal(rating2({ rounds: 20, kills: 10, deaths: 16, assists: 2, kast: 55, adr: 50 }) < 1.0, true);
  // Article's dirty Impact formula uses assists per round (regular assists, flash assists excluded).
  const flashOnly = { rounds: 20, kills: 16, deaths: 12, assists: 4, kast: 75, adr: 80 };
  assert.equal(rating2({ ...flashOnly, assists: 8 }), 1.2566016 + 0.2372 * 0.42 * 0.2);
});

test('KAST counts regular assists, excludes flash assists, and credits one earliest traded victim per trade kill', () => {
  const r = round(1, { T: [P.A, P.B, P.C], CT: [P.D, P.E, P.F] }, 'T');
  // D kills A (flash-assisted by E), then B; C kills D 371 ticks (5.796875 s) later,
  // within the 5.8 s effective trade window, then kills E. F survives.
  const kills = [
    kill(1, 1000, P.D, 'CT', P.A, 'T', { assister: P.E, assisterTeam: 'CT', flashAssist: true }),
    kill(1, 1100, P.D, 'CT', P.B, 'T'),
    kill(1, 1000 + 371, P.C, 'T', P.D, 'CT'),
    kill(1, 1400, P.C, 'T', P.E, 'CT')
  ];
  const st = buildMatchStats(matchCore([r], kills), events, P.A);
  const a = find(st, P.A), b = find(st, P.B), c = find(st, P.C);
  const d = find(st, P.D), e = find(st, P.E), f = find(st, P.F);

  assert.equal(a.deaths, 1);
  assert.equal(a.tradedDeaths, 1);
  assert.equal(a.kastRounds, 1, 'A was the earliest victim and was traded');
  assert.equal(b.deaths, 1);
  assert.equal(b.tradedDeaths, 0, 'later victim of the same multi-kill does not get trade credit');
  assert.equal(b.kastRounds, 0, 'B died with no kill, assist, survival or traded death');
  assert.equal(c.kills, 2);
  assert.equal(c.tradeKills, 1);
  assert.equal(c.kastRounds, 1);
  assert.equal(d.kills, 2);
  assert.equal(d.kastRounds, 1);
  assert.equal(e.flashAssists, 1);
  assert.equal(e.assists, 0);
  assert.equal(e.kastRounds, 0, 'flash assist alone does not count as KAST assist');
  assert.equal(f.kastRounds, 1, 'surviving the round counts');
  for (const team of st.teams) {
    const ratings = team.players.map(p => p.rating);
    assert.deepEqual(ratings, [...ratings].sort((x, y) => y - x), 'players stay ranked by rating');
  }
  assert.equal(TRADE_SECONDS, 5.8);
});

test('a trade just outside the effective window is not credited', () => {
  const r = round(1, { T: [P.A, P.B, P.C], CT: [P.D, P.E, P.F] }, 'T');
  const kills = [
    kill(1, 1000, P.D, 'CT', P.A, 'T'),
    kill(1, 1000 + 372, P.C, 'T', P.D, 'CT') // 5.8125 s > 5.8 s
  ];
  const st = buildMatchStats(matchCore([r], kills), events, P.A);
  const a = find(st, P.A), c = find(st, P.C);
  assert.equal(a.deaths, 1);
  assert.equal(a.tradedDeaths, 0);
  assert.equal(a.kastRounds, 0);
  assert.equal(c.tradeKills, 0);
  assert.equal(c.kastRounds, 1);
});

test('side filters and sides summaries limit each side and keep team rounds consistent', () => {
  const r1 = round(1, { T: [P.A, P.B, P.C], CT: [P.D, P.E, P.F] }, 'T');
  const r2 = round(2, { T: [P.D, P.E, P.F], CT: [P.A, P.B, P.C] }, 'CT');
  const kills = [
    kill(1, 1000, P.A, 'T', P.D, 'CT'),
    kill(1, 1050, P.B, 'T', P.E, 'CT'),
    kill(2, 1000, P.A, 'CT', P.D, 'T'),
    kill(2, 1100, P.A, 'CT', P.E, 'T'),
    kill(2, 1200, P.B, 'CT', P.F, 'T')
  ];
  const core = matchCore([r1, r2], kills);
  const st = buildMatchStats(core, events, null, { sides: true });
  const a = find(st, P.A);
  assert.equal(a.rounds, 2);
  assert.equal(a.kills, 3);
  assert.equal(a.side.T.rounds, 1);
  assert.equal(a.side.CT.rounds, 1);
  assert.equal(a.side.T.fk, 1);
  assert.equal(a.side.CT.fk, 1);
  const sideT = { teams: st.sides.T.teams }, sideCT = { teams: st.sides.CT.teams };
  assert.equal(find(sideT, P.A).rounds, 1);
  assert.equal(find(sideT, P.A).kills, 1);
  assert.equal(find(sideT, P.A).rating, rating2(find(sideT, P.A)));
  assert.equal(find(sideCT, P.A).rounds, 1);
  assert.equal(find(sideCT, P.A).kills, 2);
  assert.equal(find(sideCT, P.A).rating, rating2(find(sideCT, P.A)));
  assert.equal(st.sides.CT.rounds, undefined);
  assert.equal(st.sides.T.teams.reduce((sum, t) => sum + t.score, 0), 1, 'T-side summary counts only rounds won on T');
});

test('overview aggregate round-weights match ratings, equal to rating2 on pooled stats', () => {
  const source = fs.readFileSync(require.resolve('../src/renderer/app.js'), 'utf8');
  const ctx = vm.createContext({});
  vm.runInContext(
    source.slice(source.indexOf('function aggregate(list)'), source.indexOf('// Small building blocks')) + '\nthis.aggregate = aggregate;',
    ctx
  );
  const sample = [
    { rounds: 20, kills: 18, deaths: 14, assists: 5, damage: 1700, kastRounds: 16, map: 'de_cache', result: 'W', score: [13, 9] },
    { rounds: 24, kills: 14, deaths: 16, assists: 3, damage: 1500, kastRounds: 15, map: 'de_inferno', result: 'L', score: [10, 13] },
    { rounds: 16, kills: 16, deaths: 8, assists: 4, damage: 1600, kastRounds: 14, map: 'de_mirage', result: 'W', score: [13, 7] }
  ].map(m => ({
    ...m,
    hsKills: 0,
    firstKills: 0,
    firstDeaths: 0,
    tradeKills: 0,
    utilityDamage: 0,
    enemiesFlashed: 0,
    flashAssists: 0,
    side: { T: { rounds: 0, won: 0, fk: 0, fd: 0 }, CT: { rounds: 0, won: 0, fk: 0, fd: 0 } },
    clutches: { vs: {} },
    multi: {},
    weapons: {},
    mates: [],
    rating: rating2({
      rounds: m.rounds,
      kills: m.kills,
      deaths: m.deaths,
      assists: m.assists,
      kast: (100 * m.kastRounds) / m.rounds,
      adr: m.damage / m.rounds
    })
  }));
  const t = ctx.aggregate(sample);
  const pooled = rating2({
    rounds: t.rounds,
    kills: t.kills,
    deaths: t.deaths,
    assists: t.assists,
    kast: (100 * t.kastRounds) / t.rounds,
    adr: t.damage / t.rounds
  });
  assert.equal(t.ratingRounds ?? t.rounds, t.rounds);
  assert.ok(Math.abs(t.rating - pooled) < 1e-12, `aggregate ${t.rating} equals pooled formula ${pooled}`);
});

test('rating colours use the same thresholds as the overview rating levels and display to 2 decimals', () => {
  const source = fs.readFileSync(require.resolve('../src/renderer/app.js'), 'utf8');
  const levelCtx = {};
  vm.runInNewContext(
    source.slice(source.indexOf('const RATING_LEVELS ='), source.indexOf('// Left panel')) + '\nthis.RATING_LEVELS = RATING_LEVELS;',
    levelCtx
  );
  const levels = levelCtx.RATING_LEVELS;
  const classCtx = {};
  vm.runInNewContext(
    source.slice(source.indexOf('const ratingClass ='), source.indexOf('// [header, tooltip')) + '\nthis.ratingClass = ratingClass;',
    classCtx
  );
  const ratingClass = classCtx.ratingClass;
  assert.deepEqual(Array.from(levels, ([min, label]) => [min, label]), [
    [1.2, 'Excellent'],
    [1.08, 'Good'],
    [0.95, 'Average'],
    [0.85, 'Below average'],
    [-Infinity, 'Below typical']
  ]);
  assert.equal(ratingClass(1.08), 'good');
  assert.equal(ratingClass(1.079), '');
  assert.equal(ratingClass(0.95), '');
  assert.equal(ratingClass(0.949), 'bad');
  assert.equal(ratingClass(null), '');
  assert.match(source, /p\.rating\.toFixed\(2\)/);
});
