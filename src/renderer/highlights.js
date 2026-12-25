/* global pickSvg, PICK_ICONS, $, api, state, h, icon, ICONS, toast, spinner, mapName, mapEmblem, mapColor, mapThumb, fmtDate, fmtShort, fmtDur, clamp, select, openDemo, renderDetail, modal, closeModal, weaponIcon, BUY_COLS, confirmRecord, showView, avatar, resultOf, shownProfile, PartyEstimate, hlScoreTitle, HighlightRating, renderContent, navConsumePendingScroll, RecordingDirector, ClipPreviewUI, trKey, trText, CommunityBaselineUI, showInReplay */
'use strict';
// The Highlights page: every highlight of every parsed match in one place, as cards on the right, with
// the filters on the left. Weapons are picked in a copy of the scenarios' buy menu; kill types show the
// marks of CS2's kill feed (lib/themeArt.js killIcon) instead of their names.

state.hl = {
  items: null,
  matches: null,
  loading: false,
  stackBusy: false,
  error: null,
  parsed: 0,
  total: 0,
  q: '',
  weapons: new Set(),
  stars: 0,
  tags: new Set(),
  maps: new Set(),
  bannedMaps: new Set(),
  side: 'all',
  hsOnly: false,
  notClipped: false,
  sort: 'score',
  demo: null,
  limit: 60,
  queue: new Map(),
  director: false,
  presetCatalog: null,
  presetsLoading: false,
  presetsError: null,
  presetByKey: new Map(),
  defaultPresetId: 'pov-only',
  directorEditing: null,
  directorEditorError: '',
  directorSaving: false
};

const hlRating = hl => HighlightRating.starsForScore(hl.score);
const hlTag = tag => (tag.type === 'clutch' ? 'Clutch' : tag.label);
// Search haystack is immutable per queue item; compute once so typing/filtering does not join and
// lowercase every candidate's weapons/tags/kills again on each render.
const hlSearchCache = new WeakMap();
function hlSearchText(item) {
  let text = hlSearchCache.get(item);
  if (text === undefined) {
    const hl = item.highlight,
      kills = hl.kills || [];
    text = [
      item.demo.name,
      item.demo.customName,
      item.player.name,
      item.map,
      mapName(item.map),
      hl.title,
      ...(hl.weapons || []),
      ...hl.tags.map(t => t.label),
      ...(hl.reviewFlags || []).map(f => f.summary || ''),
      ...kills.flatMap(k => [k.victim, k.weapon])
    ]
      .join(' ')
      .toLowerCase();
    hlSearchCache.set(item, text);
  }
  return text;
}

// The kill feed's marks: [source, file] per special kill, shown as icons.
const HL_MARKS = {
  headshot: ['kill', 'icon_headshot'],
  noscope: ['kill', 'noscope'],
  wallbang: ['kill', 'penetrate'],
  smoke: ['kill', 'smoke_kill'],
  blind: ['kill', 'blind_kill'],
  jumpshot: ['kill', 'inairkill'],
  knife: ['weapon', 'knife'],
  zeus: ['weapon', 'taser'],
  // CS2's kill feed has no mark for these, so they get our own in the same flat white style.
  flick: [
    'svg',
    '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="15" cy="12" r="6"/><path d="M15 3v3M15 18v3M24 12h-3M1 8h6M0 12h4M1 16h6"/></g><circle cx="15" cy="12" r="1.8"/>'
  ],
  fastReaction: ['svg', '<path d="M13.5 1 4 13.5h6.2L8.5 23 20 9.8h-6.6z"/>'],
  lucky: [
    'svg',
    '<path fill-rule="evenodd" transform="rotate(-14 6.75 8.25)" d="M3.3 2.5h6.9a2.3 2.3 0 0 1 2.3 2.3v6.9a2.3 2.3 0 0 1-2.3 2.3H3.3A2.3 2.3 0 0 1 1 11.7V4.8a2.3 2.3 0 0 1 2.3-2.3zM2.73 5.72a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0zM7.78 10.78a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0z"/><path fill-rule="evenodd" transform="rotate(8 17 16.5)" d="M13.4 10.5h7.2a2.4 2.4 0 0 1 2.4 2.4v7.2a2.4 2.4 0 0 1-2.4 2.4h-7.2a2.4 2.4 0 0 1-2.4-2.4v-7.2a2.4 2.4 0 0 1 2.4-2.4zM12.68 13.74a1.56 1.56 0 1 0 3.12 0a1.56 1.56 0 1 0-3.12 0zM15.44 16.5a1.56 1.56 0 1 0 3.12 0a1.56 1.56 0 1 0-3.12 0zM18.2 19.26a1.56 1.56 0 1 0 3.12 0a1.56 1.56 0 1 0-3.12 0z"/>'
  ],
  // A collateral as CS2 would draw it: its headshot mark twice, one bullet through both heads.
  collateral: ['kill', 'icon_headshot', 2]
};
const HL_FLAG_KEYS = {
  'No-scope': 'noscope',
  Wallbang: 'wallbang',
  'Through smoke': 'smoke',
  'While blind': 'blind',
  Jumpshot: 'jumpshot',
  Flick: 'flick',
  'Fast reaction': 'fastReaction',
  Lucky: 'lucky'
};
const HL_FLAG_LABELS = Object.fromEntries(Object.entries(HL_FLAG_KEYS).map(([label, key]) => [key, label]));
const killIconUrls = new Map();
// A kill feed mark with its name as tooltip; the name itself when there's no icon (or no CS2 install).
function hlMark(key, label, fallbackText = true) {
  const art = HL_MARKS[key];
  if (!art) return fallbackText ? h('span', { class: 'hl-mark-text' }, label) : null;
  if (art[0] === 'weapon') return h('span', { class: 'hl-mark', title: label }, weaponIcon(art[1]));
  if (art[0] === 'svg')
    return h(
      'span',
      { class: 'hl-mark', title: label },
      icon(art[1], `class="hl-mark-img" fill="currentColor" role="img" aria-label="${label}"`)
    );
  const el = h('span', { class: `hl-mark${art[2] > 1 ? ' hl-mark-multi' : ''}`, title: label });
  const imgs = Array.from({ length: art[2] || 1 }, (_, i) => h('img', { class: 'hl-mark-img', alt: i ? '' : label }));
  if (!killIconUrls.has(art[1]))
    killIconUrls.set(
      art[1],
      api
        .artKillIcon(art[1])
        .then(f => (f ? api.fileUrl(f) : null))
        .catch(() => null)
    );
  killIconUrls.get(art[1]).then(u => {
    if (u)
      imgs.forEach(img => {
        img.src = u;
      });
    else if (fallbackText) el.replaceWith(h('span', { class: 'hl-mark-text' }, label));
    else el.remove();
  });
  el.append(...imgs);
  return el;
}
// Short words next to the kill-type icons in the filter, so the icon is never the only cue.
const HL_CHIP_WORDS = {
  noscope: 'No-scope',
  wallbang: 'Wallbang',
  smoke: 'Smoke',
  blind: 'Blind',
  jumpshot: 'Jump',
  knife: 'Knife',
  zeus: 'Zeus',
  flick: 'Flick',
  fastReaction: 'Fast',
  lucky: 'Lucky',
  collateral: 'Collateral'
};
const HL_TAG_TIPS = {
  'First-shot hit': 'At least one kill in this moment began with a first shot that hit an enemy.',
  'First-shot kill': 'A kill was scored with the first shot of a burst.',
  'First-shot headshot': 'A kill was scored with a first-shot headshot.',
  'First-bullet kill': 'A kill was scored with the first bullet of a spray.',
  'First-bullet headshot': 'A kill was scored with a first-bullet headshot.',
  'Fast reaction': 'A kill followed a fast reaction to an enemy appearing (under 200 ms).',
  Flick: 'A kill needed a large crosshair movement onto the target.',
  Wallbang: 'A kill went through a wall or solid object.',
  'Through smoke': 'A kill went through smoke.',
  'While blind': 'A kill was scored while flashed.',
  'Low HP': 'A kill was scored at 40 HP or below.',
  'Critical HP': 'A kill was scored at 25 HP or below.',
  'Bomb pressure': 'A kill was scored while the bomb timer was low.',
  'Spray transfer': 'A spray moved from one enemy to another.',
  'Long range': 'A kill was scored from long range.',
  Outnumbered: 'A kill was scored while your team had fewer players alive.',
  'Last alive': 'A kill was scored as the last player alive on your team.',
  'Round-winning kill': 'A kill secured the round.',
  'Opening kill': 'A kill opened the round.',
  'Closing kill': 'A kill ended the round.',
  Retake: 'A kill was part of a retake after the bomb was planted.',
  'Post-plant': 'A kill happened after the bomb was planted.',
  'Review flag': 'Local-pool review flag: aligned timing/snap/aim-lock signals worth a look. Not proof.',
  'Fast reaction flag': 'Review flag with a very fast reaction signal.',
  'Snap aim flag': 'Review flag with snap kinematics.',
  'Aim-lock flag': 'Review flag with low head error / steady aim-lock kinematics.',
  'Mouse mismatch flag': 'Review flag with more view turn than recorded mouse movement.'
};
const hlTagTitle = (t, kills) => t?.title || tagTitle(t, kills) || HL_TAG_TIPS[t.label] || t.label;
const tagMark = (t, fallbackText = true) => hlMark(t.type === 'special' ? t.key : null, t.label, fallbackText);
// One kill as CS2's kill feed draws it: blind mark, gun, jump/no-scope/wallbang/smoke, headshot, then our own marks.
const FEED_MID = ['jumpshot', 'noscope', 'wallbang', 'smoke'],
  FEED_OWN = ['flick', 'fastReaction', 'lucky'];
