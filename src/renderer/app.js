/* global api, Perf, OverviewLayout, OverviewEditor, OverviewModules, customizeOverview, HighlightRating, PlayerRank, hlQueueMatchHighlights, CommunityBaselineUI */
'use strict';

// Shared UI/format helpers live in ui-kit.js and format.js, the root state object in state.js and
// the page registry in pages.js (all loaded before this file).

// ---------- State ----------
// `state` (state.js) is a classic-script global shared with every page/feature module.

// ---------- Language ----------
function applyLanguage() {
  const lang = I18n.language;
  setFormatLanguage(lang);
  I18n.applyStatic(document);
  if (globalThis.ParserHealth) ParserHealth.render();
  const btn = $('#langBtn');
  if (!btn) return;
  const next = lang === 'hu' ? 'en' : 'hu';
  btn.textContent = lang === 'hu' ? 'HU' : 'EN';
  const currentName = trKey(lang === 'hu' ? 'language.hungarian' : 'language.english');
  const nextName = trKey(next === 'hu' ? 'language.hungarian' : 'language.english');
  btn.title = trKey('language.toggleTitle', { current: currentName, next: nextName });
  btn.setAttribute('aria-label', btn.title);
  btn.dataset.lang = lang;
  globalThis.renderUpdatePill?.();
  globalThis.paintUpdateDialog?.(true);
}
async function saveLanguage(setting) {
  const next = (await guard(() => api.setSettings({ language: setting }))) || state.settings;
  state.settings = next;
  const lang = I18n.resolveLanguage(state.i18n?.forcedLanguage || next.language, state.i18n?.systemLocale);
  I18n.setLanguage(lang);
  applyLanguage();
  renderStatus();
  renderMeCard();
  if (state.view === 'settings') renderSettings();
  else rerender();
}
$('#langBtn').addEventListener('click', async () => {
  await saveLanguage(I18n.language === 'hu' ? 'en' : 'hu');
});

