/* global h, hL, HighlightRating, trText, trKey, loc, locFn */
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
// Catalog-key variants used by the keyed Highlight/recording modules: they return loc() descriptors so
// nodes never reverse-translate the English tag labels and refresh in place on a language switch.
const TAG_LABEL_KEYS = {
  'No-scope': 'settings.no_scope',
  Wallbang: 'settings.wallbang',
  'Through smoke': 'settings.through_smoke',
  'While blind': 'uiPolish.p_while_blind',
  Jumpshot: 'settings.jumpshot',
  'Knife kill': 'uiPolish.p_knife_kill',
  'Zeus kill': 'uiPolish.p_zeus_kill',
  Flick: 'settings.flick',
  'Fast reaction': 'settings.fast_reaction',
  Lucky: 'settings.lucky',
  Collateral: 'settings.collateral',
  'HE kill': 'uiPolish.p_he_kill',
  'Molotov kill': 'uiPolish.p_molotov_kill',
  'Bomb pressure': 'highlights.tag_bomb_pressure',
  Retake: 'uiPolish.p_retake',
  'Post-plant': 'uiPolish.p_post_plant',
  'Low HP': 'uiPolish.p_low_hp',
  'Critical HP': 'uiPolish.p_critical_hp',
  'Opening kill': 'uiPolish.p_opening_kill',
  'Closing kill': 'uiPolish.p_closing_kill',
  'Round-winning kill': 'uiPolish.p_round_winning_kill',
  'Round won': 'uiPolish.p_round_won',
  'Flash assist': 'uiPolish.p_flash_assist',
  'Blinded kill': 'uiPolish.p_blinded_kill',
  'First-shot kill': 'uiPolish.p_first_shot_kill',
  'First-shot headshot': 'uiPolish.p_first_shot_headshot',
  'First-shot hit': 'uiPolish.p_first_shot_hit',
  'First-bullet kill': 'uiPolish.p_first_bullet_kill',
  'First-bullet headshot': 'uiPolish.p_first_bullet_headshot',
  'Spray transfer': 'uiPolish.p_spray_transfer',
  'Long range': 'uiPolish.p_long_range',
  Outnumbered: 'uiPolish.p_outnumbered',
  'Last alive': 'uiPolish.p_last_alive',
  'Immediate trade': 'uiPolish.p_immediate_trade',
  'Fast trade': 'uiPolish.p_fast_trade',
  'Standard trade': 'uiPolish.p_standard_trade',
  'Fast 2K': 'uiPolish.p_fast_2k',
  'Fast 3K': 'uiPolish.p_fast_3k',
  'Fast 4K': 'uiPolish.p_fast_4k',
  'Fast 5K': 'uiPolish.p_fast_5k',
  'Review flag': 'communityBaseline.flag_review',
  'Fast reaction flag': 'communityBaseline.tag_fast_reaction_flag',
  'Snap aim flag': 'communityBaseline.tag_snap_aim_flag',
  'Aim-lock flag': 'communityBaseline.tag_aim_lock_flag',
  'Mouse mismatch flag': 'communityBaseline.tag_mouse_mismatch_flag'
};
const TAG_TIP_KEYS = {
  'First-shot hit': 'uiPolish.p_at_least_one_kill_in_this_moment_began_with_a_first_shot_tha',
  'First-shot kill': 'uiPolish.p_a_kill_was_scored_with_the_first_shot_of_a_burst',
  'First-shot headshot': 'uiPolish.p_a_kill_was_scored_with_a_first_shot_headshot',
  'First-bullet kill': 'uiPolish.p_a_kill_was_scored_with_the_first_bullet_of_a_spray',
  'First-bullet headshot': 'uiPolish.p_a_kill_was_scored_with_a_first_bullet_headshot',
  'Fast reaction': 'uiPolish.p_a_kill_followed_a_fast_reaction_to_an_enemy_appearing_under_',
  Flick: 'uiPolish.p_a_kill_needed_a_large_crosshair_movement_onto_the_target',
  Wallbang: 'uiPolish.p_a_kill_went_through_a_wall_or_solid_object',
  'Through smoke': 'uiPolish.p_a_kill_went_through_smoke',
  'While blind': 'uiPolish.p_a_kill_was_scored_while_flashed',
  'Low HP': 'uiPolish.p_a_kill_was_scored_at_40_hp_or_below',
  'Critical HP': 'uiPolish.p_a_kill_was_scored_at_25_hp_or_below',
  'Bomb pressure': 'uiPolish.p_a_kill_was_scored_while_the_bomb_timer_was_low',
  'Spray transfer': 'uiPolish.p_a_spray_moved_from_one_enemy_to_another',
  'Long range': 'uiPolish.p_a_kill_was_scored_from_long_range',
  Outnumbered: 'uiPolish.p_a_kill_was_scored_while_your_team_had_fewer_players_alive',
  'Last alive': 'uiPolish.p_a_kill_was_scored_as_the_last_player_alive_on_your_team',
  'Round-winning kill': 'uiPolish.p_a_kill_secured_the_round',
  'Opening kill': 'uiPolish.p_a_kill_opened_the_round',
  'Closing kill': 'uiPolish.p_a_kill_ended_the_round',
  Retake: 'uiPolish.p_a_kill_was_part_of_a_retake_after_the_bomb_was_planted',
  'Post-plant': 'uiPolish.p_a_kill_happened_after_the_bomb_was_planted',
  'Review flag': 'communityBaseline.tag_tip_review_flag',
  'Fast reaction flag': 'communityBaseline.tag_tip_fast_reaction_flag',
  'Snap aim flag': 'communityBaseline.tag_tip_snap_aim_flag',
  'Aim-lock flag': 'communityBaseline.tag_tip_aim_lock_flag',
  'Mouse mismatch flag': 'communityBaseline.tag_tip_mouse_mismatch_flag'
};
function tagLabelLoc(t, kills) {
  if (!t) return '';
  if (t.type === 'multikill' && t.label === 'ACE' && kills > 0 && kills < 5) return `ACE ${kills}/${kills}`;
  if (t.type === 'clutch') {
    const m = /^(\d+)v(\d+) clutch( lost)?$/.exec(t.label || '');
    if (m) return loc(m[3] ? 'highlights.clutch_label_lost' : 'highlights.clutch_label_won', { me: m[1], enemies: m[2] });
  }
  const key = TAG_LABEL_KEYS[t.label];
  return key ? loc(key) : t.label;
}
function tagTitleLoc(t, kills) {
  if (!t) return null;
  if (t.type === 'multikill' && t.label === 'ACE') return loc('highlights.killed_the_whole_enemy_team_var', { n: kills });
  if (t.title) return t.title;
  const key = TAG_TIP_KEYS[t.label];
  return key ? loc(key) : null;
}

