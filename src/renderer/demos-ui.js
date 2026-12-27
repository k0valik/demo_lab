/* global $, api, state, guard, h, loc, locFn, icon, ICONS, mapName, mapColor, mapEmblem, ratingClass, playerMenu, PERIODS, select, pickSvg, pickMap, PICK_ICONS, HighlightRating, resultOf, fmtDate, fmtShort, trText, trKey, renderContent, renderDetail, renderStatus, applyPageView, navBatch, resetZoom, clipsOf, loadOther, renderOverview, renderMaps, renderAimPage, renderCompare, renderMeCard, rerender */
'use strict';

// Demos/player data and match list UI (extracted from app.js; loaded after it): demo loading,
// profile/other-player loading, player switching, background analysis, renaming, match-list filters,
// the demo list and opening a demo on the match page. Keeps legacy global names used by scripts.

// ---------- Demos ----------
$('#demoSearch').addEventListener('input', e => {
  state.search = e.target.value.toLowerCase();
  renderDemoList();
});
$('#filterDemos').addEventListener('click', () => {
  state.mf.open = !state.mf.open;
  renderDemoList();
});
$('#refreshDemos').addEventListener('click', () => loadDemos());
$('#githubBtn').addEventListener('click', () => api.openGithub());

async function loadDemos() {
  $('#demoListSub').textContent = trKey('status.scanning');
  state.demos = (await guard(() => api.listDemos())) || [];
  // Demos the parser already rejected stay rejected (until the app's parser changes): don't retry them.
  for (const d of state.demos) if (d.failure) d.failed = true;
  if (state.demo) state.demo = state.demos.find(d => d.path === state.demo.path) || state.demo;
  renderDemoList();
  loadProfile();
  backgroundAnalyze();
}

// My per-match numbers (overview, maps). Reloaded as background parsing adds matches.
async function loadProfile() {
  const p = await api.profile().catch(e => ({ error: e.message, matches: [] }));
  state.profile = p;
  state.players = null; // the player search index is rebuilt on next use
  if (state.cmp) state.cmp.playersStale = true; // retain the old picker list while refreshing
  renderMeCard();
  if (state.who) loadOther();
  else if (state.view === 'overview') renderOverview();
  if (state.view === 'maps' && !state.mp.map) renderMaps();
  if (state.view === 'aim') renderAimPage();
  if (state.view === 'compare') renderCompare();
}
let profileTimer = 0;
const reloadProfileSoon = () => {
  clearTimeout(profileTimer);
  profileTimer = setTimeout(loadProfile, 1500);
};

// Another player's numbers over all my demos they are in, when the overview shows them (player search,
// teammates, scoreboard). state.who is their SteamID, null for me.
state.who = null;
state.other = null;
const shownProfile = () => (state.who ? state.other : state.profile);
async function loadOther() {
  const who = state.who;
  if (!who) return;
  const p = await api.profile(who).catch(e => ({ error: e.message, steamid: who, matches: [] }));
  if (state.who !== who) return;
  state.other = p;
  renderMeCard();
  rerender();
}
function selectPlayer(steamid) {
  const who = !steamid || steamid === state.env?.mySteamId ? null : steamid;
  const changed = state.who !== who;
  const povChanged = state.view === 'matches' && state.analysis && state.analysis.player?.steamid !== (who || state.env?.mySteamId);
  if (changed) {
    state.who = who;
    state.other = null;
    if (who) loadOther();
    renderMeCard();
  }
  if (changed || povChanged) {
    state.demoRequest = (state.demoRequest || 0) + 1;
    state.analyzing = false;
    state.analysis = null;
    state.analysisError = null;
  }
  rerender();
}
function openPlayer(steamid) {
  navBatch(() => {
    selectPlayer(steamid);
    applyPageView('overview');
    const overview = $('#view-overview');
    overview.scrollTop = 0;
    scrollMemory.set(overview, { top: 0, left: 0 });
  });
}

