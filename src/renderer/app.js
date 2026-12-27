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
  if (globalThis.DependencyUI) globalThis.DependencyUI.renderPopover();
  if (globalThis.DependencyPreflight) globalThis.DependencyPreflight.updateActive?.();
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
function currentPageIsKeyed() {
  const view = $(`#view-${state.view}`);
  return !!view && view.__i18nKeyed === true;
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
  else if (!currentPageIsKeyed()) rerender();
}
$('#langBtn').addEventListener('click', async () => {
  await saveLanguage(I18n.language === 'hu' ? 'en' : 'hu');
});

// Navigation wiring and back/forward history live in navigation.js (loaded after this file).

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
Pages.define('utility', {
  render: () => {
    if (!state.ut.loaded) loadUtility();
    renderUtility();
  },
  repaint: () => renderUtility()
});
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
const idleBoot = (fn, timeout = 1200) => {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(() => fn(), { timeout });
  else setTimeout(fn, 80);
};
(async () => {
  // insights.js (loaded after this file) adds cards and tabs used by the first render.
  // Scripts are deferred: wait for DOMContentLoaded so every page module has executed before boot.
  if (document.readyState !== 'complete') await new Promise(r => document.addEventListener('DOMContentLoaded', r, { once: true }));
  // Independent startup IPC reads run in parallel; only the display-critical ones block first paint.
  const envPromise = api.env().catch(() => null);
  const radarPromise = api.radarMaps().catch(() => ({}));
  const [settings, i18nData] = await Promise.all([api.getSettings(), api.getI18n().catch(() => null)]);
  state.settings = settings;
  state.i18n = i18nData;
  if (state.i18n) {
    const lang = I18n.resolveLanguage(state.i18n.forcedLanguage || state.settings.language, state.i18n.systemLocale);
    I18n.init(state.i18n.catalog, { language: lang, locale: state.i18n.systemLocale });
  }
  Perf.mark?.('boot:settings-loaded');
  applyLanguage();
  applyTheme(themeById(state.settings.theme));
  applyScale();
  radarMaps = await radarPromise;
  await refreshEnv(await envPromise);
  globalThis.DependencyActions?.load?.();
  Perf.mark?.('boot:env-ready');
  renderOverview();
  renderDetail();
  initNavHistory();
  Perf.mark?.('boot:before-demos');
  await loadDemos();
  Perf.mark?.('boot:demos-ready');
  globalThis.__perfWrapMore?.();
  startEnvWatch();
  // Non-visible badges/pages fill in once the first paint and demo list are done.
  idleBoot(() => {
    loadClipCount();
    if (!state.ut.loaded) loadUtility();
    api
      .listDownloads()
      .then(r => {
        Object.assign(state.dl, r);
        updateDlCount();
      })
      .catch(() => {});
  });
})();
