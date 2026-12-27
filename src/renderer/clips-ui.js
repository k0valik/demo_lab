/* global api, state, HighlightRating, UI_LOCALE, $, h, loc, locFn, icon, ICONS, guard, modal, closeModal, renderContent, fmtDur, fmtDate, mapName, mapColor, mapEmblem, starRow, weaponBuyButton, weaponBuyMenu, galleryBadge, galleryAction, galleryPlayButton, galleryHeadButton, shareBadge, shareDialog, SHARE_ICON, EditorHandoffUI, openHighlightStudio, trKey */
'use strict';

// Clips library page (extracted from app.js; loaded after it): clip list/count loading, weapon and
// rating filters, day grouping, cards/play/delete, montage selection/builder and editor handoff
// export hook. Keeps the legacy global function names used by pages, gallery/insights and scripts.

// ---------- Clips ----------
async function loadClipCount() {
  state.clips = (await guard(() => api.listClips())) || [];
  $('#clipCount').textContent = state.clips.length || '';
  if (state.view === 'highlights') renderHighlights(false); // "Not clipped yet" changes as clips finish
}
async function loadClips() {
  await loadClipCount();
  renderClips();
}

// Buy-menu codes map to the display names stored in clip records.
const CLIP_WEAPON_NAMES = {
  taser: ['Zeus'],
  hkp2000: ['P2000'],
  usp_silencer: ['USP-S'],
  m4a1_silencer: ['M4A1-S'],
  m4a1: ['M4A4'],
  cz75a: ['CZ75'],
  deagle: ['Deagle'],
  revolver: ['R8'],
  mp5sd: ['MP5-SD'],
  ssg08: ['Scout'],
  awp: ['AWP'],
  ak47: ['AK-47'],
  galilar: ['Galil'],
  famas: ['FAMAS'],
  aug: ['AUG'],
  sg556: ['SG 553'],
  glock: ['Glock'],
  p250: ['P250'],
  fiveseven: ['Five-SeveN'],
  tec9: ['Tec-9'],
  elite: ['Dualies'],
  mac10: ['MAC-10'],
  mp9: ['MP9'],
  mp7: ['MP7'],
  ump45: ['UMP-45'],
  p90: ['P90'],
  bizon: ['PP-Bizon'],
  nova: ['Nova'],
  xm1014: ['XM1014'],
  mag7: ['MAG-7'],
  sawedoff: ['Sawed-Off'],
  m249: ['M249'],
  negev: ['Negev'],
  g3sg1: ['G3SG1'],
  scar20: ['SCAR-20'],
  hegrenade: ['HE'],
  knife: ['Knife'],
  inferno: ['Molotov', 'Incendiary']
};

const HEAT_WEAPON_NAMES = new Map(
  Object.entries(CLIP_WEAPON_NAMES).flatMap(([code, names]) => [code, ...names].map(name => [name.toLowerCase(), code]))
);
const CLIP_WEAPON_CODES = new Map(
  Object.entries(CLIP_WEAPON_NAMES).flatMap(([code, names]) => names.map(name => [name, code]))
);

// The weapon a clip is "about": the one with the most kills (older clips only know the weapon list).
function mainWeapon(c) {
  const kills = c.killWeapons?.length ? c.killWeapons : c.weapons || [];
  if (!kills.length) return null;
  const count = {};
  for (const w of kills) count[w] = (count[w] || 0) + 1;
  return Object.entries(count).sort((a, b) => b[1] - a[1])[0][0];
}

function clipTime(c) {
  for (const value of [c.createdAt, c.matchDate]) {
    const ms = value ? new Date(value).getTime() : 0;
    if (Number.isFinite(ms) && ms > 0) return ms;
  }
  return 0;
}

// Star rating 1-5, the same scale stars() draws. Montages have no rating of their own.
const clipStars = c => (c.kind === 'montage' || !Number.isFinite(c.score) ? 0 : HighlightRating.starsForScore(c.score));