function killFeedParts(k) {
  const has = new Set((k.flags || []).map(f => HL_FLAG_KEYS[f]).filter(Boolean));
  const mark = key => (has.has(key) ? hlMark(key, HL_FLAG_LABELS[key]) : null);
  // Knife and Zeus kills need no mark: the gun icon already is the knife or the taser.
  return {
    before: [mark('blind')],
    after: [...FEED_MID.map(mark), k.headshot ? hlMark('headshot', 'Headshot') : null, ...FEED_OWN.map(mark)]
  };
}

async function loadHighlights() {
  const st = state.hl;
  if (st.loading) return;
  const who = state.who,
    request = (st.request = (st.request || 0) + 1);
  st.who = who;
  st.loading = true;
  st.error = null;
  // With an existing rendered page, don't rebuild twice (loading state then result); the visible
  // cards stay interactive while the local queue refreshes. Only initial/director views paint the spinner.
  const hadItems = Array.isArray(st.items) && !st.director;
  if (!hadItems) renderHighlights(false);
  const refreshBtn = document.querySelector('#view-highlights .hl-refresh-btn');
  if (refreshBtn) refreshBtn.disabled = true;
  try {
    const data = await api.highlightQueue(who || undefined);
    if (st.request !== request) return;
    st.items = data.items;
    st.matches = data.matches || [];
    // Refresh queued metadata without losing selections hidden by filters or removed matches.
    for (const item of st.items) if (st.queue.has(hlQueueKey(item))) st.queue.set(hlQueueKey(item), item);
    st.parsed = data.parsed;
    st.total = data.total;
    $('#hlCount').textContent = String(st.items.length);
  } catch (e) {
    if (st.request === request) st.error = e.message;
  } finally {
    if (st.request !== request) return;
    st.loading = false;
    const btn = document.querySelector('#view-highlights .hl-refresh-btn');
    if (btn) btn.disabled = false;
    if (state.view === 'highlights') renderHighlights(false);
  }
}

// Clips recorded from the candidate path carry candidateId; matching only round/player would mark
// every candidate in a round as clipped now that one round can have several moments.
function hlClipKey(demo, candidate) {
  return JSON.stringify([demo, candidate]);
}
function hlClipKeys() {
  const keys = new Set();
  for (const c of state.clips || []) {
    if (c.kind !== 'clip' || !c.candidateId) continue;
    keys.add(hlClipKey(c.demoId || null, c.candidateId));
  }
  return keys;
}
function hlIsClipped(item, keys) {
  return keys.has(hlClipKey(item.demo.id, item.highlight.id));
}

async function openHighlight(item) {
  const demo = state.demos.find(d => d.id === item.demo.id);
  if (!demo) return toast('This match is no longer in your demo folders. Refresh your matches.', 'error');
  await openDemo(demo, item.player.steamid, 'highlights');
  // A user may have navigated to a different match while analysis was running.
  if (state.view !== 'matches' || state.demo?.id !== demo.id || state.tab !== 'highlights') return;
  if (!state.analysis) return;
  const index = (state.analysis.highlights || []).findIndex(hl => hl.id === item.highlight.id);
  if (index < 0) return toast('This highlight changed. Refresh Highlights to see the current results.');
  state.selected.clear();
  state.selected.add(item.highlight.id);
  renderDetail();
  $('#detail').querySelectorAll('.hl')[index]?.scrollIntoView({ block: 'center' });
}

// Opens a flagged event directly in the 2D replay at its appearance tick (same match/POV flow).
async function openFlagReplay(item, flag) {
  const demo = state.demos.find(d => d.id === item.demo.id);
  if (!demo) return toast('This match is no longer in your demo folders. Refresh your matches.', 'error');
  const tick = flag?.appearanceTick ?? flag?.tick;
  await openDemo(demo, item.player.steamid, 'radar');
  if (state.view !== 'matches' || state.demo?.id !== demo.id || !state.analysis) return;
  if (Number.isFinite(tick)) showInReplay(item.player.steamid, tick);
}

// The buy menu's guns (scenarios.js BUY_COLS) as weapon filters: fire kills are all 'inferno' in demos.
const HL_BUY_SKIP = new Set(['kevlar', 'assaultsuit', 'defuser', 'flashbang', 'decoy', 'incgrenade']);
const hlBuyCols = () =>
  BUY_COLS.map(([name, , items]) => [
    name,
    items
      .filter(([k]) => !HL_BUY_SKIP.has(k))
      .map(([k, label]) => (k === 'molotov' ? ['inferno', 'Molotov / Incendiary', 'molotov'] : [k, label, k]))
  ]);
const hlCodes = hl => new Set((hl.kills || []).map(k => k.code).filter(Boolean));

