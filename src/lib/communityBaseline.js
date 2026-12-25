// Local-corpus baseline and review-flag layer (pure, read-time, versioned).
//
// The baseline pools the geometry-backed aim facts of every parsed local demo into one local
// population. It is deliberately local-only (no network, no uploads, no global claims): a player's
// numbers are compared with the local pool's distribution, never with a universal truth.
//
// Terminology is non-punitive: "local pool percentile", "outlier", "review flag". Nothing here is
// proof of cheating; pro players legitimately exceed the old AIM_ODD thresholds (see
// fork_docs/aim-metrics.md), so those thresholds are not used as evidence. Review flags combine
// multiple aligned timing/snap/aim-lock signals and keep their raw evidence and sample counts.
//
// Visibility/pre-aim/wall-awareness heuristics are intentionally NOT implemented in this slice.
// The extension seam is `deriveReviewEvents` + `REVIEW_SIGNALS`: future visibility-based signals can
// add evidence entries without changing candidate/queue/recording/export semantics.
const { AIM_VERSION, FAST_REACTION, freshTicks, reactionWindowTicks, weaponClass } = require('./aim');
const { weaponName } = require('./weaponNames');

const BASELINE_VERSION = 1;
const REVIEW_FLAGS_VERSION = 1;

const MIN_SAMPLES = Object.freeze({
  reaction: 15,
  timeToDamage: 10,
  crosshair: 15,
  fastReactionShare: 15,
  kinematics: 10
});
const MIN_POOL = Object.freeze({ playerMatch: 20, context: 10, event: 20 });
const OUTLIER_Z = 2.5;
const WATCH_Z = 1.5;
const OUTLIER_PERCENTILE = 0.95;
const WATCH_PERCENTILE = 0.9;
const MAX_Z = 99;

const METRIC_DEFS = Object.freeze({
  reaction: { key: 'reaction', label: 'Reaction time', unit: 'ms', low: true, minSamples: MIN_SAMPLES.reaction, digits: 0 },
  timeToDamage: { key: 'timeToDamage', label: 'Time to damage', unit: 'ms', low: true, minSamples: MIN_SAMPLES.timeToDamage, digits: 0 },
  crosshair: { key: 'crosshair', label: 'Crosshair placement', unit: '°', low: true, minSamples: MIN_SAMPLES.crosshair, digits: 1 },
  fastReactionShare: {
    key: 'fastReactionShare',
    label: 'Fast reactions',
    unit: '%',
    low: false,
    minSamples: MIN_SAMPLES.fastReactionShare,
    digits: 1,
    share: true
  },
  flickDeg: { key: 'flickDeg', label: 'Flick size', unit: '°', low: false, minSamples: MIN_SAMPLES.kinematics, digits: 1 },
  peakVelDegS: { key: 'peakVelDegS', label: 'Peak turn speed', unit: '°/s', low: false, minSamples: MIN_SAMPLES.kinematics, digits: 0 },
  peakAccelDegS2: {
    key: 'peakAccelDegS2',
    label: 'Peak turn acceleration',
    unit: '°/s²',
    low: false,
    minSamples: MIN_SAMPLES.kinematics,
    digits: 0
  },
  settleMs: { key: 'settleMs', label: 'Settle time', unit: 'ms', low: true, minSamples: MIN_SAMPLES.kinematics, digits: 0 },
  steadyFraction: {
    key: 'steadyFraction',
    label: 'Steady aim share',
    unit: '%',
    low: false,
    minSamples: MIN_SAMPLES.kinematics,
    digits: 0,
    share: true
  },
  reversals: { key: 'reversals', label: 'Aim reversals', unit: '', low: true, minSamples: MIN_SAMPLES.kinematics, digits: 1 },
  shotHeadErrDeg: {
    key: 'shotHeadErrDeg',
    label: 'Shot head error',
    unit: '°',
    low: true,
    minSamples: MIN_SAMPLES.kinematics,
    digits: 1
  },
  turnToMouseRatio: {
    key: 'turnToMouseRatio',
    label: 'Turn / mouse ratio',
    unit: '×',
    low: false,
    minSamples: MIN_SAMPLES.kinematics,
    digits: 1
  }
});

const PRIMARY_METRICS = Object.freeze(['reaction', 'timeToDamage', 'crosshair', 'fastReactionShare']);
const KINEMATIC_METRICS = Object.freeze([
  'flickDeg',
  'peakVelDegS',
  'peakAccelDegS2',
  'settleMs',
  'steadyFraction',
  'reversals',
  'shotHeadErrDeg',
  'turnToMouseRatio'
]);
const KINEMATIC_FIELDS = Object.freeze([
  'flickDeg',
  'pathDeg',
  'peakVelDegS',
  'peakAccelDegS2',
  'settleMs',
  'steadyFraction',
  'reversals',
  'shotHeadErrDeg',
  'turnToMouseRatio'
]);
const WEAPON_CLASSES = Object.freeze(['rifle', 'sniper', 'pistol', 'smg', 'shotgun', 'heavy']);

// Review-flag thresholds. These are starting heuristics for the local pool, not universal rules;
// every flag keeps its raw values, local percentiles and sample counts so they can be reviewed and
// retuned without re-parsing demos. Visibility/pre-aim/wall-awareness signals are deferred.
const REVIEW_CONFIG = Object.freeze({
  veryFastReactionMs: 150,
  fastReactionMs: 180,
  reactionPercentile: 0.95,
  snapPeakVelDegS: 600,
  snapFlickDeg: 25,
  snapPercentile: 0.97,
  mouseRatioMin: 2.0,
  mouseMinPathDeg: 1.5,
  lowHeadErrDeg: 0.7,
  aimLockSteady: 0.9,
  aimLockErrDeg: 0.7,
  repeatMin: 2,
  maxPerPlayer: 12
});

const r1 = v => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null);
const r2 = v => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);
const r3 = v => (Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null);
const finite = v => typeof v === 'number' && Number.isFinite(v);
const median = values => {
  const a = values.filter(finite).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};
const quantileSorted = (sorted, p) => {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * Math.max(0, Math.min(1, p));
  const lo = Math.floor(pos),
    hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
};
const lowerBound = (sorted, v) => {
  let lo = 0,
    hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};