// Parses demos one by one in the background so the list can show map + highlight counts.
let bgRunning = false;
async function backgroundAnalyze() {
  if (bgRunning) return;
  bgRunning = true;
  try {
    for (;;) {
      const next = state.demos.find(d => !d.summary && !d.failed);
      if (!next) break;
      try {
        const a = await api.analyze(next.path);
        next.summary = {
          map: a.map,
          highlights: a.highlights?.length ?? null,
          best: Math.max(0, ...(a.highlights || []).map(x => x.score)),
          score: a.score,
          stats: a.stats
        };
        reloadProfileSoon();
      } catch (e) {
        next.failed = true;
        const m = /Rush match \((\w+)\)/.exec(e.message);
        if (m) next.failure = { map: m[1] };
      }
      renderDemoList();
    }
  } finally {
    bgRunning = false;
    renderDemoList();
  }
}

// The name shown for a demo: the user's custom name, else the map (once known), else the file name.
function demoTitle(d) {
  if (d.customName) return d.customName;
  if (d.summary) return mapName(d.summary.map);
  if (isRush(d)) return 'Rush match';
  return d.name.startsWith('match730_') ? 'Premier / MM match' : d.name.replace(/.dem$/i, '');
}

// Swaps a title element for a text box; Enter or leaving the box saves, Escape cancels.
function editName(d, el) {
  const input = h('input', {
    type: 'text',
    class: 'name-edit',
    value: d.customName || '',
    placeholder: d.summary ? mapName(d.summary.map) : d.name.replace(/.dem$/i, ''),
    maxlength: 80
  });
  let done = false;
  const finish = async save => {
    if (done) return;
    done = true;
    if (save && input.value.trim() !== (d.customName || '')) {
      const name = await guard(() => api.renameDemo(d.path, input.value));
      if (name !== undefined) for (const x of state.demos) if (x.id === d.id) x.customName = name;
      d.customName = name ?? d.customName;
    }
    renderDemoList();
    if (state.demo?.id === d.id) renderDetail();
  };
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') finish(true);
    if (e.key === 'Escape') finish(false);
    e.stopPropagation();
  });
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('click', e => e.stopPropagation());
  el.replaceWith(input);
  input.focus();
  input.select();
}

const isRush = d => /^rush/i.test(d?.failure?.map || '') || /Rush match/.test(d === state.demo ? state.analysisError || '' : '');

function playerDemos() {
  if (!state.who) return state.demos;
  const ids = new Set((state.other?.matches || []).map(m => m.id));
  return state.demos.filter(d => ids.has(d.id));
}

// ---------- Match list filters (the Filter button next to the search) ----------
// A match not read yet has no map, score or rating, so any filter on those hides it until it is read.
const MF_DEFAULTS = { result: 'all', map: 'all', mode: 'all', period: 'all', rating: 'all', highlights: 'all', source: 'all' };
state.mf = { open: false, ...MF_DEFAULTS };
const isValveDemo = d => d.name.startsWith('match730_');
const demoScore = (d, me) => (state.who && me?.score ? { mine: me.score[0], enemy: me.score[1] } : d.summary?.score);

// Which choices make sense for these demos; a filter with one choice is hidden (and reset).
function demoFilterOptions(demos, mine) {
  const maps = [...new Set(demos.map(d => d.summary?.map || mine.get(d.id)?.map).filter(Boolean))].sort((a, b) =>
    mapName(a).localeCompare(mapName(b))
  );
  const modes = [...new Set(demos.map(d => mine.get(d.id)?.mode).filter(Boolean))].sort();
  const sources = new Set(demos.map(d => (isValveDemo(d) ? 'valve' : 'other')));
  const f = state.mf;
  if (!maps.includes(f.map)) f.map = 'all';
  if (!modes.includes(f.mode) || modes.length < 2) f.mode = 'all';
  if (sources.size < 2) f.source = 'all';
  if (state.who) f.highlights = 'all'; // highlight counts are for my own point of view
  return { maps, modes: modes.length > 1 ? modes : [], sources: sources.size > 1, highlights: !state.who };
}
const demoFilterCount = () => Object.keys(MF_DEFAULTS).filter(k => state.mf[k] !== MF_DEFAULTS[k]).length;

