/* global $, api, state, h, loc, locFn, trKey, icon, ICONS, pickSvg, PICK_ICONS, select, toggle, spinner, toast, guard, copyText, pageBackdrop, renderContent, renderDetail, highlightsView, matchStats, statsPending, teamLabel, ratingClass, scoreboardView, duelsView, integrityView, integrityData, integProgressText, integrityMoments, radarView, heatmapView, aimView, economyView, roundStrip, positionsCard, mapName, mapColor, mapEmblem, mapThumb, mapShotUrl, artImg, clamp, pct, fmtNum, fmtDate, fmtShort, fmtDur, per, aggregate, shownProfile, clipsOf, highlightCard, hlScoreTitle, actionBar, estimateSeconds, openDemo, openHighlightStudio, showView, renderNadeCard, CommunityBaselineUI, killFeedParts, weaponIcon, confirmRecord, RecordingDirector, EditorHandoffUI, clipCard, playClip */
'use strict';

// Match detail page (extracted from app.js; loaded after it): renderDetail + match tab dispatch
// (scoreboard, duels, aim, weapons, economy, deaths, heatmap, radar, highlights, integrity) and the
// Highlights & clips tab view. Keeps the legacy renderDetail/highlightsView globals and PENCIL icon.

const PENCIL = '<path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>';

// Demos/player data and the match list live in demos-ui.js (loaded after this file).

// Map thumbnails live in map-art.js (loaded after this file).

let detailScrollKey = '';
function renderDetail() {
  pageBackdrop();
  const el = $('#detail');
  if (!state.demo) {
    el.replaceChildren(
      h(
        'div',
        { class: 'empty' },
        icon(ICONS.demo, 'class="big"'),
        h('h2', {}, loc('matches.pick_a_match')),
        h('div', {}, loc('status.your_premier_matchmaking_demos_are_found_automatical'))
      )
    );
    return;
  }
  if (state.analyzing || (state.who && !state.other)) {
    el.replaceChildren(
      h(
        'div',
        { class: 'empty' },
        h('span', { class: 'spinner', style: { width: '28px', height: '28px' } }),
        h('h2', {}, loc('matches.reading_demo')),
        h('div', {}, loc('status.reading_rounds_kills_and_stats_each_demo_is_only_rea'))
      )
    );
    return;
  }
  const a = state.analysis;
  if (!a) {
    el.replaceChildren(
      h(
        'div',
        { class: 'empty' },
        h('h2', {}, loc('matches.could_not_read_this_demo')),
        h(
          'div',
          {},
          isRush(state.demo)
            ? loc('status.this_rush_demo_could_not_be_read_if_cs2_changed_the_')
            : loc('status.the_demo_parser_does_not_understand_this_file_this_h')
        ),
        state.analysisError ? h('div', { class: 'err-box' }, state.analysisError) : null
      )
    );
    return;
  }

  const d = state.demo;
  const playerSelect = cmpMenu({
    value: a.playerFound ? a.player?.steamid : '',
    search: true,
    trigger: a.playerFound ? a.player?.name : loc('matches.choose_a_player'),
    items: [...a.players]
      .sort((x, y) => x.name.localeCompare(y.name))
      .map(p => ({
        value: p.steamid,
        label: p.name,
        icon: () => avatar(p.name, p.steamid, 'sm')
      })),
    onpick: steamid => selectPlayer(steamid)
  });
  playerSelect.setAttribute('aria-label', trKey('matches.point_of_view'));

  const res = a.score ? resultOf(a.score.mine, a.score.enemy) : 'd';
  // Numbers of the point-of-view player: from the scoreboard once it's loaded (it has ADR and rating).
  const sb = matchStats()
    ?.value?.teams.flatMap(t => t.players)
    .find(p => p.steamid === a.player?.steamid);
  const stat = (k, v, cls = '') => h('div', { class: 'stat' }, h('div', { class: 'k' }, k), h('div', { class: `v ${cls}` }, v));
  const hero = h(
    'div',
    { class: 'hero', style: { '--hero-c': mapColor(a.map) } },
    h(
      'div',
      { class: 'hero-top' },
      h(
        'div',
        { class: 'hero-title' },
        h(
          'div',
          { class: 'hero-kicker' },
          d.customName ? mapName(a.map) : d.name.startsWith('match730_') ? loc('status.valve_match') : loc('status.demo'),
          a.playerFound
            ? h(
                'span',
                { class: `result-pill r-${res}` },
                loc(res === 'w' ? 'common.win' : res === 'l' ? 'common.loss' : 'common.draw')
              )
            : null
        ),
        h(
          'div',
          { class: 'title-row' },
          h('h1', {}, d.customName || mapName(a.map)),
          h(
            'button',
            {
              class: 'icon-btn rename',
              title: loc('status.rename_this_match_only_in_demolab_the_file_keeps_its'),
              onclick: e => editName(d, e.currentTarget.previousSibling)
            },
            icon(PENCIL)
          )
        ),
        h('div', { class: 'sub' }, loc('matches.var_var_rounds_var', { date: fmtDate(d.date), rounds: a.rounds, size: fmtSize(d.size) }))
      ),
      a.playerFound
        ? h(
            'div',
            { class: 'stat-row' },
            stat(loc('common.score'), `${a.score.mine}:${a.score.enemy}`, `score-${res}`),
            stat(loc('matches.k_d'), sb ? `${sb.kills}–${sb.deaths}` : `${a.stats.kills}–${a.stats.deaths}`),
            sb ? stat(loc('overview.adr'), sb.adr.toFixed(0)) : null,
            stat(loc('matches.hs_pct'), `${sb ? sb.hsPct : a.stats.hsPct}%`),
            sb ? stat(loc('common.rating'), sb.rating == null ? '—' : sb.rating.toFixed(2), ratingClass(sb.rating)) : null
          )
        : null
    ),
    // Rounds and the point-of-view picker share one band; the picker drops under the rounds when they need the width.
    h(
      'div',
      { class: 'hero-foot' },
      roundStrip(),
      h(
        'div',
        { class: 'player-pick' },
        loc('matches.point_of_view'),
        playerSelect,
        viewInCs2Button(
          'View in CS2',
          'btn',
          'Opens this demo in CS2 (through HLAE) at the first round, in the eyes of the point-of-view player',
          () => ({ name: a.player?.name, steamid: a.player?.steamid }),
          'The demo is playing in the CS2 window.'
        )
      )
    )
  );

  const tab = state.tab;
  const nHl = a.highlights?.length || 0;
  const tabs = h(
    'div',
    {
      class: 'match-tabs',
      role: 'tablist',
      onkeydown: e => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        const list = [...e.currentTarget.querySelectorAll('button')];
        const i = list.indexOf(document.activeElement);
        if (i < 0 || !list.length) return;
        e.preventDefault();
        list[(i + (e.key === 'ArrowRight' ? 1 : -1) + list.length) % list.length].click();
      }
    },
    ...MATCH_TABS.map(([k, l]) =>
      h(
        'button',
        {
          class: tab === k ? 'on' : '',
          type: 'button',
          role: 'tab',
          'aria-selected': String(tab === k),
          onclick: () =>
            navBatch(() => {
              state.tab = k;
              renderDetail();
            })
        },
        loc(MATCH_TAB_KEYS[k] || l),
        k === 'highlights' && nHl ? h('span', { class: 'tab-count' }, nHl) : null
      )
    )
  );
  const body =
    tab === 'scoreboard'
      ? scoreboardView()
      : tab === 'duels'
        ? duelsView()
        : tab === 'heatmap'
          ? heatmapView()
          : tab === 'radar'
            ? radarView()
            : tab === 'economy'
              ? economyView()
              : tab === 'deaths'
                ? deathsView()
                : tab === 'aim'
                  ? aimView()
                  : tab === 'weapons'
                    ? weaponsView()
                    : tab === 'integrity'
                      ? integrityView()
                      : highlightsView(a);
  const scrollKey = `${d.id}|${a.player?.steamid || state.demoPov || ''}|${tab}`;
  const prevScroll = detailScrollKey === scrollKey ? el.querySelector('.detail-scroll') : null;
  const prevPos = prevScroll && scrollMemory.get(prevScroll);
  const prevTop = prevPos?.top || 0,
    prevLeft = prevPos?.left || 0;
  const scroll = h('div', { class: 'detail-scroll' }, hero, tabs, ...[body].flat());
  el.replaceChildren(scroll, ...(tab === 'highlights' ? [actionBar()] : []));
  if (prevTop) scroll.scrollTop = prevTop;
  if (prevLeft) scroll.scrollLeft = prevLeft;
  rememberScroll(scroll, prevTop, prevLeft);
  detailScrollKey = scrollKey;
  navConsumePendingScroll();
}