const upperBound = (sorted, v) => {
  let lo = 0,
    hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] <= v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};

function distribution(values) {
  const sorted = (Array.isArray(values) ? values : []).filter(finite).map(v => r2(v)).sort((a, b) => a - b);
  const n = sorted.length;
  if (!n)
    return {
      n: 0,
      values: [],
      min: null,
      p10: null,
      p25: null,
      median: null,
      p75: null,
      p90: null,
      p95: null,
      p99: null,
      max: null,
      mean: null,
      mad: null,
      iqr: null,
      scale: null
    };
  const med = quantileSorted(sorted, 0.5);
  const deviations = sorted.map(v => Math.abs(v - med)).sort((a, b) => a - b);
  const mad = quantileSorted(deviations, 0.5);
  const iqr = quantileSorted(sorted, 0.75) - quantileSorted(sorted, 0.25);
  const mean = sorted.reduce((sum, v) => sum + v, 0) / n;
  const variance = sorted.reduce((sum, v) => sum + (v - mean) ** 2, 0) / n;
  const std = Math.sqrt(variance);
  const scale = 1.4826 * mad || iqr / 1.349 || std || Math.max(1, Math.abs(med) * 0.05);
  return {
    n,
    values: sorted,
    min: sorted[0],
    p10: r2(quantileSorted(sorted, 0.1)),
    p25: r2(quantileSorted(sorted, 0.25)),
    median: r2(med),
    p75: r2(quantileSorted(sorted, 0.75)),
    p90: r2(quantileSorted(sorted, 0.9)),
    p95: r2(quantileSorted(sorted, 0.95)),
    p99: r2(quantileSorted(sorted, 0.99)),
    max: sorted[n - 1],
    mean: r2(mean),
    mad: r2(mad),
    iqr: r2(iqr),
    scale: r2(scale)
  };
}

function compactDistribution(dist) {
  if (!dist) return null;
  const { values, ...rest } = dist;
  return rest;
}

function percentileOf(dist, value) {
  if (!dist || !dist.values || !dist.values.length || !finite(value)) return null;
  const lo = lowerBound(dist.values, value);
  const hi = upperBound(dist.values, value);
  return (lo + hi) / 2 / dist.values.length;
}

function robustZOf(dist, value) {
  if (!dist || !dist.n || !finite(value)) return null;
  const scale = dist.scale || Math.max(1, Math.abs(dist.median || 0) * 0.05);
  const z = (value - dist.median) / scale;
  return Math.max(-MAX_Z, Math.min(MAX_Z, z));
}

function evaluateMetric({ key, value, n, dist, minSamples = null, minPool = MIN_POOL.playerMatch, def = METRIC_DEFS[key] }) {
  const min = minSamples ?? def?.minSamples ?? 1;
  const base = {
    key,
    value: finite(value) ? r2(value) : null,
    n: Number.isFinite(n) ? n : 0,
    minSamples: min,
    poolN: dist?.n || 0,
    low: !!def?.low,
    available: false,
    reason: null,
    percentile: null,
    directionPercentile: null,
    robustZ: null,
    level: 'insufficient',
    confidence: 'insufficient',
    baseline: dist ? compactDistribution(dist) : null
  };
  if (!finite(value) || !(n >= min)) return { ...base, reason: 'insufficient_samples' };
  if (!dist || dist.n < minPool) return { ...base, reason: 'insufficient_pool' };
  const p = percentileOf(dist, value);
  const z = robustZOf(dist, value);
  const directionPercentile = def?.low ? 1 - p : p;
  const extremeZ = def?.low ? -z : z;
  const level =
    extremeZ >= OUTLIER_Z && directionPercentile >= OUTLIER_PERCENTILE
      ? 'outlier'
      : extremeZ >= WATCH_Z && directionPercentile >= WATCH_PERCENTILE
        ? 'watch'
        : 'typical';
  const confidence =
    n >= min * 4 && dist.n >= 50 ? 'high' : n >= min * 2 && dist.n >= 20 ? 'medium' : 'low';
  return {
    ...base,
    available: true,
    percentile: r3(p),
    directionPercentile: r3(directionPercentile),
    robustZ: r2(z),
    level,
    confidence
  };
}