function clipDayLabel(day, now = new Date()) {
  if (!day) return 'Unknown date';
  // Calendar-day distances stay correct across daylight saving changes.
  const dayNumber = d => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
  const date = new Date(day),
    age = dayNumber(now) - dayNumber(date);
  const label =
    age === 0
      ? 'Today'
      : age === 1
        ? 'Yesterday'
        : age > 1 && age < 7
          ? date.toLocaleDateString(UI_LOCALE, { weekday: 'long', day: 'numeric', month: 'short' })
          : date.toLocaleDateString(UI_LOCALE, {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
              ...(date.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {})
            });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function renderClips() {
  const view = $('#view-clips');
  const picked = (state.clipWeapons ||= new Set());
  const sf = state.starFilter || 0;
  let items = state.clips.filter(c => state.clipFilter === 'all' || c.kind === state.clipFilter);
  const counts = new Map(Object.keys(CLIP_WEAPON_NAMES).map(code => [code, 0]));
  for (const c of items) {
    const codes = new Set();
    for (const name of c.weapons || []) {
      const code = CLIP_WEAPON_CODES.get(name);
      if (code) codes.add(code);
    }
    for (const code of codes) counts.set(code, counts.get(code) + 1);
  }
  const names = new Set([...picked].flatMap(code => CLIP_WEAPON_NAMES[code] || []));
  if (picked.size) items = items.filter(c => (c.weapons || []).some(w => names.has(w)));
  // Counted before the star filter so each star can say how many clips it would show.
  const perStar = [0, 0, 0, 0, 0, 0];
  for (const c of items) perStar[clipStars(c)]++;
  if (sf) items = items.filter(c => clipStars(c) === sf);
  items.sort((a, b) => clipTime(b) - clipTime(a));

  const weaponsBtn = weaponBuyButton(picked, () =>
    weaponBuyMenu({
      picked,
      counts,
      unit: 'clip',
      subtitle: loc('clips.shows_clips_with_a_kill_from_any_picked_weapon'),
      onDone: renderClips
    })
  );
  // Click a star for the clips rated exactly that many stars; click it again to show them all.
  const starPicker = h(
    'div',
    { class: `clip-stars-pick ${sf ? 'set' : ''}` },
    ...[5, 4, 3, 2, 1].map(n =>
      h(
        'button',
        {
          class: n <= sf ? 'on' : '',
          title: sf === n ? loc('clips.show_all_ratings') : loc('clips.var_star_clips_var', { n, count: perStar[n] }),
          onclick: () => {
            state.starFilter = sf === n ? 0 : n;
            renderClips();
          }
        },
        '★'
      )
    )
  );
  const starGroup = h(
    'div',
    { class: 'clip-rating' },
    h('span', { class: 'clip-rating-k' }, sf ? loc('clips.only_var', { n: sf }) : loc('clips.filter_by_rating')),
    starPicker
  );

  const head = h(
    'div',
    { class: 'page-head' },
    h(
      'div',
      { class: 'clips-heading' },
      h('h2', {}, loc('nav.clips')),
      h(
        'span',
        { class: 'clips-stats' },
        loc(items.length === 1 ? 'clips.var_clip_var' : 'clips.var_clips_var', {
          n: items.length,
          time: fmtDur(items.reduce((s, c) => s + (c.duration || 0), 0))
        })
      )
    ),
    h(
      'div',
      { class: 'tabs' },
      ...[
        ['all', loc('common.all')],
        ['clip', loc('nav.clips')],
        ['montage', loc('clips.montages')],
        ['share', loc('clips.shared')]
      ].map(([k, l]) =>
        h(
          'button',
          {
            class: state.clipFilter === k ? 'on' : '',
            onclick: () => {
              state.clipFilter = k;
              renderClips();
            }
          },
          l
        )
      )
    ),
    weaponsBtn,
    starGroup,
    h('span', { class: 'spacer' }),
    state.clips.length ? galleryHeadButton() : null,
    state.clips.length && typeof EditorHandoffUI !== 'undefined' && EditorHandoffUI.hasExportableClips(state.clips)
      ? EditorHandoffUI.button()
      : null,
    state.clips.length
      ? h(
          'button',
          { class: 'btn ghost clips-folder', title: loc('common.open_folder'), onclick: () => api.open(state.env.outputDir) },
          icon(ICONS.folder),
          h('span', {}, loc('common.open_folder'))
        )
      : null
  );

  // One section per day the clips were made, newest first.
  let body;
  if (!items.length) {
    const clearFilters = () => {
      state.clipFilter = 'all';
      state.clipWeapons = new Set();
      state.starFilter = 0;
      renderClips();
    };
    body = h(
      'div',
      { class: 'empty' },
      icon(ICONS.film, 'class="big"'),
      h('h2', {}, loc(state.clips.length ? 'clips.no_clips_match' : 'clips.no_clips_yet')),
      h(
        'div',
        {},
        state.clips.length
          ? sf
            ? loc('clips.no_var_star_clips_here_click_the_star_again_to_show_', { n: sf })
            : loc('clips.try_another_weapon_filter')
          : loc('uiPolish.p_queue_moments_in_the_highlight_studio_or_a_match_s_highlight')
      ),
      h(
        'button',
        {
          class: 'btn primary',
          style: { marginTop: '18px' },
          onclick: () => (state.clips.length ? clearFilters() : openHighlightStudio())
        },
        loc(state.clips.length ? 'clips.clear_filters' : 'clips.browse_highlights')
      )
    );
  } else {
    const groups = new Map();
    for (const c of items) {
      const ms = clipTime(c),
        d = new Date(ms);
      const key = ms ? new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() : 0;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(c);
    }
    const now = new Date();
    body = h(
      'div',
      {},
      ...[...groups]
        .sort(([a], [b]) => b - a)
        .map(([day, list]) => {
          const clips = list.filter(c => c.kind === 'clip');
          const selected = clips.length > 0 && clips.every(c => state.montageSel.includes(c.id));
          const maps = [
            ...new Set(
              list.flatMap(c =>
                (c.map || '')
                  .split(',')
                  .map(m => m.trim())
                  .filter(Boolean)
              )
            )
          ];
          return h(
            'section',
            { class: 'clip-day' },
            h(
              'div',
              { class: 'clip-day-head' },
              h('h3', {}, clipDayLabel(day, now)),
              h(
                'span',
                { class: 'clips-stats' },
                loc(list.length === 1 ? 'clips.var_clip_var' : 'clips.var_clips_var', {
                  n: list.length,
                  time: fmtDur(list.reduce((s, c) => s + (c.duration || 0), 0))
                })
              ),
              ...maps.map(m => h('span', { class: 'clip-day-map' }, mapEmblem(m, 'clip-emblem'), mapName(m))),
              h('span', { class: 'clip-day-rule' }),
              clips.length
                ? h(
                    'button',
                    {
                      class: 'link-btn clip-day-select',
                      onclick: () => {
                        const ids = new Set(clips.map(c => c.id));
                        if (selected) state.montageSel = state.montageSel.filter(id => !ids.has(id));
                        else
                          for (const c of [...clips].sort((a, b) => clipTime(a) - clipTime(b)))
                            if (!state.montageSel.includes(c.id)) state.montageSel.push(c.id);
                        renderClips();
                      }
                    },
                    loc(selected ? 'clips.deselect_day' : 'clips.select_day')
                  )
                : null
            ),
            h('div', { class: 'grid' }, ...list.map(clipCard))
          );
        })
    );
  }
  const hint = state.clips.some(c => c.kind === 'clip')
    ? h('div', { class: 'clips-hint' }, loc('clips.click_clips_to_select_them_for_a_montage_joined_in_t'))
    : null;
  renderContent(
    view,
    'clips',
    h('div', { class: `page clips-page ${state.montageSel.length ? 'has-montage' : ''}` }, head, hint, body),
    montageBar()
  );
}

function clipCard(c) {
  const order = state.montageSel.indexOf(c.id);
  const thumbStyle = c.thumb ? { backgroundImage: `url("${api.fileUrl(c.thumb)}")` } : {};
  const thumb = h(
    'div',
    { class: `thumb ${c.thumb ? '' : 'clip-placeholder'}`, style: thumbStyle },
    !c.thumb ? h('div', { class: 'clip-placeholder-icon' }, icon(ICONS.film)) : null,
    order >= 0 ? h('div', { class: 'order' }, order + 1) : null,
    c.kind === 'montage' ? h('div', { class: 'kind' }, loc('clips.montage_badge')) : null,
    c.kind === 'share' ? h('div', { class: 'kind' }, shareBadge(c)) : null,
    galleryBadge(c),
    h('div', { class: 'dur' }, fmtDur(c.duration || 0))
  );
  const ms = clipTime(c),
    rating = clipStars(c);
  const main = mainWeapon(c);
  const weapons = [...new Set([main, ...(c.weapons || [])].filter(Boolean))];
  let video = null;
  const card = h(
    'div',
    {
      class: `clip ${order >= 0 ? 'selected' : ''}`,
      style: { '--clip-map': mapColor(c.map) },
      onclick: () => {
        if (c.kind !== 'clip') return playClip(c);
        const i = state.montageSel.indexOf(c.id);
        i >= 0 ? state.montageSel.splice(i, 1) : state.montageSel.push(c.id);
        renderClips();
      },
      onmouseenter: () => {
        video = h('video', { src: api.fileUrl(c.file), muted: true, autoplay: true, loop: true });
        video.muted = true;
        thumb.prepend(video);
      },
      onmouseleave: () => {
        video?.remove();
        video = null;
      }
    },
    thumb,
    h(
      'div',
      { class: 'clip-actions' },
      h(
        'button',
        {
          title: loc('clips.play'),
          'aria-label': loc('clips.play'),
          onclick: e => {
            e.stopPropagation();
            playClip(c);
          }
        },
        icon(ICONS.play)
      ),
      c.kind !== 'share'
        ? h(
            'button',
            {
              title: loc('clips.export_for_sharing_vertical_slow_motion_kill_feed_mu'),
              'aria-label': loc('clips.export_for_sharing_vertical_slow_motion_kill_feed_mu'),
              onclick: e => {
                e.stopPropagation();
                shareDialog(c);
              }
            },
            icon(SHARE_ICON)
          )
        : null,
      galleryAction(c),
      h(
        'button',
        {
          title: loc('clips.show_in_folder'),
          'aria-label': loc('clips.show_in_folder'),
          onclick: e => {
            e.stopPropagation();
            api.reveal(c.file);
          }
        },
        icon(ICONS.folder)
      ),
      h(
        'button',
        {
          title: loc('clips.delete_to_recycle_bin'),
          'aria-label': loc('clips.delete_to_recycle_bin'),
          onclick: e => {
            e.stopPropagation();
            deleteClip(c);
          }
        },
        icon(ICONS.trash)
      )
    ),
    h(
      'div',
      { class: 'clip-body' },
      h(
        'div',
        { class: 'clip-top' },
        h('div', { class: 'clip-title', title: c.title }, c.title),
        rating ? h('span', { class: 'clip-score', title: loc('clips.score_var', { n: Math.round(c.score) }) }, ...starRow(rating)) : null
      ),
      h(
        'div',
        { class: 'clip-meta' },
        c.kind === 'clip' && c.map ? mapEmblem(c.map, 'clip-emblem') : null,
        h(
          'span',
          {},
          c.kind === 'share'
            ? shareBadge(c)
            : locFn(() =>
                c.kind === 'montage'
                  ? `${c.tags?.[0] || trKey('clips.montage')} · ${(c.map || '')
                      .split(',')
                      .map(m => mapName(m.trim()))
                      .join(', ')}`
                  : trKey('clips.var_round_var', { map: mapName(c.map), round: c.round ?? '?' })
              )
        ),
        ms
          ? h(
              'time',
              { datetime: new Date(ms).toISOString(), title: fmtDate(ms) },
              new Date(ms).toLocaleTimeString(UI_LOCALE, { hour: '2-digit', minute: '2-digit' })
            )
          : null
      ),
      c.kind === 'clip' && weapons.length
        ? h('div', { class: 'clip-weapons' }, ...weapons.map((w, i) => h('span', { class: i ? '' : 'main' }, w)))
        : null
    )
  );
  return card;
}

function playClip(c) {
  modal(
    [
      h('video', { src: api.fileUrl(c.file), controls: true, autoplay: true }),
      h(
        'div',
        { class: 'video-foot' },
        h('div', { class: 't' }, c.title),
        c.kind !== 'share'
          ? h('button', { class: 'btn', onclick: () => shareDialog(c) }, icon(SHARE_ICON), loc('clips.export_for_sharing'))
          : null,
        galleryPlayButton(c),
        h('button', { class: 'btn', onclick: () => api.reveal(c.file) }, icon(ICONS.folder), loc('clips.show_in_folder')),
        h('button', { class: 'btn', onclick: () => closeModal() }, loc('common.close'))
      )
    ],
    { wide: true }
  );
}

function deleteClip(c) {
  modal([
    h('h2', {}, loc('clips.delete_this_clip')),
    h('p', {}, loc('clips.var_will_be_moved_to_the_recycle_bin', { title: c.title })),
    h(
      'div',
      { class: 'actions' },
      h('button', { class: 'btn', onclick: () => closeModal() }, loc('common.cancel')),
      h(
        'button',
        {
          class: 'btn primary',
          onclick: async () => {
            closeModal();
            await guard(() => api.deleteClip(c.id));
            state.montageSel = state.montageSel.filter(id => id !== c.id);
            loadClips();
          }
        },
        loc('common.delete')
      )
    )
  ]);
}

function montageBar() {
  const n = state.montageSel.length;
  const total = state.montageSel.reduce((s, id) => s + (state.clips.find(c => c.id === id)?.duration || 0), 0);
  const name = h('input', { type: 'text', placeholder: loc('clips.montage_name_optional') });
  return h(
    'div',
    { class: `montage-bar ${n ? 'show' : ''}` },
    h(
      'div',
      { class: 'info' },
      h('b', { class: 'montage-count' }, n),
      h('span', {}, loc(n === 1 ? 'clips.clip_selected' : 'clips.clips_selected')),
      h('span', { class: 'clips-stats' }, fmtDur(total))
    ),
    h(
      'button',
      {
        class: 'link-btn',
        onclick: () => {
          state.montageSel = [];
          renderClips();
        }
      },
      loc('highlights.clear')
    ),
    h('span', { style: { flex: 1 } }),
    name,
    h(
      'button',
      { class: 'btn primary', disabled: n < 2, onclick: () => pickMontageSize(name.value.trim()) },
      icon(ICONS.film),
      loc('clips.create_montage')
    )
  );
}

function pickMontageSize(name) {
  sizeDialog({
    kind: 'montage',
    title: loc('clips.video_size_montage'),
    ids: [...state.montageSel],
    goLabel: loc('clips.build_montage'),
    goIcon: ICONS.film,
    onGo: mb => makeMontage(name, mb)
  });
}

async function makeMontage(name, mb = 0) {
  const ids = [...state.montageSel];
  const progress = h('div', {});
  modal(
    [
      h('h2', {}, loc('clips.building_montage')),
      h('div', { class: 'progress' }, progress),
      h(
        'p',
        {},
        mb
          ? loc('clips.joining_clips_with_ffmpeg_and_fitting_them_into_var_', { mb })
          : loc('clips.joining_clips_with_ffmpeg')
      )
    ],
    { onClose: false }
  );
  const off = api.onMontage(u => {
    if (u.progress !== undefined) progress.style.width = `${Math.round(u.progress * 100)}%`;
  });
  try {
    const item = await api.montage(ids, name, { mb });
    state.montageSel = [];
    closeModal();
    await loadClips();
    playClip(item);
  } catch (e) {
    modal([
      h('h2', {}, loc('clips.montage_failed')),
      h('div', { class: 'err-box' }, e.message),
      h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => closeModal() }, loc('common.close')))
    ]);
  } finally {
    off();
  }
}