function filterDemos(demos, mine) {
  const f = state.mf;
  let list = demos.filter(d => {
    const s = d.summary,
      me = mine.get(d.id),
      sc = demoScore(d, me);
    if (f.result !== 'all' && (!sc || resultOf(sc.mine, sc.enemy) !== f.result)) return false;
    if (f.map !== 'all' && (s?.map || me?.map) !== f.map) return false;
    if (f.mode !== 'all' && me?.mode !== f.mode) return false;
    if (f.source !== 'all' && (isValveDemo(d) ? 'valve' : 'other') !== f.source) return false;
    if (f.rating !== 'all') {
      const r = me?.rating;
      if (r == null || (f.rating === 'low' ? r >= 1 : r < +f.rating)) return false;
    }
    if (
      f.highlights !== 'all' &&
      (!s?.highlights || (f.highlights !== 'some' && HighlightRating.starsForScore(s.best || 0) < +f.highlights))
    )
      return false;
    return true;
  });
  if (f.period.endsWith('d')) {
    const since = Date.now() - parseInt(f.period, 10) * 86400000;
    list = list.filter(d => d.date >= since);
  } else if (f.period !== 'all') {
    const keep = new Set([...list].sort((a, b) => b.date - a.date).slice(0, +f.period));
    list = list.filter(d => keep.has(d));
  }
  return list;
}

let demoFiltersKey = '';
function renderDemoFilters(opts) {
  const f = state.mf,
    el = $('#demoFilters'),
    btn = $('#filterDemos'),
    n = demoFilterCount();
  btn.classList.toggle('on', f.open || n > 0);
  btn.setAttribute('aria-expanded', String(f.open));
  btn.title = n ? trKey('matches.filter_matches_var_active', { n }) : trKey('nav.filterMatches');
  $('#filterCount').textContent = n || '';
  // Rebuilt only when the choices change, so a menu stays open while background reading refreshes the list.
  const key = JSON.stringify([f.open, opts]);
  if (key === demoFiltersKey) return;
  demoFiltersKey = key;
  el.classList.toggle('hidden', !f.open);
  if (!f.open) {
    el.replaceChildren();
    return;
  }
  const svg = name => () => pickSvg(PICK_ICONS[name]);
  const row = (label, k, options, icon) => [
    h('span', { class: 'mf-label' }, label),
    select(
      f[k],
      options,
      v => {
        f[k] = v;
        renderDemoList();
      },
      { seg: false, icon, noun: k === 'map' ? loc('review.maps') : loc('review.options') }
    )
  ];
  el.replaceChildren(
    ...row(
      loc('matches.result'),
      'result',
      [
        ['all', loc('matches.any_result')],
        ['w', loc('matches.wins')],
        ['l', loc('matches.losses')],
        ['d', loc('matches.draws')]
      ],
      () => pickSvg(PICK_ICONS.trophy)
    ),
    ...(opts.maps.length > 1
      ? row(loc('common.map'), 'map', [['all', loc('matches.all_maps')], ...opts.maps.map(m => [m, mapName(m)])], v => pickMap(v))
      : []),
    ...(opts.modes.length
      ? row(loc('common.mode'), 'mode', [['all', loc('matches.all_modes')], ...opts.modes.map(m => [m, m])], v =>
          pickSvg(PICK_ICONS[v === 'Wingman' ? 'user' : 'users'])
        )
      : []),
    ...row(loc('matches.period'), 'period', PERIODS, v => pickSvg(PICK_ICONS[v === 'all' ? 'clock' : 'calendar'])),
    ...row(
      loc('common.rating'),
      'rating',
      [
        ['all', loc('matches.any_rating')],
        ['1.2', loc('matches.1_20_and_above')],
        ['1', loc('matches.1_00_and_above')],
        ['low', loc('matches.below_1_00')]
      ],
      svg('speed')
    ),
    ...(opts.highlights
      ? row(
          loc('matches.highlights'),
          'highlights',
          [
            ['all', loc('common.any')],
            ['some', loc('matches.with_highlights')],
            ['3', loc('matches.stars3_or_better')],
            ['4', loc('matches.or_better')]
          ],
          svg('star')
        )
      : []),
    ...(opts.sources
      ? row(
          loc('matches.source'),
          'source',
          [
            ['all', loc('matches.all_demos')],
            ['valve', loc('matches.valve_matches')],
            ['other', loc('matches.other_demos')]
          ],
          svg('film')
        )
      : []),
    h('div', { class: 'mf-foot' }, h('button', { class: 'link-btn', onclick: clearDemoFilters }, loc('common.clear_filters')))
  );
}
function clearDemoFilters() {
  Object.assign(state.mf, MF_DEFAULTS);
  demoFiltersKey = ''; // the pickers show the old values until rebuilt
  renderDemoList();
}