// Raw per-engagement samples for one player in one demo. Geometry-only consumers must check
// `geometry`; radar-fallback facts are returned with geometry=false and no timing/crosshair samples.
function playerAimSamples(aim, core, steamid) {
  const f = aim?.players?.[steamid];
  const name = core?.players?.find(p => p.steamid === steamid)?.name || steamid;
  const tr = aim?.tickrate || core?.tickrate || 64;
  const geometry = aim?.los === true;
  const out = {
    steamid,
    name,
    map: core?.map || null,
    tickrate: tr,
    geometry,
    reaction: [],
    ttd: [],
    crosshair: [],
    fastN: 0,
    reactionN: 0,
    contexts: {},
    kinRows: [],
    engagements: []
  };
  if (!f || !geometry) return out;
  const freshGap = freshTicks(tr),
    reactionWin = reactionWindowTicks(tr),
    ttdWin = reactionWindowTicks(tr);
  const weapons = Array.isArray(aim.weapons) ? aim.weapons : [];
  const shots = Array.isArray(f.shots) ? f.shots : [];
  const eng = Array.isArray(f.eng) ? f.eng : [];
  const kin = Array.isArray(f.kin) ? f.kin : [];
  const context = cls => (out.contexts[cls] ||= { reaction: [], ttd: [], crosshair: [], fastN: 0, reactionN: 0 });
  for (let index = 0; index < eng.length; index++) {
    const [tick, enemy, err, dist, ttdTicks, first, outcome] = eng[index];
    const shot = shots.find(
      s => s[0] >= tick && s[0] <= tick + reactionWin && s[3] & 8 && s[4] >= freshGap && s[6] === enemy
    );
    const weapon = shot ? weapons[shot[1]] || null : null;
    const cls = weaponClass(weapon);
    const reactionMs = shot ? Math.round(((shot[0] - tick) * 1000) / tr) : null;
    const ttdMs = ttdTicks >= 0 && ttdTicks <= ttdWin && first === 1 ? Math.round((ttdTicks * 1000) / tr) : null;
    const k = kin[index] && kin[index].valid ? kin[index] : null;
    if (finite(err)) {
      out.crosshair.push(r1(err));
      if (cls) context(cls).crosshair.push(r1(err));
    }
    if (reactionMs != null) {
      out.reaction.push(reactionMs);
      out.reactionN++;
      if (reactionMs <= FAST_REACTION) out.fastN++;
      if (cls) {
        const c = context(cls);
        c.reaction.push(reactionMs);
        c.reactionN++;
        if (reactionMs <= FAST_REACTION) c.fastN++;
      }
    }
    if (ttdMs != null) {
      out.ttd.push(ttdMs);
      if (cls) context(cls).ttd.push(ttdMs);
    }
    if (k) {
      const row = {
        index,
        appearanceTick: tick,
        shotTick: k.shotTick,
        reactionMs: k.reactionMs,
        enemy,
        enemyName: core?.players?.find(p => p.steamid === enemy)?.name || enemy,
        distance: dist,
        headErrDeg: finite(err) ? r1(err) : null,
        ttdMs,
        first,
        outcome,
        weapon,
        weaponClass: cls,
        hit: shot ? shot[5] : null,
        headshot: shot ? shot[5] === 2 : false,
        flickDeg: k.flickDeg,
        pathDeg: k.pathDeg,
        peakVelDegS: k.peakVelDegS,
        peakAccelDegS2: k.peakAccelDegS2,
        settleTicks: k.settleTicks,
        settleMs: k.settleMs,
        postShotDriftDeg: k.postShotDriftDeg,
        steadyFraction: k.steadyFraction,
        reversals: k.reversals,
        mouseDeg: k.mouseDeg,
        turnToMouseRatio: k.turnToMouseRatio,
        shotHeadErrDeg: k.shotHeadErrDeg,
        aimErrDeltaDeg: k.aimErrDeltaDeg
      };
      out.kinRows.push(row);
      for (const field of KINEMATIC_FIELDS) if (finite(row[field])) out.kinRows[out.kinRows.length - 1][field] = r1(row[field]);
      out.engagements.push(row);
    } else {
      out.engagements.push({
        index,
        appearanceTick: tick,
        shotTick: shot ? shot[0] : null,
        reactionMs,
        enemy,
        enemyName: core?.players?.find(p => p.steamid === enemy)?.name || enemy,
        distance: dist,
        headErrDeg: finite(err) ? r1(err) : null,
        ttdMs,
        first,
        outcome,
        weapon,
        weaponClass: cls,
        hit: shot ? shot[5] : null,
        headshot: shot ? shot[5] === 2 : false
      });
    }
  }
  return out;
}

function emptyBucket() {
  return {
    reaction: [],
    ttd: [],
    crosshair: [],
    fastShare: [],
    kinematics: Object.fromEntries(KINEMATIC_FIELDS.map(field => [field, []]))
  };
}

function pushPlayerMatch(bucket, sample) {
  const reactionN = sample.reaction.length;
  if (reactionN >= MIN_SAMPLES.reaction) bucket.reaction.push(median(sample.reaction));
  if (sample.ttd.length >= MIN_SAMPLES.timeToDamage) bucket.ttd.push(median(sample.ttd));
  if (sample.crosshair.length >= MIN_SAMPLES.crosshair) bucket.crosshair.push(median(sample.crosshair));
  if (reactionN >= MIN_SAMPLES.fastReactionShare) bucket.fastShare.push(sample.fastN / reactionN);
  for (const field of KINEMATIC_FIELDS) {
    const vals = sample.kinRows.map(row => row[field]).filter(finite);
    if (vals.length >= MIN_SAMPLES.kinematics) bucket.kinematics[field].push(median(vals));
  }
}

function finalizeBucket(bucket) {
  return {
    reaction: distribution(bucket.reaction),
    timeToDamage: distribution(bucket.ttd),
    crosshair: distribution(bucket.crosshair),
    fastReactionShare: distribution(bucket.fastShare),
    kinematics: Object.fromEntries(KINEMATIC_FIELDS.map(field => [field, distribution(bucket.kinematics[field])]))
  };
}

