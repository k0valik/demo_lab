/* global $, api, state, h, icon, ICONS, toggle, select, pickSvg, PICK_ICONS, renderContent, renderDetail, clamp, pct, fmtNum, fmtDate, warnMark, worseWarn, warnKey, WARN_LABEL, spinner, toast, guard, copyText, CommunityBaselineUI, mapName, avatar, showInReplay, renderNadeCard, openDemo */
'use strict';

// Match stats views (extracted from app.js; loaded after it): matchStats cache, scoreboard
// columns/behaviour/utility columns and warnings, scoreboard/duels tabs. Keeps global names.

// ---------- Match stats (scoreboard, duels) ----------
// Loaded once per demo when a stats tab is first shown; computed in the main process from cached data.
function matchStats() {
  const d = state.demo;
  if (state.stats?.id === d.id) return state.stats;
  if (state.statsLoading !== d.id) {
    state.statsLoading = d.id;
    api
      .stats(d.path)
      .then(v => {
        state.stats = { id: d.id, value: v };
      })
      .catch(e => {
        state.stats = { id: d.id, error: e.message };
      })
      .finally(() => {
        state.statsLoading = null;
        if (state.demo?.id === d.id) renderDetail();
      });
  }
  return null;
}

function statsPending() {
  const st = matchStats();
  if (!st)
    return h(
      'div',
      { class: 'empty' },
      h('span', { class: 'spinner', style: { width: '24px', height: '24px' } }),
      h('h2', {}, 'Computing stats…')
    );
  if (st.error) return h('div', { class: 'empty' }, h('h2', {}, 'No stats for this demo'), h('div', { class: 'err-box' }, st.error));
  return null;
}

const teamLabel = t => (t.mine ? 'Your team' : 'Opponents');
const pick = steamid => () => {
  if (state.analysis?.player?.steamid !== steamid) openDemo(state.demo, steamid);
};
// Same bands as RATING_LEVELS (Good >= 1.08, Below average < 0.95).
const ratingClass = r => (r == null ? '' : r >= 1.08 ? 'good' : r < 0.95 ? 'bad' : '');

// [header, tooltip, sort value, display (optional), cell class (optional)]
// The compact view shows the first SB_BASIC columns plus Rating.
const SB_COLS = [
  ['K', 'Kills', p => p.kills],
  ['D', 'Deaths', p => p.deaths],
  ['A', 'Assists (flash assists are counted separately, see FA)', p => p.assists],
  ['+/-', 'Kills minus deaths', p => p.diff, p => (p.diff > 0 ? '+' : '') + p.diff, p => (p.diff > 0 ? 'good' : p.diff < 0 ? 'bad' : '')],
  ['K/D', 'Kills per death', p => p.kd, p => p.kd.toFixed(2)],
  ['ADR', 'Average damage per round', p => p.adr, p => p.adr.toFixed(1)],
  ['HS%', 'Share of kills that were headshots', p => p.hsPct, p => p.hsPct + '%'],
  ['KAST', 'Rounds with a Kill, Regular Assist, Survival or Traded Death (flash assists count separately)', p => p.kast, p => p.kast.toFixed(0) + '%'],
  [
    'Rating',
    'Community reconstruction of HLTV Rating 2.0 (flashed.gg formula; 1.00 = average; current HLTV uses Rating 3.0)',
    p => p.rating ?? 0,
    p => (p.rating == null ? '—' : p.rating.toFixed(2)),
    p => ratingClass(p.rating)
  ],
  ['FK', 'First kills (opening duels won)', p => p.firstKills],
  ['FD', 'First deaths (opening duels lost)', p => p.firstDeaths],
  [
    'Multi',
    'Rounds with 2 / 3 / 4 / 5 kills',
    p => p.multi[2] + 2 * p.multi[3] + 4 * p.multi[4] + 8 * p.multi[5],
    p => [2, 3, 4, 5].map(n => p.multi[n]).join(' / ')
  ],
  [
    'Clutch',
    'Clutches won / played (last player alive on the team)',
    p => p.clutches.won * 10 + p.clutches.best,
    p => `${p.clutches.won} / ${p.clutches.played}`
  ],
  ['Trades', 'Trade kills: killing an enemy who had just killed a teammate', p => p.tradeKills],
  ['UD', 'Utility damage (HE and molotov/incendiary)', p => p.utilityDamage],
  ['EF', 'Enemies flashed (for at least 0.5 s)', p => p.enemiesFlashed],
  ['FA', 'Flash assists', p => p.flashAssists]
];
const SB_BASIC = 9; // K … Rating