function renderDemoList() {
  const q = state.search;
  const demos = playerDemos();
  const mine = new Map((shownProfile()?.matches || []).map(m => [m.id, m]));
  renderDemoFilters(demoFilterOptions(demos, mine));
  const list = filterDemos(
    demos.filter(
      d =>
        !q ||
        d.name.toLowerCase().includes(q) ||
        mapName(d.summary?.map).toLowerCase().includes(q) ||
        (d.customName || '').toLowerCase().includes(q)
    ),
    mine
  );
  const filtered = demoFilterCount() > 0;
  const pending = state.demos.filter(d => !d.summary && !d.failed).length;
  $('#matchCount').textContent = state.demos.length || '';
  $('#demoListSub').replaceChildren(
    ...[
      playerMenu(),
      h(
        'span',
        {},
        locFn(() =>
          list.length !== demos.length
            ? trKey('matches.var_of_var_matches', { shown: list.length, total: demos.length })
            : trKey(demos.length === 1 ? 'matches.var_match' : 'matches.var_matches', { n: demos.length })
        ),
        filtered
          ? h('button', { class: 'link-btn mf-clear-inline', type: 'button', onclick: clearDemoFilters }, loc('highlights.clear'))
          : null
      ),
      state.who
        ? h('span', {}, ' ', locFn(() => trKey('matches.matches_with_var', { name: state.other?.name || trKey('matches.this_player') })))
        : null,
      pending
        ? h(
            'span',
            {},
            ' · ',
            h('span', { class: 'spinner', style: { width: '11px', height: '11px', borderWidth: '2px' } }),
            ' ',
            locFn(() => trKey('matches.analyzing_var', { n: pending }))
          )
        : null
    ].filter(Boolean)
  );
  const empty =
    !list.length && demos.length
      ? h(
          'div',
          { class: 'demos-empty' },
          filtered ? loc('matches.no_matches_for_these_filters') : loc('matches.no_matches_found'),
          filtered ? h('button', { class: 'link-btn', onclick: clearDemoFilters }, loc('common.clear_filters')) : null
        )
      : null;
  renderContent(
    $('#demos'),
    JSON.stringify([
      state.search,
      state.who || '',
      state.mf.result,
      state.mf.map,
      state.mf.mode,
      state.mf.period,
      state.mf.rating,
      state.mf.highlights,
      state.mf.source
    ]),
    ...(empty ? [empty] : []),
    ...list.map(d => {
      const s = d.summary;
      const me = mine.get(d.id);
      const sc = demoScore(d, me);
      const res = sc ? resultOf(sc.mine, sc.enemy) : null;
      const isMM = isValveDemo(d);
      const title = h(
        'div',
        {
          class: 'demo-title',
          title: loc('status.double_click_to_rename'),
          ondblclick: e => {
            e.stopPropagation();
            editName(d, title);
          }
        },
        demoTitle(d)
      );
      const whereKey = isRush(d) ? 'status.could_not_be_read' : isMM ? 'status.valve_match' : null;
      return h(
        'div',
        { class: `demo res-${res || 'none'} ${state.demo?.path === d.path ? 'active' : ''}`, onclick: () => openDemo(d) },
        mapThumb(s?.map, s ? null : isRush(d) ? 'RSH' : d.failed ? '!' : '…'),
        h(
          'div',
          { style: { minWidth: 0 } },
          title,
          h(
            'div',
            {
              class: 'demo-meta',
              title: `${fmtDate(d.date)}
${d.path}`
            },
            locFn(
              () =>
                `${fmtShort(d.date)} · ${d.customName && s ? mapName(s.map) : whereKey ? trKey(whereKey) : d.name.replace(/\.dem$/i, '')}`
            )
          )
        ),
        h(
          'div',
          { class: 'demo-right' },
          sc
            ? h('div', { class: `demo-score score-${res}` }, `${sc.mine}:${sc.enemy}`)
            : h('div', { class: 'demo-score score-d' }, s ? '—' : ''),
          me
            ? h(
                'div',
                { class: 'demo-kd' },
                `${me.kills}–${me.deaths}`,
                me.rating != null ? h('span', { class: `rtg ${ratingClass(me.rating)}` }, me.rating.toFixed(2)) : null
              )
            : s?.stats
              ? h('div', { class: 'demo-kd' }, `${s.stats.kills}–${s.stats.deaths}`)
              : null
        )
      );
    })
  );
  if (state.view === 'matches' && (!state.who || state.other)) {
    if (!demos.some(d => d.id === state.demo?.id)) {
      if (demos[0]) openDemo(demos[0]);
      else {
        state.demoRequest = (state.demoRequest || 0) + 1;
        state.demo = null;
        state.analysis = null;
        state.analyzing = false;
        renderDetail();
      }
    } else if (state.demoSelection !== state.who || (!state.analysis && !state.analyzing && !state.analysisError)) openDemo(state.demo);
  }
}