// Build the local corpus summary from cached raw facts. Input demos: [{ id, core, aim }].
// Only geometry-backed aim facts enter the pooled distributions; radar fallback is counted and
// excluded. No demo is parsed here and no network is used.
function buildBaseline({ demos = [] } = {}) {
  const seen = new Set();
  const samples = {
    reaction: [],
    ttd: [],
    crosshair: [],
    kinematics: Object.fromEntries(KINEMATIC_FIELDS.map(field => [field, []]))
  };
  const playerMatch = emptyBucket();
  const byClass = Object.fromEntries(
    WEAPON_CLASSES.map(cls => [cls, { samples: emptyBucket(), playerMatch: emptyBucket(), playerMatches: 0 }])
  );
  let total = 0,
    withAim = 0,
    geometry = 0,
    radarExcluded = 0,
    playerMatches = 0;
  const maps = new Set();
  for (const demo of demos) {
    if (!demo || !demo.core) continue;
    const id = demo.id || demo.core.map || `demo-${total}`;
    if (seen.has(id)) continue;
    seen.add(id);
    total++;
    if (demo.core.map) maps.add(demo.core.map);
    if (!demo.aim) continue;
    withAim++;
    if (demo.aim.los !== true) {
      radarExcluded++;
      continue;
    }
    geometry++;
    const ids = new Set([
      ...(demo.core.players || []).map(p => p.steamid),
      ...Object.keys(demo.aim.players || {})
    ]);
    for (const steamid of ids) {
      if (!steamid) continue;
      const sample = playerAimSamples(demo.aim, demo.core, steamid);
      if (!sample.geometry) continue;
      if (!sample.reaction.length && !sample.ttd.length && !sample.crosshair.length && !sample.kinRows.length) continue;
      playerMatches++;
      samples.reaction.push(...sample.reaction);
      samples.ttd.push(...sample.ttd);
      samples.crosshair.push(...sample.crosshair);
      for (const field of KINEMATIC_FIELDS) {
        for (const row of sample.kinRows) if (finite(row[field])) samples.kinematics[field].push(row[field]);
      }
      pushPlayerMatch(playerMatch, sample);
      for (const cls of WEAPON_CLASSES) {
        const c = sample.contexts[cls];
        if (!c) continue;
        const bucket = byClass[cls];
        bucket.playerMatches++;
        bucket.samples.reaction.push(...c.reaction);
        bucket.samples.ttd.push(...c.ttd);
        bucket.samples.crosshair.push(...c.crosshair);
        if (c.reactionN >= MIN_SAMPLES.reaction) bucket.samples.fastShare.push(c.fastN / c.reactionN);
        if (c.reaction.length >= MIN_SAMPLES.reaction) bucket.playerMatch.reaction.push(median(c.reaction));
        if (c.ttd.length >= MIN_SAMPLES.timeToDamage) bucket.playerMatch.ttd.push(median(c.ttd));
        if (c.crosshair.length >= MIN_SAMPLES.crosshair) bucket.playerMatch.crosshair.push(median(c.crosshair));
        if (c.reactionN >= MIN_SAMPLES.fastReactionShare) bucket.playerMatch.fastShare.push(c.fastN / c.reactionN);
      }
    }
  }
  const sampleDist = {
    reaction: distribution(samples.reaction),
    timeToDamage: distribution(samples.ttd),
    crosshair: distribution(samples.crosshair),
    kinematics: Object.fromEntries(KINEMATIC_FIELDS.map(field => [field, distribution(samples.kinematics[field])]))
  };
  const playerMatchDist = finalizeBucket(playerMatch);
  const classSummary = {};
  for (const cls of WEAPON_CLASSES) {
    const b = byClass[cls];
    classSummary[cls] = {
      playerMatches: b.playerMatches,
      samples: {
        reaction: distribution(b.samples.reaction),
        timeToDamage: distribution(b.samples.ttd),
        crosshair: distribution(b.samples.crosshair),
        fastReactionShare: distribution(b.samples.fastShare)
      },
      playerMatch: finalizeBucket(b.playerMatch)
    };
  }
  return {
    version: BASELINE_VERSION,
    aimVersion: AIM_VERSION,
    source: 'local-demos',
    geometryOnly: true,
    localOnly: true,
    demos: {
      total,
      withAim,
      geometry,
      radarExcluded,
      maps: [...maps].sort()
    },
    playerMatches,
    sampleCounts: {
      reaction: sampleDist.reaction.n,
      timeToDamage: sampleDist.timeToDamage.n,
      crosshair: sampleDist.crosshair.n,
      kinematics: Object.fromEntries(KINEMATIC_FIELDS.map(field => [field, sampleDist.kinematics[field].n]))
    },
    samples: sampleDist,
    playerMatch: playerMatchDist,
    byWeaponClass: classSummary,
    caveatKeys: [
      'local_pool',
      'pro_skill',
      'weapon_distance',
      'sample_size',
      'static_mesh',
      'smoke_doors',
      'not_proof'
    ]
  };
}

function baselineSummary(baseline) {
  if (!baseline) return null;
  const strip = bucket => ({
    reaction: compactDistribution(bucket.reaction),
    timeToDamage: compactDistribution(bucket.timeToDamage),
    crosshair: compactDistribution(bucket.crosshair),
    fastReactionShare: compactDistribution(bucket.fastReactionShare),
    kinematics: Object.fromEntries(
      Object.entries(bucket.kinematics || {}).map(([field, dist]) => [field, compactDistribution(dist)])
    )
  });
  return {
    version: baseline.version,
    aimVersion: baseline.aimVersion,
    source: baseline.source,
    geometryOnly: baseline.geometryOnly,
    localOnly: baseline.localOnly,
    demos: baseline.demos,
    playerMatches: baseline.playerMatches,
    sampleCounts: baseline.sampleCounts,
    samples: strip(baseline.samples),
    playerMatch: strip(baseline.playerMatch),
    byWeaponClass: Object.fromEntries(
      Object.entries(baseline.byWeaponClass || {}).map(([cls, entry]) => [
        cls,
        {
          playerMatches: entry.playerMatches,
          samples: {
            reaction: compactDistribution(entry.samples.reaction),
            timeToDamage: compactDistribution(entry.samples.timeToDamage),
            crosshair: compactDistribution(entry.samples.crosshair),
            fastReactionShare: compactDistribution(entry.samples.fastReactionShare)
          },
          playerMatch: strip(entry.playerMatch)
        }
      ])
    ),
    caveatKeys: baseline.caveatKeys || []
  };
}

function metricValueFor(sample, key) {
  if (key === 'reaction') return { value: median(sample.reaction), n: sample.reaction.length };
  if (key === 'timeToDamage') return { value: median(sample.ttd), n: sample.ttd.length };
  if (key === 'crosshair') return { value: median(sample.crosshair), n: sample.crosshair.length };
  if (key === 'fastReactionShare') {
    const n = sample.reaction.length;
    return { value: n ? sample.fastN / n : null, n };
  }
  if (KINEMATIC_FIELDS.includes(key)) {
    const vals = sample.kinRows.map(row => row[key]).filter(finite);
    return { value: median(vals), n: vals.length };
  }
  return { value: null, n: 0 };
}

function evaluatePlayerMetrics({ baseline, sample, distributionSet = baseline.playerMatch, minPool = MIN_POOL.playerMatch }) {
  const metrics = {};
  for (const key of [...PRIMARY_METRICS, ...KINEMATIC_METRICS]) {
    const { value, n } = metricValueFor(sample, key);
    const dist = KINEMATIC_FIELDS.includes(key) ? distributionSet?.kinematics?.[key] || null : distributionSet?.[key] || null;
    metrics[key] = evaluateMetric({ key, value, n, dist, minPool });
  }
  return metrics;
}

