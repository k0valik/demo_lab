/* global h, clamp, fmtNum, showHistPop, hideHistPopSoon */
'use strict';

// Overview statistics and pure helpers (extracted from app.js; loaded after it): periods, aggregate
// summaries, stat tiles/benchmarks/rating levels, histogram SVG helper and rating curve math.
// No DOM or app state at load time; classic-script globals plus module.exports for Node tests.

const PERIODS = [
  ['all', 'All time'],
  ['7d', 'Last 7 days'],
  ['30d', 'Last 30 days'],
  ['90d', 'Last 90 days'],
  ['20', 'Last 20 matches'],
  ['10', 'Last 10 matches']
];


function aggregate(list) {
  const side = () => ({ rounds: 0, won: 0, fk: 0, fd: 0 });
  const t = {
    played: list.length,
    won: 0,
    lost: 0,
    tied: 0,
    rounds: 0,
    kills: 0,
    deaths: 0,
    assists: 0,
    hs: 0,
    damage: 0,
    kastRounds: 0,
    ratingSum: 0,
    ratingRounds: 0,
    fk: 0,
    fd: 0,
    side: { T: side(), CT: side() },
    clutch: { 1: [0, 0], 2: [0, 0], 3: [0, 0], 4: [0, 0], 5: [0, 0] },
    multi: { 2: 0, 3: 0, 4: 0, 5: 0 },
    trades: 0,
    utility: 0,
    flashed: 0,
    flashAssists: 0,
    weapons: {},
    maps: {},
    mates: {},
    aim: { reaction: [], ttd: [] },
    aimFallback: 0,
    util: null,
    utilRounds: 0 // grenade totals (UTIL_FIELDS of lib/utilityStats.js) over the matches that have them
  };
  for (const m of list) {
    t[m.result === 'W' ? 'won' : m.result === 'L' ? 'lost' : 'tied']++;
    t.rounds += m.rounds;
    t.kills += m.kills;
    t.deaths += m.deaths;
    t.assists += m.assists;
    t.hs += m.hsKills;
    t.damage += m.damage;
    t.kastRounds += m.kastRounds;
    t.fk += m.firstKills;
    t.fd += m.firstDeaths;
    t.trades += m.tradeKills;
    t.utility += m.utilityDamage;
    t.flashed += m.enemiesFlashed;
    t.flashAssists += m.flashAssists;
    if (m.aim) {
      // Radar-fallback timing is biased (it mostly starts when the enemy is shot); keep it out of
      // pooled overview numbers and count it so the tiles can say why a match is missing.
      if (m.aim.los === false) t.aimFallback++;
      else {
        t.aim.reaction.push(...(m.aim.reaction || []));
        t.aim.ttd.push(...(m.aim.ttd || []));
      }
    }
    if (m.util) {
      t.util ||= m.util.map(() => 0);
      m.util.forEach((v, i) => {
        t.util[i] += v;
      });
      t.utilRounds += m.rounds;
    }
    if (m.rating != null) {
      t.ratingSum += m.rating * m.rounds;
      t.ratingRounds += m.rounds;
    }
    for (const s of ['T', 'CT']) for (const k of ['rounds', 'won', 'fk', 'fd']) t.side[s][k] += m.side?.[s]?.[k] || 0;
    for (const n of [1, 2, 3, 4, 5]) {
      t.clutch[n][0] += m.clutches.vs?.[n]?.[0] || 0;
      t.clutch[n][1] += m.clutches.vs?.[n]?.[1] || 0;
    }
    for (const n of [2, 3, 4, 5]) t.multi[n] += m.multi[n] || 0;
    for (const [w, [k, hs]] of Object.entries(m.weapons)) {
      const r = (t.weapons[w] ||= [0, 0]);
      r[0] += k;
      r[1] += hs;
    }
    const mp = (t.maps[m.map] ||= {
      map: m.map,
      played: 0,
      won: 0,
      lost: 0,
      rounds: 0,
      kills: 0,
      deaths: 0,
      damage: 0,
      ratingSum: 0,
      ratingRounds: 0,
      side: { T: side(), CT: side() }
    });
    mp.played++;
    if (m.result === 'W') mp.won++;
    if (m.result === 'L') mp.lost++;
    mp.rounds += m.rounds;
    mp.kills += m.kills;
    mp.deaths += m.deaths;
    mp.damage += m.damage;
    if (m.rating != null) {
      mp.ratingSum += m.rating * m.rounds;
      mp.ratingRounds += m.rounds;
    }
    for (const s of ['T', 'CT']) for (const k of ['rounds', 'won']) mp.side[s][k] += m.side?.[s]?.[k] || 0;
    for (const [id, name] of m.mates || []) {
      const x = (t.mates[id] ||= { id, name, played: 0, won: 0, lost: 0 });
      x.name = name;
      x.played++;
      if (m.result === 'W') x.won++;
      if (m.result === 'L') x.lost++;
    }
  }
  t.kd = t.deaths ? t.kills / t.deaths : t.kills;
  t.adr = t.rounds ? t.damage / t.rounds : 0;
  t.rating = t.ratingRounds ? t.ratingSum / t.ratingRounds : null;
  t.clutchWon = Object.values(t.clutch).reduce((s, c) => s + c[0], 0);
  t.clutchPlayed = Object.values(t.clutch).reduce((s, c) => s + c[1], 0);
  return t;
}


