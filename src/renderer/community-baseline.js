/* global api, state, h, icon, ICONS, PICK_ICONS, pickSvg, trKey, trText, spinner, avatar, fmtNum, clamp, renderDetail, renderCompare, showInReplay, openFlagReplay */
'use strict';
// Local-corpus baseline UI: player comparison cards (Matches stats view + Compare page) and the
// review-flag badge/evidence helpers used by match highlight cards and Highlight studio cards.
// All copy is localized through the bilingual catalog (trKey/trText via h()).
const CommunityBaselineUI = (() => {
  const METRIC_KEYS = Object.freeze({
    reaction: 'communityBaseline.metric_reaction',
    timeToDamage: 'communityBaseline.metric_ttd',
    crosshair: 'communityBaseline.metric_crosshair',
    fastReactionShare: 'communityBaseline.metric_fast_reactions',
    flickDeg: 'communityBaseline.metric_flick',
    peakVelDegS: 'communityBaseline.metric_peak_turn',
    peakAccelDegS2: 'communityBaseline.metric_peak_accel',
    settleMs: 'communityBaseline.metric_settle',
    steadyFraction: 'communityBaseline.metric_steady',
    reversals: 'communityBaseline.metric_reversals',
    shotHeadErrDeg: 'communityBaseline.metric_shot_error',
    turnToMouseRatio: 'communityBaseline.metric_turn_mouse'
  });
  const METRIC_UNITS = Object.freeze({
    reaction: 'ms',
    timeToDamage: 'ms',
    crosshair: '°',
    fastReactionShare: '%',
    flickDeg: '°',
    peakVelDegS: '°/s',
    peakAccelDegS2: '°/s²',
    settleMs: 'ms',
    steadyFraction: '%',
    reversals: '',
    shotHeadErrDeg: '°',
    turnToMouseRatio: '×'
  });
  const METRIC_DIGITS = Object.freeze({
    reaction: 0,
    timeToDamage: 0,
    crosshair: 1,
    fastReactionShare: 0,
    flickDeg: 1,
    peakVelDegS: 0,
    peakAccelDegS2: 0,
    settleMs: 0,
    steadyFraction: 0,
    reversals: 1,
    shotHeadErrDeg: 1,
    turnToMouseRatio: 1
  });
  const METRIC_SHARE = new Set(['fastReactionShare', 'steadyFraction']);
  const DIRECTION_KEYS = Object.freeze({
    reaction: 'communityBaseline.dir_faster',
    timeToDamage: 'communityBaseline.dir_faster',
    crosshair: 'communityBaseline.dir_closer',
    shotHeadErrDeg: 'communityBaseline.dir_closer',
    fastReactionShare: 'communityBaseline.dir_higher',
    flickDeg: 'communityBaseline.dir_higher',
    peakVelDegS: 'communityBaseline.dir_higher',
    peakAccelDegS2: 'communityBaseline.dir_higher',
    steadyFraction: 'communityBaseline.dir_higher',
    turnToMouseRatio: 'communityBaseline.dir_higher',
    settleMs: 'communityBaseline.dir_lower',
    reversals: 'communityBaseline.dir_lower'
  });
  const PRIMARY = ['reaction', 'timeToDamage', 'crosshair', 'fastReactionShare'];
  const SNAP = ['flickDeg', 'peakVelDegS', 'steadyFraction', 'turnToMouseRatio', 'shotHeadErrDeg'];
  const LEVEL_KEYS = Object.freeze({
    outlier: 'communityBaseline.level_outlier',
    watch: 'communityBaseline.level_watch',
    typical: 'communityBaseline.level_typical',
    insufficient: 'communityBaseline.level_insufficient'
  });
  const CONF_KEYS = Object.freeze({
    high: 'communityBaseline.conf_high',
    medium: 'communityBaseline.conf_medium',
    low: 'communityBaseline.conf_low',
    insufficient: 'communityBaseline.conf_insufficient'
  });
  const CAVEAT_KEYS = Object.freeze({
    local_pool: 'communityBaseline.caveat_local_pool',
    pro_skill: 'communityBaseline.caveat_pro_skill',
    weapon_distance: 'communityBaseline.caveat_weapon_distance',
    sample_size: 'communityBaseline.caveat_sample_size',
    static_mesh: 'communityBaseline.caveat_static_mesh',
    smoke_doors: 'communityBaseline.caveat_smoke_doors',
    not_proof: 'communityBaseline.caveat_not_proof'
  });
  const CLASS_KEYS = Object.freeze({
    rifle: 'communityBaseline.class_rifle',
    sniper: 'communityBaseline.class_sniper',
    pistol: 'communityBaseline.class_pistol',
    smg: 'communityBaseline.class_smg',
    shotgun: 'communityBaseline.class_shotgun',
    heavy: 'communityBaseline.class_heavy'
  });

  const cbState = () => {
    if (!state.cb) state.cb = { match: null, compare: new Map() };
    if (!state.cb.compare) state.cb.compare = new Map();
    return state.cb;
  };

  function metricValueText(key, metric) {
    if (!metric || metric.value == null || !Number.isFinite(metric.value)) return '—';
    const value = METRIC_SHARE.has(key) ? metric.value * 100 : metric.value;
    const digits = METRIC_DIGITS[key] ?? 0;
    return `${value.toFixed(digits)}${METRIC_UNITS[key] || ''}`;
  }

  function unavailableReason(metric) {
    if (!metric) return trKey('communityBaseline.not_available');
    if (metric.reason === 'insufficient_samples')
      return trKey('communityBaseline.needs_samples', { n: metric.minSamples });
    if (metric.reason === 'insufficient_pool') return trKey('communityBaseline.pool_too_small');
    return trKey('communityBaseline.not_available');
  }

  function metricTooltip(key, metric) {
    if (!metric) return '';
    const parts = [trKey(METRIC_KEYS[key] || 'communityBaseline.metric_reaction')];
    if (metric.available) {
      parts.push(trKey('communityBaseline.tooltip_metric', {
        value: metricValueText(key, metric),
        n: metric.n,
        p: Math.round((metric.percentile ?? 0) * 100),
        z: metric.robustZ == null ? '—' : metric.robustZ.toFixed(1),
        pool: metric.poolN
      }));
      if (metric.baseline) {
        parts.push(trKey('communityBaseline.tooltip_pool', {
          median: metricValueText(key, { ...metric, value: metric.baseline.median }),
          p25: metricValueText(key, { ...metric, value: metric.baseline.p25 }),
          p75: metricValueText(key, { ...metric, value: metric.baseline.p75 })
        }));
      }
    } else parts.push(unavailableReason(metric));
    parts.push(trKey('communityBaseline.caveat_not_proof'));
    return parts.join('\n');
  }

  function metricRow(key, metric, { compact = false } = {}) {
    const label = trKey(METRIC_KEYS[key] || key);
    const value = metricValueText(key, metric);
    const available = !!metric?.available;
    const level = metric?.level || 'insufficient';
    const conf = metric?.confidence || 'insufficient';
    const pct = available ? Math.round((metric.directionPercentile ?? 0) * 100) : 0;
    const meta = available
      ? [
          h('span', { class: 'cb-metric-n' }, trKey('communityBaseline.samples_n', { n: metric.n })),
          h('span', { class: 'cb-metric-p' }, trKey('communityBaseline.local_p', { p: Math.round((metric.percentile ?? 0) * 100) })),
          h('span', { class: 'cb-metric-dir' }, trKey(DIRECTION_KEYS[key] || 'communityBaseline.dir_higher', { dir: pct }))
        ]
      : [h('span', { class: 'cb-metric-reason' }, unavailableReason(metric))];
    return h(
      'div',
      {
        class: `cb-metric ${compact ? 'compact' : ''} cb-level-${level}`,
        title: metricTooltip(key, metric)
      },
      h(
        'div',
        { class: 'cb-metric-head' },
        h('span', { class: 'cb-metric-label' }, label),
        h('b', { class: `cb-metric-value ${available ? '' : 'muted'}` }, value),
        available
          ? h('span', { class: `cb-level cb-level-${level}` }, trKey(LEVEL_KEYS[level] || LEVEL_KEYS.typical))
          : null
      ),
      h(
        'div',
        { class: 'cb-metric-bar', 'aria-hidden': 'true' },
        h('i', { style: { width: `${available ? clamp(pct, 0, 100) : 0}%` } })
      ),
      h(
        'div',
        { class: 'cb-metric-meta' },
        ...meta,
        available ? h('span', { class: `cb-conf cb-conf-${conf}` }, trKey(CONF_KEYS[conf] || CONF_KEYS.low)) : null
      )
    );
  }

  function weaponContexts(comparison) {
    const entries = Object.entries(comparison?.weaponContexts || {});
    if (!entries.length) return null;
    const rows = entries.map(([cls, ctx]) => {
      const m = ctx.metrics || {};
      const parts = ['reaction', 'timeToDamage', 'crosshair'].map(key => {
        const metric = m[key];
        const text = metric?.available
          ? `${metricValueText(key, metric)} (${trKey('communityBaseline.samples_n', { n: metric.n })}, ${trKey('communityBaseline.local_p', { p: Math.round((metric.percentile ?? 0) * 100) })})`
          : '—';
        return h('span', { class: 'cb-context-metric', title: metricTooltip(key, metric) }, `${trKey(METRIC_KEYS[key])}: ${text}`);
      });
      return h(
        'div',
        { class: 'cb-context-row' },
        h('b', { class: 'cb-context-class' }, trKey(CLASS_KEYS[cls] || cls)),
        ...parts
      );
    });
    return h(
      'div',
      { class: 'cb-contexts' },
      h('div', { class: 'cb-subhead' }, trKey('communityBaseline.weapon_contexts')),
      ...rows
    );
  }

  function comparisonCard(comparison, { name, steamid, highlight = false } = {}) {
    if (!comparison) return null;
    const displayName = name || comparison.name || steamid || '';
    const cardClass = `dcard cb-card ${highlight ? 'cb-card-pov' : ''} ${comparison.outlierKeys?.length ? 'cb-card-outlier' : comparison.watchKeys?.length ? 'cb-card-watch' : ''}`;
    if (!comparison.available) {
      const reason =
        comparison.reason === 'no_aim'
          ? trKey('communityBaseline.no_aim')
          : comparison.reason === 'no_geometry'
            ? trKey('communityBaseline.no_geometry')
            : comparison.reason === 'no_baseline'
              ? trKey('communityBaseline.no_baseline')
              : trKey('communityBaseline.not_available');
      return h(
        'section',
        { class: cardClass },
        h(
          'div',
          { class: 'cb-card-head' },
          avatar(displayName, steamid, 'sm'),
          h('div', { class: 'cb-card-name' }, h('b', {}, displayName), h('small', {}, trKey('communityBaseline.local_pool_comparison')))
        ),
        h('div', { class: 'cb-empty-note' }, reason),
        comparison.excludedRadar ? h('div', { class: 'cb-empty-note' }, trKey('communityBaseline.radar_excluded', { n: comparison.excludedRadar })) : null
      );
    }
    const metrics = comparison.metrics || {};
    const outlierCount = comparison.outlierKeys?.length || 0;
    const watchCount = comparison.watchKeys?.length || 0;
    return h(
      'section',
      { class: cardClass },
      h(
        'div',
        { class: 'cb-card-head' },
        avatar(displayName, steamid, 'sm'),
        h(
          'div',
          { class: 'cb-card-name' },
          h('b', {}, displayName),
          h(
            'small',
            {},
            trKey('communityBaseline.card_samples', {
              reaction: comparison.sampleCounts?.reaction ?? 0,
              ttd: comparison.sampleCounts?.timeToDamage ?? 0,
              crosshair: comparison.sampleCounts?.crosshair ?? 0
            })
          )
        ),
        outlierCount
          ? h('span', { class: 'cb-level cb-level-outlier' }, trKey('communityBaseline.outlier_count', { n: outlierCount }))
          : watchCount
            ? h('span', { class: 'cb-level cb-level-watch' }, trKey('communityBaseline.watch_count', { n: watchCount }))
            : h('span', { class: 'cb-level cb-level-typical' }, trKey('communityBaseline.level_typical'))
      ),
      h('div', { class: 'cb-metrics' }, ...PRIMARY.map(key => metricRow(key, metrics[key]))),
      h(
        'div',
        { class: 'cb-snap' },
        h('div', { class: 'cb-subhead' }, trKey('communityBaseline.snap_aim_lock')),
        h('div', { class: 'cb-snap-grid' }, ...SNAP.map(key => metricRow(key, metrics[key], { compact: true })))
      ),
      weaponContexts(comparison),
      comparison.excludedRadar
        ? h('div', { class: 'cb-empty-note' }, trKey('communityBaseline.radar_excluded', { n: comparison.excludedRadar }))
        : null,
      h(
        'div',
        { class: 'cb-card-foot' },
        h('span', {}, trKey('communityBaseline.local_only_not_proof')),
        comparison.provenance
          ? h(
              'span',
              { class: 'cb-prov' },
              trKey('communityBaseline.provenance_line', {
                baseline: comparison.provenance.baselineVersion,
                aim: comparison.provenance.aimVersion,
                demos: comparison.provenance.demos?.geometry ?? 0
              })
            )
          : null
      )
    );
  }

  function caveatsBlock() {
    return h(
      'div',
      { class: 'cb-caveats' },
      h('div', { class: 'cb-caveat-visible' }, trKey('communityBaseline.caveat_visible')),
      h(
        'details',
        { class: 'cb-caveat-details' },
        h('summary', {}, trKey('communityBaseline.caveats_title')),
        h(
          'ul',
          {},
          ...Object.values(CAVEAT_KEYS).map(key => h('li', {}, trKey(key)))
        )
      )
    );
  }

  function baselineSummaryLine(summary) {
    if (!summary) return null;
    return h(
      'div',
      { class: 'cb-baseline-line' },
      trKey('communityBaseline.baseline_line', {
        geometry: summary.demos?.geometry ?? 0,
        total: summary.demos?.total ?? 0,
        playerMatches: summary.playerMatches ?? 0,
        reaction: summary.sampleCounts?.reaction ?? 0,
        ttd: summary.sampleCounts?.timeToDamage ?? 0,
        crosshair: summary.sampleCounts?.crosshair ?? 0
      })
    );
  }

  function ensureMatch() {
    const d = state.demo;
    if (!d) return null;
    const cb = cbState();
    if (cb.match?.id === d.id) return cb.match;
    cb.match = { id: d.id, loading: true, data: null, error: null };
    api
      .baselineMatch(d.path)
      .then(data => {
        if (cb.match?.id !== d.id) return;
        cb.match = { id: d.id, loading: false, data, error: null };
        if (state.view === 'matches' && state.demo?.id === d.id && state.tab === 'scoreboard') renderDetail();
      })
      .catch(e => {
        if (cb.match?.id !== d.id) return;
        cb.match = { id: d.id, loading: false, data: null, error: e.message };
        if (state.view === 'matches' && state.demo?.id === d.id && state.tab === 'scoreboard') renderDetail();
      });
    return cb.match;
  }

  function matchSection() {
    const d = state.demo;
    if (!d) return [];
    const entry = ensureMatch();
    const head = h(
      'div',
      { class: 'section-head cb-section-head' },
      h('h3', {}, trKey('communityBaseline.match_section_title')),
      h('span', { class: 'spacer' }),
      h('span', { class: 'hint' }, trKey('communityBaseline.match_section_hint'))
    );
    if (!entry || entry.loading)
      return [head, h('div', { class: 'cb-loading' }, spinner(14), trKey('communityBaseline.loading'))];
    if (entry.error)
      return [head, h('div', { class: 'err-box' }, trKey('communityBaseline.load_error', { error: entry.error }))];
    const data = entry.data;
    if (!data?.available) {
      const reason = data?.reason;
      if (reason === 'no_aim')
        return [
          head,
          h(
            'div',
            { class: 'cb-empty-note cb-match-empty' },
            trKey('communityBaseline.match_no_aim'),
            ' ',
            h(
              'button',
              {
                class: 'btn',
                type: 'button',
                onclick: () => {
                  state.tab = 'aim';
                  renderDetail();
                }
              },
              trKey('communityBaseline.open_aim_tab')
            )
          )
        ];
      return [
        head,
        h(
          'div',
          { class: 'cb-empty-note cb-match-empty' },
          reason === 'radar_fallback' ? trKey('communityBaseline.match_radar_fallback') : trKey('communityBaseline.not_available')
        )
      ];
    }
    const pov = state.analysis?.player?.steamid || null;
    const players = [...(data.players || [])].sort((a, b) => {
      if ((a.steamid === pov) !== (b.steamid === pov)) return a.steamid === pov ? -1 : 1;
      const ao = a.comparison?.outlierKeys?.length || 0,
        bo = b.comparison?.outlierKeys?.length || 0;
      if (ao !== bo) return bo - ao;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });
    return [
      head,
      baselineSummaryLine(data.baseline),
      h(
        'div',
        { class: 'cb-grid' },
        ...players.map(p =>
          comparisonCard(p.comparison, { name: p.name, steamid: p.steamid, highlight: p.steamid === pov })
        )
      ),
      caveatsBlock()
    ];
  }

  // Only the local-baseline part of the Compare page changes when its cached IPC request returns;
  // replace this section in place instead of rebuilding the whole comparison DOM.
  let activeCompare = null;
  function onCompareChanged() {
    if (state.view !== 'compare') return;
    if (!refreshCompareSection()) renderCompare();
  }
  function refreshCompareSection() {
    const active = activeCompare;
    if (!active?.host?.isConnected) return false;
    active.host.replaceChildren(...buildCompareNodes(active.params));
    return true;
  }
  function ensureCompare(steamid, demoIds) {
    const cb = cbState();
    const key = `${steamid}|${(demoIds || []).slice().sort().join(',')}`;
    if (cb.compare.has(key)) return cb.compare.get(key);
    const entry = { loading: true, data: null, error: null };
    cb.compare.set(key, entry);
    api
      .baselineCompare(steamid, { demoIds })
      .then(data => {
        cb.compare.set(key, { loading: false, data, error: null });
        onCompareChanged();
      })
      .catch(e => {
        cb.compare.set(key, { loading: false, data: null, error: e.message });
        onCompareChanged();
      });
    return entry;
  }

  function buildCompareNodes({ aId, aName, aDemoIds = null, bId = null, bName = null, bDemoIds = null, benchMode = false } = {}) {
    const head = h(
      'div',
      { class: 'section-head cb-section-head' },
      h('h3', {}, trKey('communityBaseline.compare_section_title')),
      h('span', { class: 'spacer' }),
      h('span', { class: 'hint' }, trKey('communityBaseline.compare_section_hint'))
    );
    const cards = [];
    let baseline = null;
    if (aId) {
      const a = ensureCompare(aId, aDemoIds);
      if (a.loading) cards.push(h('div', { class: 'cb-loading' }, spinner(14), trKey('communityBaseline.loading')));
      else if (a.error) cards.push(h('div', { class: 'err-box' }, trKey('communityBaseline.load_error', { error: a.error })));
      else {
        baseline = a.data?.baseline || null;
        cards.push(comparisonCard(a.data?.comparison, { name: aName || a.data?.name, steamid: aId, highlight: true }));
      }
    }
    if (bId && !benchMode) {
      const b = ensureCompare(bId, bDemoIds);
      if (b.loading) cards.push(h('div', { class: 'cb-loading' }, spinner(14), trKey('communityBaseline.loading')));
      else if (b.error) cards.push(h('div', { class: 'err-box' }, trKey('communityBaseline.load_error', { error: b.error })));
      else {
        baseline ||= b.data?.baseline || null;
        cards.push(comparisonCard(b.data?.comparison, { name: bName || b.data?.name, steamid: bId }));
      }
    } else if (benchMode) {
      cards.push(h('div', { class: 'cb-empty-note' }, trKey('communityBaseline.benchmark_not_local')));
    }
    return [
      head,
      baselineSummaryLine(baseline),
      h('div', { class: 'cb-grid cb-grid-compare' }, ...cards),
      caveatsBlock()
    ].filter(Boolean);
  }

  function compareSection(params = {}) {
    // display: contents keeps the wrapper out of layout while giving the section a replaceable root.
    const host = h('div', { class: 'cb-compare', style: { display: 'contents' } });
    activeCompare = { host, params };
    host.replaceChildren(...buildCompareNodes(params));
    return [host];
  }

  function flagClass(hl) {
    return hl?.flagged ? 'flagged' : '';
  }

  function flagBadge(hl) {
    if (!hl?.flagged) return null;
    const flags = Array.isArray(hl.reviewFlags) ? hl.reviewFlags : [];
    const first = flags[0] || hl.reviewFlag;
    const count = flags.length;
    return h(
      'span',
      {
        class: 'cb-flag-badge',
        title: loc('communityBaseline.flag_badge_title', { summary: first?.summary || '' })
      },
      icon(PICK_ICONS.flag, 'aria-hidden="true"'),
      h('span', {}, count > 1 ? loc('communityBaseline.flag_badge_count', { n: count }) : loc('communityBaseline.flag_badge'))
    );
  }

  function signalSpec(s) {
    if (!s) return null;
    if (s.key === 'fast_reaction')
      return [
        s.tier === 'very' ? 'communityBaseline.signal_very_fast_reaction' : 'communityBaseline.signal_fast_reaction',
        { ms: Math.round(s.value) }
      ];
    if (s.key === 'snap') return ['communityBaseline.signal_snap', { value: Math.round(s.value), unit: s.unit || '' }];
    if (s.key === 'mouse_mismatch') return ['communityBaseline.signal_mouse_mismatch', { value: Number(s.value).toFixed(1) }];
    if (s.key === 'low_head_error') return ['communityBaseline.signal_low_head_error', { value: Number(s.value).toFixed(1) }];
    if (s.key === 'aim_lock') return ['communityBaseline.signal_aim_lock', { pct: Math.round((s.value || 0) * 100) }];
    if (s.key === 'hit')
      return [s.headshot ? 'communityBaseline.signal_headshot_hit' : 'communityBaseline.signal_hit'];
    if (s.key === 'repeated_pattern') return ['communityBaseline.signal_repeated', { n: s.value }];
    return null;
  }

  function signalText(s) {
    if (!s) return '';
    const spec = signalSpec(s);
    if (spec) return trKey(spec[0], spec[1]);
    return s.label || s.key;
  }

  function signalNode(s) {
    if (!s) return '';
    const spec = signalSpec(s);
    if (spec) return loc(spec[0], spec[1]);
    return s.label || s.key;
  }

  function flagEvidence(hl) {
    if (!hl?.flagged) return null;
    const flags = Array.isArray(hl.reviewFlags) ? hl.reviewFlags : hl.reviewFlag ? [hl.reviewFlag] : [];
    if (!flags.length) return null;
    return h(
      'div',
      { class: 'cb-flag-evidence' },
      ...flags.map(flag =>
        h(
          'div',
          { class: 'cb-flag-item' },
          h(
            'div',
            { class: 'cb-flag-item-head' },
            h('b', {}, loc('communityBaseline.flag_review')),
            h('span', { class: `cb-conf cb-conf-${flag.confidence || 'low'}` }, loc(CONF_KEYS[flag.confidence] || CONF_KEYS.low))
          ),
          h(
            'div',
            { class: 'cb-flag-signals' },
            ...(flag.signals || []).map(s => h('span', { class: 'cb-flag-signal' }, signalNode(s)))
          ),
          h(
            'div',
            { class: 'cb-flag-note' },
            loc('communityBaseline.flag_note', {
              baseline: flag.provenance?.baselineVersion ?? '—',
              aim: flag.provenance?.aimVersion ?? '—'
            })
          )
        )
      )
    );
  }

  function flagReplayButton(hl, { studioItem = null } = {}) {
    if (!hl?.flagged) return null;
    const flag = (Array.isArray(hl.reviewFlags) ? hl.reviewFlags[0] : hl.reviewFlag) || null;
    const tick = flag?.appearanceTick ?? flag?.tick;
    if (!Number.isFinite(tick)) return null;
    return h(
      'button',
      {
        class: 'btn cb-flag-replay',
        type: 'button',
        title: loc('communityBaseline.flag_replay_title'),
        onclick: e => {
          e.stopPropagation();
          if (studioItem && typeof openFlagReplay === 'function') openFlagReplay(studioItem, flag);
          else if (typeof showInReplay === 'function') showInReplay(hl.playerSteamid || state.analysis?.player?.steamid, tick);
        }
      },
      icon(ICONS.play, 'aria-hidden="true"'),
      loc('communityBaseline.flag_replay')
    );
  }

  return {
    matchSection,
    compareSection,
    comparisonCard,
    caveatsBlock,
    flagClass,
    flagBadge,
    flagEvidence,
    flagReplayButton,
    metricValueText
  };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = CommunityBaselineUI;