function combineSamples(samples) {
  const combined = {
    steamid: samples[0]?.steamid || null,
    name: samples[0]?.name || null,
    map: samples.length === 1 ? samples[0].map : null,
    tickrate: samples[0]?.tickrate || 64,
    geometry: samples.some(s => s.geometry),
    reaction: [],
    ttd: [],
    crosshair: [],
    fastN: 0,
    reactionN: 0,
    contexts: {},
    kinRows: [],
    engagements: []
  };
  for (const s of samples) {
    if (!s.geometry) continue;
    combined.reaction.push(...s.reaction);
    combined.ttd.push(...s.ttd);
    combined.crosshair.push(...s.crosshair);
    combined.fastN += s.fastN;
    combined.reactionN += s.reactionN;
    combined.kinRows.push(...s.kinRows);
    combined.engagements.push(...s.engagements);
    for (const [cls, c] of Object.entries(s.contexts || {})) {
      const target = (combined.contexts[cls] ||= { reaction: [], ttd: [], crosshair: [], fastN: 0, reactionN: 0 });
      target.reaction.push(...c.reaction);
      target.ttd.push(...c.ttd);
      target.crosshair.push(...c.crosshair);
      target.fastN += c.fastN;
      target.reactionN += c.reactionN;
    }
  }
  return combined;
}

// Compare one player's geometry-backed samples (one or more matches) with the local pool.
function comparePlayerToBaseline({ baseline, samples = [], steamid = null, name = null } = {}) {
  const geometrySamples = samples.filter(s => s && s.geometry);
  const excludedRadar = samples.length - geometrySamples.length;
  const base = {
    steamid: steamid || samples[0]?.steamid || null,
    name: name || samples[0]?.name || null,
    available: false,
    reason: null,
    excludedRadar,
    metrics: {},
    perMatch: [],
    weaponContexts: {},
    caveatKeys: baseline?.caveatKeys || [],
    provenance: {
      baselineVersion: baseline?.version ?? BASELINE_VERSION,
      aimVersion: baseline?.aimVersion ?? AIM_VERSION,
      source: baseline?.source || 'local-demos',
      geometryOnly: true,
      localOnly: true,
      demos: baseline?.demos || null,
      playerMatches: baseline?.playerMatches ?? 0,
      sampleCounts: baseline?.sampleCounts || null
    }
  };
  if (!baseline || !baseline.playerMatch) return { ...base, reason: 'no_baseline' };
  if (!samples.length) return { ...base, reason: 'no_aim' };
  if (!geometrySamples.length) return { ...base, reason: 'no_geometry' };
  const combined = combineSamples(geometrySamples);
  const metrics = evaluatePlayerMetrics({ baseline, sample: combined });
  const perMatch = geometrySamples.map(sample => ({
    demoId: sample.demoId || null,
    map: sample.map || null,
    date: sample.date || null,
    customName: sample.customName || null,
    metrics: evaluatePlayerMetrics({ baseline, sample })
  }));
  const weaponContexts = {};
  for (const cls of WEAPON_CLASSES) {
    const c = combined.contexts[cls];
    if (!c || (!c.reaction.length && !c.ttd.length && !c.crosshair.length)) continue;
    const classBase = baseline.byWeaponClass?.[cls];
    if (!classBase) continue;
    const sample = {
      reaction: c.reaction,
      ttd: c.ttd,
      crosshair: c.crosshair,
      fastN: c.fastN,
      reactionN: c.reactionN,
      kinRows: []
    };
    weaponContexts[cls] = {
      playerMatches: classBase.playerMatches,
      metrics: {
        reaction: evaluateMetric({
          key: 'reaction',
          ...metricValueFor(sample, 'reaction'),
          dist: classBase.playerMatch.reaction,
          minPool: MIN_POOL.context
        }),
        timeToDamage: evaluateMetric({
          key: 'timeToDamage',
          ...metricValueFor(sample, 'timeToDamage'),
          dist: classBase.playerMatch.timeToDamage,
          minPool: MIN_POOL.context
        }),
        crosshair: evaluateMetric({
          key: 'crosshair',
          ...metricValueFor(sample, 'crosshair'),
          dist: classBase.playerMatch.crosshair,
          minPool: MIN_POOL.context
        }),
        fastReactionShare: evaluateMetric({
          key: 'fastReactionShare',
          ...metricValueFor(sample, 'fastReactionShare'),
          dist: classBase.playerMatch.fastReactionShare,
          minPool: MIN_POOL.context
        })
      }
    };
  }
  const outlierKeys = Object.entries(metrics)
    .filter(([, m]) => m.level === 'outlier')
    .map(([key]) => key);
  const watchKeys = Object.entries(metrics)
    .filter(([, m]) => m.level === 'watch')
    .map(([key]) => key);
  return {
    ...base,
    available: true,
    metrics,
    perMatch,
    weaponContexts,
    outlierKeys,
    watchKeys,
    sampleCounts: {
      reaction: combined.reaction.length,
      timeToDamage: combined.ttd.length,
      crosshair: combined.crosshair.length,
      kinematics: combined.kinRows.length
    }
  };
}

function roundAt(core, tick) {
  const rounds = Array.isArray(core?.rounds) ? core.rounds : [];
  for (let i = rounds.length - 1; i >= 0; i--) if (tick >= rounds[i].startTick) return rounds[i];
  return rounds[0] || null;
}

function signalEvidence(key, label, value, unit, dist, low, extra = {}) {
  const p = dist ? percentileOf(dist, value) : null;
  const z = dist ? robustZOf(dist, value) : null;
  return {
    key,
    label,
    value: finite(value) ? r2(value) : null,
    unit,
    percentile: p == null ? null : r3(p),
    directionPercentile: p == null ? null : r3(low ? 1 - p : p),
    robustZ: z == null ? null : r2(z),
    refN: dist?.n || 0,
    ...extra
  };
}

