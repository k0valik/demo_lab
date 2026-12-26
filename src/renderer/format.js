/* global h, HighlightRating, trText */
'use strict';

// Shared renderer display formatting (loaded after ui-kit.js and i18n.js, before app.js):
// locale-aware dates/numbers/durations, map labels, star ratings, relative time and warning marks.
// `setFormatLanguage()` owns the formatter instances and cache invalidation on language changes.

// Dates and numbers follow the selected interface language (en-GB / hu-HU), not the OS region.
let UI_LOCALE = 'en-GB';
const MAPS = {
  ar_baggage: ['Baggage', '#9aa6b5'],
  ar_shoots: ['Shoots', '#c9a36b'],
  ar_shoots_night: ['Shoots Night', '#7c8cff'],
  de_ancient_night: ['Ancient Night', '#5b7f9a'],
  de_ancient_v1: ['Ancient v1', '#5fa08a'],
  de_dust2: ['Dust II', '#c9a36b'],
  de_mirage: ['Mirage', '#d9a35f'],
  de_inferno: ['Inferno', '#c8693f'],
  de_nuke: ['Nuke', '#6b9ac9'],
  de_overpass: ['Overpass', '#6fa77a'],
  de_ancient: ['Ancient', '#5fa08a'],
  de_anubis: ['Anubis', '#d4b45a'],
  de_vertigo: ['Vertigo', '#8aa3c4'],
  de_train: ['Train', '#8c8f99'],
  cs_office: ['Office', '#9aa6b5'],
  cs_italy: ['Italy', '#c98c5a'],
  de_cache: ['Cache', '#7fa36b'],
  rush_001: ['Rush', '#c45b8a'],
  pg_training: ['Procedural map', '#7c8cff']
};
const mapName = m => MAPS[m]?.[0] || (m || '?').replace(/^(de|cs|ar)_/, '').replace(/^\w/, c => c.toUpperCase());
const mapColor = m => MAPS[m]?.[1] || '#7a8494';
// Intl formatters are expensive to construct, and lists/dashboards format the same match dates and
// numbers repeatedly while rendering. Keep formatter instances and small bounded string caches.
let numFmt = new Intl.NumberFormat(UI_LOCALE);
let fmtDateFmt = new Intl.DateTimeFormat(UI_LOCALE, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
let fmtShortDateFmt = new Intl.DateTimeFormat(UI_LOCALE, { day: 'numeric', month: 'short' });
let fmtShortDateYearFmt = new Intl.DateTimeFormat(UI_LOCALE, { day: 'numeric', month: 'short', year: 'numeric' });
let fmtTimeFmt = new Intl.DateTimeFormat(UI_LOCALE, { hour: '2-digit', minute: '2-digit' });
const fmtCache = { date: new Map(), short: new Map() };
const cachedFmt = (cache, ms, make) => {
  let v = cache.get(ms);
  if (v === undefined) {
    if (cache.size >= 1000) cache.clear();
    v = make();
    cache.set(ms, v);
  }
  return v;
};
const fmtDate = ms => cachedFmt(fmtCache.date, ms, () => fmtDateFmt.format(new Date(ms)));
// Short form for lists: the year only when it isn't this year ("3 Nov · 21:50")
const fmtShort = ms =>
  cachedFmt(fmtCache.short, ms, () => {
    const d = new Date(ms),
      y = d.getFullYear() !== new Date().getFullYear();
    return `${(y ? fmtShortDateYearFmt : fmtShortDateFmt).format(d)} · ${fmtTimeFmt.format(d)}`;
  });
const fmtDur = s => {
  s = Math.round(s);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const fmtSize = b => `${(b / 1048576).toFixed(0)} MB`;
// An ace in a small mode (Rush 3v3, Wingman 2v2) has fewer than five kills: say how many, so "ACE" over 3 kills reads right.
const tagLabel = (t, kills) => (t.type === 'multikill' && t.label === 'ACE' && kills > 0 && kills < 5 ? `ACE ${kills}/${kills}` : t.label);
const tagTitle = (t, kills) => (t.type === 'multikill' && t.label === 'ACE' ? `Killed the whole enemy team (${kills})` : null);
// Always five glyphs: the filled ones first, the rest faint, the same way on every page.
const starRow = n => [h('b', {}, '★'.repeat(n)), '★'.repeat(5 - n)];
const stars = score => starRow(HighlightRating.starsForScore(score));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0);
const fmtNum = n => numFmt.format(Math.round(n));
const resultOf = (mine, enemy) => (mine > enemy ? 'w' : mine < enemy ? 'l' : 'd');
// Warning marks for numbers sharper than legit players usually get (Aim, Integrity) or flagged
// behaviour (Scoreboard): ▲ unusual, a red ! very unusual. `level` is 'unusual' | 'very'.
const WARN_LABEL = { unusual: 'Unusual', very: 'Very unusual' };
const warnMark = (level, title) =>
  level === 'unusual' || level === 'very'
    ? h(
        'span',
        { class: `warn-mark ${level}`, title: title || WARN_LABEL[level], 'aria-label': WARN_LABEL[level] },
        level === 'very' ? '!' : '▲'
      )
    : null;
const worseWarn = (...levels) => (levels.includes('very') ? 'very' : levels.includes('unusual') ? 'unusual' : null);
// The colour key under the tables: only the parts a table uses.
function warnKey({ aim = false, behaviour = false, rating = false } = {}) {
  return h(
    'div',
    { class: 'warn-key' },
    h('span', { class: 'wk-title' }, 'Key'),
    rating
      ? h(
          'span',
          {},
          h('b', {}, 'Rating'),
          h('i', { class: 'wk-dot good' }),
          '1.15+',
          h('i', { class: 'wk-dot' }),
          '0.85–1.14',
          h('i', { class: 'wk-dot bad' }),
          'below 0.85'
        )
      : null,
    aim
      ? h(
          'span',
          {},
          h('b', {}, 'Aim & reaction'),
          warnMark('unusual'),
          'unusual',
          warnMark('very'),
          'very unusual',
          h('small', {}, '(above the usual lobby range · not proof)')
        )
      : null,
    behaviour ? h('span', {}, h('b', {}, 'Behaviour'), warnMark('unusual'), 'flagged', h('small', {}, '(hurts the team)')) : null
  );
}

let rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
function ago(ms) {
  const s = (ms - Date.now()) / 1000;
  for (const [u, n] of [
    ['year', 31536e3],
    ['month', 2592e3],
    ['week', 604800],
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60]
  ])
    if (Math.abs(s) >= n) return rtf.format(Math.round(s / n), u);
  return trText('just now');
}

function setFormatLanguage(lang) {
  UI_LOCALE = lang === 'hu' ? 'hu-HU' : 'en-GB';
  numFmt = new Intl.NumberFormat(UI_LOCALE);
  fmtDateFmt = new Intl.DateTimeFormat(UI_LOCALE, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  fmtShortDateFmt = new Intl.DateTimeFormat(UI_LOCALE, { day: 'numeric', month: 'short' });
  fmtShortDateYearFmt = new Intl.DateTimeFormat(UI_LOCALE, { day: 'numeric', month: 'short', year: 'numeric' });
  fmtTimeFmt = new Intl.DateTimeFormat(UI_LOCALE, { hour: '2-digit', minute: '2-digit' });
  fmtCache.date.clear();
  fmtCache.short.clear();
  rtf = new Intl.RelativeTimeFormat(lang === 'hu' ? 'hu' : 'en', { numeric: 'auto' });
}