const MATCH_TAB_KEYS = {
  scoreboard: 'matches.scoreboard',
  highlights: 'matches.highlights_clips',
  deaths: 'matches.deaths',
  duels: 'matches.duels',
  economy: 'matches.economy',
  aim: 'matches.aim',
  weapons: 'matches.weapons',
  heatmap: 'matches.heatmap',
  radar: 'matches.replay',
  integrity: 'matches.integrity'
};
const MATCH_TABS = [
  ['scoreboard', 'Scoreboard'],
  ['highlights', 'Highlights & clips'],
  ['deaths', 'Deaths'],
  ['duels', 'Duels'],
  ['economy', 'Economy'],
  ['aim', 'Aim'],
  ['weapons', 'Weapons'],
  ['heatmap', 'Heatmap'],
  ['radar', 'Replay'],
  ['integrity', 'Integrity']
];
state.tab = 'scoreboard';

function highlightsView(a) {
  const hls = a.highlights || [];
  const list = !a.playerFound
    ? [
        h(
          'div',
          { class: 'empty' },
          h('h2', {}, loc('uiPolish.p_this_player_is_not_in_the_demo')),
          h('div', {}, loc('uiPolish.p_pick_another_player_above_or_open_the_highlight_studio_to_re'))
        )
      ]
    : !hls.length
      ? [
          h(
            'div',
            { class: 'empty' },
            h('h2', {}, loc('uiPolish.p_no_highlights_for_this_player')),
            h('div', {}, loc('uiPolish.p_try_another_player_above_or_open_the_highlight_studio_to_rev'))
          )
        ]
      : [h('div', { class: 'mhl-grid' }, ...hls.map(hl => highlightCard(hl)))]; // two per row on wide windows: a row is mostly empty otherwise
  const allOn = hls.length && hls.every(x => state.selected.has(x.id));
  return [
    h(
      'div',
      { class: 'section-head' },
      h('h3', {}, loc('matches.highlights')),
      h('span', { class: 'spacer' }),
      hls.length
        ? h(
            'button',
            {
              class: 'link-btn',
              onclick: () => {
                allOn ? state.selected.clear() : hls.forEach(x => state.selected.add(x.id));
                renderDetail();
              }
            },
            loc(allOn ? 'matches.select_none' : 'matches.select_all')
          )
        : null,
      h(
        'button',
        {
          class: 'btn hl-studio-link',
          type: 'button',
          onclick: () => openHighlightStudio({ demo: state.demo.id })
        },
        pickSvg(PICK_ICONS.star),
        loc('uiPolish.p_open_highlight_studio')
      )
    ),
    ...list
  ];
}