async function openDemo(d, player = state.who || undefined, tab) {
  let request = 0;
  navBatch(() => {
    if (state.demo?.id !== d.id) {
      state.stats = null;
      state.tab = tab || 'scoreboard';
      resetZoom(state.heat.view);
      resetZoom(state.radar.view);
    } else if (tab) state.tab = tab;
    // Set before showing the page, which would otherwise open the newest match (on its scoreboard) first.
    if (state.who && state.other && !playerDemos().some(x => x.id === d.id)) {
      d = playerDemos()[0];
      if (!d) return;
    }
    request = state.demoRequest = (state.demoRequest || 0) + 1;
    state.demo = d;
    state.demoPov = player || null;
    state.demoSelection = state.who;
    state.analyzing = true;
    state.analysis = null;
    state.analysisError = null;
    if (state.view !== 'matches') applyPageView('matches');
    state.selected.clear();
    renderDemoList();
    renderDetail();
  });
  if (!request) return;
  try {
    const analysis = await api.analyze(d.path, player || undefined);
    if (state.demoRequest !== request) return;
    state.analysis = analysis;
    state.player = state.analysis.player || null;
    // preselect strong highlights that weren't clipped yet
    for (const hl of state.analysis.highlights || []) if (hl.score >= 40 && !clipsOf(hl).length) state.selected.add(hl.id);
    state.analysisError = null;
  } catch (e) {
    if (state.demoRequest !== request) return;
    state.analysisError = e.message;
  }
  state.analyzing = false;
  renderDetail();
  renderStatus();
}

