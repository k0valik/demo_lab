/* global $, api, state, h, icon, ICONS, pickSvg, PICK_ICONS, select, toggle, spinner, toast, guard, copyText, pageBackdrop, renderContent, renderDetail, highlightsView, matchStats, statsPending, teamLabel, ratingClass, scoreboardView, duelsView, integrityView, integrityData, integProgressText, integrityMoments, radarView, heatmapView, aimView, economyView, roundStrip, positionsCard, mapName, mapColor, mapEmblem, mapThumb, mapShotUrl, artImg, clamp, pct, fmtNum, fmtDate, fmtShort, fmtDur, per, aggregate, shownProfile, clipsOf, highlightCard, hlScoreTitle, actionBar, estimateSeconds, openDemo, openHighlightStudio, showView, renderNadeCard, CommunityBaselineUI, killFeedParts, weaponIcon, confirmRecord, RecordingDirector, EditorHandoffUI, clipCard, playClip */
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
        h('h2', {}, 'Pick a match'),
        h('div', {}, 'Your Premier & matchmaking demos are found automatically. Download them in CS2 from Watch → Your Matches.')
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
        h('h2', {}, 'Reading demo…'),
        h('div', {}, 'Reading rounds, kills and stats. Each demo is only read once.')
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
        h('h2', {}, 'Could not read this demo'),
        h(
          'div',
          {},
          isRush(state.demo)
            ? 'This Rush demo could not be read. If CS2 changed the Rush format again, the demo parser needs another update.'
            : 'The demo parser does not understand this file. This happens with new game modes or corrupted downloads.'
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
    trigger: a.playerFound ? a.player?.name : 'Choose a player…',
    items: [...a.players]
      .sort((x, y) => x.name.localeCompare(y.name))
      .map(p => ({
        value: p.steamid,
        label: p.name,
        icon: () => avatar(p.name, p.steamid, 'sm')
      })),
    onpick: steamid => selectPlayer(steamid)
  });
  playerSelect.setAttribute('aria-label', 'Point of view');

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
          d.customName ? mapName(a.map) : d.name.startsWith('match730_') ? 'Valve match' : 'Demo',
          a.playerFound ? h('span', { class: `result-pill r-${res}` }, res === 'w' ? 'Win' : res === 'l' ? 'Loss' : 'Draw') : null
        ),
        h(
          'div',
          { class: 'title-row' },
          h('h1', {}, d.customName || mapName(a.map)),
          h(
            'button',
            {
              class: 'icon-btn rename',
              title: 'Rename this match (only in DemoLab, the file keeps its name)',
              onclick: e => editName(d, e.currentTarget.previousSibling)
            },
            icon(PENCIL)
          )
        ),
        h('div', { class: 'sub' }, `${fmtDate(d.date)} · ${a.rounds} rounds · ${fmtSize(d.size)}`)
      ),
      a.playerFound
        ? h(
            'div',
            { class: 'stat-row' },
            stat('Score', `${a.score.mine}:${a.score.enemy}`, `score-${res}`),
            stat('K–D', sb ? `${sb.kills}–${sb.deaths}` : `${a.stats.kills}–${a.stats.deaths}`),
            sb ? stat('ADR', sb.adr.toFixed(0)) : null,
            stat('HS %', `${sb ? sb.hsPct : a.stats.hsPct}%`),
            sb ? stat('Rating', sb.rating == null ? '—' : sb.rating.toFixed(2), ratingClass(sb.rating)) : null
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
        'Point of view',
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
    { class: 'match-tabs' },
    ...MATCH_TABS.map(([k, l]) =>
      h(
        'button',
        {
          class: tab === k ? 'on' : '',
          onclick: () =>
            navBatch(() => {
              state.tab = k;
              renderDetail();
            })
        },
        l,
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
          h('h2', {}, 'This player is not in the demo'),
          h('div', {}, 'Pick another player above, or open the Highlight studio to review the whole stack.')
        )
      ]
    : !hls.length
      ? [
          h(
            'div',
            { class: 'empty' },
            h('h2', {}, 'No highlights for this player'),
            h('div', {}, 'Try another player above, or open the Highlight studio to review every player in this match.')
          )
        ]
      : [h('div', { class: 'mhl-grid' }, ...hls.map(hl => highlightCard(hl)))]; // two per row on wide windows: a row is mostly empty otherwise
  const allOn = hls.length && hls.every(x => state.selected.has(x.id));
  return [
    h(
      'div',
      { class: 'section-head' },
      h('h3', {}, 'Highlights'),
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
            allOn ? 'Select none' : 'Select all'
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
        'Open Highlight studio'
      )
    ),
    ...list
  ];
}