// ---------- Navigation ----------
// Page navigation keeps the selected player.
document.querySelectorAll('.nav-btn, .brand').forEach(b =>
  b.addEventListener('click', () => {
    if (b.dataset.view === 'compare') state.cmp.a = state.who;
    // A picked page closes its group's menu until the pointer leaves the group
    const g = b.closest('.nav-group');
    if (g) {
      g.classList.add('shut');
      document.activeElement?.blur();
    }
    showView(b.dataset.view);
  })
);
// Grouped top bar: the group button opens the page last used in that group, its menu lists all of them.
document.querySelectorAll('.nav-group').forEach(g => {
  g.addEventListener('pointerleave', () => g.classList.remove('shut'));
  g.addEventListener('keydown', e => {
    const items = [...g.querySelectorAll('.nav-item')],
      i = items.indexOf(document.activeElement);
    if (e.key === 'Escape') {
      g.classList.add('shut');
      g.querySelector('.nav-head').focus();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      g.classList.remove('shut');
      const step = e.key === 'ArrowDown' ? 1 : -1;
      items[i < 0 ? (step > 0 ? 0 : items.length - 1) : (i + step + items.length) % items.length].focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  });
  g.addEventListener('focusout', e => {
    if (!g.contains(e.relatedTarget)) g.classList.remove('shut');
  });
});
function markNav(v) {
  if (v === 'utility') v = 'training'; // Utility is one of the Training page's cards
  document.querySelectorAll('.topnav > .nav-btn, .nav-item').forEach(b => b.classList.toggle('active', b.dataset.view === v));
  document.querySelectorAll('.nav-group').forEach(g => {
    const on = !!g.querySelector(`.nav-item[data-view="${v}"]`);
    g.classList.toggle('active', on);
    g.querySelector('.nav-head').classList.toggle('active', on);
    if (on) g.querySelector('.nav-head').dataset.view = v;
  });
}
// Opens the highlight studio at a specific match or map when coming from Matches/Maps/Overview.
// Explicit landing actions start from a clean filter so the target scope is always what is shown.
function openHighlightStudio({ demo = null, map = null } = {}) {
  navBatch(() => {
    const hl = state.hl;
    if (hl) {
      Object.assign(hl, {
        demo: map ? null : demo || null,
        maps: map ? new Set([map]) : new Set(),
        bannedMaps: new Set(),
        q: '',
        weapons: new Set(),
        stars: 0,
        tags: new Set(),
        side: 'all',
        hsOnly: false,
        notClipped: false,
        limit: 60,
        director: false
      });
    }
    applyPageView('highlights');
  });
}

// ---------- Back / forward history ----------
// Routes mirror what a browser tab remembers: the top-level view, the open match and its active
// sub-tab, which player's eyes it was viewed through, the Highlight studio filters and scroll
// positions. In-page selections (round, star filter, scroll) update the current entry instead of
// adding a new one; navigating to a tab, another match or another page adds an entry.
const nav = state.nav;
function navHighlightSnapshot() {
  const st = state.hl;
  if (!st) return null;
  return {
    q: st.q || '',
    weapons: [...(st.weapons || [])],
    stars: st.stars || 0,
    tags: [...(st.tags || [])],
    maps: [...(st.maps || [])],
    bannedMaps: [...(st.bannedMaps || [])],
    side: st.side || 'all',
    hsOnly: !!st.hsOnly,
    notClipped: !!st.notClipped,
    sort: st.sort || 'score',
    demo: st.demo || null,
    limit: st.limit || 60,
    queueOpen: !!st.queueOpen,
    director: !!st.director
  };
}
function navRestoreHighlight(snap) {
  const st = state.hl;
  if (!st || !snap) return;
  st.q = snap.q || '';
  st.weapons = new Set(snap.weapons || []);
  st.stars = snap.stars || 0;
  st.tags = new Set(snap.tags || []);
  st.maps = new Set(snap.maps || []);
  st.bannedMaps = new Set(snap.bannedMaps || []);
  st.side = snap.side || 'all';
  st.hsOnly = !!snap.hsOnly;
  st.notClipped = !!snap.notClipped;
  st.sort = snap.sort || 'score';
  st.demo = snap.demo || null;
  st.limit = snap.limit || 60;
  st.queueOpen = !!snap.queueOpen;
  st.director = !!snap.director;
}
// Reads the scroll offsets remembered from scroll events instead of touching scrollTop/Left:
// the latter forces synchronous layout of the page that was just rendered.
function navScrollSnapshot() {
  const snap = {};
  const active = document.querySelector('.view.active');
  const viewPos = active && scrollMemory.get(active);
  if (viewPos && (viewPos.top || viewPos.left)) snap.view = [viewPos.top, viewPos.left];
  if (state.view === 'matches') {
    const detail = document.querySelector('.detail-scroll');
    const detailPos = detail && scrollMemory.get(detail);
    if (detailPos && (detailPos.top || detailPos.left)) snap.detail = [detailPos.top, detailPos.left];
    const demos = $('#demos');
    const demosPos = demos && scrollMemory.get(demos);
    if (demosPos && (demosPos.top || demosPos.left)) snap.demos = [demosPos.top, demosPos.left];
  }
  if (state.view === 'highlights') {
    const side = document.querySelector('.hl-side');
    const sidePos = side && scrollMemory.get(side);
    if (sidePos && sidePos.top) snap.hlSide = sidePos.top;
  }
  return snap;
}
function navApplyScroll(snap) {
  if (!snap) return;
  const active = document.querySelector('.view.active');
  if (snap.view && active) {
    active.scrollTop = snap.view[0];
    active.scrollLeft = snap.view[1];
    scrollMemory.set(active, { top: snap.view[0], left: snap.view[1] });
  }
  if (snap.detail) {
    const el = document.querySelector('.detail-scroll');
    if (el) {
      el.scrollTop = snap.detail[0];
      el.scrollLeft = snap.detail[1];
      scrollMemory.set(el, { top: snap.detail[0], left: snap.detail[1] });
    }
  }
  if (snap.demos) {
    const el = $('#demos');
    if (el) {
      el.scrollTop = snap.demos[0];
      el.scrollLeft = snap.demos[1];
      scrollMemory.set(el, { top: snap.demos[0], left: snap.demos[1] });
    }
  }
  if (snap.hlSide) {
    const el = document.querySelector('.hl-side');
    if (el) {
      el.scrollTop = snap.hlSide[0];
      scrollMemory.set(el, { top: snap.hlSide[0], left: 0 });
    }
  }
}
function navRoute() {
  const route = { view: state.view, who: state.who || null };
  if (state.view === 'matches' && state.demo) {
    route.demo = state.demo.path || state.demo.id || null;
    route.tab = state.tab || 'scoreboard';
    route.pov = state.demoPov || null;
  }
  if (state.view === 'highlights') route.hl = navHighlightSnapshot();
  return route;
}
// The key decides when a new history entry is created. POV, filters, scroll and replay round are
// remembered on the current entry instead of pushing a step for every click.
function navRouteKey(route) {
  return JSON.stringify([route.view, route.demo || null, route.tab || null]);
}
function navSyncCurrent() {
  if (nav.applying || nav.index < 0) return;
  const cur = nav.stack[nav.index];
  if (!cur) return;
  cur.route = navRoute();
  cur.key = navRouteKey(cur.route);
  cur.scroll = navScrollSnapshot();
}
function renderNavHistory() {
  const back = $('#navBack'),
    forward = $('#navForward');
  if (!back || !forward) return;
  back.disabled = nav.applying || nav.index <= 0;
  forward.disabled = nav.applying || nav.index < 0 || nav.index >= nav.stack.length - 1;
}
function navRecordCurrent() {
  if (nav.applying || nav.suppress) return;
  const route = navRoute(),
    key = navRouteKey(route),
    scroll = navScrollSnapshot(),
    cur = nav.stack[nav.index];
  if (!cur) {
    nav.stack = [{ route, key, scroll }];
    nav.index = 0;
  } else if (cur.key === key) {
    cur.route = route;
    cur.scroll = scroll;
  } else {
    nav.stack.length = nav.index + 1;
    nav.stack.push({ route, key, scroll });
    nav.index = nav.stack.length - 1;
  }
  renderNavHistory();
}
function navBatch(fn) {
  if (nav.applying) return fn();
  if (!nav.suppress) {
    navSyncCurrent();
    nav.pendingScroll = null;
  }
  nav.suppress++;
  try {
    return fn();
  } finally {
    nav.suppress--;
    if (!nav.suppress) navRecordCurrent();
  }
}
function navQueueScroll(scroll) {
  nav.pendingScroll = scroll ? { key: navRouteKey(navRoute()), scroll } : null;
}
function navConsumePendingScroll() {
  const pending = nav.pendingScroll;
  if (!pending || pending.key !== navRouteKey(navRoute())) return false;
  nav.pendingScroll = null;
  navApplyScroll(pending.scroll);
  return true;
}
function setPlayerSilent(who) {
  who = who || null;
  if (state.who === who) return;
  state.who = who;
  state.other = null;
  state.analysis = null;
  state.analyzing = false;
  state.analysisError = null;
  state.demoRequest = (state.demoRequest || 0) + 1;
  if (who) loadOther();
  renderMeCard();
}
async function navRestore(entry) {
  const route = entry.route || { view: 'overview' };
  nav.applying = true;
  nav.pendingScroll = null;
  renderNavHistory();
  try {
    setPlayerSilent(route.who || null);
    if (route.view === 'matches') {
      const d = state.demos.find(x => x.path === route.demo) || state.demos.find(x => x.id === route.demo);
      if (d) {
        const opened = openDemo(d, route.pov || state.who || undefined, route.tab || 'scoreboard');
        navQueueScroll(entry.scroll);
        await opened;
      } else {
        applyPageView('matches');
        navApplyScroll(entry.scroll);
      }
    } else if (route.view === 'highlights') {
      navRestoreHighlight(route.hl);
      applyPageView('highlights');
      navQueueScroll(entry.scroll);
      if (!state.hl?.loading) navConsumePendingScroll();
    } else {
      applyPageView(route.view);
      navApplyScroll(entry.scroll);
    }
  } finally {
    nav.applying = false;
    navSyncCurrent();
    renderNavHistory();
  }
}
function navBack() {
  if (nav.applying || nav.index <= 0) return;
  navSyncCurrent();
  nav.index--;
  navRestore(nav.stack[nav.index]);
}
function navForward() {
  if (nav.applying || nav.index < 0 || nav.index >= nav.stack.length - 1) return;
  navSyncCurrent();
  nav.index++;
  navRestore(nav.stack[nav.index]);
}
function initNavHistory() {
  $('#navBack')?.addEventListener('click', navBack);
  $('#navForward')?.addEventListener('click', navForward);
  document.addEventListener('keydown', e => {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    if (e.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    if (!$('#overlay').classList.contains('hidden')) return;
    e.preventDefault();
    if (e.key === 'ArrowLeft') navBack();
    else navForward();
  });
  navRecordCurrent();
}

function showView(v) {
  navBatch(() => applyPageView(v));
}
function applyPageView(v) {
  markNav(v);
  $('#gearBtn').classList.toggle('active', v === 'themes' || v === 'settings');
  closeMeMenu();
  document.querySelectorAll('.view').forEach(s => s.classList.toggle('active', s.id === `view-${v}`));
  state.view = v;
  document.documentElement.dataset.view = v; // lets a page tone down the backdrop behind it (Clips)
  Pages.render(v);
  pageBackdrop();
  Scene.follow($(`#view-${v}`));
  navConsumePendingScroll();
}

// Repaints whatever page is showing (e.g. once the radar images' positions are known).
function rerender() {
  Pages.repaint(state.view);
}

// ---------- UI scale ----------
// The layout is designed for a 1920 × 1000 window (1080p, maximized). Bigger windows (1440p, 4K at 100 %
// display scaling) get a matching zoom so text and charts don't shrink into a corner: a bit less than
// proportional, so they also gain some room. The smaller of width and height decides, so an ultrawide
// screen isn't zoomed past its height. Theme → Display can force a scale instead.
function autoFit() {
  const z = api.getZoom();
  return clamp(Math.min((window.innerWidth * z) / 1920, (window.innerHeight * z) / 1000) ** 0.85, 1, 2);
}
const autoScale = () => Math.round(autoFit() * 20) / 20;
function applyScale() {
  const manual = state.settings?.uiScale;
  const cur = api.getZoom();
  // Automatic keeps the current zoom while it's still close to the ideal one: every zoom change resizes
  // the page, and a window right between two steps would otherwise flip back and forth.
  if (!manual && Math.abs(autoFit() - cur) < 0.035) return;
  const want = manual || autoScale();
  if (Math.abs(cur - want) > 0.001) api.setZoom(want);
}
let scaleTimer = 0;
window.addEventListener('resize', () => {
  clearTimeout(scaleTimer);
  scaleTimer = setTimeout(applyScale, 150);
});

// Theme definitions, applyTheme/pageBackdrop and the Theme page live in themes.js (loaded after this file).

// Top-bar status/menu and env refresh live in topbar.js (loaded after this file).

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

// ---------- Integrity (aim and game-sense anomalies) ----------
// Built once per demo in the main process (about 10 seconds the first time), then cached.
function integrityData() {
  const d = state.demo;
  if (state.integ?.id === d.id) return state.integ;
  if (state.integLoading !== d.id) {
    state.integLoading = d.id;
    state.integProgress = 0;
    state.integPhase = null;
    api
      .integrity(d.path)
      .then(v => {
        state.integ = { id: d.id, value: v };
      })
      .catch(e => {
        state.integ = { id: d.id, error: e.message };
      })
      .finally(() => {
        if (state.integLoading === d.id) state.integLoading = null;
        if (state.demo?.id === d.id && state.tab === 'integrity') renderDetail();
      });
  }
  return null;
}
const integProgressText = () =>
  state.integPhase === 'geometry'
    ? 'Downloading the map geometry first (57 MB, only once)…'
    : `${Math.round((state.integProgress || 0) * 100)}%`;
api.onIntegrityProgress(({ id, progress, phase }) => {
  if (state.integLoading !== id) return;
  state.integProgress = progress;
  state.integPhase = phase;
  const el = document.getElementById('integ-progress');
  if (el) el.textContent = trText(integProgressText());
});

const INTEG_LEVEL = { normal: ['Normal', ''], unusual: ['Unusual', 'new'], very: ['Very unusual', 'bad'] };
const MOMENT_KIND = {
  snap: 'Aim without mouse',
  track: 'Followed through a wall',
  wallhit: 'Hit through a wall',
  contact: 'Aimed where they appeared'
};

function integrityView() {
  const st = integrityData();
  if (!st)
    return h(
      'div',
      { class: 'empty' },
      spinner(24),
      h('h2', {}, 'Checking every player’s aim…'),
      h(
        'div',
        {},
        'Going through every tick of the match: view angles, mouse movement and who could see whom through the map’s walls. Only the first time for each match: it takes about 10 seconds. ',
        h('b', { id: 'integ-progress' }, integProgressText())
      )
    );
  if (st.error) return h('div', { class: 'empty' }, h('h2', {}, 'Could not check this demo'), h('div', { class: 'err-box' }, st.error));

  const { players } = st.value;
  if (!players.length) return h('div', { class: 'empty' }, h('h2', {}, 'No players to check'));
  const sel = players.find(p => p.steamid === state.integPlayer) || players[0];
  const teamName = p => (p.team == null ? '' : p.team === st.value.myTeam ? 'Your team' : 'Opponents');
  const table = h(
    'table',
    { class: 'sb integ' },
    h(
      'thead',
      {},
      h(
        'tr',
        {},
        h(
          'th',
          { class: 'team lead' },
          'Player',
          h('span', { class: 'team-key' }, h('i', { class: 'ally' }), 'your team', h('i', { class: 'foe' }), 'opponents')
        ),
        h('th', { title: 'One very unusual signal, or two unusual ones, make a player very unusual' }, 'Overall'),
        ...sel.signals.map(c => h('th', { title: `${c.tip}\n\nNormal: ${c.normal}` }, c.label)),
        h('th', { title: 'Kills and headshot percentage, for context' }, 'K · HS%')
      )
    ),
    h(
      'tbody',
      {},
      ...players.map(p =>
        h(
          'tr',
          {
            class: `${p.steamid === sel.steamid ? 'on' : ''} ${p.mine ? 'me' : ''} ${p.team == null ? '' : p.team === st.value.myTeam ? 'ally' : 'foe'}`,
            title: 'Show this player’s moments',
            onclick: () => {
              state.integPlayer = p.steamid;
              renderDetail();
            }
          },
          h('td', { class: 'name', title: teamName(p) }, steamAvatar(p.name, p.steamid, 'sm'), p.name),
          h(
            'td',
            {},
            p.level === 'normal'
              ? h('span', { class: 'integ-ok-text' }, 'Normal')
              : h('span', { class: `pill ${INTEG_LEVEL[p.level][1]}` }, INTEG_LEVEL[p.level][0])
          ),
          ...p.signals.map(s => {
            const m = /^(.*) · ([\d.]+×)$/.exec(s.display || '');
            return h(
              'td',
              { class: `integ-${s.level}`, title: `Normal: ${s.normal}` },
              m ? [m[1], h('small', { class: 'integ-x' }, `${m[2]} normal`)] : s.display
            );
          }),
          h('td', {}, `${p.context.kills} · ${p.context.hsPct}%`)
        )
      )
    )
  );

  return [
    h(
      'div',
      { class: 'section-head' },
      h('h3', {}, 'Integrity'),
      h('span', { class: 'spacer' }),
      h(
        'span',
        { class: 'hint' },
        'Red flags read from the demo, not proof · pick a player to see their moments below · hover a column for what it measures'
      )
    ),
    st.value.lineOfSight
      ? null
      : h(
          'div',
          { class: 'integ-note' },
          'No map geometry for this map (or it could not be downloaded), so who could see whom comes from the in-game radar, which lags behind quick peeks. The wall-related numbers are rougher than usual.'
        ),
    h('div', { class: 'sb-wrap' }, table),
    ...integrityMoments(sel)
  ];
}

function integrityMoments(p) {
  const minor = p.moments.filter(m => m.minor);
  const showMinor = !!state.integMinor;
  const list = showMinor ? p.moments : p.moments.filter(m => !m.minor);
  const row = m =>
    h(
      'div',
      { class: `integ-moment ${m.strong ? 'strong' : ''}` },
      h(
        'div',
        { class: 'round-box' },
        h('div', { class: 'l' }, 'Round'),
        h('div', { class: 'n' }, m.round),
        h('div', { class: 'l' }, fmtDur(m.clock))
      ),
      h('div', { class: 'integ-text' }, h('span', { class: `tag integ-${m.kind}` }, MOMENT_KIND[m.kind]), h('div', {}, m.text)),
      h(
        'div',
        { class: 'integ-actions' },
        h(
          'button',
          {
            class: 'btn',
            title: 'Open the 2D replay 2 s before this moment, viewing the match as this player',
            onclick: () => showInReplay(p.steamid, m.tick)
          },
          icon(ICONS.play),
          '2D replay'
        ),
        viewInCs2Button(
          'View in CS2',
          'btn',
          m.kind === 'snap'
            ? 'Opens the demo in CS2 in this player’s eyes 3 s before the snap and pauses right after it'
            : 'Opens the demo in CS2 in this player’s eyes 3 s before this moment',
          () => ({
            tick: m.kind === 'snap' ? m.tick + 2 : m.tick,
            lead: 3,
            pause: m.kind === 'snap',
            name: p.name,
            steamid: p.steamid
          }),
          m.kind === 'snap'
            ? 'Paused right after the snap in CS2. Use the demo controls (Shift+F2) to step back and forth.'
            : 'The demo is playing in the CS2 window.'
        )
      )
    );
  return [
    h(
      'div',
      { class: 'section-head' },
      h('h3', { class: 'with-avatar' }, steamAvatar(p.name, p.steamid, 'sm'), `Moments · ${p.name}`),
      minor.length
        ? toggle(
            `Show ${minor.length} weaker moment${minor.length > 1 ? 's' : ''}`,
            showMinor,
            v => {
              state.integMinor = v;
              renderDetail();
            },
            'Every time the crosshair was already on an unknown enemy as they came into view (good crosshair placement does this too, so one by one they mean little), and snaps onto an enemy without a shot.'
          )
        : null,
      h('span', { class: 'spacer' }),
      p.context.mouselessOther
        ? h(
            'span',
            {
              class: 'hint',
              title:
                'Snaps without mouse movement that were not onto an enemy followed by a shot: turn keys, a controller, lag or the server moving the view. Not counted.'
            },
            p.context.mouselessOther >= 20
              ? `Often turns without the mouse (${p.context.mouselessOther}×): turn keys or a controller?`
              : `${p.context.mouselessOther} other snap${p.context.mouselessOther > 1 ? 's' : ''} without mouse (not counted)`
          )
        : null
    ),
    list.length
      ? h('div', { class: 'integ-moments' }, ...list.map(row))
      : h('div', { class: 'integ-none' }, 'Nothing stood out for this player.')
  ];
}

// Opens the 2D replay at a tick, viewing the match as that player.
function showInReplay(steamid, tick) {
  navBatch(() => {
    state.radar.jump = tick;
    state.radar.mode = '2d'; // these buttons say "2D replay"
    if (state.analysis?.player?.steamid !== steamid) openDemo(state.demo, steamid, 'radar');
    else {
      state.tab = 'radar';
      renderDetail();
    }
  });
}

// Map art, radar images and zoom/pan helpers live in map-art.js, radar-images.js and zoom-pan.js (loaded after this file).

// Heatmap page lives in heatmap.js (loaded after this file).

// 2D replay page and drawing live in replay.js and replay-draw.js (loaded after this file).

// ---------- Player search (top bar) ----------
// Anyone from my parsed demos, by any name they used, SteamID64 or Steam profile link; opens their stats
// on the overview. An empty box lists the players I met most.
state.players = null; // { self, players } from api.players(); dropped whenever the profile reloads
const ps = { input: $('#playerSearchInput'), list: $('#playerSearchList'), sel: 0, rows: [], id: null, seq: 0 };

function searchPlayers(q, idx) {
  q = q.trim();
  const id = /^(?:.*\/profiles\/)?(7656\d{13})\/?$/.exec(q)?.[1] || null;
  const s = q.toLowerCase();
  let rows;
  if (!s) {
    const me = idx.players.find(p => p.steamid === idx.self);
    rows = [
      ...(me ? [me] : []),
      ...idx.players.filter(p => p.steamid !== idx.self && PlayerRank.isRegular(p, { demos: idx.demos || 0 })).sort(PlayerRank.compare)
    ];
  } else {
    rows = idx.players
      .map(p => {
        if (id) return [p.steamid === id ? 3 : 0, p];
        const names = (p.names.length ? p.names : [p.name || '']).map(n => n.toLowerCase());
        return [
          names[0].startsWith(s) ? 3 : names[0].includes(s) ? 2 : names.some(n => n.includes(s)) || p.steamid.startsWith(s) ? 1 : 0,
          p
        ];
      })
      .filter(([score]) => score)
      .sort((a, b) => b[0] - a[0] || PlayerRank.compare(a[1], b[1]))
      .map(([, p]) => p);
  }
  return { rows, id };
}

async function renderPlayerSearch() {
  const seq = ++ps.seq;
  if (!state.players) {
    ps.list.replaceChildren(h('div', { class: 'ps-note' }, spinner(11), ' Reading players…'));
    ps.list.classList.remove('hidden');
    state.players = await api.players().catch(() => null);
  }
  if (seq !== ps.seq || document.activeElement !== ps.input) return;
  const idx = state.players;
  if (!idx) return ps.list.replaceChildren(h('div', { class: 'ps-note' }, 'Could not read the players of your demos.'));
  const q = ps.input.value.trim();
  const { rows, id } = searchPlayers(q, idx);
  ps.rows = rows.slice(0, 8);
  ps.id = id;
  ps.sel = clamp(ps.sel, 0, Math.max(0, ps.rows.length - 1));
  const short = ms => new Date(ms).toLocaleDateString(UI_LOCALE, { day: 'numeric', month: 'short', year: 'numeric' });
  const body = ps.rows.map((p, i) =>
    h(
      'button',
      {
        class: `ps-row ${i === ps.sel ? 'on' : ''}`,
        title: `SteamID ${p.steamid}${p.names.length > 1 ? `\nAlso played as: ${p.names.slice(1).join(', ')}` : ''}`,
        onmousedown: e => {
          e.preventDefault();
          choosePlayer(p.steamid);
        },
        onmousemove: () => {
          if (ps.sel !== i) {
            ps.sel = i;
            markPlayerRow();
          }
        }
      },
      avatar(p.name, p.steamid, 'sm'),
      h(
        'span',
        { class: 'ps-main' },
        h(
          'span',
          { class: 'ps-name' },
          h('b', {}, p.name || p.steamid),
          p.steamid === idx.self ? h('span', { class: 'ps-you' }, 'you') : null,
          p.names.length > 1
            ? h('span', { class: 'ps-aka' }, `aka ${p.names.slice(1, 3).join(', ')}${p.names.length > 3 ? '…' : ''}`)
            : null
        ),
        h(
          'span',
          { class: 'ps-sub' },
          p.steamid === idx.self
            ? `Your stats · ${p.matches} match${p.matches === 1 ? '' : 'es'}`
            : [
                p.with === p.matches
                  ? `${p.matches} match${p.matches === 1 ? '' : 'es'} with you`
                  : p.against === p.matches
                    ? `${p.matches} match${p.matches === 1 ? '' : 'es'} against you`
                    : `${p.matches} match${p.matches === 1 ? '' : 'es'}`,
                p.with && p.with !== p.matches ? `${p.with} with you` : null,
                p.against && p.against !== p.matches ? `${p.against} against you` : null,
                `last ${short(p.last)}`
              ]
                .filter(Boolean)
                .join(' · ')
        )
      )
    )
  );
  const title = q
    ? `${rows.length} player${rows.length === 1 ? '' : 's'}${rows.length > ps.rows.length ? ` · showing ${ps.rows.length}, type more to narrow` : ''}`
    : 'You and the players you met most';
  ps.list.replaceChildren(
    h('div', { class: 'ps-head' }, title),
    ...(body.length
      ? body
      : [
          h(
            'div',
            { class: 'ps-note' },
            id
              ? 'This SteamID is in none of your demos. Stats come from your own demos only.'
              : idx.players.length
                ? 'No player with that name in your demos.'
                : 'No demos read yet.'
          )
        ])
  );
  ps.list.classList.remove('hidden');
}
const markPlayerRow = () => ps.list.querySelectorAll('.ps-row').forEach((r, i) => r.classList.toggle('on', i === ps.sel));

function choosePlayer(steamid) {
  ps.input.value = '';
  ps.input.blur();
  openPlayer(steamid);
}

ps.input.addEventListener('focus', () => {
  ps.sel = 0;
  renderPlayerSearch();
});
ps.input.addEventListener('input', () => {
  ps.sel = 0;
  renderPlayerSearch();
});
ps.input.addEventListener('blur', () => {
  ps.seq++;
  ps.list.classList.add('hidden');
});
ps.input.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (ps.rows.length) {
      ps.sel = (ps.sel + (e.key === 'ArrowDown' ? 1 : -1) + ps.rows.length) % ps.rows.length;
      markPlayerRow();
    }
  } else if (e.key === 'Enter') {
    if (ps.rows[ps.sel]) choosePlayer(ps.rows[ps.sel].steamid);
  } else if (e.key === 'Escape') {
    ps.input.value = '';
    ps.input.blur();
  }
});
document.addEventListener('keydown', e => {
  if (e.target.closest('.cmp-menu')) return;
  if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    ps.input.focus();
    ps.input.select();
  }
});