function weaponBuyMenu({ picked, counts, unit, subtitle, onDone, onChange = () => {} }) {
  const root = h('div', { class: 'buy hl-buy', tabindex: '-1' });
  const done = () => closeModal(onDone);
  const paint = () => {
    const scrolls = [...root.querySelectorAll('.buy-scroll')].map(el => el.scrollTop);
    root.replaceChildren(
      h(
        'div',
        { class: 'buy-cols' },
        ...hlBuyCols().map(([name, items], ci) =>
          h(
            'section',
            { class: 'buy-col' },
            h('h3', {}, h('span', { class: 'buy-col-n' }, ci + 1), name),
            h(
              'div',
              { class: 'buy-scroll', role: 'group', 'aria-label': name },
              ...items.map(([k, label, art], ri) => {
                const n = counts.get(k) || 0,
                  on = picked.has(k);
                return h(
                  'button',
                  {
                    class: 'buy-item' + (on ? ' owned' : '') + (n ? '' : ' off'),
                    'aria-pressed': String(on),
                    'aria-disabled': String(!n && !on),
                    title: n ? label : `No ${unit}s with the ${label}`,
                    onclick: () => {
                      if (!n && !on) return;
                      on ? picked.delete(k) : picked.add(k);
                      onChange();
                      paint();
                    }
                  },
                  h('span', { class: 'buy-slot' }, ri + 1),
                  h('span', { class: 'buy-name' }, label),
                  weaponIcon(art),
                  h('span', { class: 'buy-price' }, n ? `${n} ${unit}${n > 1 ? 's' : ''}` : '—')
                );
              })
            )
          )
        )
      ),
      h(
        'footer',
        { class: 'buy-foot' },
        h('span', { class: 'buy-picked' }, picked.size ? `${picked.size} picked` : 'Any weapon'),
        h('span', { class: 'buy-hint' }, subtitle),
        h('span', { class: 'spacer' }),
        h(
          'button',
          {
            class: 'buy-btn',
            disabled: !picked.size,
            onclick: () => {
              picked.clear();
              paint();
            }
          },
          'Clear'
        ),
        h('button', { class: 'buy-btn go', onclick: done }, h('kbd', {}, 'Enter'), 'Done')
      )
    );
    root.querySelectorAll('.buy-scroll').forEach((el, i) => {
      el.scrollTop = scrolls[i] || 0;
    });
  };
  root.addEventListener('keydown', e => {
    if (e.key === 'Escape' || e.key === 'Enter') {
      e.preventDefault();
      done();
    }
  });
  paint();
  modal(root, { wide: true, onClose: onDone }).classList.add('buy-modal');
  root.focus();
}

function hlWeaponMenu() {
  const st = state.hl,
    counts = new Map();
  for (const { highlight } of st.items || []) for (const c of hlCodes(highlight)) counts.set(c, (counts.get(c) || 0) + 1);
  weaponBuyMenu({
    picked: st.weapons,
    counts,
    unit: 'highlight',
    subtitle: 'Shows highlights with a kill from any picked weapon',
    onChange: () => {
      st.limit = 60;
    },
    onDone: () => renderHighlights(false)
  });
}

function weaponBuyButton(weapons, onclick) {
  const picked = [...weapons];
  const catalog = new Map(hlBuyCols().flatMap(([, items]) => items.map(([code, label, art]) => [code, { label, art }])));
  const selected = picked.map(code => catalog.get(code) || { label: code, art: code });
  const summary = selected.length ? selected.map(w => w.label).join(', ') : 'Any weapon';
  return h(
    'button',
    {
      class: `hl-weapons-btn ${picked.length ? 'set' : ''}`,
      type: 'button',
      onclick,
      title: selected.length ? `Change weapons: ${summary}` : 'Choose weapons',
      'aria-label': `Filter by weapon: ${summary}`,
      'aria-haspopup': 'dialog'
    },
    selected.length
      ? h(
          'span',
          { class: `hl-weapons-picked ${selected.length === 1 ? 'single' : ''}` },
          ...selected
            .slice(0, 3)
            .map(w => h('span', { class: 'hl-weapons-art', title: w.label, 'aria-hidden': 'true' }, weaponIcon(w.art))),
          selected.length === 1 ? h('span', { class: 'hl-weapons-name' }, selected[0].label) : null,
          selected.length > 3 ? h('small', { class: 'hl-weapons-more' }, `+${selected.length - 3}`) : null
        )
      : h(
          'span',
          { class: 'hl-weapons-empty' },
          icon(
            '<path d="M4 7h16M7 12h10M10 17h4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
            'aria-hidden="true"'
          ),
          'Any weapon'
        ),
    icon(
      '<path d="M7 10l5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
      'class="hl-weapons-chevron" aria-hidden="true"'
    )
  );
}

const hlQueueKey = item => RecordingDirector.queueKey(item);
const hlPresetFor = item => RecordingDirector.presetIdFor(state.hl, item);
// Adds the selected candidates of the open match page to the studio's persistent Clip queue.
// Returns how many were newly queued (an already queued candidate is replaced, not duplicated).
function hlQueueMatchHighlights(hls) {
  const st = state.hl,
    a = state.analysis,
    d = state.demo;
  if (!st || !a?.player?.steamid || !d || !Array.isArray(hls) || !hls.length) return 0;
  const demo = {
    id: d.id,
    path: d.path,
    name: d.name,
    customName: d.customName || null,
    date: d.date,
    mode: d.mode || d.summary?.mode || null,
    rounds: a.rounds ?? null
  };
  let added = 0;
  for (const highlight of hls) {
    const item = {
      demo,
      map: a.map,
      score: a.score || null,
      player: { steamid: a.player.steamid, name: a.player.name || a.player.steamid, person: null },
      highlight
    };
    const key = hlQueueKey(item);
    if (!st.queue.has(key)) {
      added++;
      if (st.presetByKey && !st.presetByKey.has(key))
        st.presetByKey.set(key, st.defaultPresetId || RecordingDirector.DEFAULT_PRESET_ID);
    }
    st.queue.set(key, item);
  }
  return added;
}
const hlResultWord = res => (res === 'w' ? 'Win' : res === 'l' ? 'Loss' : res === 'd' ? 'Draw' : '');
const hlItemResult = item => (item.score ? resultOf(item.score.mine, item.score.enemy) : null);

// Bundled radar art is the dependable map visual; the CS2 emblem loads over it when available.
function hlRadarImg(map) {
  const img = h('img', { class: 'hl-radar-img', src: `radar/${map}.png`, alt: '', draggable: 'false' });
  img.addEventListener('error', () => img.remove());
  return img;
}
function hlMapArt(map) {
  return h('span', { class: 'hl-map-art', 'aria-hidden': 'true', style: { '--c': mapColor(map) } }, hlRadarImg(map));
}

function hlMatchSummary(all) {
  const matches = new Map();
  for (const item of all) {
    const entry = matches.get(item.demo.id) || {
      id: item.demo.id,
      demo: item.demo,
      map: item.map,
      score: item.score,
      count: 0
    };
    entry.count++;
    matches.set(item.demo.id, entry);
  }
  return [...matches.values()].sort((a, b) => new Date(b.demo.date) - new Date(a.demo.date));
}

