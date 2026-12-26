/* global $, state, h, icon, I18n, api, avatar, selectPlayer, showView, customizeOverview */
'use strict';

// Top-bar status, player box and gear menu + environment refresh/watch (extracted from app.js;
// loaded after it). Keeps the legacy global names used by app.js shell, feature modules and perf.js.

// ---------- Status ----------
// The env poll runs in the background; only touch the top bar when something visible changed.
let statusSig = '',
  meCardSig = '';
function renderStatus() {
  const e = state.env;
  if (globalThis.DependencyUI && typeof globalThis.DependencyUI.renderTopbar === 'function') {
    const el = $('#status');
    if (el) globalThis.DependencyUI.renderTopbar(el, state);
    renderMeCard();
    return;
  }
  if (!e) return;
  const cap = e.capabilities || {};
  const rows = [
    ['CS2', e.cs2Dir ? (e.cs2Running ? 'ok' : 'warn') : 'bad', e.cs2Dir ? (e.cs2Running ? 'Running' : 'Installed') : 'Not found'],
    ['ffmpeg', e.ffmpeg ? 'ok' : 'bad', e.ffmpeg ? (e.encoder || '').replace('h264_', '').replace('lib', '') : 'Missing']
  ];
  if (cap.recording === false) rows.push(['Parser', cap.parser === 'vendored' ? 'ok' : 'warn', cap.parser || 'npm']);
  else rows.push(['Recorder', e.hlae?.installed ? 'ok' : 'bad', e.hlae?.installed ? `HLAE ${e.hlae.version}` : 'HLAE missing']);
  const sig = JSON.stringify([I18n.language, rows]);
  if (sig !== statusSig) {
    statusSig = sig;
    $('#status').replaceChildren(
      ...rows.map(([k, cls, v]) =>
        h('div', { class: 'status-row', title: `${k}: ${v}` }, h('span', { class: `dot ${cls}` }), h('span', { class: 'lbl' }, k))
      )
    );
  }
  renderMeCard();
}

// The player box at the right of the top bar: whose stats are shown (you, or the player picked in the
// search). Clicking it turns it into the player search; the gear next to it holds Theme and Settings.
function renderMeCard() {
  const e = state.env;
  const el = $('#whoCard');
  const whoName = state.who
    ? state.other?.name || state.players?.players.find(p => p.steamid === state.who)?.name || 'Loading…'
    : state.profile?.name || e?.steamUser?.name || 'Unknown player';
  const whoMatches = state.who ? state.other?.matches?.length : state.profile?.matches.length;
  const sig = JSON.stringify([
    I18n.language,
    state.who || '',
    whoName,
    whoMatches ?? null,
    state.who ? null : e?.mySteamId || '',
    state.who ? null : e?.mySteamId ? '' : 'bad'
  ]);
  if (sig === meCardSig) return;
  meCardSig = sig;
  if (state.who) {
    const name = whoName;
    const n = whoMatches;
    return el.replaceChildren(
      avatar(name, state.who),
      h(
        'span',
        { class: 'me-text' },
        h('span', { class: 'me-name' }, name),
        h('span', { class: 'me-sub viewing' }, n != null ? `Viewing · ${n} match${n === 1 ? '' : 'es'}` : 'Viewing')
      ),
      h(
        'button',
        {
          class: 'ps-back',
          type: 'button',
          title: 'Back to your own stats',
          onmousedown: ev => ev.preventDefault(),
          onclick: ev => {
            ev.preventDefault();
            ev.stopPropagation();
            selectPlayer(null);
          }
        },
        icon('<path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>')
      )
    );
  }
  const name = state.profile?.name || e?.steamUser?.name || 'Unknown player';
  const n = state.profile?.matches.length;
  el.replaceChildren(
    avatar(name, e?.mySteamId),
    h(
      'span',
      { class: 'me-text' },
      h('span', { class: 'me-name' }, name),
      h(
        'span',
        { class: `me-sub ${e?.mySteamId ? '' : 'bad'}` },
        e?.mySteamId ? (n != null ? `${n} match${n === 1 ? '' : 'es'} parsed` : 'Steam account') : 'Set your SteamID in Settings'
      )
    )
  );
}
$('#gearBtn').addEventListener('click', () => ($('#meMenu').classList.contains('hidden') ? openMeMenu() : closeMeMenu()));