// Lenses: the same rows, another set of columns after K, D, A and +/-.
// [header, tooltip, sort value, display, cell class, warning level (optional)]
const sbAvg = (a, b) => (b ? a / b : null);
const sbFix = (v, d = 1, unit = '') => (v == null ? '—' : `${v.toFixed(d)}${unit}`);
const SB_UTILITY = [
  ['Flash', 'Flashbangs thrown', p => p.thrown?.flash ?? 0],
  ['EF', 'Enemies flashed (for at least 0.5 s)', p => p.enemiesFlashed],
  [
    'Blind',
    'Average time each flashed enemy stayed blind',
    p => sbAvg(p.enemyBlindTime, p.enemiesFlashed) ?? -1,
    p => sbFix(sbAvg(p.enemyBlindTime, p.enemiesFlashed), 2, ' s')
  ],
  [
    'EF / flash',
    'Enemies flashed per flashbang thrown',
    p => sbAvg(p.enemiesFlashed, p.thrown?.flash) ?? -1,
    p => sbFix(sbAvg(p.enemiesFlashed, p.thrown?.flash), 2)
  ],
  ['FA', 'Flash assists', p => p.flashAssists],
  ['HE', 'HE grenades thrown', p => p.thrown?.he ?? 0],
  [
    'HE dmg',
    'Average damage to enemies per HE grenade thrown',
    p => sbAvg(p.heDamage, p.thrown?.he) ?? -1,
    p => sbFix(sbAvg(p.heDamage, p.thrown?.he))
  ],
  ['Molly', 'Molotovs and incendiaries thrown', p => p.thrown?.fire ?? 0],
  [
    'Fire dmg',
    'Average damage to enemies per molotov or incendiary thrown',
    p => sbAvg(p.fireDamage, p.thrown?.fire) ?? -1,
    p => sbFix(sbAvg(p.fireDamage, p.thrown?.fire))
  ],
  ['Smoke', 'Smoke grenades thrown', p => p.thrown?.smoke ?? 0],
  ['UD', 'Utility damage to enemies (HE and molotov/incendiary)', p => p.utilityDamage]
];
// Flags: past what about 1 player in 20 does in a match (231 demos of the user's lobbies, Nov 2026).
const SB_BEHAVIOUR = [
  [
    'TDMG',
    'Damage dealt to teammates, by guns and grenades. Flagged from 100.',
    p => p.teamDamage ?? 0,
    null,
    null,
    p => (p.teamDamage >= 100 ? 'unusual' : null)
  ],
  ['TK', 'Teammates killed. Flagged from 1.', p => p.teamKills, null, null, p => (p.teamKills >= 1 ? 'unusual' : null)],
  [
    'TF',
    'Teammates flashed (for at least 0.5 s). Flagged from 8.',
    p => p.teamFlashed ?? 0,
    null,
    null,
    p => (p.teamFlashed >= 8 ? 'unusual' : null)
  ],
  [
    'Team blind',
    'Seconds teammates spent blind from this player’s flashbangs, added up',
    p => p.teamBlindTime ?? 0,
    p => (p.teamBlindTime ? `${p.teamBlindTime.toFixed(1)} s` : '0')
  ],
  ['HE-T', 'HE grenade damage to teammates', p => p.teamHeDamage ?? 0],
  ['Fire-T', 'Molotov and incendiary damage to teammates', p => p.teamFireDamage ?? 0]
];
const SB_LENSES = [
  ['performance', 'Performance'],
  ['utility', 'Utility'],
  ['behaviour', 'Behaviour']
];
const SB_DEFAULT_SORT = { performance: 'Rating', utility: 'UD', behaviour: 'TDMG' };