// Deterministic review-flag candidates from multiple aligned timing/snap/aim-lock signals.
// Geometry-only; radar fallback yields no flags. Each flag carries raw evidence, local percentiles,
// sample counts and a suggested action window. No visibility/pre-aim/wall heuristics here.
function deriveReviewEvents({ baseline, demoId = null, core, aim, config = REVIEW_CONFIG } = {}) {
  if (!baseline || !core || !aim || aim.los !== true) return [];
  const cfg = { ...REVIEW_CONFIG, ...config };
  const tr = aim.tickrate || core.tickrate || 64;
  const flags = [];
  const reactionDist = baseline.samples?.reaction || null;
  const kinDist = baseline.samples?.kinematics || {};
  const headErrDist = kinDist.shotHeadErrDeg || null;
  const ids = new Set([...(core.players || []).map(p => p.steamid), ...Object.keys(aim.players || {})]);
  for (const steamid of ids) {
    if (!steamid) continue;
    const sample = playerAimSamples(aim, core, steamid);
    if (!sample.geometry) continue;
    const playerFlags = [];
    for (const row of sample.engagements) {
      if (!row || row.reactionMs == null || row.shotTick == null) continue;
      if (!finite(row.flickDeg) && !finite(row.peakVelDegS) && !finite(row.shotHeadErrDeg)) continue;
      const cls = row.weaponClass;
      const classReactionDist = cls && baseline.byWeaponClass?.[cls]?.samples?.reaction?.n >= MIN_POOL.event
        ? baseline.byWeaponClass[cls].samples.reaction
        : reactionDist;
      const reactionPct = percentileOf(classReactionDist, row.reactionMs);
      const reactionDir = reactionPct == null ? null : 1 - reactionPct;
      const reactionZ = robustZOf(classReactionDist, row.reactionMs);
      const signals = [];
      const veryFast =
        row.reactionMs <= cfg.veryFastReactionMs && reactionDir != null && reactionDir >= cfg.reactionPercentile;
      const fast = row.reactionMs <= cfg.fastReactionMs && reactionDir != null && reactionDir >= cfg.reactionPercentile;
      if (veryFast || fast) {
        signals.push(
          signalEvidence(
            'fast_reaction',
            veryFast ? 'Very fast reaction' : 'Fast reaction',
            row.reactionMs,
            'ms',
            classReactionDist,
            true,
            { tier: veryFast ? 'very' : 'fast', robustZ: reactionZ == null ? null : r2(reactionZ) }
          )
        );
      }
      const peakDist = kinDist.peakVelDegS || null;
      const flickDist = kinDist.flickDeg || null;
      const peakPct = peakDist ? percentileOf(peakDist, row.peakVelDegS) : null;
      const flickPct = flickDist ? percentileOf(flickDist, row.flickDeg) : null;
      const snap =
        (finite(row.peakVelDegS) &&
          row.peakVelDegS >= cfg.snapPeakVelDegS &&
          peakPct != null &&
          peakPct >= cfg.snapPercentile) ||
        (finite(row.flickDeg) && row.flickDeg >= cfg.snapFlickDeg && flickPct != null && flickPct >= cfg.snapPercentile);
      if (snap) {
        signals.push(
          signalEvidence(
            'snap',
            'Snap kinematics',
            finite(row.peakVelDegS) ? row.peakVelDegS : row.flickDeg,
            finite(row.peakVelDegS) ? '°/s' : '°',
            finite(row.peakVelDegS) ? peakDist : flickDist,
            false,
            {
              flickDeg: r1(row.flickDeg),
              peakVelDegS: r1(row.peakVelDegS),
              peakAccelDegS2: r1(row.peakAccelDegS2),
              flickPercentile: flickPct == null ? null : r3(flickPct),
              peakPercentile: peakPct == null ? null : r3(peakPct)
            }
          )
        );
      }
      const mouseMismatch =
        finite(row.turnToMouseRatio) &&
        row.turnToMouseRatio >= cfg.mouseRatioMin &&
        finite(row.pathDeg) &&
        row.pathDeg >= cfg.mouseMinPathDeg;
      if (mouseMismatch) {
        signals.push(
          signalEvidence(
            'mouse_mismatch',
            'Turn / mouse mismatch',
            row.turnToMouseRatio,
            '×',
            kinDist.turnToMouseRatio || null,
            false,
            { pathDeg: r1(row.pathDeg), mouseDeg: r1(row.mouseDeg) }
          )
        );
      }
      const lowHeadErr =
        finite(row.shotHeadErrDeg) &&
        row.shotHeadErrDeg <= cfg.lowHeadErrDeg &&
        (headErrDist ? (percentileOf(headErrDist, row.shotHeadErrDeg) ?? 1) <= 0.35 : true);
      if (lowHeadErr) {
        signals.push(
          signalEvidence('low_head_error', 'Low head error', row.shotHeadErrDeg, '°', headErrDist, true, {
            appearanceErrDeg: row.headErrDeg
          })
        );
      }
      const aimLock =
        finite(row.shotHeadErrDeg) &&
        row.shotHeadErrDeg <= cfg.aimLockErrDeg &&
        finite(row.steadyFraction) &&
        row.steadyFraction >= cfg.aimLockSteady;
      if (aimLock) {
        signals.push(
          signalEvidence('aim_lock', 'Aim-lock steadiness', row.steadyFraction, '', kinDist.steadyFraction || null, false, {
            shotHeadErrDeg: r1(row.shotHeadErrDeg),
            settleMs: row.settleMs
          })
        );
      }
      const hit = row.hit > 0;
      if (hit) {
        signals.push({
          key: 'hit',
          label: row.headshot ? 'Headshot hit' : 'Hit',
          value: row.hit,
          unit: '',
          headshot: !!row.headshot,
          outcome: row.outcome
        });
      }
      const keys = new Set(signals.map(s => s.key));
      const strongCombo =
        (keys.has('fast_reaction') &&
          (keys.has('snap') || keys.has('mouse_mismatch') || keys.has('aim_lock') || keys.has('low_head_error')) &&
          (keys.has('hit') || keys.has('low_head_error') || keys.has('snap') || keys.has('mouse_mismatch'))) ||
        (keys.has('fast_reaction') && keys.has('snap') && keys.has('hit')) ||
        (keys.has('snap') && keys.has('mouse_mismatch') && keys.has('low_head_error')) ||
        (keys.has('aim_lock') && keys.has('mouse_mismatch') && keys.has('fast_reaction'));
      if (!strongCombo) continue;
      const round = roundAt(core, row.appearanceTick);
      if (!round) continue;
      const roundEnd = round.nextStartTick ?? round.endTick + 3 * tr;
      const relatedKills = (core.kills || []).filter(
        k =>
          k.attacker === steamid &&
          k.victim !== steamid &&
          k.attackerTeam &&
          k.attackerTeam !== k.victimTeam &&
          k.tick >= row.appearanceTick &&
          k.tick <= row.appearanceTick + 5 * tr
      );
      const lastKillTick = relatedKills.length ? Math.max(...relatedKills.map(k => k.tick)) : null;
      const actionStartTick = Math.max(round.startTick, row.appearanceTick);
      const actionEndTick = Math.min(
        roundEnd,
        Math.max(row.shotTick, lastKillTick ?? row.shotTick, row.ttdMs != null ? row.appearanceTick + Math.round((row.ttdMs * tr) / 1000) : row.shotTick)
      );
      const confidence =
        signals.length >= 4 && (baseline.samples?.reaction?.n || 0) >= 50
          ? 'high'
          : signals.length >= 3 && (baseline.samples?.reaction?.n || 0) >= 20
            ? 'medium'
            : 'low';
      const summaryParts = signals
        .filter(s => s.key !== 'hit')
        .map(s => {
          if (s.key === 'fast_reaction') return `${s.label.toLowerCase()} ${Math.round(s.value)} ms`;
          if (s.key === 'snap') return `snap ${Math.round(s.value)}${s.unit}`;
          if (s.key === 'mouse_mismatch') return `turn/mouse ${s.value}×`;
          if (s.key === 'low_head_error') return `${s.value}° head error`;
          if (s.key === 'aim_lock') return `steady aim ${Math.round((s.value || 0) * 100)}%`;
          return `${s.label} ${s.value}`;
        });
      if (hit) summaryParts.push(row.headshot ? 'headshot hit' : 'hit');
      const flag = {
        id: `${demoId || 'demo'}-review-${steamid}-${row.appearanceTick}`,
        version: REVIEW_FLAGS_VERSION,
        demoId: demoId || null,
        playerSteamid: steamid,
        playerName: sample.name,
        enemySteamid: row.enemy,
        enemyName: row.enemyName,
        round: round.num,
        side: round.roster?.[steamid]?.team || null,
        appearanceTick: row.appearanceTick,
        shotTick: row.shotTick,
        tick: row.appearanceTick,
        actionStartTick,
        actionEndTick,
        clipLimits: { startTick: round.startTick, endTick: roundEnd },
        weapon: row.weapon,
        weaponClass: cls,
        hit: row.hit,
        headshot: !!row.headshot,
        outcome: row.outcome,
        ttdMs: row.ttdMs,
        reactionMs: row.reactionMs,
        headErrDeg: row.headErrDeg,
        shotHeadErrDeg: row.shotHeadErrDeg,
        distance: row.distance,
        signals,
        relatedKillTicks: relatedKills.map(k => k.tick),
        summary: `Review flag: ${summaryParts.join(' · ')}`,
        confidence,
        provenance: {
          baselineVersion: baseline.version,
          aimVersion: baseline.aimVersion,
          visibility: 'geometry',
          source: 'local-demos',
          localOnly: true,
          sampleCounts: {
            reaction: classReactionDist?.n || 0,
            kinematics: peakDist?.n || 0
          }
        }
      };
      playerFlags.push(flag);
    }
    playerFlags.sort((a, b) => a.appearanceTick - b.appearanceTick);
    const limited = playerFlags.slice(0, cfg.maxPerPlayer);
    if (limited.length >= cfg.repeatMin) {
      for (const flag of limited) {
        flag.repeated = { countInMatch: limited.length, min: cfg.repeatMin };
        flag.signals.push({
          key: 'repeated_pattern',
          label: 'Repeated pattern',
          value: limited.length,
          unit: '',
          detail: `${limited.length} flagged engagements for this player in this match`
        });
      }
    }
    flags.push(...limited);
  }
  flags.sort(
    (a, b) =>
      a.round - b.round ||
      a.appearanceTick - b.appearanceTick ||
      String(a.playerSteamid).localeCompare(String(b.playerSteamid))
  );
  return flags;
}