// ---------- Maps ----------
// Every map with parsed demos; per map one big zoomable radar with kills, deaths, damage and grenades
// from all its matches, for you or for everyone.
state.mp = {
  map: null,
  who: 'me',
  side: 'both',
  layers: new Set(['kill', 'death']),
  display: 'heat',
  lines: true,
  weapon: new Set(),
  floor: 'upper',
  room: 'auto',
  data: null,
  loading: null,
  view: newView()
};

function mapsIndex() {
  const by = new Map();
  const seen = new Set();
  for (const d of playerDemos()) {
    const m = d.summary?.map;
    if (!m || seen.has(d.id)) continue;
    seen.add(d.id);
    const e = by.get(m) || by.set(m, { map: m, demos: 0, last: 0 }).get(m);
    e.demos++;
    e.last = Math.max(e.last, d.date);
  }
  const mine = aggregate(shownProfile()?.matches || []).maps;
  return [...by.values()].map(e => ({ ...e, me: mine[e.map] })).sort((a, b) => b.demos - a.demos || b.last - a.last);
}

// A win rate from one or two matches is noise; show the record and wait for a real sample.
function mapRecordSummary(me) {
  if (!me || !me.played) return null;
  const draws = me.played - me.won - me.lost;
  const enough = me.played >= 3;
  return {
    record: `${me.won} W · ${me.lost} L${draws > 0 ? ` · ${draws} D` : ''}`,
    enough,
    pct: enough ? pct(me.won, me.played) : null
  };
}

function renderMaps() {
  const view = $('#view-maps');
  pageBackdrop();
  if (state.mp.map) return renderContent(view, `map:${state.mp.map}`, mapDetail());
  const maps = mapsIndex();
  const pending = state.demos.filter(d => !d.summary && !d.failed).length;
  renderContent(
    view,
    'maps:list',
    h(
      'div',
      { class: 'page' },
      h(
        'div',
        { class: 'page-head' },
        h('h2', {}, 'Maps'),
        playerMenu(),
        h(
          'span',
          { class: 'dl-head-info' },
          'Open a map to explore every kill, death, grenade and match on it — or jump to its highlights.'
        ),
        h('span', { class: 'spacer' }),
        pending ? h('span', { class: 'hint' }, spinner(11), ` reading ${pending} demos…`) : null
      ),
      maps.length
        ? h(
            'div',
            { class: 'map-grid', style: { '--map-cols': maps.length <= 3 ? Math.max(1, maps.length) : maps.length === 4 ? 2 : 3 } },
            ...maps.map(e => {
              const info = radarMaps ? radarInfo(e.map) : null;
              const me = e.me;
              const rec = mapRecordSummary(me);
              // Without CS2's screenshot, the radar stands in for it.
              const radar = img => {
                if (!info) return img.remove();
                img.classList.add('radar');
                img.src = `radar/${radarName(info, e.map)}.png`;
              };
              return h(
                'button',
                {
                  class: 'map-card',
                  style: { '--c': mapColor(e.map) },
                  onclick: () => {
                    state.mp.map = e.map;
                    resetZoom(state.mp.view);
                    renderMaps();
                  }
                },
                artImg('map-card-photo', mapShotUrl(e.map), radar),
                h('span', { class: 'map-card-go', 'aria-hidden': 'true' }, 'Open map →'),
                h(
                  'div',
                  { class: 'map-card-body' },
                  h(
                    'div',
                    { class: 'map-card-title' },
                    mapEmblem(e.map, 'map-card-icon'),
                    h(
                      'div',
                      { class: 'map-card-t' },
                      h('div', { class: 'map-card-name' }, mapName(e.map)),
                      h(
                        'div',
                        { class: 'map-card-sub' },
                        `${e.demos} demo${e.demos === 1 ? '' : 's'}${me && me.played !== e.demos ? ` · ${me.played} played` : ''} · last ${new Date(e.last).toLocaleDateString(UI_LOCALE, { day: 'numeric', month: 'short' })}`
                      )
                    )
                  ),
                  rec
                    ? h(
                        'div',
                        { class: 'map-card-rec' },
                        h('span', {}, rec.record),
                        rec.enough
                          ? h('b', { class: rec.pct >= 50 ? 'good' : 'bad' }, `${rec.pct}%`)
                          : h(
                              'small',
                              { class: 'map-card-sample' },
                              me.played === 1 ? '1 match · no win rate yet' : 'Small sample · no win rate yet'
                            ),
                        rec.enough
                          ? h(
                              'div',
                              { class: 'bar-track' },
                              h('div', {
                                class: `bar-fill ${rec.pct >= 50 ? 'good' : 'bad'}`,
                                style: { width: `${rec.pct}%` }
                              })
                            )
                          : null
                      )
                    : h(
                        'div',
                        { class: 'map-card-rec muted' },
                        state.who ? 'This player is in none of these demos' : 'You are in none of these demos'
                      ),
                  info ? null : h('div', { class: 'map-card-sub' }, 'No radar image for this map')
                )
              );
            })
          )
        : h(
            'div',
            { class: 'empty' },
            pending ? spinner(28) : icon(ICONS.demo, 'class="big"'),
            h('h2', {}, pending ? 'Reading your demos…' : 'No maps yet'),
            h('div', {}, 'Maps appear once their demos have been read.')
          )
    )
  );
}

function mapHeatData() {
  const mp = state.mp;
  const n = state.demos.filter(d => d.summary?.map === mp.map).length;
  const key = `${mp.map}|${mp.who}|${state.who}|${n}`;
  if (mp.data?.key === key) return mp.data;
  if (mp.loading !== key) {
    mp.loading = key;
    api
      .mapHeat(mp.map, mp.who === 'all' ? 'all' : state.who)
      .then(v => {
        if (mp.loading === key) mp.data = { key, ...v };
      })
      .catch(e => {
        if (mp.loading === key) mp.data = { key, error: e.message };
      })
      .finally(() => {
        if (mp.loading === key) mp.loading = null;
        if (state.view === 'maps') renderMaps();
      });
  }
  return null;
}

function mapDetail() {
  const mp = state.mp,
    map = mp.map;
  const info = radarInfo(map);
  const rerender = () => renderMaps();
  const maps = mapsIndex();
  const head = h(
    'div',
    { class: 'page-head map-head' },
    h(
      'button',
      {
        class: 'btn ghost',
        onclick: () => {
          mp.map = null;
          rerender();
        }
      },
      icon('<path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2"/>'),
      'All maps'
    ),
    h('h2', { class: 'map-title' }, mapEmblem(map, 'map-title-icon'), mapName(map)),
    maps.length > 1
      ? select(
          map,
          maps.map(e => [e.map, `${mapName(e.map)} (${e.demos})`]),
          v => {
            mp.map = v;
            resetZoom(mp.view);
            rerender();
          },
          { seg: false, icon: pickMap, noun: 'maps' }
        )
      : null,
    h(
      'button',
      { class: 'btn primary map-hl-open', type: 'button', onclick: () => openHighlightStudio({ map }) },
      pickSvg(PICK_ICONS.star),
      'Highlights on this map'
    ),
    h('span', { class: 'spacer' }),
    playerMenu(),
    h(
      'div',
      { class: 'tabs' },
      ...[
        ['me', state.who ? 'Player' : 'Me'],
        ['all', 'Everyone']
      ].map(([k, l]) =>
        h(
          'button',
          {
            class: mp.who === k ? 'on' : '',
            onclick: () => {
              mp.who = k;
              if (k === 'all') mp.layers.delete('shot');
              rerender();
            }
          },
          l
        )
      )
    )
  );
  const wrap = (...body) => h('div', { class: 'page map-page' }, head, ...body);
  if (info === null)
    return wrap(
      h(
        'div',
        { class: 'empty' },
        h('h2', {}, 'No radar for this map'),
        h('div', {}, `There is no radar image for ${mapName(map)} yet. Run scripts/extract-radars.js after a CS2 update to add new maps.`)
      )
    );
  const data = info && mapHeatData();
  if (!data) return wrap(h('div', { class: 'empty' }, spinner(28), h('h2', {}, 'Collecting every match on this map…')));
  if (data.error) return wrap(h('div', { class: 'err-box' }, data.error));

  const weaponCounts = heatWeaponCounts(data.points, mp);
  const floors = info.lowerBelow !== undefined;
  const pts = data.points.filter(
    p =>
      (mp.side === 'both' || p[1] === (mp.side === 'T' ? 0 : 1)) &&
      (!mp.weapon.size || !WEAPON_KINDS.has(p[0]) || heatWeaponCodes(p).some(code => mp.weapon.has(code))) &&
      (!floors || onLower(info, p[5]) === (mp.floor === 'lower'))
  );
  let room = null,
    roomCounts = null;
  if (info.rooms) {
    roomCounts = {};
    for (const p of pts)
      if (mp.layers.has(HEAT_LAYERS[p[0]][0])) {
        const r = bestRoom(info, [[p[3], p[4]]]);
        if (r) roomCounts[r] = (roomCounts[r] || 0) + 1;
      }
    room =
      mp.room === 'auto' ? Object.entries(roomCounts).sort((x, y) => y[1] - x[1])[0]?.[0] || null : mp.room === 'overview' ? null : mp.room;
  }
  const frame = radarFrame(info, map, { room, lower: floors && mp.floor === 'lower' });
  if (mp.frameSrc !== frame.src) {
    mp.frameSrc = frame.src;
    resetZoom(mp.view);
  }

  const canvas = h('canvas', { width: 1800, height: 1800 });
  const prepared = prepareHeat(frame, pts, mp.layers);
  const opts = { dots: mp.display === 'dots', lines: mp.lines };
  let img = null;
  const redraw = () => drawHeat(canvas, img, mp.view, prepared, opts);
  radarImage(frame.src).then(i => {
    img = i;
    redraw();
  });

  const controls = card(
    'Show',
    [
      h(
        'div',
        { class: 'ctl-row' },
        h('label', {}, 'Side'),
        h(
          'div',
          { class: 'tabs' },
          ...[
            ['both', 'Both'],
            ['T', 'T'],
            ['CT', 'CT']
          ].map(([k, l]) =>
            h(
              'button',
              {
                class: `${mp.side === k ? 'on' : ''} ${k !== 'both' ? 'side-' + k : ''}`,
                'aria-pressed': String(mp.side === k),
                title: k === 'both' ? 'Both sides' : `${k} side`,
                'aria-label': k === 'both' ? 'Both sides' : `${k} side`,
                onclick: () => {
                  mp.side = k;
                  rerender();
                }
              },
              sideIcon(k)
            )
          )
        )
      ),
      h('div', { class: 'ctl-row' }, h('label', {}, 'Display'), ...heatDisplayControls(mp, rerender)),
      weaponCounts.size > 1 ? h('div', { class: 'ctl-row' }, h('label', {}, 'Weapon'), heatWeaponButton(mp, weaponCounts, rerender)) : null,
      floors
        ? h(
            'div',
            { class: 'ctl-row' },
            h('label', {}, 'Floor'),
            h(
              'div',
              { class: 'tabs' },
              ...[
                ['upper', 'Upper'],
                ['lower', 'Lower']
              ].map(([k, l]) =>
                h(
                  'button',
                  {
                    class: mp.floor === k ? 'on' : '',
                    onclick: () => {
                      mp.floor = k;
                      rerender();
                    }
                  },
                  l
                )
              )
            )
          )
        : null,
      info.rooms
        ? h(
            'div',
            { class: 'ctl-row' },
            h('label', {}, 'Room'),
            roomSelect(
              info,
              mp.room,
              v => {
                mp.room = v;
                rerender();
              },
              roomCounts
            )
          )
        : null,
      h('div', { class: 'sub-head' }, 'Layers'),
      heatLayerChips(mp, pts, rerender, k => !(mp.who === 'all' && k === 'shot')),
      h(
        'div',
        { class: 'hint' },
        `${data.matches} match${data.matches === 1 ? '' : 'es'} · ${mp.who === 'all' ? 'all players' : state.who ? 'selected player' : 'only you'}${mp.display === 'dots' ? '' : ' · switch to Dots to see single positions'}`
      )
    ],
    { cls: 'map-controls' }
  );

  const me = aggregate((shownProfile()?.matches || []).filter(m => m.map === map));
  const rec = mapRecordSummary(me);
  const mine = (shownProfile()?.matches || []).filter(m => m.map === map).sort((a, b) => b.date - a.date);
  const stats = me.played
    ? card(
        (state.who ? state.other?.name || 'Player' : 'You') + ' on ' + mapName(map),
        [
          h(
            'div',
            { class: 'mini-stats' },
            ...[
              ['Win rate', rec?.enough ? `${rec.pct}%` : '—', rec?.enough ? (rec.pct >= 50 ? 'good' : 'bad') : ''],
              ['Rating', me.rating == null ? '—' : me.rating.toFixed(2), me.rating == null ? '' : ratingClass(me.rating)],
              ['K/D', me.kd.toFixed(2), qualityClass(me.kd, 1.05, 0.95)],
              ['ADR', me.adr.toFixed(0)]
            ].map(([k, v, cls]) => h('div', { class: 'mini-stat' }, h('div', { class: 'k' }, k), h('div', { class: `v ${cls || ''}` }, v)))
          ),
          !rec?.enough
            ? h(
                'div',
                { class: 'hint map-sample-note' },
                trText('Record {record} · win rate is shown from 3 matches on.', { record: rec?.record || '—' })
              )
            : null,
          barList([
            {
              label: 'T rounds won',
              value: `${pct(me.side.T.won, me.side.T.rounds)}%`,
              frac: me.side.T.rounds ? me.side.T.won / me.side.T.rounds : 0,
              fillCls: 't'
            },
            {
              label: 'CT rounds won',
              value: `${pct(me.side.CT.won, me.side.CT.rounds)}%`,
              frac: me.side.CT.rounds ? me.side.CT.won / me.side.CT.rounds : 0,
              fillCls: 'ct'
            }
          ]),
          h(
            'div',
            { class: 'sub-head' },
            trText(me.played > me.won + me.lost ? 'Matches ({won}W – {lost}L – {tied}D)' : 'Matches ({won}W – {lost}L)', {
              won: me.won,
              lost: me.lost,
              tied: me.played - me.won - me.lost
            })
          ),
          h(
            'div',
            { class: 'map-matches' },
            ...mine
              .slice(0, 8)
              .map(m =>
                h(
                  'button',
                  { class: `mm r-${m.result}`, onclick: () => openMatch(m) },
                  h('span', { class: 'rdot' }),
                  h('span', { class: 'mm-date' }, new Date(m.date).toLocaleDateString(UI_LOCALE, { day: '2-digit', month: 'short' })),
                  h('b', {}, `${m.score[0]}:${m.score[1]}`),
                  h('span', { class: 'mm-kd' }, `${m.kills}–${m.deaths}`),
                  h('span', { class: `rtg ${m.rating == null ? '' : ratingClass(m.rating)}` }, m.rating == null ? '' : m.rating.toFixed(2))
                )
              )
          )
        ],
        { cls: 'map-stats' }
      )
    : null;

  return wrap(
    h(
      'div',
      { class: 'map-layout' },
      h(
        'div',
        { class: 'map-stage' },
        zoomable(canvas, mp.view, redraw),
        h('div', { class: 'stage-hint' }, 'Scroll to zoom · drag to move · double-click for the whole map')
      ),
      h('div', { class: 'map-side' }, controls, stats, positionsCard(map))
    )
  );
}