// The Integrity result for the scoreboard's warnings, only if this match was already checked
// (the check itself takes about 10 s, so the scoreboard never starts it).
function sbIntegrity() {
  const d = state.demo;
  if (state.integ?.id === d.id && state.integ.value) return state.integ.value;
  if (state.sbInteg?.id === d.id) return state.sbInteg.value;
  if (state.sbIntegLoading !== d.id) {
    state.sbIntegLoading = d.id;
    api
      .integrityCached(d.path)
      .then(v => {
        state.sbInteg = { id: d.id, value: v };
      })
      .catch(() => {
        state.sbInteg = { id: d.id, value: null };
      })
      .finally(() => {
        if (state.sbIntegLoading === d.id) state.sbIntegLoading = null;
        if (state.demo?.id === d.id && state.tab === 'scoreboard' && state.sbInteg?.value) renderDetail();
      });
  }
  return null;
}
const openIntegrity = steamid => {
  navBatch(() => {
    state.integPlayer = steamid;
    state.tab = 'integrity';
    renderDetail();
  });
};
// One player's integrity warning: level and the signals behind it.
function integWarn(ip) {
  if (!ip || ip.level === 'normal') return null;
  const why = ip.signals.filter(s => s.level !== 'normal').map(s => `${s.label}: ${s.display}`);
  return {
    level: ip.level,
    text: `Integrity: ${WARN_LABEL[ip.level].toLowerCase()} · ${why.join(' · ')}\nNot proof. Click to see the moments behind it.`
  };
}