function hlMatchStrip(all, matches, st, change) {
  if (!matches.length) return null;
  const selected = st.demo;
  return h(
    'section',
    { class: 'hl-match-strip', 'aria-label': 'Matches' },
    h(
      'div',
      { class: 'hl-match-strip-head' },
      h(
        'div',
        { class: 'hl-match-strip-title' },
        h('h3', {}, 'Matches'),
        h('span', {}, `${matches.length} match${matches.length === 1 ? '' : 'es'} · ${all.length} highlight${all.length === 1 ? '' : 's'}`)
      ),
      selected ? h('button', { class: 'link-btn', type: 'button', onclick: () => change({ demo: null }) }, 'Show all matches') : null
    ),
    h(
      'div',
      { class: 'hl-match-list' },
      h(
        'button',
        {
          class: `hl-match-card hl-match-all ${!selected ? 'on' : ''}`,
          type: 'button',
          'aria-pressed': String(!selected),
          onclick: () => change({ demo: null })
        },
        h('span', { class: 'hl-match-all-art', 'aria-hidden': 'true' }, icon(PICK_ICONS.star)),
        h(
          'span',
          { class: 'hl-match-info' },
          h('b', {}, 'All matches'),
          h('span', { class: 'hl-match-meta' }, `${all.length} highlight${all.length === 1 ? '' : 's'}`),
          h('small', {}, `${matches.length} match${matches.length === 1 ? '' : 'es'}`)
        ),
        h('span', { class: 'hl-match-count' }, all.length)
      ),
      ...matches.map(m => {
        const res = hlItemResult(m),
          on = selected === m.id,
          score = m.score ? `${m.score.mine}:${m.score.enemy}` : null;
        return h(
          'button',
          {
            class: `hl-match-card ${on ? 'on' : ''}`,
            type: 'button',
            'aria-pressed': String(on),
            style: { '--c': mapColor(m.map) },
            title: `${mapName(m.map)} · ${fmtShort(m.demo.date)}${score ? ` · ${score}` : ''}`,
            onclick: () => change({ demo: on ? null : m.id })
          },
          h('span', { class: 'hl-match-art', 'aria-hidden': 'true' }, hlRadarImg(m.map)),
          h(
            'span',
            { class: 'hl-match-info' },
            h(
              'span',
              { class: 'hl-match-top' },
              h('b', {}, mapName(m.map)),
              res ? h('span', { class: `hl-result r-${res}`, title: hlResultWord(res) }, res === 'w' ? 'W' : res === 'l' ? 'L' : 'D') : null
            ),
            h('span', { class: 'hl-match-meta' }, `${fmtShort(m.demo.date)}${score ? ` · ${score}` : ''}`),
            h('small', {}, `${m.count} highlight${m.count === 1 ? '' : 's'}${m.demo.rounds ? ` · ${m.demo.rounds} rounds` : ''}`)
          ),
          h('span', { class: 'hl-match-count' }, m.count)
        );
      })
    )
  );
}

function hlSaveStack(demoId, players) {
  const st = state.hl;
  if (st.stackBusy) return;
  st.stackBusy = true;
  api
    .setMatchStack(demoId, players)
    .then(() => {
      st.stackBusy = false;
      return loadHighlights();
    })
    .catch(e => {
      st.stackBusy = false;
      toast(e.message, 'error');
      if (state.view === 'highlights') renderHighlights(false);
    });
}