const qualityClass = (v, good, bad) => (v >= good ? 'good' : v < bad ? 'bad' : 'mid');

const per = (a, b) => (b ? a / b : null);
const overviewMedian = values => {
  if (!values?.length) return null;
  const sorted = [...values].sort((a, b) => a - b),
    mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const TILES = [
  { id: 'kd', k: 'K/D ratio', d: 2, m: m => (m.deaths ? m.kills / m.deaths : m.kills), t: t => t.kd },
  { id: 'adr', k: 'ADR', d: 1, m: m => per(m.damage, m.rounds), t: t => t.adr },
  { id: 'kills', k: 'Kills / round', d: 2, m: m => per(m.kills, m.rounds), t: t => per(t.kills, t.rounds) },
  { id: 'deaths', k: 'Deaths / round', d: 2, low: true, m: m => per(m.deaths, m.rounds), t: t => per(t.deaths, t.rounds) },
  { id: 'kast', k: 'KAST', u: '%', d: 1, m: m => per(100 * m.kastRounds, m.rounds), t: t => per(100 * t.kastRounds, t.rounds) },
  {
    id: 'opening',
    k: 'Opening duels won',
    u: '%',
    d: 0,
    m: m => per(100 * m.firstKills, m.firstKills + m.firstDeaths),
    t: t => per(100 * t.fk, t.fk + t.fd)
  },
  {
    id: 'multi',
    k: 'Multi-kill rounds',
    u: '%',
    d: 1,
    m: m => per(100 * Object.values(m.multi).reduce((a, b) => a + b, 0), m.rounds),
    t: t => per(100 * Object.values(t.multi).reduce((a, b) => a + b, 0), t.rounds)
  },
  { id: 'headshot', k: 'Headshot %', u: '%', d: 1, m: m => per(100 * m.hsKills, m.kills), t: t => per(100 * t.hs, t.kills) },
  {
    id: 'reaction',
    k: 'Reaction time',
    u: ' ms',
    d: 0,
    low: true,
    tip: 'Median time from an enemy entering your view (map-geometry line of sight) to your first fresh shot aimed at that enemy (within 1.5 s). Ongoing sprays don’t count; matches measured with radar fallback are excluded.',
    empty: 'Measure matches on the Aim tab to collect timing samples.',
    m: m => (m.aim?.los === false ? null : overviewMedian(m.aim?.reaction)),
    t: t => overviewMedian(t.aim.reaction),
    samples: t => t.aim.reaction.length
  },
  {
    id: 'damageTime',
    k: 'Time to Damage',
    u: ' ms',
    d: 0,
    low: true,
    tip: 'Median time from an enemy entering your view to your first gun damage on them, when your bullet damage landed strictly before theirs (within 1.5 s). Utility damage and same-tick trades don’t count; radar-fallback matches are excluded.',
    empty: 'Measure matches on the Aim tab to collect timing samples.',
    m: m => (m.aim?.los === false ? null : overviewMedian(m.aim?.ttd)),
    t: t => overviewMedian(t.aim.ttd),
    samples: t => t.aim.ttd.length
  },
  { id: 'utility', k: 'Utility damage / round', d: 1, m: m => per(m.utilityDamage, m.rounds), t: t => per(t.utility, t.rounds) },
  { id: 'flashed', k: 'Enemies flashed / round', d: 2, m: m => per(m.enemiesFlashed, m.rounds), t: t => per(t.flashed, t.rounds) }
];


// Distribution of a stat over the selected matches ({ v, m } items), with the selection's average and the
// last 10 matches as lines. Hovering a bar lists its matches (histPop), each one opens on click.
function histogram(items, avg, recent, fmt) {
  const W = 120,
    H = 38,
    n = 16;
  const s = items.map(it => it.v).sort((a, b) => a - b);
  const q = f => s[Math.min(s.length - 1, Math.floor(f * s.length))];
  let lo = q(0.03),
    hi = q(0.97);
  if (hi - lo < 1e-9) {
    lo -= 0.5;
    hi += 0.5;
  }
  const bins = Array.from({ length: n }, () => []);
  for (const it of items) bins[clamp(Math.floor(((it.v - lo) / (hi - lo)) * n), 0, n - 1)].push(it);
  const max = Math.max(1, ...bins.map(b => b.length));
  const x = v => (clamp((v - lo) / (hi - lo), 0, 1) * W).toFixed(1);
  const bw = W / n,
    avgBin = clamp(Math.floor(((avg - lo) / (hi - lo)) * n), 0, n - 1);
  const bars = bins
    .map((b, i) =>
      b.length
        ? `<rect data-bar="${i}" x="${(i * bw + 0.8).toFixed(1)}" width="${(bw - 1.6).toFixed(1)}" y="${(H - 2 - ((H - 6) * b.length) / max).toFixed(1)}" height="${(((H - 6) * b.length) / max).toFixed(1)}" class="${i === avgBin ? 'on' : ''}"/>`
        : ''
    )
    .join('');
  // Full-height invisible targets, so short bars are easy to hover.
  const hits = bins
    .map((b, i) =>
      b.length ? `<rect class="hit" data-b="${i}" x="${(i * bw).toFixed(1)}" width="${bw.toFixed(1)}" y="0" height="${H}"/>` : ''
    )
    .join('');
  const mark = (v, cls) => (v == null ? '' : `<line x1="${x(v)}" x2="${x(v)}" y1="0" y2="${H}" class="${cls}"/>`);
  const el = h('div', {
    class: 'tile-chart',
    html: `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" class="histo">${bars}<line x1="0" x2="${W}" y1="${H - 1}" y2="${H - 1}" class="base"/>${mark(avg, 'avg')}${mark(recent, 'rec')}${hits}</svg>`
  });
  // The scale: where the bars start and end (the 3rd and 97th percentile), so the shape has numbers.
  el.append(h('div', { class: 'histo-range', 'aria-hidden': 'true' }, h('span', {}, fmt(lo)), h('span', {}, fmt(hi))));
  el.addEventListener('mouseover', e => {
    const b = e.target.dataset?.b;
    if (b !== undefined) showHistPop(el, +b, n, bins[+b], fmt);
  });
  el.addEventListener('mouseleave', hideHistPopSoon);
  return el;
}


// Fixed typical-player references, not live global averages or rank-specific percentiles.
// K/D, ADR and HS use CStrike's published player medians (Nov 2026):
// https://cstrike.gg/cs2-good-kd-ratio, /cs2-good-adr, /cs2-headshot-percentage.
// Other centers are approximate app reference values. Bands are UI tolerances, not measured percentiles.
const STAT_BENCHMARKS = {
  kd: { average: 1.04, band: 0.1 },
  adr: { average: 77.3, band: 5 },
  kills: { average: 0.7, band: 0.05, estimated: true },
  deaths: { average: 0.7, band: 0.05, estimated: true },
  kast: { average: 70, band: 3, estimated: true },
  opening: { average: 50, band: 5, estimated: true },
  multi: { average: 15, band: 3, estimated: true },
  headshot: { average: 46.5, band: 5 },
  reaction: { average: 300, band: 30, estimated: true },
  damageTime: { average: 500, band: 50, estimated: true },
  utility: { average: 5, band: 1, estimated: true },
  flashed: { average: 0.5, band: 0.1, estimated: true }
};
function statBenchmarkColor(def, value) {
  const benchmark = STAT_BENCHMARKS[def.id];
  if (!benchmark || value == null || !Number.isFinite(value)) return 'neutral';
  // Inclusive neutral band; epsilon keeps decimal endpoints neutral despite binary rounding.
  const difference = (value - benchmark.average) * (def.low ? -1 : 1);
  return Math.abs(difference) <= benchmark.band + 1e-9 ? 'neutral' : difference > 0 ? 'up' : 'down';
}

function statTile(def, list, t, last10, showHistogram = true) {
  const items = list.map(m => ({ v: def.m(m), m })).filter(it => it.v != null && Number.isFinite(it.v));
  const vals = items.map(it => it.v);
  const avg = def.t(t),
    rec = list.length > 10 ? def.t(last10) : null;
  const fmt = v => (v == null ? '—' : v.toFixed(def.d));
  const better = rec == null || avg == null || Math.abs(rec - avg) < 10 ** -def.d ? null : rec > avg !== !!def.low;
  const benchmark = STAT_BENCHMARKS[def.id];
  const benchmarkTip = benchmark
    ? `${benchmark.estimated ? 'Estimated average-player reference' : 'Typical player (median)'}: ${fmt(benchmark.average)}${def.u || ''}. White within ±${fmt(benchmark.band)}${def.u || ''}; green is better, red is worse.${def.low ? ' Lower is better.' : ''}`
    : 'No average-player reference available.';
  const chart = showHistogram && vals.length >= 3 ? histogram(items, avg ?? 0, rec, v => `${fmt(v)}${def.u || ''}`) : null;
  const sampleText = def.samples ? `${fmtNum(def.samples(t))} samples` : null;
  const fallbackNote =
    t.aimFallback && (def.id === 'reaction' || def.id === 'damageTime')
      ? `${t.aimFallback} measured match${t.aimFallback === 1 ? '' : 'es'} excluded: radar fallback (no map geometry)`
      : null;
  const emptyNote =
    avg == null && !vals.length
      ? [def.empty || 'No data for the selected matches.', fallbackNote].filter(Boolean).join(' ')
      : showHistogram && vals.length > 0 && vals.length < 3
        ? `${vals.length} match${vals.length === 1 ? '' : 'es'} · needs at least 3 for a distribution`
        : null;
  return h(
    'div',
    { class: 'tile' },
    h(
      'div',
      {
        class: 'tile-head',
        title: `${def.tip ? def.tip + '\n' : ''}${def.k}: distribution over ${vals.length} match${vals.length === 1 ? '' : 'es'}\nWhite line: the whole selection (${fmt(avg)}${def.u || ''})${rec != null ? `\nSolid line: your last 10 matches (${fmt(rec)}${def.u || ''})` : ''}${sampleText ? `\n${sampleText}` : ''}${fallbackNote ? `\n${fallbackNote}` : ''}\nHover a bar to see its matches.`
      },
      h('div', { class: 'tile-k' }, def.k),
      h(
        'div',
        { class: 'tile-row' },
        h(
          'div',
          { class: `tile-v ${statBenchmarkColor(def, avg)}`, title: benchmarkTip },
          fmt(avg),
          def.u && avg != null ? h('small', {}, def.u) : null
        ),
        h(
          'div',
          { class: `tile-sub ${better == null ? '' : better ? 'up' : 'down'}` },
          rec == null
            ? sampleText || ''
            : [better == null ? null : h('b', {}, rec > avg ? '▲ ' : '▼ '), `last 10: ${fmt(rec)}${def.u || ''}${sampleText ? ` · ${sampleText}` : ''}`]
        )
      )
    ),
    chart || (emptyNote ? h('div', { class: 'tile-empty-note' }, emptyNote) : null)
  );
}

const RATING_LEVELS = [
  [1.2, 'Excellent'],
  [1.08, 'Good'],
  [0.95, 'Average'],
  [0.85, 'Below average'],
  [-Infinity, 'Below typical']
];
function smoothRatingPath(points) {
  if (!points.length) return '';
  const fmt = point => point.map(v => v.toFixed(2)).join(',');
  let path = `M${fmt(points[0])}`;
  if (points.length === 1) return path;
  const slopes = points.slice(1).map(([x, y], i) => (y - points[i][1]) / (x - points[i][0]));
  const tangents = points.map((_, i) => {
    if (!i) return slopes[0];
    if (i === points.length - 1) return slopes[i - 1];
    const a = slopes[i - 1],
      b = slopes[i];
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1],
      [x1, y1] = points[i],
      third = (x1 - x0) / 3;
    path += `C${fmt([x0 + third, y0 + tangents[i - 1] * third])} ${fmt([x1 - third, y1 - tangents[i] * third])} ${fmt(points[i])}`;
  }
  return path;
}

if (typeof module !== 'undefined' && module.exports)
  module.exports = { PERIODS, aggregate, per, overviewMedian, TILES, STAT_BENCHMARKS, statBenchmarkColor, RATING_LEVELS, qualityClass, statTile, smoothRatingPath, histogram };
