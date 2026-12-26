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

// Match detail page lives in match-detail.js (loaded after this file).

// Match stats (scoreboard/duels) and Integrity tab live in match-stats.js and integrity-ui.js (loaded after this file).

// Top-bar player search lives in player-search.js (loaded after this file).

// Utility (lineups) page lives in utility-ui.js (loaded after this file).

// Match Highlights & clips tab helpers live in highlights-match.js (loaded after this file).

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