// ---------- Utility (lineups) ----------
// Grenade lineups to remember: where to stand, where to aim, how to throw, with screenshots. Made by hand
// (paste CS2's getpos, click the radar) or from a grenade in a match's 2D replay. Stored by main.js.
const UT_TYPES = [
  ['smoke', 'Smoke'],
  ['flash', 'Flash'],
  ['molotov', 'Molotov'],
  ['he', 'HE']
];
const UT_MOVES = [
  ['stand', 'Standing still'],
  ['crouch', 'Crouching'],
  ['jump', 'Jump-throw'],
  ['crouchjump', 'Crouching jump-throw'],
  ['runjump', 'Running jump-throw'],
  ['walk', 'Walking (Shift)'],
  ['crouchwalk', 'Crouch-walking'],
  ['run', 'Running']
];
const UT_CLICKS = [
  ['left', 'Left click · full throw'],
  ['right', 'Right click · short underhand throw'],
  ['both', 'Left + right click · medium throw']
];
const UT_PLURAL = { smoke: 'Smokes', flash: 'Flashes', molotov: 'Molotovs', he: 'HEs' };
const UT_SORTS = [
  ['new', 'Newest first'],
  ['name', 'By name'],
  ['practice', 'Least practiced first']
];
const utLabel = (list, k) => list.find(x => x[0] === k)?.[1] || '';
// Commands for a private practice server (paste in the console once the map is loaded).
const PRACTICE_CMDS =
  'sv_cheats 1; bot_kick; mp_warmup_end; mp_freezetime 0; mp_roundtime_defuse 60; mp_buy_anywhere 1; mp_maxmoney 60000; mp_startmoney 60000; sv_infinite_ammo 1; ammo_grenade_limit_total 5; sv_grenade_trajectory_prac_pipreview 1; mp_restartgame 1';
const STAR = '<path d="M12 3.5l2.6 5.3 5.9.9-4.25 4.1 1 5.8L12 16.9l-5.25 2.7 1-5.8L3.5 9.7l5.9-.9z" fill="currentColor"/>';
const PLUS = '<path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>';

state.ut = {
  items: [],
  imageDir: '',
  loaded: false,
  map: 'all',
  type: 'all',
  side: 'both',
  search: '',
  sort: 'new',
  sel: null,
  floor: 'upper',
  view: newView()
};

async function loadUtility() {
  const r = await guard(() => api.utilityList());
  if (r) Object.assign(state.ut, { items: r.items, imageDir: r.imageDir, loaded: true });
  $('#utilCount').textContent = state.ut.items.length || '';
  if (state.view === 'utility') renderUtility();
}
const utImg = f => {
  const x = state.ut.items.find(x => x.images?.includes(f));
  return x?.missingImages?.includes(f) && x.remote?.[f]
    ? `https://qu.ax/x/${x.remote[f].slice(2)}`
    : api.fileUrl(`${state.ut.imageDir}\\${f}`);
};
// Lineups are filed under the radar's map name, so de_ancient_night ones show with de_ancient.
const utMapKey = m => {
  const info = radarMaps && radarInfo(m);
  return info ? radarName(info, m) : m;
};
const utMoved = x =>
  [x.move && utLabel(UT_MOVES, x.move), x.click && { left: 'left click', right: 'right click', both: 'left + right' }[x.click]]
    .filter(Boolean)
    .join(' · ');
const utSetpos = x =>
  x.from && x.from[2] != null
    ? `setpos_exact ${x.from.join(' ')}; setang_exact ${x.angle ? `${x.angle[0]} ${x.angle[1]}` : '0 0'} 0; noclip 0`
    : null;

function utFiltered(map = state.ut.map) {
  const u = state.ut,
    q = u.search;
  const order = {
    new: (a, b) => b.createdAt - a.createdAt,
    name: (a, b) => a.name.localeCompare(b.name),
    practice: (a, b) => (a.lastPracticed || 0) - (b.lastPracticed || 0)
  }[u.sort];
  return u.items
    .filter(
      x =>
        (map === 'all' || x.map === map) &&
        (u.type === 'all' || x.type === u.type) &&
        (u.side === 'both' || x.side === u.side || x.side === 'both') &&
        (!q || `${x.name} ${x.aim} ${x.notes} ${mapName(x.map)}`.toLowerCase().includes(q))
    )
    .sort((a, b) => b.fav - a.fav || order(a, b));
}

function renderUtility() {
  const u = state.ut,
    view = $('#view-utility');
  if (!u.loaded) return renderContent(view, 'utility:loading', h('div', { class: 'empty' }, spinner(28)));
  const counts = {};
  for (const x of u.items) counts[x.map] = (counts[x.map] || 0) + 1;
  const maps = Object.keys(counts).sort((a, b) => counts[b] - counts[a] || mapName(a).localeCompare(mapName(b)));
  if (u.map !== 'all' && !counts[u.map]) u.map = 'all';
  if (u.sel && !u.items.some(x => x.id === u.sel)) u.sel = null;
  pageBackdrop();

  const body = h('div', { class: 'ut-body' });
  const onMap = u.map !== 'all';
  let updateMapSearch;
  const search = h('input', {
    type: 'search',
    placeholder: 'Search lineups…',
    value: u.search,
    class: 'ut-search',
    oninput: e => {
      u.search = e.target.value.toLowerCase();
      if (onMap) updateMapSearch(utFiltered());
      else body.replaceChildren(...utBody());
    }
  });
  const chip = (on, label, onclick, extra = {}) => h('button', { class: `chip-toggle ${on ? 'on' : ''}`, onclick, ...extra }, label);
  const mapChips =
    onMap && maps.length > 1
      ? h(
          'div',
          { class: 'chips ut-maps' },
          ...maps.map(m =>
            chip(
              u.map === m,
              [mapEmblem(m, 'ut-chip-emblem'), `${mapName(m)} (${counts[m]})`],
              () => {
                u.map = m;
                u.sel = null;
                resetZoom(u.view);
                renderUtility();
              },
              { style: { '--c': mapColor(m) } }
            )
          )
        )
      : null;
  const head = h(
    'div',
    { class: 'page-head ut-head' },
    onMap
      ? h(
          'button',
          {
            class: 'link-btn',
            onclick: () => {
              u.map = 'all';
              u.sel = null;
              renderUtility();
            }
          },
          '← All maps'
        )
      : h(
          'button',
          {
            class: 'btn ghost',
            onclick: () => {
              state.tr.drill = null;
              showView('training');
            }
          },
          icon(
            '<path d="M15 18l-6-6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>'
          ),
          'Training'
        ),
    onMap
      ? h('h2', { class: 'ut-title' }, mapEmblem(u.map, 'ut-title-emblem'), mapName(u.map), h('span', { class: 'ut-title-k' }, 'lineups'))
      : h('h2', {}, 'Utility'),
    mapChips,
    h('span', { class: 'spacer' }),
    !onMap && u.items.length ? search : null,
    h(
      'div',
      { class: 'ut-toolbar', role: 'group', 'aria-label': 'Lineup actions' },
      h(
        'button',
        {
          class: 'btn',
          title: `Copy commands for a private practice server (sv_cheats, infinite ammo and grenades, grenade preview, no bots). Paste them in the CS2 console after "map ${u.map === 'all' ? 'de_mirage' : u.map}".`,
          onclick: async () => {
            await copyText(PRACTICE_CMDS);
            toast('Practice commands copied. In CS2 start a private map (e.g. "map de_mirage" in the console), then paste them.', 'ok');
          }
        },
        icon(
          '<rect x="8" y="8" width="12" height="13" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M15 8V3H3v12h5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>'
        ),
        'Practice commands'
      ),
      u.items.length
        ? h(
            'button',
            {
              class: 'btn',
              title: 'Test yourself: where does it land, where is it thrown from, which lineup is this picture',
              onclick: () => quizSetup()
            },
            icon(ICONS.play),
            'Quiz'
          )
        : null,
      h(
        'button',
        { class: 'btn', title: 'Add lineups from a code a friend shared (DLU2-…)', onclick: () => importDialog() },
        icon(ICONS.folder),
        'Import'
      ),
      onMap
        ? h(
            'button',
            {
              class: 'btn',
              title: 'Copy the lineups shown below as one code to paste in Discord or a chat',
              onclick: () => lineupShareDialog(utFiltered())
            },
            icon(
              '<path d="M12 16V3m-5 5l5-5 5 5M5 13v8h14v-8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>'
            ),
            'Share'
          )
        : null
    ),
    h(
      'button',
      {
        class: 'btn primary ut-new',
        style: onMap ? { '--c': mapColor(u.map) } : {},
        onclick: () => editLineup({ map: u.map !== 'all' ? u.map : undefined })
      },
      icon(PLUS),
      'New lineup'
    )
  );

  if (!u.items.length) {
    return renderContent(
      view,
      `utility:${u.map}:${u.sel || ''}`,
      h(
        'div',
        { class: 'page' },
        head,
        h(
          'div',
          { class: 'empty ut-empty' },
          icon(
            '<circle cx="11" cy="14.5" r="6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M9 8.8V6h4v2.8M13 6.5l5-2.5M16.5 12.5h3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
            'class="big"'
          ),
          h('h2', {}, 'No lineups yet'),
          h('div', {}, 'Save the smokes, flashes and molotovs you want to remember.'),
          h(
            'ol',
            { class: 'ut-howto' },
            h(
              'li',
              {},
              h('b', {}, 'New lineup'),
              ': in CS2 stand on the spot, aim, type ',
              h('kbd', {}, 'getpos_exact'),
              ' in the console and paste its line. Then click where it lands on the radar.'
            ),
            h(
              'li',
              {},
              h('b', {}, 'From a match'),
              ": in a match's 2D Replay, click a grenade and press ",
              h('b', {}, 'Save to Utility'),
              '. Position, aim and technique are filled in.'
            ),
            h(
              'li',
              {},
              'Add screenshots of the spot and the aim point: paste them (Ctrl+V), drop them, or pick your CS2 screenshots (F12).'
            )
          ),
          h('button', { class: 'btn primary', onclick: () => editLineup() }, icon(PLUS), 'New lineup')
        )
      )
    );
  }

  // one map at a time: the landing page is the maps, a map shows its lineups with the filters
  const filterRow = !onMap
    ? null
    : h(
        'div',
        { class: 'ut-filter-row' },
        h(
          'div',
          { class: 'tabs' },
          ...[['all', 'All'], ...UT_TYPES].map(([k, l]) =>
            h(
              'button',
              {
                class: u.type === k ? 'on' : '',
                onclick: () => {
                  u.type = k;
                  renderUtility();
                }
              },
              k !== 'all' ? h('span', { class: 'ut-dot', style: { '--c': NADE_COLOR[k] } }) : null,
              l
            )
          )
        ),
        h(
          'div',
          { class: 'tabs' },
          ...[
            ['both', 'Both sides'],
            ['T', 'T'],
            ['CT', 'CT']
          ].map(([k, l]) =>
            h(
              'button',
              {
                class: `${u.side === k ? 'on' : ''} ${k !== 'both' ? 'side-' + k : ''}`,
                'aria-pressed': String(u.side === k),
                title: k === 'both' ? 'Both sides' : `${k} side`,
                'aria-label': k === 'both' ? 'Both sides' : `${k} side`,
                onclick: () => {
                  u.side = k;
                  renderUtility();
                }
              },
              sideIcon(k)
            )
          )
        ),
        search,
        select(
          u.sort,
          UT_SORTS,
          v => {
            u.sort = v;
            renderUtility();
          },
          { seg: false, label: 'Sort', icon: v => pickSvg(PICK_ICONS[v === 'new' ? 'calendar' : v === 'name' ? 'list' : 'repeat']) }
        )
      );

  function utBody() {
    const list = utFiltered();
    if (u.map === 'all' && !u.search)
      return [
        h(
          'div',
          { class: 'ut-map-grid' },
          ...maps.map(m =>
            utMapCard(
              m,
              u.items.filter(x => x.map === m)
            )
          ),
          // A quiet way to start another map, so a short list doesn't end in an empty page
          h(
            'button',
            { class: 'ut-add-card', onclick: () => editLineup() },
            icon(PLUS),
            h('b', {}, 'New lineup'),
            h('span', {}, 'on this or another map')
          )
        )
      ];
    if (u.map === 'all') {
      if (!list.length) return [h('div', { class: 'muted-note' }, 'No lineup matches this search.')];
      const byMap = maps.map(m => [m, list.filter(x => x.map === m)]).filter(([, l]) => l.length);
      return byMap.map(([m, l]) =>
        h(
          'div',
          {},
          h(
            'div',
            { class: 'section-head' },
            h('h3', {}, mapName(m)),
            h('span', { class: 'hint' }, `${l.length} lineup${l.length > 1 ? 's' : ''}`),
            h(
              'button',
              {
                class: 'link-btn',
                onclick: () => {
                  u.map = m;
                  u.sel = null;
                  resetZoom(u.view);
                  renderUtility();
                }
              },
              'Show on the radar'
            )
          ),
          h(
            'div',
            { class: 'ut-grid' },
            ...l.map(x =>
              utCard(x, () => {
                u.map = x.map;
                u.sel = x.id;
                resetZoom(u.view);
                renderUtility();
              })
            )
          )
        )
      );
    }
    return [
      utMapView(list, filterRow, update => {
        updateMapSearch = update;
      })
    ];
  }
  body.replaceChildren(...utBody());
  renderContent(view, `utility:${u.map}:${u.sel || ''}`, h('div', { class: `page ${u.map !== 'all' ? 'map-page' : ''}` }, head, body));
}