function scoreboardView() {
  const pending = statsPending();
  if (pending) return pending;
  const st = state.stats.value;
  const lens = SB_LENSES.some(([k]) => k === state.sbLens) ? state.sbLens : 'performance';
  const detailed = !!state.sbDetailed;
  const integ = sbIntegrity();
  const integBy = new Map((integ?.players || []).map(p => [p.steamid, p]));
  const integCol = [
    'Integrity',
    'Overall result of the Integrity check (aim and game-sense anomalies). Not proof.',
    p => integBy.get(p.steamid)?.points ?? -1,
    p => {
      const w = integWarn(integBy.get(p.steamid));
      return !integ
        ? '—'
        : !integBy.has(p.steamid)
          ? '—'
          : w
            ? [warnMark(w.level, w.text), WARN_LABEL[w.level]]
            : h('span', { class: 'integ-ok-text' }, 'Normal');
    }
  ];
  const cols =
    lens === 'utility'
      ? [...SB_COLS.slice(0, 4), ...SB_UTILITY]
      : lens === 'behaviour'
        ? [...SB_COLS.slice(0, 4), ...SB_BEHAVIOUR, integCol]
        : detailed
          ? SB_COLS
          : SB_COLS.slice(0, SB_BASIC);
  const sort0 = state.sbSort || { col: 'Rating', dir: -1 };
  const sort = cols.some(c => c[0] === sort0.col) ? sort0 : { col: SB_DEFAULT_SORT[lens], dir: -1 };
  const col = cols.find(c => c[0] === sort.col) || cols[0];
  const me = state.analysis?.player?.steamid;
  // Both sides, or only what everyone did as CT / as T (like HLTV). Older results have no `sides`.
  const side = st.sides && state.sbSide in st.sides ? state.sbSide : null;
  const teams = side ? st.sides[side].teams : st.teams;
  let flagged = false;
  const cellOf = ([, , val, fmt, cls, warn], p) => {
    const w = warn?.(p);
    if (w) flagged = true;
    return h(
      'td',
      { class: [cls ? cls(p) : '', w ? `flag-${w}` : ''].join(' ').trim() },
      w ? warnMark(w, 'Flagged: hurts the team') : null,
      fmt ? fmt(p) : val(p)
    );
  };
  const table = t => {
    const other = teams.find(o => o !== t);
    // On one side the team score is the rounds won on it, so compare it with the rounds lost there.
    const lost = side ? t.played - t.score : other.score;
    const rows = [...t.players].sort((x, y) => sort.dir * (col[2](x) - col[2](y)) || x.name.localeCompare(y.name));
    return h(
      'table',
      { class: `sb sb-score lens-${lens} ${detailed || lens !== 'performance' ? 'detailed' : ''}` },
      h(
        'thead',
        {},
        h(
          'tr',
          {},
          h(
            'th',
            { class: 'team' },
            h(
              'span',
              {
                class: `team-score score-${t.score > lost ? 'w' : t.score < lost ? 'l' : 'd'}`,
                title: side ? `Rounds won as ${side}: ${t.score} of ${t.played}` : null
              },
              side ? `${t.score}–${lost}` : t.score
            ),
            teamLabel(t),
            side
              ? h('span', { class: `side side-${side}` }, `as ${side} · ${t.played} rounds`)
              : h(
                  'span',
                  {
                    class: `side side-tag side-${t.startSide}`,
                    title: `Started on the ${t.startSide === 'T' ? 'Terrorist' : 'Counter-Terrorist'} side`
                  },
                  'started',
                  sideIcon(t.startSide)
                )
          ),
          ...cols.map(([k, tip]) =>
            h(
              'th',
              {
                title: tip,
                class: `${sort.col === k ? 'sorted' : ''} ${k === 'Multi' || k === 'Clutch' ? 'wide' : ''}`,
                onclick: () => {
                  state.sbSort = { col: k, dir: sort.col === k ? -sort.dir : -1 };
                  renderDetail();
                }
              },
              k,
              sort.col === k ? (sort.dir < 0 ? ' ▾' : ' ▴') : ''
            )
          )
        )
      ),
      h(
        'tbody',
        {},
        ...rows.map(p => {
          const w = integWarn(integBy.get(p.steamid));
          return h(
            'tr',
            { class: p.steamid === me ? 'me' : '', title: `View the match as ${p.name}`, onclick: pick(p.steamid) },
            h(
              'td',
              { class: 'name' },
              steamAvatar(p.name, p.steamid, 'sm'),
              p.name,
              w
                ? h(
                    'button',
                    {
                      class: 'sb-warn',
                      title: w.text,
                      onclick: e => {
                        e.stopPropagation();
                        openIntegrity(p.steamid);
                      }
                    },
                    warnMark(w.level, w.text)
                  )
                : null,
              h(
                'button',
                {
                  class: 'sb-profile',
                  title: `${p.name}’s stats over all your demos`,
                  onclick: e => {
                    e.stopPropagation();
                    openPlayer(p.steamid);
                  }
                },
                icon(ICONS.stats)
              )
            ),
            ...cols.map(c => cellOf(c, p))
          );
        })
      )
    );
  };
  const tables = teams.map(t => h('div', { class: 'sb-wrap' }, table(t)));
  const anyWarn = !!integ?.players.some(p => p.level !== 'normal');
  return [
    h(
      'div',
      { class: 'section-head' },
      h('h3', {}, 'Scoreboard'),
      h(
        'div',
        { class: 'tabs sb-lens', title: 'Which numbers to show next to kills and deaths' },
        ...SB_LENSES.map(([k, l]) =>
          h(
            'button',
            {
              class: lens === k ? 'on' : '',
              'aria-pressed': String(lens === k),
              onclick: () => {
                state.sbLens = k;
                renderDetail();
              }
            },
            l
          )
        )
      ),
      lens === 'performance'
        ? h(
            'button',
            {
              class: 'chip-toggle sb-mode',
              'aria-pressed': String(detailed),
              title: 'Switch scoreboard detail',
              onclick: () => {
                state.sbDetailed = !detailed;
                renderDetail();
              }
            },
            pickSvg(PICK_ICONS[detailed ? 'layers' : 'list']),
            detailed ? 'Advanced' : 'Simple'
          )
        : null,
      st.sides
        ? h(
            'div',
            { class: 'tabs', title: 'Count everything, or only the rounds each player spent on one side' },
            ...[
              [null, 'Both sides'],
              ['T', 'T side'],
              ['CT', 'CT side']
            ].map(([v, l]) =>
              h(
                'button',
                {
                  class: `${side === v ? 'on' : ''} ${v ? 'side-' + v : ''}`,
                  'aria-pressed': String(side === v),
                  title: l,
                  'aria-label': l,
                  onclick: () => {
                    state.sbSide = v;
                    renderDetail();
                  }
                },
                sideIcon(v || 'both')
              )
            )
          )
        : null,
      h('span', { class: 'spacer' }),
      h('span', { class: 'hint' }, 'Click a column to sort · click a player to switch point of view')
    ),
    lens === 'behaviour' && !integ
      ? h(
          'div',
          { class: 'integ-note sb-integ-note' },
          'This match’s aim has not been checked yet, so the Integrity column and the warnings next to names are empty. ',
          h(
            'button',
            {
              class: 'btn',
              onclick: () =>
                navBatch(() => {
                  state.tab = 'integrity';
                  renderDetail();
                })
            },
            'Check it now (about 10 s)'
          )
        )
      : null,
    ...tables,
    ...(typeof CommunityBaselineUI !== 'undefined' ? CommunityBaselineUI.matchSection() : []),
    warnKey({ rating: lens === 'performance', aim: anyWarn, behaviour: lens === 'behaviour' || flagged })
  ];
}