// The gear menu: the Theme page, the Overview editor and Settings.
const ME_MENU = [
  [
    'themes',
    'Theme',
    '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 3.5a8.5 8.5 0 0 0 0 17z" fill="currentColor"/>'
  ],
  [
    'customize',
    'Customize overview',
    '<rect x="3" y="3" width="8" height="10" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.8"/><rect x="13" y="3" width="8" height="5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.8"/><rect x="3" y="16" width="8" height="5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M13.5 20.5v-2.6l5.2-5.2a1.8 1.8 0 0 1 2.6 2.6l-5.2 5.2z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>'
  ],
  [
    'settings',
    'Settings',
    '<circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1" stroke="currentColor" stroke-width="1.8"/>'
  ]
];
function openMeMenu() {
  const e = state.env;
  $('#meMenu').replaceChildren(
    ...[
      e?.mySteamId
        ? h('div', { class: 'me-menu-id' }, state.profile?.name ? h('b', {}, state.profile.name) : null, `SteamID ${e.mySteamId}`)
        : null,
      ...ME_MENU.filter(([v]) => v !== 'customize' || e?.mySteamId).map(([v, label, d]) =>
        h(
          'button',
          {
            class: `me-item ${(v === 'customize' ? state.view === 'overview' && state.ovEdit : state.view === v) ? 'on' : ''}`,
            role: 'menuitem',
            onclick: () => {
              if (v === 'customize') {
                if (state.view !== 'overview') showView('overview');
                closeMeMenu();
                return customizeOverview();
              }
              showView(v);
            }
          },
          icon(d),
          label
        )
      )
    ].filter(Boolean)
  );
  $('#meMenu').classList.remove('hidden');
  $('#gearBtn').classList.add('open');
  $('#gearBtn').setAttribute('aria-expanded', 'true');
}
function closeMeMenu() {
  $('#meMenu').classList.add('hidden');
  $('#gearBtn').classList.remove('open');
  $('#gearBtn').setAttribute('aria-expanded', 'false');
}
const meMenuItems = () => [...document.querySelectorAll('#meMenu .me-item')];
$('#gearBtn').addEventListener('keydown', e => {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  e.preventDefault();
  if ($('#meMenu').classList.contains('hidden')) openMeMenu();
  const items = meMenuItems();
  if (items.length) items[e.key === 'ArrowUp' ? items.length - 1 : 0].focus();
});
$('#meMenu').addEventListener('keydown', e => {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const items = meMenuItems();
  if (!items.length) return;
  e.preventDefault();
  e.stopPropagation();
  const i = items.indexOf(document.activeElement);
  const step = e.key === 'ArrowDown' ? 1 : -1;
  items[(i < 0 ? (step > 0 ? 0 : items.length - 1) : (i + step + items.length) % items.length)].focus();
});
document.addEventListener('mousedown', e => {
  if (!e.target.closest('.me-wrap')) closeMeMenu();
});
document.addEventListener('keydown', e => {
  if (e.target.closest('.cmp-menu, .pick-btn, .pick-seg')) return;
  if (e.key === 'Escape' && !$('#meMenu').classList.contains('hidden')) {
    closeMeMenu();
    $('#gearBtn')?.focus?.();
  }
});

let lastEnvRefresh = 0;
async function refreshEnv(preloaded) {
  lastEnvRefresh = Date.now();
  state.env = preloaded ?? (await api.env());
  if (state.env?.dependencies && globalThis.DependencyActions && !state.dependencies?.loaded) {
    globalThis.DependencyActions.load();
  }
  renderStatus();
}
// CS2/ffmpeg availability changes rarely; poll gently and only while the window is visible. Window focus
// triggers a refresh when the user comes back (e.g. after closing CS2), replacing the old 10 s timer.
function startEnvWatch() {
  setInterval(() => {
    if (!document.hidden) refreshEnv();
  }, 30000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - lastEnvRefresh > 5000) refreshEnv();
  });
  window.addEventListener('focus', () => {
    if (Date.now() - lastEnvRefresh > 5000) refreshEnv();
  });
}