// A map on the Utility landing page: its picture, how many lineups of each grenade, starred and side.
function utMapCard(m, list) {
  const u = state.ut;
  const n = t => list.filter(x => x.type === t).length;
  const fav = list.filter(x => x.fav).length;
  const side = s => list.filter(x => x.side === s).length;
  return h(
    'button',
    {
      class: 'map-card ut-map-card',
      style: { '--c': mapColor(m) },
      onclick: () => {
        u.map = m;
        u.sel = null;
        resetZoom(u.view);
        renderUtility();
      }
    },
    artImg('map-card-photo', mapShotUrl(m)),
    h(
      'div',
      { class: 'map-card-body' },
      h(
        'div',
        { class: 'map-card-title' },
        mapEmblem(m, 'map-card-icon'),
        h(
          'div',
          { class: 'map-card-t' },
          h('div', { class: 'map-card-name' }, mapName(m)),
          h(
            'div',
            { class: 'map-card-sub' },
            ...[
              `${list.length} lineup${list.length === 1 ? '' : 's'}`,
              side('T') ? sideTag('T', `${side('T')}`) : null,
              side('CT') ? sideTag('CT', `${side('CT')}`) : null,
              fav ? `${fav} starred` : null
            ]
              .filter(Boolean)
              .flatMap((x, i) => (i ? [' · ', x] : [x]))
          )
        )
      ),
      h(
        'div',
        { class: 'ut-types' },
        ...UT_TYPES.filter(([k]) => n(k)).map(([k, l]) =>
          h(
            'span',
            { class: 'ut-type', style: { '--c': NADE_COLOR[k] } },
            h('span', { class: 'ut-dot' }),
            h('b', {}, n(k)),
            n(k) === 1 ? l : UT_PLURAL[k]
          )
        )
      )
    )
  );
}

function utCard(x, onclick) {
  return h(
    'button',
    { class: `ut-card ${state.ut.sel === x.id ? 'sel' : ''}`, style: { '--c': NADE_COLOR[x.type] }, onclick },
    h(
      'div',
      { class: 'ut-thumb', style: x.images[0] ? { backgroundImage: `url("${utImg(x.images[0])}")` } : { '--m': mapColor(x.map) } },
      x.images[0] ? null : h('span', {}, utLabel(UT_TYPES, x.type)),
      x.images.length > 1 ? h('span', { class: 'ut-count' }, `${x.images.length} pics`) : null
    ),
    h(
      'div',
      { class: 'ut-card-body' },
      h(
        'div',
        { class: 'ut-name' },
        h('span', { class: 'ut-dot' }),
        h('span', { class: 'ut-name-t' }, x.name),
        x.fav ? icon(STAR, 'class="ut-fav-ic"') : null
      ),
      h(
        'div',
        { class: 'ut-sub' },
        x.side !== 'both' ? sideTag(x.side) : null,
        x.side !== 'both' ? ' · ' : '',
        utLabel(UT_TYPES, x.type),
        utMoved(x) ? ` · ${utMoved(x)}` : ''
      ),
      x.aim ? h('div', { class: 'ut-aim' }, x.aim) : null
    )
  );
}

// One map: every lineup drawn on the radar, the list (or the picked lineup) beside it.
function utMapView(list, filterRow, bindSearch) {
  const u = state.ut,
    map = u.map;
  const info = radarInfo(map);
  const sel = u.items.find(x => x.id === u.sel) || null;
  const floors = info?.lowerBelow !== undefined;
  // Opening a lineup shows its floor; the floor tabs still work while it is open.
  if (sel && u.floorFor !== sel.id && floors) u.floor = sel.lower ? 'lower' : 'upper';
  u.floorFor = sel?.id || null;
  const cards = new Map();
  let hover = null,
    redraw = () => {};
  let shown = sel && !list.includes(sel) ? [...list, sel] : list;
  const renderContent = () =>
    sel
      ? utDetail(sel)
      : list.length
        ? h(
            'div',
            { class: 'ut-map-lineups' },
            ...list.map(x => {
              const card = utCard(x, () => {
                u.sel = x.id;
                renderUtility();
              });
              card.onpointerenter = () => setHover(x.id);
              card.onpointerleave = () => setHover(null);
              cards.set(x.id, card);
              return card;
            })
          )
        : h('div', { class: 'muted-note' }, 'No lineup on this map matches these filters.');
  let content = renderContent();
  const side = h('div', { class: 'map-side ut-side' }, filterRow, content);
  // Keep the filters mounted so search retains focus and its caret.
  bindSearch?.(next => {
    list = next;
    shown = sel && !list.includes(sel) ? [...list, sel] : list;
    cards.clear();
    content.replaceWith((content = renderContent()));
    hover = null;
    redraw();
  });
  function setHover(id) {
    if (!info || hover === id) return;
    cards.get(hover)?.classList.remove('radar-hover');
    hover = id;
    cards.get(hover)?.classList.add('radar-hover');
    redraw();
  }
  if (!info)
    return h(
      'div',
      { class: 'map-layout' },
      h('div', { class: 'map-stage' }, h('div', { class: 'empty' }, h('h2', {}, 'No radar for this map'))),
      side
    );

  const frame = radarFrame(info, map, { lower: floors && u.floor === 'lower' });
  const canvas = h('canvas', { width: 1800, height: 1800 });
  let img = null;
  redraw = () => drawUtility(canvas, img, frame, info, shown, u.sel, hover);
  radarImage(frame.src).then(i => {
    img = i;
    redraw();
  });

  // Clicking a throw spot, its flight or where it lands opens the lineup. Where several are under the
  // cursor (often: thrown from the same spot) a menu lists them.
  const toCanvas = e => {
    const r = canvas.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * canvas.width, ((e.clientY - r.top) / r.height) * canvas.height];
  };
  const lineupsAt = ([mx, my]) => {
    const reach = (16 * canvas.width) / canvas.getBoundingClientRect().width;
    const hits = [];
    for (const x of shown) {
      let bd = Infinity;
      for (const p of [x.from, x.to, ...(x.path || [])]) {
        if (!p) continue;
        const [cx, cy] = viewPt(canvas, u.view, ...toPx(frame, p[0], p[1]));
        bd = Math.min(bd, Math.hypot(mx - cx, my - cy));
      }
      if (bd <= reach) hits.push([x, bd]);
    }
    hits.sort((a, b) => a[1] - b[1]);
    const list = hits.map(([x]) => x);
    // Lineups thrown from the spot that was hit come along even when zoomed in far enough to separate them.
    if (list[0]) list.push(...shown.filter(x => !list.includes(x) && utSameSpot(x, list[0])));
    return list;
  };
  let down = null,
    menu = null;
  const outside = e => {
    if (menu && !menu.contains(e.target)) closeMenu();
  };
  const closeMenu = () => {
    menu?.remove();
    menu = null;
    document.removeEventListener('pointerdown', outside, true);
  };
  u.closeMenu = () => {
    const open = !!menu?.isConnected;
    closeMenu();
    return open;
  };
  const openMenu = (e, list) => {
    closeMenu();
    const wrapEl = canvas.parentElement,
      r = wrapEl.getBoundingClientRect(),
      zoom = r.width / wrapEl.offsetWidth || 1;
    menu = h(
      'div',
      { class: 'ut-menu', onpointerleave: () => setHover(null) },
      h('div', { class: 'ut-menu-head' }, `${list.length} lineups here`),
      ...list.map(x =>
        h(
          'button',
          {
            class: `ut-menu-item ${x.id === u.sel ? 'on' : ''}`,
            style: { '--c': NADE_COLOR[x.type] },
            onpointerenter: () => setHover(x.id),
            onclick: () => {
              closeMenu();
              u.sel = x.id;
              renderUtility();
            }
          },
          h('span', { class: 'ut-dot' }),
          h(
            'span',
            { class: 'ut-menu-t' },
            h('b', {}, x.name),
            h(
              'span',
              { class: 'ut-sub' },
              [utLabel(UT_TYPES, x.type), x.side !== 'both' ? x.side : '', utLabel(UT_MOVES, x.move)].filter(Boolean).join(' · ')
            )
          ),
          x.fav ? icon(STAR, 'class="ut-fav-ic"') : null
        )
      )
    );
    wrapEl.append(menu);
    const mx = (e.clientX - r.left) / zoom,
      my = (e.clientY - r.top) / zoom;
    menu.style.left = `${Math.max(4, Math.min(mx + 10, wrapEl.offsetWidth - menu.offsetWidth - 4))}px`;
    menu.style.top = `${Math.max(4, Math.min(my + 10, wrapEl.offsetHeight - menu.offsetHeight - 4))}px`;
    setTimeout(() => document.addEventListener('pointerdown', outside, true));
  };
  canvas.addEventListener('pointerdown', e => {
    down = [e.clientX, e.clientY];
  });
  canvas.addEventListener('click', e => {
    if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
    const hits = lineupsAt(toCanvas(e));
    if (hits.length > 1) return openMenu(e, hits);
    closeMenu();
    const x = hits[0];
    if (x ? x.id !== u.sel : u.sel) {
      u.sel = x?.id || null;
      renderUtility();
    }
  });
  canvas.addEventListener('pointermove', e => {
    if (e.buttons || menu) return;
    const hits = lineupsAt(toCanvas(e));
    canvas.style.cursor = hits.length ? 'pointer' : '';
    canvas.title = hits.length > 1 ? trText(`${hits.length} lineups here: click to choose`) : '';
    setHover(hits[0]?.id || null);
  });
  canvas.addEventListener('pointerleave', () => {
    if (!menu) setHover(null);
  });

  return h(
    'div',
    { class: 'map-layout' },
    h(
      'div',
      { class: 'map-stage' },
      floors
        ? h(
            'div',
            { class: 'tabs' },
            ...[
              ['upper', 'Upper floor'],
              ['lower', 'Lower floor']
            ].map(([k, l]) =>
              h(
                'button',
                {
                  class: u.floor === k ? 'on' : '',
                  onclick: () => {
                    u.floor = k;
                    resetZoom(u.view);
                    renderUtility();
                  }
                },
                l
              )
            )
          )
        : null,
      zoomable(canvas, u.view, redraw),
      h('div', { class: 'stage-hint' }, 'Click a lineup to open it · scroll to zoom · drag to move')
    ),
    side
  );
}