function hlStackPicker(match) {
  if (!match || !match.participants?.length) return null;
  const anchor = state.who || state.env?.mySteamId || null;
  const selected = new Set(match.effectiveStack || []);
  const participants = [...match.participants].sort((a, b) => (a.team || 'Z').localeCompare(b.team || 'Z') || a.name.localeCompare(b.name));
  const est = anchor ? PartyEstimate.forMatch({ profileMatches: shownProfile()?.matches || [], participants, anchorId: anchor }) : null;
  const suggested = est && est.players.length > 1 ? est.players : null;
  const saved = (match.savedStack || []).length > 0;
  const busy = !!state.hl.stackBusy;
  const apply = players => {
    if (!busy) hlSaveStack(match.id, players);
  };
  const toggle = p => {
    if (busy) return;
    const next = new Set(selected);
    if (next.has(p.steamid)) {
      if (next.size === 1) return; // at least one player stays visible; use Just me to reset
      next.delete(p.steamid);
    } else next.add(p.steamid);
    apply([...next]);
  };
  const action = (label, players, cls = '') =>
    h('button', { class: `btn hl-stack-action ${cls}`, type: 'button', disabled: busy, onclick: () => apply(players) }, label);
  const chip = p => {
    const on = selected.has(p.steamid);
    const count = est?.together?.get(p.steamid) || 0;
    return h(
      'button',
      {
        class: `hl-stack-pick ${on ? 'on' : ''}`,
        type: 'button',
        'aria-pressed': String(on),
        disabled: busy,
        title: count ? `${p.name}: ${count} matches together with ${anchor}` : p.name,
        onclick: () => toggle(p)
      },
      avatar(p.name, p.steamid, 'sm'),
      h('span', { class: 'hl-stack-name' }, p.name),
      p.steamid === anchor ? h('small', { class: 'hl-stack-you' }, 'You') : null,
      count >= PartyEstimate.THRESHOLD ? h('small', { class: 'hl-stack-count' }, `${count} together`) : null
    );
  };
  const groups = new Map();
  for (const p of participants) {
    const key = p.team || '';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  return h(
    'section',
    { class: 'hl-stack-panel', 'aria-label': 'Stack for this match' },
    h(
      'div',
      { class: 'hl-stack-head' },
      h(
        'div',
        { class: 'hl-stack-title' },
        h('b', {}, 'Stack for this match'),
        h('span', {}, `${selected.size} selected · ${participants.length} players`)
      ),
      h(
        'div',
        { class: 'hl-stack-actions' },
        suggested ? action(`Suggested stack (${suggested.length})`, suggested, 'hl-stack-suggest') : null,
        anchor && participants.some(p => p.steamid === anchor) ? action('Just me', [anchor]) : null,
        saved ? action('Reset', []) : null
      )
    ),
    h(
      'div',
      { class: 'hl-stack-groups' },
      ...[...groups.entries()].map(([team, list]) =>
        h(
          'div',
          { class: 'hl-stack-group' },
          team ? h('span', { class: 'hl-stack-team' }, sideTag(team, team)) : null,
          h('div', { class: 'hl-stack-chips' }, ...list.map(chip))
        )
      )
    ),
    h(
      'div',
      { class: 'hl-stack-hint' },
      suggested && selected.size > 1
        ? 'Suggested from teammates on your side in 3+ of your matches. Click players to edit the stack.'
        : suggested
          ? 'Estimated: teammates on your side in 3+ of your matches count as your party. Pick one or edit the stack.'
          : 'Pick the players in your stack for this match. Saved locally for this match.'
    )
  );
}

// Update just the toggled card, queue bar and count instead of rebuilding the whole studio (every
// queue click used to re-render all cards and DOM nodes, costing a ~50 ms long task per click).
function hlSyncQueueUI(item, queued) {
  const st = state.hl,
    view = $('#view-highlights');
  if (!view || st.director || state.view !== 'highlights') return false;
  const key = hlQueueKey(item);
  const card = [...view.querySelectorAll('.hl-card')].find(el => el.dataset.hlKey === key);
  if (!card) return false;
  card.classList.toggle('queued', queued);
  const mapLabel = mapName(item.map),
    round = item.highlight.round;
  for (const btn of card.querySelectorAll('.hl-card-pick')) {
    btn.setAttribute('aria-pressed', String(queued));
    btn.title = queued ? 'Remove from clip queue' : 'Add to clip queue';
    btn.setAttribute('aria-label', `${queued ? 'Remove from' : 'Add to'} clip queue: ${mapLabel}, round ${round}, ${item.player.name}`);
  }
  const statusBtn = card.querySelector('.hl-queue-status');
  if (statusBtn) {
    statusBtn.classList.toggle('on', queued);
    statusBtn.setAttribute('aria-pressed', String(queued));
    statusBtn.replaceChildren(icon(queued ? ICONS.check : PLUS), trText(queued ? 'Queued' : 'Add to queue'));
  }
  const oldBar = view.querySelector('.hl-queue');
  if (oldBar) oldBar.replaceWith(hlQueueBar());
  const stat = view.querySelectorAll('.hl-summary-stat b')[3];
  if (stat) stat.textContent = String(st.queue.size);
  return true;
}

function hlToggleQueue(item) {
  const st = state.hl,
    queue = st.queue,
    key = hlQueueKey(item);
  let queued;
  if (queue.has(key)) {
    queue.delete(key);
    st.presetByKey?.delete(key);
    queued = false;
  } else {
    queue.set(key, item);
    if (st.presetByKey && !st.presetByKey.has(key))
      st.presetByKey.set(key, st.defaultPresetId || RecordingDirector.DEFAULT_PRESET_ID);
    queued = true;
  }
  if (!hlSyncQueueUI(item, queued)) renderHighlights(false);
}

function hlRecordQueue() {
  if (state.recording || state.recordStarting || !state.hl.queue.size) return;
  const queued = [...state.hl.queue.values()];
  const byHighlight = new Map(queued.map(item => [item.highlight, item]));
  const clipped = hlClipKeys();
  confirmRecord(
    queued.map(item => item.highlight),
    {
      demoCount: new Set(queued.map(item => item.demo.id)).size,
      isClipped: hl => hlIsClipped(byHighlight.get(hl), clipped),
      itemsFor: hls =>
        hls.map(hl => {
          const item = byHighlight.get(hl);
          return {
            demoPath: item.demo.path,
            candidateId: hl.id,
            steamid: item.player.steamid,
            presetId: hlPresetFor(item)
          };
        }),
      onStarted: hls => {
        for (const hl of hls) {
          const key = hlQueueKey(byHighlight.get(hl));
          state.hl.queue.delete(key);
          state.hl.presetByKey?.delete(key);
        }
        if (state.view === 'highlights') renderHighlights(false);
      }
    }
  );
}

function hlQueueBar() {
  const queued = [...state.hl.queue.values()];
  const matches = new Set(queued.map(item => item.demo.id)).size;
  const players = new Set(queued.map(item => item.player.steamid)).size;
  return h(
    'div',
    { class: `hl-queue ${queued.length ? 'has-items' : ''}` },
    h(
      'details',
      {
        class: 'hl-queue-list',
        open: state.hl.queueOpen,
        ontoggle: e => {
          state.hl.queueOpen = e.currentTarget.open;
        }
      },
      h(
        'summary',
        {},
        h('span', { class: 'hl-queue-ico', 'aria-hidden': 'true' }, icon(PICK_ICONS.star)),
        h('span', { class: 'hl-queue-title' }, 'Clip queue'),
        h('span', { class: 'hl-queue-count' }, String(queued.length)),
        queued.length
          ? h(
              'span',
              { class: 'hl-queue-meta' },
              `${matches} match${matches === 1 ? '' : 'es'} · ${players} player${players === 1 ? '' : 's'}`
            )
          : h('span', { class: 'hl-queue-hint' }, 'Select highlights below to build a recording queue')
      ),
      queued.length
        ? h(
            'div',
            { class: 'hl-queue-items' },
            ...queued.map(item =>
              h(
                'div',
                { class: 'hl-queue-row' },
                mapThumb(item.map),
                avatar(item.player.name, item.player.steamid, 'sm'),
                h(
                  'span',
                  { class: 'hl-queue-row-text' },
                  h('b', {}, `${mapName(item.map)} · R${item.highlight.round} · ${item.player.name}`),
                  h(
                    'small',
                    {},
                    `${fmtShort(item.demo.date)}${item.score ? ` · ${item.score.mine}:${item.score.enemy}` : ''}${item.demo.customName ? ` · ${item.demo.customName}` : ''}`
                  ),
                  typeof CommunityBaselineUI !== 'undefined' ? CommunityBaselineUI.flagBadge(item.highlight) : null
                ),
                h(
                  'button',
                  {
                    class: 'btn hl-queue-preview',
                    type: 'button',
                    title: trKey('recordingDirector.preview_title'),
                    'aria-label': `${trKey('recordingDirector.preview_title')}: ${mapName(item.map)} · R${item.highlight.round}`,
                    onclick: () => ClipPreviewUI.open({ item, presetId: hlPresetFor(item) })
                  },
                  icon(ICONS.play),
                  trKey('recordingDirector.preview')
                ),
                h(
                  'button',
                  {
                    class: 'icon-btn',
                    type: 'button',
                    title: 'Remove from queue',
                    'aria-label': `Remove ${mapName(item.map)} round ${item.highlight.round} from queue`,
                    onclick: () => hlToggleQueue(item)
                  },
                  icon(ICONS.x)
                )
              )
            )
          )
        : null
    ),
    h('span', { class: 'spacer' }),
    h(
      'button',
      {
        class: 'btn',
        type: 'button',
        disabled: !queued.length,
        onclick: () => {
          state.hl.queue.clear();
          state.hl.presetByKey?.clear();
          renderHighlights(false);
        }
      },
      'Clear queue'
    ),
    h(
      'button',
      {
        class: `btn ${queued.length ? 'primary' : ''}`,
        type: 'button',
        disabled: !queued.length || !!state.recording || !!state.recordStarting,
        onclick: hlRecordQueue
      },
      icon(ICONS.rec),
      `Record queue (${queued.length})`
    )
  );
}

function hlCard(item) {
  const hl = item.highlight,
    kills = hl.kills || [],
    rating = hlRating(hl),
    queued = state.hl.queue.has(hlQueueKey(item)),
    score = item.score,
    res = hlItemResult(item),
    flagged = typeof CommunityBaselineUI !== 'undefined' ? CommunityBaselineUI.flagClass(hl) : '';
  return h(
    'article',
    { class: `dcard hl-card ${queued ? 'queued' : ''} ${flagged}`, 'data-hl-key': hlQueueKey(item) },
    h(
      'button',
      {
        class: 'hl-card-pick',
        type: 'button',
        title: queued ? 'Remove from clip queue' : 'Add to clip queue',
        'aria-pressed': String(queued),
        'aria-label': `${queued ? 'Remove from' : 'Add to'} clip queue: ${mapName(item.map)}, round ${hl.round}, ${item.player.name}`,
        onclick: () => hlToggleQueue(item)
      },
      h(
        'div',
        { class: 'hl-card-banner', style: { '--c': mapColor(item.map) } },
        hlMapArt(item.map),
        h(
          'div',
          { class: 'hl-card-banner-main' },
          h(
            'div',
            { class: 'hl-card-banner-top' },
            mapThumb(item.map),
            h(
              'div',
              { class: 'hl-card-title' },
              h(
                'div',
                { class: 'hl-card-map-row' },
                h('b', { class: 'hl-card-mapname' }, mapName(item.map)),
                item.demo.mode ? h('span', { class: 'hl-mode' }, item.demo.mode) : null,
                sideTag(hl.side)
              ),
              h(
                'div',
                { class: 'hl-card-meta' },
                h('span', {}, fmtShort(item.demo.date)),
                score ? h('span', { class: 'hl-meta-sep', 'aria-hidden': 'true' }, '·') : null,
                score ? h('span', { class: `hl-card-score score-${res}` }, `${score.mine}:${score.enemy}`) : null,
                res ? h('span', { class: `hl-result r-${res}`, title: hlResultWord(res) }, hlResultWord(res)) : null,
                item.demo.rounds ? h('span', { class: 'hl-meta-sep', 'aria-hidden': 'true' }, '·') : null,
                item.demo.rounds ? h('span', {}, `${item.demo.rounds} rounds`) : null
              )
            ),
            h(
              'span',
              { class: 'hl-card-stars', title: hlScoreTitle(hl) },
              typeof CommunityBaselineUI !== 'undefined' ? CommunityBaselineUI.flagBadge(hl) : null,
              starRow(rating)
            )
          ),
          h(
            'div',
            { class: 'hl-card-banner-bottom' },
            h('span', { class: 'hl-round-badge' }, h('small', {}, 'ROUND'), h('b', {}, hl.round)),
            h('span', { class: 'hl-card-player' }, avatar(item.player.name, item.player.steamid, 'sm'), item.player.name),
            item.demo.customName ? h('span', { class: 'hl-card-file', title: item.demo.name }, item.demo.customName) : null
          )
        )
      ),
      h(
        'div',
        { class: 'hl-card-body' },
        h('div', { class: 'hl-card-summary' }, hl.summary || hl.title),
        hl.reasons?.length
          ? h('div', { class: 'hl-card-reasons', title: hl.reasons.join(' · ') }, hl.reasons.slice(0, 3).join(' · '))
          : null,
        h(
          'div',
          { class: 'hl-card-tags' },
          ...hl.tags.map(t => {
            const hasMark = t.type === 'special' && !!HL_MARKS[t.key];
            return h(
              'span',
              { class: `hl-tag ${hasMark ? 'hl-tag-mark' : 'hl-tag-word'}`, title: hlTagTitle(t, kills.length) },
              hasMark ? tagMark(t, false) : null,
              h('span', { class: 'hl-tag-label' }, tagLabel(t, kills.length))
            );
          })
        ),
        h(
          'div',
          { class: 'hl-feed' },
          ...kills.map(k => {
            const f = killFeedParts(k);
            return h(
              'div',
              { class: 'hl-feed-row' },
              ...f.before,
              h('span', { class: 'hl-feed-gun', title: k.weapon }, weaponIcon(k.code || 'knife')),
              ...f.after,
              h('span', { class: `hl-feed-victim side-${hl.side === 'T' ? 'CT' : 'T'}` }, k.victim)
            );
          })
        ),
        typeof CommunityBaselineUI !== 'undefined' ? CommunityBaselineUI.flagEvidence(hl) : null,
        h(
          'div',
          { class: 'hl-card-stats' },
          h('span', {}, `${kills.length} kill${kills.length === 1 ? '' : 's'} · ${fmtDur(hl.duration)}`),
          hl.weapons?.length ? h('span', { class: 'hl-card-weapons' }, hl.weapons.slice(0, 3).join(' · ')) : null,
          hl.segmentCount > 1 ? h('span', {}, `${hl.segmentCount} cuts`) : null
        )
      )
    ),
    h(
      'div',
      { class: 'hl-card-foot' },
      h(
        'button',
        {
          class: `hl-queue-status ${queued ? 'on' : ''}`,
          type: 'button',
          'aria-pressed': String(queued),
          onclick: () => hlToggleQueue(item)
        },
        queued ? icon(ICONS.check) : icon(PLUS),
        queued ? 'Queued' : 'Add to queue'
      ),
      typeof CommunityBaselineUI !== 'undefined' ? CommunityBaselineUI.flagReplayButton(hl, { studioItem: item }) : null,
      h(
        'button',
        {
          class: 'hl-open',
          type: 'button',
          onclick: e => {
            e.stopPropagation();
            openHighlight(item);
          }
        },
        'Match page →'
      )
    )
  );
}

let hlSearchTimer = 0;
function renderHighlights(check = true) {
  const st = state.hl,
    view = $('#view-highlights');
  if (st.who !== state.who) {
    st.request = (st.request || 0) + 1;
    st.loading = false;
    st.items = null;
    st.who = state.who;
    check = true;
  }
  // Each visit reads the list again (new demos, player or detection rules); internal renders never fetch.
  // If a refresh is already in flight, keep the existing rendered DOM (it updates when the request
  // resolves) instead of rebuilding the whole studio again on rapid navigation.
  if (check && st.loading) {
    if (!view.childElementCount) renderHighlights(false);
    return;
  }
  if (check) {
    loadHighlights();
    return;
  }
  if (st.director) {
    renderContent(view, 'hl:director', RecordingDirector.render());
    navConsumePendingScroll();
    return;
  }
  const change = patch => {
    if (hlSearchTimer) {
      clearTimeout(hlSearchTimer);
      hlSearchTimer = 0;
    }
    Object.assign(st, patch);
    st.limit = 60;
    renderHighlights(false);
  };
  const all = st.items || [],
    tags = new Map(),
    mapCounts = new Map();
  for (const item of all) {
    const seenTags = new Set();
    for (const t of item.highlight.tags || []) {
      const key = hlTag(t);
      if (seenTags.has(key)) continue;
      seenTags.add(key);
      let e = tags.get(key);
      if (!e) tags.set(key, (e = { tag: t, n: 0 }));
      e.n++;
    }
    mapCounts.set(item.map, (mapCounts.get(item.map) || 0) + 1);
  }
  const matches = st.matches?.length ? st.matches : hlMatchSummary(all);
  if (!st.loading && st.demo && !matches.some(m => m.id === st.demo)) st.demo = null;
  const clipped = st.notClipped ? hlClipKeys() : null,
    q = st.q.trim().toLowerCase();
  let items = all.filter(item => {
    const hl = item.highlight,
      kills = hl.kills || [];
    if (st.demo && item.demo.id !== st.demo) return false;
    if (st.bannedMaps.has(item.map) || (st.maps.size && !st.maps.has(item.map))) return false;
    if (st.side !== 'all' && st.side !== hl.side) return false;
    if (st.weapons.size && ![...hlCodes(hl)].some(c => st.weapons.has(c))) return false;
    if (st.tags.size && !hl.tags.some(t => st.tags.has(hlTag(t)))) return false;
    if (st.hsOnly && (!kills.length || !kills.every(k => k.headshot))) return false;
    if (clipped && hlIsClipped(item, clipped)) return false;
    return !q || hlSearchText(item).includes(q);
  });
  const counts = [0, 0, 0, 0, 0, 0];
  for (const item of items) counts[hlRating(item.highlight)]++;
  if (st.stars) items = items.filter(item => hlRating(item.highlight) === st.stars);
  const dateMs = item => (typeof item.demo.date === 'number' ? item.demo.date : new Date(item.demo.date).getTime() || 0);
  items.sort((a, b) => {
    const byDate = dateMs(b) - dateMs(a);
    if (st.sort === 'match') return byDate || b.highlight.score - a.highlight.score;
    if (st.sort === 'date') return byDate || b.highlight.score - a.highlight.score;
    return b.highlight.score - a.highlight.score || byDate;
  });

  const group = (label, ...body) => h('section', { class: 'hl-group' }, h('h4', {}, label), ...body);
  const search = h('input', {
    id: 'hlSearch',
    type: 'search',
    value: st.q,
    placeholder: 'Victim, weapon, map, match…',
    'aria-label': 'Search highlights',
    // Typing filters the list without rebuilding the whole studio on every keystroke; the short
    // debounce keeps the input responsive and avoids dropping frames while typing.
    oninput: e => {
      st.q = e.target.value;
      if (!hlSearchTimer) {
        hlSearchTimer = setTimeout(() => {
          hlSearchTimer = 0;
          if (state.view === 'highlights' && !state.hl.director) {
            state.hl.limit = 60;
            renderHighlights(false);
          }
        }, 120);
      }
    }
  });
  const picker = h(
    'div',
    { class: `clip-stars-pick ${st.stars ? 'set' : ''}`, role: 'group', 'aria-label': 'Exact star rating' },
    ...[5, 4, 3, 2, 1].map(n =>
      h(
        'button',
        {
          type: 'button',
          class: n === st.stars ? 'on' : '',
          'aria-pressed': String(st.stars === n),
          title: `${n}-star highlights (${counts[n]}). Click again to clear.`,
          'aria-label': `${n} stars, ${counts[n]} highlights`,
          onclick: () => change({ stars: st.stars === n ? 0 : n })
        },
        `${n}★`,
        h('small', {}, counts[n])
      )
    )
  );
  const weaponsBtn = weaponBuyButton(st.weapons, hlWeaponMenu);
  const tagChips = h(
    'div',
    { class: 'hl-chips', title: 'Shows highlights with any picked kill type' },
    ...[...tags.values()]
      .sort((a, b) => b.n - a.n)
      .map(({ tag, n }) => {
        const key = hlTag(tag),
          on = st.tags.has(key);
        return h(
          'button',
          {
            class: `hl-chip ${on ? 'on' : ''}`,
            type: 'button',
            'aria-pressed': String(on),
            title: HL_TAG_TIPS[key] || key,
            onclick: () => {
              on ? st.tags.delete(key) : st.tags.add(key);
              change({});
            }
          },
          tag.type === 'clutch' ? h('span', { class: 'hl-mark-text' }, 'Clutch') : tagMark(tag),
          tag.type === 'special' && HL_CHIP_WORDS[tag.key] ? h('span', { class: 'hl-chip-word' }, HL_CHIP_WORDS[tag.key]) : null,
          h('small', {}, n)
        );
      })
  );
  const maps = [...mapCounts].sort((a, b) => b[1] - a[1] || mapName(a[0]).localeCompare(mapName(b[0])));
  const cycleMap = m => {
    if (st.maps.has(m)) {
      st.maps.delete(m);
      st.bannedMaps.add(m);
    } else if (st.bannedMaps.has(m)) st.bannedMaps.delete(m);
    else st.maps.add(m);
    change({});
  };
  const mapList = h(
    'div',
    { class: 'hl-maps' },
    h(
      'button',
      {
        class: `hl-map ${!st.maps.size && !st.bannedMaps.size ? 'on' : ''}`,
        type: 'button',
        onclick: () => change({ maps: new Set(), bannedMaps: new Set() })
      },
      h('span', { class: 'hl-map-all' }),
      'All maps',
      h('small', {}, all.length)
    ),
    ...maps.map(([m, n]) => {
      const selected = st.maps.has(m),
        banned = st.bannedMaps.has(m);
      const status = selected ? 'Selected' : banned ? 'Banned' : 'Any';
      return h(
        'button',
        {
          class: `hl-map ${selected ? 'on' : banned ? 'banned' : ''}`,
          type: 'button',
          'aria-label': `${mapName(m)}: ${status}. Click to ${selected ? 'ban' : banned ? 'reset' : 'select'}.`,
          title: `${status} · Click to ${selected ? 'ban' : banned ? 'reset' : 'select'}`,
          onclick: () => cycleMap(m)
        },
        mapEmblem(m, 'hl-map-emblem'),
        h('span', { class: 'hl-map-name' }, mapName(m)),
        selected || banned ? h('span', { class: 'hl-map-status', 'aria-hidden': 'true' }, selected ? '✓' : '⊘') : null,
        h('small', {}, n)
      );
    })
  );
  const sideEmblem = team =>
    h('img', { class: 'hl-team-emblem', src: `img/team-${team.toLowerCase()}.png`, alt: '', 'aria-hidden': 'true' });
  const sides = h(
    'div',
    { class: 'hl-seg', role: 'group', 'aria-label': 'Team filter' },
    ...[
      ['all', 'Both', 'Both teams'],
      ['T', 'T', 'Terrorists'],
      ['CT', 'CT', 'Counter-Terrorists']
    ].map(([v, l, label]) =>
      h(
        'button',
        {
          class: `${st.side === v ? 'on' : ''} ${v !== 'all' ? `side-${v}` : ''}`,
          type: 'button',
          title: label,
          'aria-label': label,
          'aria-pressed': String(st.side === v),
          onclick: () => change({ side: v })
        },
        v === 'all' ? h('span', { class: 'hl-team-pair', 'aria-hidden': 'true' }, sideEmblem('T'), sideEmblem('CT')) : sideEmblem(v)
      )
    )
  );
  const toggle = (key, label, mark) =>
    h(
      'button',
      {
        class: `hl-chip hl-icon-toggle ${st[key] ? 'on' : ''}`,
        type: 'button',
        'aria-label': label,
        'aria-pressed': String(st[key]),
        title: label,
        onclick: () => change({ [key]: !st[key] })
      },
      mark
    );
  const clearFilters = () =>
    change({
      q: '',
      weapons: new Set(),
      stars: 0,
      tags: new Set(),
      maps: new Set(),
      bannedMaps: new Set(),
      side: 'all',
      hsOnly: false,
      notClipped: false,
      demo: null
    });
  const active =
    q ||
    st.weapons.size ||
    st.tags.size ||
    st.stars ||
    st.maps.size ||
    st.bannedMaps.size ||
    st.side !== 'all' ||
    st.hsOnly ||
    st.notClipped ||
    st.demo;
  const side = h(
    'aside',
    { class: 'hl-side' },
    h(
      'div',
      { class: 'hl-side-head' },
      h('span', { class: 'hl-side-title' }, 'Filter highlights'),
      active ? h('button', { class: 'link-btn hl-clear', type: 'button', onclick: clearFilters }, 'Clear') : null
    ),
    search,
    group('Rating', picker),
    group('Weapon', weaponsBtn),
    tags.size ? group('Kill type', tagChips) : null,
    group('Side', sides),
    group(
      'Kills',
      h(
        'div',
        { class: 'hl-chips' },
        toggle('hsOnly', 'Headshots only', hlMark('headshot', 'Headshots only')),
        toggle(
          'notClipped',
          'Not clipped yet',
          icon(ICONS.film + '<path d="M2 2l20 20" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>', 'aria-hidden="true"')
        )
      )
    ),
    maps.length ? group('Map', mapList) : null
  );

  const currentMatch = st.demo ? matches.find(m => m.id === st.demo) : null;
  const shown = items.slice(0, st.limit);
  let body;
  if (st.loading && !st.items) body = h('div', { class: 'empty' }, spinner(28), h('h2', {}, 'Loading highlights…'));
  else if (!all.length && !matches.length)
    body = h(
      'div',
      { class: 'empty' },
      h('h2', {}, st.parsed < st.total ? 'Matches are still being parsed' : 'No highlights yet'),
      h(
        'div',
        {},
        st.parsed < st.total
          ? 'Refresh as parsing progresses to see new highlights.'
          : 'Highlights from parsed matches appear here. Check your match folders in Settings.'
      ),
      st.parsed >= st.total
        ? h('button', { class: 'btn', style: { marginTop: '18px' }, onclick: () => showView('settings') }, 'Open Settings')
        : null
    );
  else if (!items.length)
    body = h(
      'div',
      { class: 'empty' },
      h(
        'h2',
        {},
        currentMatch &&
          !q &&
          !st.weapons.size &&
          !st.tags.size &&
          !st.stars &&
          !st.maps.size &&
          !st.bannedMaps.size &&
          st.side === 'all' &&
          !st.hsOnly &&
          !st.notClipped
          ? 'No highlights for this stack'
          : 'No highlights match'
      ),
      h('div', {}, 'Try picking another stack or clearing a filter.'),
      active ? h('button', { class: 'btn', style: { marginTop: '16px' }, onclick: clearFilters }, 'Clear filters') : null
    );
  else if (st.sort === 'match') {
    const groups = new Map();
    for (const item of shown) {
      if (!groups.has(item.demo.id)) groups.set(item.demo.id, []);
      groups.get(item.demo.id).push(item);
    }
    body = h(
      'div',
      { class: 'hl-match-groups' },
      ...[...groups.values()].map(groupItems => {
        const first = groupItems[0],
          res = hlItemResult(first),
          score = first.score ? `${first.score.mine}:${first.score.enemy}` : null;
        return h(
          'section',
          { class: 'hl-match-group' },
          h(
            'div',
            { class: 'hl-match-group-head' },
            mapThumb(first.map),
            h(
              'div',
              { class: 'hl-match-group-title' },
              h(
                'div',
                { class: 'hl-match-group-name' },
                h('b', {}, mapName(first.map)),
                first.demo.mode ? h('span', { class: 'hl-mode' }, first.demo.mode) : null,
                res ? h('span', { class: `hl-result r-${res}`, title: hlResultWord(res) }, hlResultWord(res)) : null
              ),
              h(
                'div',
                { class: 'hl-match-group-meta' },
                `${fmtShort(first.demo.date)}${score ? ` · ${score}` : ''}${first.demo.rounds ? ` · ${first.demo.rounds} rounds` : ''}${first.demo.customName ? ` · ${first.demo.customName}` : ''}`
              )
            ),
            h('span', { class: 'hl-match-group-count' }, `${groupItems.length} highlight${groupItems.length === 1 ? '' : 's'}`),
            h('button', { class: 'btn hl-match-open', type: 'button', onclick: () => openHighlight(first) }, 'Open match')
          ),
          h('div', { class: 'hl-grid' }, ...groupItems.map(hlCard))
        );
      })
    );
  } else body = h('div', { class: 'hl-grid' }, ...shown.map(hlCard));

  const oldSide = view.querySelector('.hl-side');
  const sideTop = (oldSide && scrollMemory.get(oldSide)?.top) || 0;
  const pageNode = h(
    'div',
    { class: 'page hl-page' },
    side,
    h(
      'div',
      { class: 'hl-main' },
      h(
        'header',
        { class: 'hl-studio-head' },
        h(
          'div',
          { class: 'hl-studio-title' },
          h('span', { class: 'hl-kicker' }, 'Highlight studio'),
          h('h2', {}, 'Highlights'),
          h('div', { class: 'hl-studio-sub' }, 'Review, sort and queue clips across every parsed match.')
        ),
        h(
          'div',
          { class: 'hl-studio-actions' },
          h(
            'div',
            { class: 'hl-player-pick', title: 'Used for matches without a saved stack; choose a stack per match below.' },
            h('span', { class: 'hl-control-label' }, 'Fallback player'),
            playerMenu()
          ),
          select(
            st.sort,
            [
              ['score', 'Best rated', () => pickSvg(PICK_ICONS.sort)],
              ['date', 'Newest match', () => pickSvg(PICK_ICONS.calendar)],
              ['match', 'By match', () => pickSvg(PICK_ICONS.list)]
            ],
            sort => change({ sort }),
            { seg: true, title: 'Sort highlights' }
          ),
          h(
            'button',
            { class: 'btn hl-refresh-btn', disabled: st.loading, onclick: () => loadHighlights() },
            st.loading
              ? spinner(14)
              : icon('<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" fill="none" stroke="currentColor" stroke-width="2"/>'),
            'Refresh'
          ),
          h(
            'button',
            {
              class: 'btn hl-director-btn',
              type: 'button',
              title: trKey('recordingDirector.open_title'),
              onclick: () => RecordingDirector.open()
            },
            icon(RecordingDirector.DIRECTOR_ICONS.camera),
            trKey('recordingDirector.open')
          ),
          h(
            'button',
            {
              class: 'btn hl-clips-btn',
              type: 'button',
              title: 'Open the clip library',
              onclick: () => showView('clips')
            },
            icon(ICONS.film),
            'Clips',
            state.clips?.length ? h('span', { class: 'hl-action-count' }, state.clips.length) : null
          )
        )
      ),
      h(
        'div',
        { class: 'hl-summary-row' },
        h('div', { class: 'hl-summary-stat' }, h('b', {}, all.length), h('span', {}, 'highlights')),
        h('div', { class: 'hl-summary-stat' }, h('b', {}, matches.length), h('span', {}, 'matches')),
        h('div', { class: 'hl-summary-stat' }, h('b', {}, mapCounts.size), h('span', {}, 'maps')),
        h('div', { class: 'hl-summary-stat' }, h('b', {}, state.hl.queue.size), h('span', {}, 'queued')),
        h('span', { class: 'spacer' }),
        h(
          'span',
          { class: 'hl-summary', 'aria-live': 'polite' },
          `${items.length} of ${all.length} shown${currentMatch ? ` · ${mapName(currentMatch.map)}` : st.maps.size === 1 ? ` · ${mapName([...st.maps][0])}` : ''}`
        )
      ),
      hlMatchStrip(all, matches, st, change),
      currentMatch ? hlStackPicker(currentMatch) : null,
      st.parsed < st.total
        ? h(
            'div',
            { class: 'hl-progress', role: 'status' },
            `${st.parsed} of ${st.total} matches parsed · Refresh to include newly parsed matches.`
          )
        : null,
      st.error
        ? h(
            'div',
            { class: 'hl-error', role: 'alert' },
            `Could not load highlights: ${st.error}`,
            h('button', { class: 'link-btn', onclick: () => loadHighlights() }, 'Try again')
          )
        : null,
      hlQueueBar(),
      body,
      items.length > st.limit
        ? h(
            'button',
            {
              class: 'link-btn hl-more',
              onclick: () => {
                st.limit += 60;
                renderHighlights(false);
              }
            },
            `Show more (${items.length - st.limit} remaining)`
          )
        : null
    )
  );
  const focused = document.activeElement;
  const searchCaret = focused?.id === 'hlSearch' ? [focused.selectionStart, focused.selectionEnd] : null;
  renderContent(view, `hl:${st.demo || 'all'}:${state.who || ''}`, pageNode);
  if (searchCaret) {
    const input = $('#hlSearch');
    if (input) {
      input.focus({ preventScroll: true });
      try {
        input.setSelectionRange(searchCaret[0], searchCaret[1]);
      } catch {}
    }
  }
  const newSide = view.querySelector('.hl-side');
  if (newSide) {
    if (oldSide && sideTop) newSide.scrollTop = sideTop;
    rememberScroll(newSide, oldSide ? sideTop : 0, 0);
  }
  navConsumePendingScroll();
}