function memberFromKill(kill, core, round) {
  const names = Object.fromEntries((core.players || []).map(p => [p.steamid, p.name]));
  return {
    tick: kill.tick,
    timeMs: Math.max(0, Math.round(((kill.tick - (round?.freezeEndTick ?? 0)) * 1000) / (core.tickrate || 64))),
    attacker: kill.attacker,
    attackerName: kill.attackerName || names[kill.attacker] || kill.attacker,
    attackerSteamid: kill.attacker,
    victim: kill.victim,
    victimName: kill.victimName || names[kill.victim] || kill.victim,
    victimSteamid: kill.victim,
    victimTeam: kill.victimTeam,
    weapon: kill.weapon,
    weaponName: weaponName(kill.weapon),
    headshot: !!kill.headshot,
    noscope: !!kill.noscope,
    wallbang: !!kill.wallbang,
    smoke: !!kill.smoke,
    blind: !!kill.blind,
    inAir: !!kill.inAir,
    distance: kill.distance,
    penetrated: kill.penetrated || 0,
    assister: kill.assister || null,
    assisterName: kill.assisterName || names[kill.assister] || null,
    flashAssist: !!kill.flashAssist,
    victimBlinded: null,
    opening: false,
    closing: false,
    roundWinningKill: false,
    trade: null,
    execution: null,
    before: null
  };
}