// Highlight score reasons are derived English facts (`lane: reason, reason`). They stay canonical in the
// pipeline; the cards localize the known tokens here without re-parsing or changing the scoring.
const REASON_LANE_KEYS = {
  sequence: 'highlights.reason_lane_sequence',
  pressure: 'highlights.reason_lane_pressure',
  execution: 'highlights.reason_lane_execution',
  impact: 'highlights.reason_lane_impact'
};
const REASON_EXACT_KEYS = {
  'fast multikill': 'highlights.reason_fast_multikill',
  'very fast follow-up': 'highlights.reason_very_fast_followup',
  'clutch won': 'highlights.reason_clutch_won',
  'clutch lost with kills': 'highlights.reason_clutch_lost_kills',
  retake: 'highlights.reason_retake',
  'no defuse kit': 'highlights.reason_no_defuse_kit',
  'post-plant': 'highlights.reason_post_plant',
  'equipment disadvantage': 'highlights.reason_equipment_disadvantage',
  outnumbered: 'highlights.reason_outnumbered',
  'last alive': 'highlights.reason_last_alive',
  jumpshot: 'highlights.reason_jumpshot',
  'first-shot headshot': 'highlights.reason_first_shot_headshot',
  'first-shot body kill': 'highlights.reason_first_shot_body_kill',
  'first-shot hit': 'highlights.reason_first_shot_hit',
  'first-bullet kill': 'highlights.reason_first_bullet_kill',
  'first-bullet headshot': 'highlights.reason_first_bullet_headshot',
  'lucky/spread kill': 'highlights.reason_lucky_spread',
  'spray transfer': 'highlights.reason_spray_transfer',
  'opening kill': 'highlights.reason_opening_kill',
  'opening traded': 'highlights.reason_opening_traded',
  'immediate trade': 'highlights.reason_immediate_trade',
  'fast trade': 'highlights.reason_fast_trade',
  'standard trade': 'highlights.reason_standard_trade',
  'round-winning kill': 'highlights.reason_round_winning_kill',
  'closing kill': 'highlights.reason_closing_kill',
  'flash-assisted kill': 'highlights.reason_flash_assisted_kill',
  'blinded kill': 'highlights.reason_blinded_kill'
};
function reasonTokenText(token) {
  const exact = REASON_EXACT_KEYS[token];
  if (exact) return trKey(exact);
  let m = /^(\d+)K sequence$/.exec(token);
  if (m) return trKey('highlights.reason_sequence', { n: m[1] });
  m = /^1v(\d+) clutch$/.exec(token);
  if (m) return trKey('highlights.reason_clutch_enemies', { enemies: m[1] });
  m = /^(\d+)K in clutch$/.exec(token);
  if (m) return trKey('highlights.reason_kills_in_clutch', { n: m[1] });
  m = /^critical HP \((.+)\)$/.exec(token);
  if (m) return trKey('highlights.reason_critical_hp', { hp: m[1] });
  m = /^low HP \((.+)\)$/.exec(token);
  if (m) return trKey('highlights.reason_low_hp', { hp: m[1] });
  m = /^bomb pressure \((.+)s\)$/.exec(token);
  if (m) return trKey('highlights.reason_bomb_pressure', { sec: m[1] });
  m = /^(\d+) headshots?$/.exec(token);
  if (m) return trKey(token.endsWith('headshots') ? 'highlights.reason_headshots' : 'highlights.reason_headshot_one', { n: m[1] });
  m = /^(\d+) first-shot headshots$/.exec(token);
  if (m) return trKey('highlights.reason_first_shot_headshots', { n: m[1] });
  m = /^(\d+) first-shot body kills$/.exec(token);
  if (m) return trKey('highlights.reason_first_shot_body_kills', { n: m[1] });
  m = /^(\d+) first-bullet kills$/.exec(token);
  if (m) return trKey('highlights.reason_first_bullet_kills', { n: m[1] });
  m = /^(\d+) first-bullet headshots$/.exec(token);
  if (m) return trKey('highlights.reason_first_bullet_headshots', { n: m[1] });
  m = /^flick (.+)$/.exec(token);
  if (m) return trKey('highlights.reason_flick', { deg: m[1] });
  m = /^fast reaction \((.+)ms\)$/.exec(token);
  if (m) return trKey('highlights.reason_fast_reaction', { ms: m[1] });
  m = /^(\d+) surfaces penetrated$/.exec(token);
  if (m) return trKey('highlights.reason_surfaces_penetrated', { n: m[1] });
  m = /^(extreme|long)-range (.+) \((.+)m\)$/.exec(token);
  if (m) {
    return trKey(m[1] === 'extreme' ? 'highlights.reason_extreme_range' : 'highlights.reason_long_range', {
      weapon: m[2],
      distance: m[3]
    });
  }
  return token;
}
function highlightReasonText(reason) {
  if (typeof reason !== 'string' || !reason) return reason || '';
  const idx = reason.indexOf(': ');
  if (idx <= 0) return reason.split(', ').map(reasonTokenText).join(', ');
  const laneKey = REASON_LANE_KEYS[reason.slice(0, idx)];
  const lane = laneKey ? trKey(laneKey) : reason.slice(0, idx);
  return `${lane}: ${reason.slice(idx + 2).split(', ').map(reasonTokenText).join(', ')}`;
}
const highlightReasonNode = reason => locFn(() => highlightReasonText(reason));
const highlightReasonListText = reasons => (reasons || []).map(highlightReasonText).join(' · ');
const highlightReasonListNode = reasons => locFn(() => highlightReasonListText(reasons));
// Always five glyphs: the filled ones first, the rest faint, the same way on every page.
const starRow = n => [hL('b', {}, '★'.repeat(n)), '★'.repeat(5 - n)];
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
