/* global $, state, scrollMemory, applyPageView, showView, openDemo, loadOther, renderMeCard */
'use strict';

// Renderer navigation (extracted from app.js; loaded after it): top-bar/group click & keyboard wiring,
// active nav marking, Highlight studio landing helper, route snapshots and the back/forward history
// stack (scroll memory, pending scroll, player switching). Keeps the global nav alias and helpers.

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