// Lineups on a radar: the flight (or a straight line), the throw spot with the aim direction, and
// what the grenade covers where it lands. The picked one is drawn on top, the others faded.
function drawUtility(canvas, img, frame, info, list, selId, hoverId, v = state.ut.view) {
  const ctx = canvas.getContext('2d');
  const k = (canvas.width / RADAR_SIZE) * Math.min(1.8, 0.8 + 0.2 * v.k);
  const px = (x, y) => {
    const [cx, cy] = viewPt(canvas, v, ...toPx(frame, x, y));
    return [cx / k, cy / k];
  };
  const units = w => ((w / frame.scale) * viewScale(canvas, v)) / k;
  const lowerView = frame.src.endsWith('_lower.png');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (img) {
    applyView(ctx, canvas, v);
    ctx.globalAlpha = 0.85;
    ctx.drawImage(img, 0, 0, RADAR_SIZE, RADAR_SIZE);
    ctx.globalAlpha = 1;
  }
  ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const ordered = [...list].sort((a, b) => (a.id === selId) - (b.id === selId) || (a.id === hoverId) - (b.id === hoverId));
  for (const x of ordered) {
    const c = NADE_COLOR[x.type];
    const focus = x.id === selId || x.id === hoverId;
    const otherFloor = info.lowerBelow !== undefined && !!x.lower !== lowerView;
    ctx.globalAlpha = otherFloor ? 0.18 : selId && !focus ? 0.3 : 1;
    const from = x.from && px(x.from[0], x.from[1]),
      to = x.to && px(x.to[0], x.to[1]);
    // Flight
    if (from && to) {
      ctx.strokeStyle = c;
      ctx.lineWidth = focus ? 3 : 2;
      ctx.beginPath();
      if (x.path?.length > 1)
        x.path.forEach((p, i) => {
          const [a, b] = px(p[0], p[1]);
          i ? ctx.lineTo(a, b) : ctx.moveTo(a, b);
        });
      else {
        ctx.setLineDash([6, 6]);
        ctx.moveTo(...from);
        ctx.lineTo(...to);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // Landing: smoke and fire at their real size, flashes and HEs as a burst.
    if (to) {
      const r = x.type === 'smoke' ? units(SMOKE_RADIUS) : x.type === 'molotov' ? units(MOLOTOV_RADIUS) : 0;
      if (r) {
        ctx.fillStyle = c + (focus ? '55' : '33');
        ctx.strokeStyle = c;
        ctx.lineWidth = focus ? 2.5 : 1.5;
        ctx.beginPath();
        ctx.arc(...to, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.fillStyle = c;
        ctx.strokeStyle = '#0a0e16';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (let i = 0; i < 16; i++) {
          const a = (i * Math.PI) / 8,
            rr = i % 2 ? 4 : 9;
          ctx.lineTo(to[0] + Math.cos(a) * rr, to[1] + Math.sin(a) * rr);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }
    // Throw spot, with a tick pointing where you aim
    if (from) {
      if (x.angle) {
        const yaw = (x.angle[1] * Math.PI) / 180;
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(...from);
        ctx.lineTo(from[0] + Math.cos(yaw) * 17, from[1] - Math.sin(yaw) * 17);
        ctx.stroke();
      }
      ctx.fillStyle = c;
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(...from, focus ? 7 : 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    if (focus && (to || from)) {
      const at = to || from;
      ctx.font = '700 13px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#05080ecc';
      ctx.fillStyle = '#fff';
      ctx.strokeText(x.name, at[0], at[1] - 16);
      ctx.fillText(x.name, at[0], at[1] - 16);
    }
  }
  // How many lineups share a throw spot (they overlap into one dot).
  ctx.globalAlpha = 1;
  const groups = [];
  for (const x of list) {
    if (!x.from || (info.lowerBelow !== undefined && !!x.lower !== lowerView)) continue;
    const p = px(x.from[0], x.from[1]);
    const g = groups.find(g => Math.hypot(g.p[0] - p[0], g.p[1] - p[1]) < 9);
    if (g) g.n++;
    else groups.push({ p, n: 1 });
  }
  ctx.font = '800 10.5px "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const { p, n } of groups) {
    if (n < 2) continue;
    const bx = p[0] + 8,
      by = p[1] - 8;
    ctx.fillStyle = cssVar('--blue') || '#4f8dff';
    ctx.strokeStyle = '#0a0e16';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(bx, by, 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.fillText(n, bx, by + 0.5);
  }
  ctx.textBaseline = 'alphabetic';
}

// Thrown from the same place: within about a player's width, on the same floor.
const SAME_SPOT = 48;
const utSameSpot = (a, b) =>
  a !== b &&
  a.id !== b.id &&
  a.map === b.map &&
  !!a.from &&
  !!b.from &&
  Math.hypot(a.from[0] - b.from[0], a.from[1] - b.from[1]) < SAME_SPOT &&
  (a.from[2] == null || b.from[2] == null ? !!a.lower === !!b.lower : Math.abs(a.from[2] - b.from[2]) < 64);

function utDetail(x) {
  const u = state.ut;
  const tech = h(
    'div',
    { class: 'nc-tech' },
    h('div', { class: 'nc-move' }, utLabel(UT_MOVES, x.move) || 'Technique not set'),
    x.click ? h('div', { class: 'nc-click' }, utLabel(UT_CLICKS, x.click)) : null
  );
  const fact = (k, v, title) => h('div', { class: 'nc-fact', title }, h('span', { class: 'k' }, k), h('span', { class: 'v' }, v));
  const dist = x.from && x.to ? Math.round(Math.hypot(x.to[0] - x.from[0], x.to[1] - x.from[1])) : null;
  const setpos = utSetpos(x);
  const sameSpot = u.items.filter(y => utSameSpot(x, y));
  const demo = x.source && (state.demos.find(d => d.id === x.source.demoId) || state.demos.find(d => d.path === x.source.demoPath));
  let profile = null;
  if (x.path?.length > 2 && x.path.every(p => p[2] != null)) {
    profile = h('canvas', { class: 'nc-profile', width: 560, height: 170 });
    requestAnimationFrame(() => drawProfile(profile, { type: x.type, pts: x.path.map(p => [0, ...p]), bounces: [] }));
  }
  const patch = async (fields, msg) => {
    const it = await guard(() => api.utilityPatch(x.id, fields), msg);
    if (it) {
      Object.assign(x, it);
      renderUtility();
    }
  };
  const watch = h(
    'button',
    {
      class: 'btn nc-btn',
      title:
        "Opens the match in CS2 (through HLAE) in the thrower's eyes, 5 s before the throw, and pauses when the grenade leaves the hand"
    },
    icon(ICONS.screen),
    'Watch in CS2'
  );
  watch.onclick = async () => {
    watch.disabled = true;
    toast('Opening the demo in CS2. The first time takes a minute or two (CS2 starts, then loads the demo).');
    try {
      await api.watchDemo(demo.path, { tick: x.source.tick, name: x.source.player, lead: 5, pause: true });
      toast('CS2 plays the throw and pauses when the grenade leaves the hand.', 'ok');
    } catch (e) {
      toast(e.message.replace(/^.*(HLAE_MISSING|FFMPEG_MISSING):\s*/, ''), 'error');
    }
    watch.disabled = false;
  };

  return h(
    'div',
    { class: 'nade-card ut-detail', style: { '--c': NADE_COLOR[x.type] } },
    h(
      'div',
      { class: 'nc-head' },
      h('span', { class: 'nc-dot' }),
      h(
        'div',
        { class: 'nc-title' },
        h('div', { class: 'nc-type' }, x.name),
        h(
          'div',
          { class: 'nc-who' },
          utLabel(UT_TYPES, x.type),
          ' · ',
          mapName(x.map),
          x.side !== 'both' ? [' · ', sideTag(x.side)] : ' · both sides'
        )
      ),
      h(
        'button',
        {
          class: `nc-close ut-star ${x.fav ? 'on' : ''}`,
          title: x.fav ? 'Unpin' : 'Pin to the top',
          onclick: () => patch({ fav: !x.fav })
        },
        icon(STAR)
      ),
      h(
        'button',
        {
          class: 'nc-close',
          title: 'Back to the list (Esc)',
          onclick: () => {
            u.sel = null;
            renderUtility();
          }
        },
        icon(ICONS.x)
      )
    ),
    x.images.length
      ? h(
          'div',
          { class: 'ut-shots' },
          h('img', { class: 'ut-cover', src: utImg(x.images[0]), onclick: () => utLightbox(x, 0) }),
          x.images.length > 1
            ? h(
                'div',
                { class: 'ut-thumbs' },
                ...x.images.slice(1).map((f, i) => h('img', { src: utImg(f), onclick: () => utLightbox(x, i + 1) }))
              )
            : null
        )
      : null,
    tech,
    x.aim ? h('div', { class: 'ut-aim-box' }, h('span', { class: 'k' }, 'Aim'), x.aim) : null,
    h(
      'div',
      { class: 'nc-facts' },
      x.angle
        ? fact('Aim', `${Math.abs(x.angle[0]).toFixed(1)}° ${x.angle[0] <= 0 ? 'up' : 'down'}`, `Pitch ${x.angle[0]}°, yaw ${x.angle[1]}°`)
        : null,
      dist != null ? fact('Distance', `${fmtNum(dist)} u`) : null,
      fact('Practiced', x.practiced ? `${x.practiced}×` : 'Never', x.lastPracticed ? `Last time: ${fmtDate(x.lastPracticed)}` : null),
      x.quiz
        ? fact('Quiz', `${x.quiz.right} right · ${x.quiz.wrong} wrong`, x.quiz.last ? `Last asked: ${fmtDate(x.quiz.last)}` : null)
        : null,
      x.source
        ? fact(
            'From',
            x.source.player || 'a demo',
            demo ? `${demoTitle(demo)} · ${fmtDate(demo.date)}` : 'The demo is no longer in your folders'
          )
        : null
    ),
    x.notes ? h('div', { class: 'ut-notes' }, x.notes) : null,
    sameSpot.length
      ? h(
          'div',
          { class: 'ut-same' },
          h('span', { class: 'k' }, `Also thrown from here (${sameSpot.length})`),
          ...sameSpot.map(y =>
            h(
              'button',
              {
                class: 'ut-same-item',
                style: { '--c': NADE_COLOR[y.type] },
                onclick: () => {
                  u.sel = y.id;
                  renderUtility();
                }
              },
              h('span', { class: 'ut-dot' }),
              h('span', { class: 'ut-name-t' }, y.name),
              h('span', { class: 'ut-sub' }, utLabel(UT_TYPES, y.type))
            )
          )
        )
      : null,
    profile,
    setpos
      ? h(
          'button',
          {
            class: 'nc-setpos',
            title: 'Copy. In a private server with sv_cheats 1, paste it in the console to stand on the spot, aiming the same way.',
            onclick: async () => {
              await copyText(setpos);
              toast('Copied. Paste it in the console of a private server with sv_cheats 1.', 'ok');
            }
          },
          h('span', { class: 'mono' }, setpos),
          h('span', { class: 'nc-copy' }, 'Copy')
        )
      : null,
    demo
      ? h(
          'div',
          { class: 'nc-actions' },
          h(
            'button',
            { class: 'btn nc-btn', title: "Open the match's 2D replay at this throw", onclick: () => utOpenReplay(x, demo) },
            icon(ICONS.play),
            '2D replay'
          ),
          watch
        )
      : null,
    practiceButton(x) ? h('div', { class: 'nc-actions' }, practiceButton(x)) : null,
    h(
      'div',
      { class: 'nc-actions' },
      h(
        'button',
        {
          class: 'btn primary nc-btn',
          title: 'Count one more practice session',
          onclick: () => patch({ practiced: true }, 'Nice. Marked as practiced.')
        },
        icon(ICONS.check),
        'Practiced'
      ),
      h('button', { class: 'btn nc-btn', onclick: () => editLineup(x) }, icon(PENCIL), 'Edit'),
      h(
        'button',
        { class: 'btn nc-btn', title: 'Copy this lineup as a code to paste in Discord or a chat', onclick: () => lineupShareDialog([x]) },
        'Share'
      ),
      h('button', { class: 'btn nc-btn danger ut-del', title: 'Delete this lineup', onclick: () => deleteLineup(x) }, icon(ICONS.trash))
    )
  );
}

function utOpenReplay(x, d) {
  navBatch(() => {
    state.radar.jump = x.source.tick;
    state.radar.jumpNade = x.source.tick;
    openDemo(d, undefined, 'radar');
  });
}

function utLightbox(x, i) {
  const show = () => {
    const n = x.images.length;
    modal(
      [
        h('img', { class: 'ut-big', src: utImg(x.images[i]) }),
        h(
          'div',
          { class: 'video-foot' },
          h('div', { class: 't' }, x.name, h('span', { class: 'muted' }, n > 1 ? `  ·  ${i + 1} / ${n}` : '')),
          n > 1
            ? h(
                'button',
                {
                  class: 'btn',
                  onclick: () => {
                    i = (i + n - 1) % n;
                    show();
                  }
                },
                '‹ Previous'
              )
            : null,
          n > 1
            ? h(
                'button',
                {
                  class: 'btn',
                  onclick: () => {
                    i = (i + 1) % n;
                    show();
                  }
                },
                'Next ›'
              )
            : null,
          h('button', { class: 'btn', onclick: () => closeModal() }, 'Close')
        )
      ],
      { wide: true }
    );
  };
  show();
}

function deleteLineup(x) {
  modal([
    h('h2', {}, `Delete "${x.name}"?`),
    h(
      'p',
      {},
      x.images.length
        ? `The lineup and its ${x.images.length} picture${x.images.length > 1 ? 's' : ''} are deleted for good.`
        : 'The lineup is deleted for good.'
    ),
    h(
      'div',
      { class: 'actions' },
      h('button', { class: 'btn', onclick: () => closeModal() }, 'Cancel'),
      h(
        'button',
        {
          class: 'btn danger',
          onclick: async () => {
            closeModal();
            if (await guard(() => api.utilityDelete(x.id), 'Lineup deleted.')) {
              state.ut.sel = null;
              loadUtility();
            }
          }
        },
        icon(ICONS.trash),
        'Delete'
      )
    )
  ]);
}

// "setpos 1.2 3.4 5.6;setang 7.8 9.0 0" as printed by getpos (or getpos_exact) in the CS2 console.
function parseGetpos(s) {
  const n = '(-?\\d+(?:\\.\\d+)?)';
  const p = new RegExp(`setpos(?:_exact)?\\s+${n}\\s+${n}\\s+${n}`).exec(s || '');
  const a = new RegExp(`setang(?:_exact)?\\s+${n}\\s+${n}`).exec(s || '');
  return { from: p ? p.slice(1, 4).map(Number) : null, angle: a ? a.slice(1, 3).map(Number) : null };
}

// A lineup saved from a grenade in the 2D replay (side and player as shown on its card).
function lineupFromNade(n, side, player) {
  const th = n.throw,
    data = state.radar.data,
    a = state.analysis;
  const tech = throwTechnique(th);
  const from = th.air && th.jumpPos ? th.jumpPos : th.pos;
  const step = Math.max(1, Math.ceil(n.pts.length / 200));
  const info = radarInfo(a.map);
  return {
    name: `${NADE_LABEL[n.type]} · ${player}`,
    map: utMapKey(a.map),
    type: n.type,
    side: side || 'both',
    from: from.map(v => Math.round(v * 10) / 10),
    angle: [th.pitch, th.yaw],
    to: n.land.slice(1).map(v => Math.round(v)),
    path: n.pts.filter((_, i) => i % step === 0 || i === n.pts.length - 1).map(p => p.slice(1)),
    lower: !!info && onLower(info, from[2]),
    move: tech.kind,
    click: th.left && th.right ? 'both' : th.right ? 'right' : 'left',
    aim: '',
    notes: `${tech.move} · ${tech.click}${tech.keys ? ` · holding ${tech.keys}` : ''}. Seen in round ${n.round} (${clockLabel(data, radarRound(), th.tick)}).`,
    images: [],
    source: { demoPath: state.demo.path, demoId: state.demo.id, tick: th.tick, player }
  };
}

// New lineup (seed without id, possibly prefilled) or edit of an existing one.
function editLineup(seed = {}) {
  const u = state.ut;
  const d = {
    type: 'smoke',
    side: 'T',
    move: 'stand',
    click: 'left',
    name: '',
    aim: '',
    notes: '',
    images: [],
    from: null,
    to: null,
    angle: null,
    ...JSON.parse(JSON.stringify(seed))
  };
  const knownMaps = Object.keys(radarMaps || {}).filter(m => !/_(night|v\d)$/.test(m));
  d.map = d.map || u.items[0]?.map || (knownMaps.includes('de_mirage') ? 'de_mirage' : knownMaps[0]) || 'de_mirage';
  const pick = { mode: d.from ? 'to' : 'from', view: newView(), floor: d.lower ? 'lower' : 'upper' };
  const isNew = !d.id;

  const seg = (list, key, onchange) => {
    const wrap = h('div', { class: 'tabs' });
    const paint = () =>
      wrap.querySelectorAll('button').forEach((b, i) => {
        b.classList.toggle('on', list[i][0] === d[key]);
        b.setAttribute('aria-pressed', String(list[i][0] === d[key]));
      });
    wrap.append(
      ...list.map(([k, l]) =>
        h(
          'button',
          {
            class: key === 'side' && k !== 'both' ? `side-${k}` : '',
            title: key === 'side' ? (k === 'both' ? 'Both sides' : `${k} side`) : l,
            'aria-label': key === 'side' ? (k === 'both' ? 'Both sides' : `${k} side`) : l,
            onclick: () => {
              d[key] = k;
              paint();
              onchange?.();
            }
          },
          key === 'side' ? sideIcon(k) : key === 'type' ? h('span', { class: 'ut-dot', style: { '--c': NADE_COLOR[k] } }) : null,
          key === 'side' ? null : l
        )
      )
    );
    paint();
    return wrap;
  };
  const field = (label, ctl, hint) =>
    h('div', { class: 'ut-field' }, h('label', {}, label), ctl, hint ? h('div', { class: 'hint' }, hint) : null);

  // Position: pasted getpos line, and/or clicks on the radar.
  const posStatus = h('div', { class: 'hint' });
  const paintPos = () => {
    const f = d.from,
      t = d.to;
    posStatus.replaceChildren(
      f
        ? h(
            'span',
            { class: 'good' },
            `Throw spot ${Math.round(f[0])}, ${Math.round(f[1])}${f[2] != null ? `, ${Math.round(f[2])}` : ' (from the radar)'}`
          )
        : h('span', {}, 'No throw spot yet'),
      d.angle ? ` · aim ${d.angle[0]}°, ${d.angle[1]}°` : '',
      ' · ',
      t ? h('span', { class: 'good' }, 'landing spot set') : h('span', {}, 'no landing spot yet')
    );
  };
  const getpos = h('input', {
    type: 'text',
    class: 'mono',
    placeholder: 'setpos_exact -1234.5 567.8 -160.0;setang_exact 4.2 -120.6 0.0',
    value: d.from?.[2] != null ? utSetpos(d) : '',
    oninput: e => {
      const r = parseGetpos(e.target.value);
      if (!r.from) return;
      d.from = r.from;
      d.angle = r.angle || d.angle;
      d.path = null; // a moved throw spot no longer matches the recorded flight
      const info = radarInfo(d.map);
      if (info) {
        d.lower = onLower(info, r.from[2]);
        pick.floor = d.lower ? 'lower' : 'upper';
      }
      pick.mode = 'to';
      paintPos();
      radarBox.replaceChildren(pickRadar());
    }
  });

  const radarBox = h('div', { class: 'ut-pick' });
  function pickRadar() {
    const info = radarInfo(d.map);
    if (!info) return h('div', { class: 'muted-note' }, `No radar image for ${mapName(d.map)}: positions can only come from getpos_exact.`);
    const floors = info.lowerBelow !== undefined;
    const frame = radarFrame(info, d.map, { lower: floors && pick.floor === 'lower' });
    const canvas = h('canvas', { width: 1200, height: 1200 });
    let img = null;
    const others = u.items.filter(x => x.map === d.map && x.id !== d.id);
    const redraw = () =>
      drawUtility(canvas, img, frame, info, [...others, { ...d, id: '__edit', name: d.name || 'This lineup' }], '__edit', null, pick.view);
    radarImage(frame.src).then(i => {
      img = i;
      redraw();
    });
    let down = null;
    canvas.addEventListener('pointerdown', e => {
      down = [e.clientX, e.clientY];
    });
    canvas.addEventListener('click', e => {
      if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
      const r = canvas.getBoundingClientRect(),
        v = pick.view;
      const rx = v.x + (((e.clientX - r.left) / r.width) * RADAR_SIZE) / v.k,
        ry = v.y + (((e.clientY - r.top) / r.height) * RADAR_SIZE) / v.k;
      const w = [Math.round(frame.x + rx * frame.scale), Math.round(frame.y - ry * frame.scale), null];
      if (pick.mode === 'from') {
        d.from = w;
        d.angle = null;
        d.path = null;
        getpos.value = '';
        if (floors) d.lower = pick.floor === 'lower';
        pick.mode = 'to';
      } else {
        d.to = w;
        d.path = null; // a hand-placed spot no longer matches the recorded flight
      }
      paintMode();
      paintPos();
      redraw();
    });
    const modeTabs = h(
      'div',
      { class: 'tabs' },
      ...[
        ['from', 'Throw spot'],
        ['to', 'Landing spot']
      ].map(([k, l]) =>
        h(
          'button',
          {
            'data-k': k,
            onclick: () => {
              pick.mode = k;
              paintMode();
            }
          },
          l
        )
      )
    );
    const paintMode = () => modeTabs.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.k === pick.mode));
    paintMode();
    return h(
      'div',
      {},
      h(
        'div',
        { class: 'ut-pick-head' },
        h('span', { class: 'hint' }, 'A click sets the'),
        modeTabs,
        h('span', { class: 'spacer' }),
        floors
          ? h(
              'div',
              { class: 'tabs' },
              ...[
                ['upper', 'Upper'],
                ['lower', 'Lower']
              ].map(([k, l]) =>
                h(
                  'button',
                  {
                    class: pick.floor === k ? 'on' : '',
                    onclick: () => {
                      pick.floor = k;
                      resetZoom(pick.view);
                      radarBox.replaceChildren(pickRadar());
                    }
                  },
                  l
                )
              )
            )
          : null
      ),
      zoomable(canvas, pick.view, redraw)
    );
  }

  // Pictures: pasted, dropped, browsed or picked from the CS2 screenshots.
  const shots = h('div', { class: 'ut-edit-imgs' });
  const paintShots = () =>
    shots.replaceChildren(
      ...d.images.map((f, i) =>
        h(
          'div',
          { class: 'ut-edit-img' },
          h('img', { src: utImg(f) }),
          i === 0
            ? h('span', { class: 'ut-cover-tag' }, 'Cover')
            : h(
                'button',
                {
                  class: 'ut-img-btn left',
                  title: 'Make it the cover',
                  onclick: () => {
                    d.images.unshift(...d.images.splice(i, 1));
                    paintShots();
                  }
                },
                '★'
              ),
          h(
            'button',
            {
              class: 'ut-img-btn',
              title: 'Remove',
              onclick: () => {
                d.images.splice(i, 1);
                paintShots();
              }
            },
            icon(ICONS.x)
          )
        )
      ),
      drop
    );
  const addFiles = async files => {
    for (const f of files) {
      if (!f.type.startsWith('image/')) continue;
      const ext = f.type.split('/')[1].replace('jpeg', 'jpg').replace('svg+xml', 'svg');
      const name = await guard(async () => api.utilityAddImage({ bytes: new Uint8Array(await f.arrayBuffer()), ext }));
      if (name) d.images.push(name);
    }
    paintShots();
  };
  const fileInput = h('input', {
    type: 'file',
    accept: 'image/png,image/jpeg,image/webp,image/gif',
    multiple: true,
    style: { display: 'none' },
    onchange: e => addFiles([...e.target.files])
  });
  const drop = h(
    'button',
    { class: 'ut-drop', title: 'Paste with Ctrl+V, drop images here, or click to browse', onclick: () => fileInput.click() },
    icon(PLUS),
    h('span', {}, 'Paste, drop', h('br'), 'or browse')
  );
  const csShots = h('div', { class: 'ut-cs-shots' });
  const loadCsShots = async () => {
    csShots.replaceChildren(spinner(16));
    const list = (await guard(() => api.utilityScreenshots())) || [];
    csShots.replaceChildren(
      ...(list.length
        ? list.map(s =>
            h(
              'button',
              {
                class: 'ut-cs-shot',
                title: `${fmtDate(s.time)} · click to add`,
                onclick: async e => {
                  const b = e.currentTarget;
                  b.disabled = true;
                  const name = await guard(() => api.utilityAddImage({ file: s.file }));
                  if (name) {
                    d.images.push(name);
                    paintShots();
                    b.classList.add('added');
                  } else b.disabled = false;
                }
              },
              h('img', { src: api.fileUrl(s.thumb), loading: 'lazy' }),
              h(
                'span',
                {},
                new Date(s.time).toLocaleString(UI_LOCALE, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
              )
            )
          )
        : [h('div', { class: 'muted-note' }, "No CS2 screenshots found. In game, press F12 (Steam's screenshot key) to take one.")])
    );
  };
  const onPaste = e => {
    const files = [...(e.clipboardData?.files || [])].filter(f => f.type.startsWith('image/'));
    if (!files.length) return;
    e.preventDefault();
    addFiles(files);
  };
  const onDrop = e => {
    e.preventDefault();
    addFiles([...(e.dataTransfer?.files || [])]);
  };
  const onDragOver = e => e.preventDefault();
  document.addEventListener('paste', onPaste);
  const cleanup = () => document.removeEventListener('paste', onPaste);

  const name = h('input', {
    type: 'text',
    value: d.name,
    placeholder: 'e.g. Window smoke from T spawn',
    maxlength: 120,
    oninput: e => {
      d.name = e.target.value;
    }
  });
  const save = async () => {
    if (!d.name.trim()) {
      name.focus();
      return toast('Give the lineup a name.', 'error');
    }
    const it = await guard(
      () => api.utilitySave(d),
      isNew ? (state.view === 'utility' ? 'Lineup saved.' : 'Saved to Utility.') : 'Lineup updated.'
    );
    if (!it) return;
    cleanup();
    closeModal();
    Object.assign(u, { map: it.map, sel: it.id });
    loadUtility(); // saving from a 2D replay stays there; the Utility page opens on this lineup
  };
  const m = modal(
    h(
      'div',
      { class: 'ut-editor', ondrop: onDrop, ondragover: onDragOver },
      h(
        'div',
        { class: 'ut-editor-head' },
        h('h2', {}, isNew ? 'New lineup' : 'Edit lineup'),
        d.source && isNew
          ? h('span', { class: 'hint' }, `From ${d.source.player}'s throw — position, aim and technique are filled in.`)
          : null
      ),
      h(
        'div',
        { class: 'ut-editor-grid' },
        h(
          'div',
          { class: 'ut-editor-form' },
          field('Name', name),
          h(
            'div',
            { class: 'ut-field-row' },
            field(
              'Map',
              select(
                d.map,
                [...new Set([d.map, ...knownMaps])].map(m => [m, mapName(m)]),
                v => {
                  d.map = v;
                  resetZoom(pick.view);
                  radarBox.replaceChildren(pickRadar());
                },
                { seg: false, icon: pickMap, noun: 'maps' }
              )
            ),
            field(
              'Side',
              seg(
                [
                  ['T', 'T'],
                  ['CT', 'CT'],
                  ['both', 'Both']
                ],
                'side'
              )
            )
          ),
          field(
            'Grenade',
            seg(UT_TYPES, 'type', () => radarBox.replaceChildren(pickRadar()))
          ),
          field(
            'Position',
            getpos,
            h(
              'span',
              {},
              'In CS2, stand on the spot and aim, type ',
              h('kbd', {}, 'getpos_exact'),
              ' in the console and paste the line here. Or click the radar.'
            )
          ),
          posStatus,
          h(
            'div',
            { class: 'ut-field-row' },
            field(
              'Movement',
              select(
                d.move,
                UT_MOVES,
                v => {
                  d.move = v;
                },
                { seg: false, icon: () => pickSvg(PICK_ICONS.speed), noun: 'movements' }
              )
            ),
            field(
              'Mouse',
              select(
                d.click,
                UT_CLICKS,
                v => {
                  d.click = v;
                },
                { seg: false, icon: () => pickSvg(PICK_ICONS.mouse) }
              )
            )
          ),
          field(
            'Where to aim',
            h('input', {
              type: 'text',
              value: d.aim,
              maxlength: 500,
              placeholder: 'e.g. Crosshair on the left edge of the antenna, bottom of the cloud',
              oninput: e => {
                d.aim = e.target.value;
              }
            })
          ),
          field(
            'Notes',
            h(
              'textarea',
              {
                rows: 3,
                maxlength: 4000,
                placeholder: 'Timing, what it blocks, who throws it…',
                oninput: e => {
                  d.notes = e.target.value;
                }
              },
              d.notes
            )
          ),
          field(
            'Pictures',
            h('div', {}, shots, fileInput),
            'The spot you stand on and your crosshair are the two that help most. The first picture is the cover.'
          ),
          h(
            'details',
            {
              class: 'ut-cs-details',
              ontoggle: e => {
                if (e.target.open && !csShots.childElementCount) loadCsShots();
              }
            },
            h('summary', {}, 'Add from your CS2 screenshots'),
            csShots
          )
        ),
        radarBox
      ),
      h(
        'div',
        { class: 'actions' },
        h('button', { class: 'btn', onclick: () => closeModal(cleanup) }, 'Cancel'),
        h('button', { class: 'btn primary', onclick: save }, icon(ICONS.check), isNew ? 'Save lineup' : 'Save changes')
      )
    ),
    { wide: true, onClose: cleanup }
  );
  m.classList.add('ut-modal');
  paintPos();
  paintShots();
  radarBox.replaceChildren(pickRadar());
  if (isNew && !d.name) setTimeout(() => name.focus(), 50);
}

document.addEventListener('keydown', e => {
  if (e.target.closest('.cmp-menu, .pick-btn, .pick-seg')) return;
  if (state.view !== 'utility' || e.key !== 'Escape' || !$('#overlay').classList.contains('hidden')) return;
  if (state.ut.closeMenu?.() || !state.ut.sel) return;
  state.ut.sel = null;
  renderUtility();
});

// ---------- Highlights & recording ----------
// Clips in the library recorded from this candidate: candidate ids are unique even when one round
// has several moments, so match on candidateId instead of round/player.
function clipsOf(hl) {
  const d = state.demo;
  if (!d || !hl?.id) return [];
  return (state.clips || []).filter(c => c.kind === 'clip' && c.candidateId === hl.id && (!c.demoId || c.demoId === d.id));
}

const hlScoreTitle = hl =>
  trText('{score}/100 ranking score · stars are a quick visual cue; see the reasons below.', {
    score: Math.round(hl.score || 0)
  });

function highlightCard(hl) {
  const sel = state.selected.has(hl.id);
  const done = clipsOf(hl);
  const flagged = typeof CommunityBaselineUI !== 'undefined' ? CommunityBaselineUI.flagClass(hl) : '';
  const clipped = done.length
    ? h(
        'span',
        {
          class: 'tag clipped',
          title: `Already in your clips: ${done.map(c => c.file.split(/[\\/]/).pop()).join(', ')}. Recording it again makes a duplicate.`
        },
        icon(ICONS.check),
        done.length > 1 ? `Clipped ×${done.length}` : 'Already clipped'
      )
    : null;
  return h(
    'div',
    {
      class: `hl ${sel ? 'selected' : ''} ${done.length ? 'is-clipped' : ''} ${flagged}`,
      onclick: () => {
        sel ? state.selected.delete(hl.id) : state.selected.add(hl.id);
        renderDetail();
      }
    },
    h('div', { class: 'check' }, icon(ICONS.check)),
    h(
      'div',
      { class: 'round-box' },
      h('div', { class: 'l' }, 'Round'),
      h('div', { class: 'n' }, hl.round),
      h('div', { class: 'l' }, sideTag(hl.side))
    ),
    h(
      'div',
      {},
      h(
        'div',
        { class: 'hl-title' },
        ...hl.tags
          .filter(t => t.type !== 'special' || !hl.kills.some(k => k.flags.includes(t.label)))
          .map(t => h('span', { class: `tag ${t.type}`, title: tagTitle(t, hl.kills.length) }, tagLabel(t, hl.kills.length))),
        typeof CommunityBaselineUI !== 'undefined' ? CommunityBaselineUI.flagBadge(hl) : null,
        clipped
      ), // a special already on its kill line is not repeated
      // Each kill as CS2's kill feed draws it (highlights.js killFeedParts): marks around the gun, then the victim.
      h(
        'div',
        { class: 'kills' },
        ...hl.kills.map(k => {
          const f = killFeedParts(k);
          return h(
            'div',
            { class: 'kill' },
            ...f.before,
            h('span', { class: 'w', title: k.weapon }, k.code ? weaponIcon(k.code) : k.weapon),
            ...f.after,
            h('span', { class: 'v' }, k.victim)
          );
        })
      ),
      hl.reasons?.length ? h('div', { class: 'hl-reasons', title: hl.reasons.join(' · ') }, hl.reasons.slice(0, 3).join(' · ')) : null,
      typeof CommunityBaselineUI !== 'undefined' ? CommunityBaselineUI.flagEvidence(hl) : null
    ),
    h(
      'div',
      { class: 'hl-right' },
      h('div', { class: 'stars', title: hlScoreTitle(hl) }, stars(hl.score)),
      h('div', {}, `${Math.round(hl.duration)}s long`),
      hl.segments.length > 1 ? h('div', {}, `${hl.segments.length} cuts`) : null,
      h('div', {}, `starts ${fmtDur(hl.time)}`),
      typeof CommunityBaselineUI !== 'undefined' ? CommunityBaselineUI.flagReplayButton(hl) : null
    )
  );
}

function estimateSeconds(hls, timingOverride = null) {
  const t = state.settings.timing;
  const timing = ClipTiming.normalize(timingOverride || state.settings.clipTiming);
  // The cross-match Highlights list carries a count instead of the full segment data.
  // Fall back to one for lists loaded before the main process was updated.
  const segs = hls.reduce((n, x) => n + (x.segments?.length ?? x.segmentCount ?? 1), 0);
  const play = hls.reduce((n, x) => n + ClipTiming.durationFor(x, timing), 0);
  // CS2 start + demo load + ~1.3x game time (more if CS2 is minimized) + closing CS2.
  return t.startupWait + 40 + 15 + segs * 6 + play * 1.3 + hls.length * 4 + 20;
}

function actionBar() {
  const hls = (state.analysis?.highlights || []).filter(x => state.selected.has(x.id));
  const n = hls.length;
  const dup = hls.filter(x => clipsOf(x).length).length;
  return h(
    'div',
    { class: 'action-bar' },
    h(
      'div',
      { class: 'info' },
      n
        ? h(
            'span',
            {},
            h('b', {}, `${n} highlight${n > 1 ? 's' : ''}`),
            ` selected · about ${Math.ceil(estimateSeconds(hls) / 60)} min to record`,
            dup ? h('span', { class: 'dup-warn' }, ` · ${dup} already clipped`) : null
          )
        : 'Select highlights to record'
    ),
    h('span', { class: 'spacer' }),
    h(
      'button',
      {
        class: 'btn queue-btn',
        type: 'button',
        disabled: !n || !!state.recording,
        title: 'Send the selected highlights to the Highlight studio’s Clip queue',
        onclick: () => {
          const added = hlQueueMatchHighlights(hls);
          if (!added) return toast('Already in the Clip queue');
          toast(added === 1 ? '1 highlight added to the Clip queue' : `${added} highlights added to the Clip queue`, 'ok');
        }
      },
      icon('<path d="M4 6h16M4 12h16M4 18h10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>'),
      n ? `Add ${n} to clip queue` : 'Add to clip queue'
    ),
    h(
      'button',
      { class: 'btn primary', disabled: !n || !!state.recording, onclick: () => confirmRecord(hls) },
      icon(ICONS.rec),
      n ? `Record ${n} clip${n === 1 ? '' : 's'}` : 'Record clips'
    )
  );
}

// Recording dialogs/actions live in recording-ui.js (loaded after this file).

// Clips library page lives in clips-ui.js (loaded after this file).

// Settings page + save() live in settings-ui.js (loaded after this file).

// Match downloads page lives in downloads-ui.js (loaded after this file).

// ---------- Pages ----------
// Each page registers its render pair with the shared registry; arrows resolve the global
// entrypoints at call time so perf.js wrapping and later page-module definitions keep working.
Pages.define('overview', { render: () => renderOverview(), repaint: () => renderOverview() });
Pages.define('aim', { render: () => renderAimPage(), repaint: () => renderAimPage() });
Pages.define('maps', { render: () => renderMaps(), repaint: () => renderMaps() });
Pages.define('utility', { render: () => renderUtility(), repaint: () => renderUtility() });
Pages.define('training', { render: () => renderTraining(), repaint: () => renderTraining() });
Pages.define('matches', {
  render: () => {
    renderDemoList();
    renderDetail();
  },
  repaint: () => {
    renderDemoList();
    renderDetail();
  }
});
Pages.define('clips', { render: () => loadClips() });
Pages.define('downloads', { render: () => loadDownloads() });
Pages.define('themes', { render: () => renderThemes() });
Pages.define('settings', { render: () => renderSettings() });
Pages.define('compare', { render: () => renderCompare(), repaint: () => renderCompare() });
Pages.define('inventory', { render: () => renderInventory(), repaint: () => renderInventory() });
Pages.define('investments', { render: () => renderInvestments(), repaint: () => renderInvestments() });
Pages.define('highlights', { render: () => renderHighlights(), repaint: () => renderHighlights(false) });
Pages.define('economy', { render: () => renderEconomyLive(), repaint: () => renderEconomyLive() });

// ---------- Boot ----------
(async () => {
  // insights.js (loaded after this file) adds cards and tabs used by the first render.
  if (document.readyState === 'loading') await new Promise(r => document.addEventListener('DOMContentLoaded', r, { once: true }));
  state.settings = await api.getSettings();
  state.i18n = await api.getI18n().catch(() => null);
  if (state.i18n) {
    const lang = I18n.resolveLanguage(state.i18n.forcedLanguage || state.settings.language, state.i18n.systemLocale);
    I18n.init(state.i18n.catalog, { language: lang, locale: state.i18n.systemLocale });
  }
  Perf.mark?.('boot:settings-loaded');
  applyLanguage();
  applyTheme(themeById(state.settings.theme));
  applyScale();
  radarMaps = await api.radarMaps().catch(() => ({}));
  await refreshEnv();
  Perf.mark?.('boot:env-ready');
  renderOverview();
  renderDetail();
  initNavHistory();
  loadClipCount();
  loadUtility();
  api
    .listDownloads()
    .then(r => {
      Object.assign(state.dl, r);
      updateDlCount();
    })
    .catch(() => {});
  Perf.mark?.('boot:before-demos');
  await loadDemos();
  Perf.mark?.('boot:demos-ready');
  globalThis.__perfWrapMore?.();
  startEnvWatch();
})();