// Merge review flags into the existing candidate pool without changing normal frag scoring:
// flags attach to overlapping kill candidates when possible, otherwise a standalone flagged
// candidate is added with the same candidate/clip/recording shape. Suspicion never enters the
// quality score; it is additive metadata/tags/evidence.
function mergeReviewFlags(pool, flags, { core, demoId = null, demoFile = null, tickrate = null } = {}) {
  if (!Array.isArray(pool) || !Array.isArray(flags) || !flags.length) return pool;
  const tr = tickrate || core?.tickrate || 64;
  const out = pool.map(c => ({ ...c, tags: Array.isArray(c.tags) ? [...c.tags] : [] }));
  const byId = new Map(out.map(c => [c.id, c]));
  const standalone = [];
  const tagFor = flag => {
    const tags = ['review_flag'];
    const keys = new Set((flag.signals || []).map(s => s.key));
    if (keys.has('fast_reaction')) tags.push('review_fast_reaction');
    if (keys.has('snap')) tags.push('review_snap');
    if (keys.has('aim_lock') || keys.has('low_head_error')) tags.push('review_aim_lock');
    if (keys.has('mouse_mismatch')) tags.push('review_mouse_mismatch');
    return tags;
  };
  for (const flag of flags) {
    const matches = out.filter(c => {
      if (c.player?.steamid !== flag.playerSteamid) return false;
      const roundNum = c.round?.num ?? c.round;
      if (roundNum !== flag.round) return false;
      const aw = c.actionWindow || {};
      const cs = Number.isFinite(aw.startTick) ? aw.startTick : -Infinity;
      const ce = Number.isFinite(aw.endTick) ? aw.endTick : Infinity;
      const cw = c.clipWindow || {};
      const ws = Number.isFinite(cw.startTick) ? cw.startTick : cs;
      const we = Number.isFinite(cw.endTick) ? cw.endTick : ce;
      return (
        (cs <= flag.actionEndTick && ce >= flag.actionStartTick) ||
        (ws <= flag.shotTick && we >= flag.appearanceTick)
      );
    });
    if (matches.length) {
      matches.sort((a, b) => {
        const aContains = (a.clipWindow?.startTick ?? -Infinity) <= flag.appearanceTick && (a.clipWindow?.endTick ?? Infinity) >= flag.shotTick;
        const bContains = (b.clipWindow?.startTick ?? -Infinity) <= flag.appearanceTick && (b.clipWindow?.endTick ?? Infinity) >= flag.shotTick;
        if (aContains !== bContains) return aContains ? -1 : 1;
        const aDist = Math.abs((a.actionWindow?.startTick ?? 0) - flag.appearanceTick);
        const bDist = Math.abs((b.actionWindow?.startTick ?? 0) - flag.appearanceTick);
        return aDist - bDist || String(a.id).localeCompare(String(b.id));
      });
      const target = matches[0];
      target.reviewFlags = [...(target.reviewFlags || []), flag];
      target.flagged = true;
      for (const tag of tagFor(flag)) if (!target.tags.includes(tag)) target.tags.push(tag);
      const existing = target.evidence && typeof target.evidence === 'object' ? target.evidence : {};
      const allFlags = target.reviewFlags;
      target.evidence = {
        ...existing,
        review: 'estimated',
        reviewFlag: true,
        reviewSummary: allFlags.map(f => f.summary).join(' | '),
        reviewSignals: allFlags
          .flatMap(f => (f.signals || []).map(s => `${s.key}:${s.value ?? ''}${s.unit || ''}`))
          .join('; '),
        reviewConfidence: allFlags.some(f => f.confidence === 'high')
          ? 'high'
          : allFlags.some(f => f.confidence === 'medium')
            ? 'medium'
            : 'low',
        baselineVersion: allFlags[0]?.provenance?.baselineVersion ?? null,
        aimVersion: allFlags[0]?.provenance?.aimVersion ?? null
      };
      continue;
    }
    const round = roundAt(core, flag.appearanceTick);
    if (!round) continue;
    const relatedKills = (core.kills || []).filter(k => flag.relatedKillTicks?.includes(k.tick) && k.attacker === flag.playerSteamid);
    const members = relatedKills.map(k => memberFromKill(k, core, round));
    const padTicks = Math.round((2000 * tr) / 1000);
    const clipStartTick = Math.max(round.startTick, flag.actionStartTick - padTicks);
    const upper = round.nextStartTick ?? round.endTick + 3 * tr;
    const clipEndTick = Math.min(upper, flag.actionEndTick + padTicks);
    const tags = tagFor(flag);
    const candidate = {
      id: flag.id,
      version: REVIEW_FLAGS_VERSION,
      kind: 'moment',
      demo: { id: demoId || flag.demoId, file: demoFile, map: core.map },
      match: { map: core.map },
      player: { steamid: flag.playerSteamid, name: flag.playerName, person: null },
      round: {
        num: round.num,
        side: flag.side,
        winner: round.winner,
        reason: round.reason,
        freezeEndTick: round.freezeEndTick,
        endTick: round.endTick
      },
      primary: 'review_flag',
      flagged: true,
      reviewFlags: [flag],
      facets: {
        review: {
          signals: flag.signals,
          confidence: flag.confidence,
          provenance: flag.provenance
        }
      },
      tags,
      members,
      actionWindow: {
        startTick: flag.actionStartTick,
        endTick: flag.actionEndTick,
        startSec: Math.round((flag.actionStartTick / tr) * 100) / 100,
        endSec: Math.round((flag.actionEndTick / tr) * 100) / 100
      },
      clipLimits: { startTick: round.startTick, endTick: upper },
      clipWindow: {
        startTick: clipStartTick,
        endTick: clipEndTick,
        startSec: Math.round((clipStartTick / tr) * 100) / 100,
        endSec: Math.round((clipEndTick / tr) * 100) / 100
      },
      confidence: flag.confidence,
      summary: flag.summary,
      evidence: {
        kills: relatedKills.length ? 'direct' : null,
        state: 'reconstructed',
        bomb: 'reconstructed',
        trade: 'reconstructed',
        clutch: null,
        execution: 'estimated',
        utility: 'direct',
        review: 'estimated',
        reviewFlag: true,
        reviewSummary: flag.summary,
        reviewSignals: flag.signals.map(s => `${s.key}:${s.value ?? ''}${s.unit || ''}`).join('; '),
        reviewConfidence: flag.confidence,
        baselineVersion: flag.provenance?.baselineVersion ?? null,
        aimVersion: flag.provenance?.aimVersion ?? null
      }
    };
    standalone.push(candidate);
    byId.set(candidate.id, candidate);
  }
  return [...out, ...standalone];
}

module.exports = {
  BASELINE_VERSION,
  REVIEW_FLAGS_VERSION,
  MIN_SAMPLES,
  MIN_POOL,
  METRIC_DEFS,
  PRIMARY_METRICS,
  KINEMATIC_METRICS,
  KINEMATIC_FIELDS,
  WEAPON_CLASSES,
  REVIEW_CONFIG,
  distribution,
  compactDistribution,
  percentileOf,
  robustZOf,
  evaluateMetric,
  playerAimSamples,
  buildBaseline,
  baselineSummary,
  comparePlayerToBaseline,
  deriveReviewEvents,
  mergeReviewFlags
};