function duelsView() {
  const pending = statsPending();
  if (pending) return pending;
  const st = state.stats.value;
  const mode = state.duelMode || 'all';
  const m = mode === 'opening' ? st.openings : st.duels;
  const [rowsT, colsT] = st.teams;
  const n = (a, b) => m[a]?.[b] || 0;
  const me = state.analysis?.player?.steamid;
  const verdict = (k, d) => (!k && !d ? 'none' : k > d ? 'good' : k < d ? 'bad' : 'even');
  const cell = (a, b) => {
    const k = n(a.steamid, b.steamid),
      d = n(b.steamid, a.steamid);
    return h(
      'td',
      {
        class: `duel ${verdict(k, d)}`,
        style: { '--d': Math.min(1, Math.abs(k - d) / 4) },
        title: `${a.name} killed ${b.name} ${k}×, died to them ${d}×`
      },
      `${k}–${d}`
    );
  };
  const total = a => {
    let k = 0,
      d = 0;
    for (const b of colsT.players) {
      k += n(a.steamid, b.steamid);
      d += n(b.steamid, a.steamid);
    }
    return h('td', { class: `duel total ${verdict(k, d)}` }, `${k}–${d}`);
  };
  return [
    h(
      'div',
      { class: 'section-head' },
      h('h3', {}, 'Duels'),
      h(
        'div',
        { class: 'tabs' },
        ...[
          ['all', 'All kills'],
          ['opening', 'Opening duels']
        ].map(([k, l]) =>
          h(
            'button',
            {
              class: mode === k ? 'on' : '',
              onclick: () => {
                state.duelMode = k;
                renderDetail();
              }
            },
            l
          )
        )
      ),
      h('span', { class: 'spacer' }),
      h(
        'span',
        { class: 'hint' },
        `Row player's kills on the column player – deaths to them${mode === 'opening' ? ', first kill of each round only' : ''}.`
      )
    ),
    h(
      'div',
      { class: 'sb-wrap' },
      h(
        'table',
        { class: 'sb duels' },
        h(
          'thead',
          {},
          h(
            'tr',
            {},
            h('th', { class: 'team lead' }, `${teamLabel(rowsT)} ↓  vs  ${teamLabel(colsT)} →`),
            ...colsT.players.map(b =>
              h(
                'th',
                { class: `duel-head ${b.steamid === me ? 'me' : ''}`, title: b.name },
                steamAvatar(b.name, b.steamid),
                h('span', { class: 'duel-name' }, b.name)
              )
            ),
            h(
              'th',
              { class: 'duel-total', title: 'Kills–deaths in player duels (world and self damage are not duels)' },
              'Vs opponents',
              h('small', {}, 'kills–deaths')
            )
          )
        ),
        h(
          'tbody',
          {},
          ...rowsT.players.map(a =>
            h(
              'tr',
              { class: a.steamid === me ? 'me' : '', onclick: pick(a.steamid) },
              h('td', { class: 'name', title: a.name }, steamAvatar(a.name, a.steamid, 'sm'), a.name),
              ...colsT.players.map(b => cell(a, b)),
              total(a)
            )
          )
        )
      )
    )
  ];
}


if (typeof module !== 'undefined' && module.exports)
  module.exports = { matchStats, statsPending, teamLabel, pick, ratingClass, SB_COLS, SB_BASIC, sbAvg, sbFix, SB_UTILITY, SB_BEHAVIOUR, SB_LENSES, SB_DEFAULT_SORT, sbIntegrity, openIntegrity, integWarn, scoreboardView, duelsView };
