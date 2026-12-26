/* global $, api, state, guard, h, icon, ICONS, renderContent, fmtDate, toggle, toast, save, loadDemos, openDemo, showView, UI_LOCALE */
'use strict';

// Match downloads page (extracted from app.js; loaded after it): download list loading, manual
// check, Steam Community sign-in, status count and download progress stream. Keeps legacy globals.

// ---------- Downloads ----------
state.dl = {
  matches: [],
  lastCheck: null,
  checking: false,
  progress: null,
  error: null,
  notes: [],
  community: 'unknown'
};

async function loadDownloads() {
  const r = await guard(() => api.listDownloads());
  if (r) Object.assign(state.dl, r);
  renderDownloads();
}

async function checkNow() {
  state.dl.checking = true;
  state.dl.error = null;
  state.dl.notes = [];
  renderDownloads();
  try {
    const r = await api.checkDownloads();
    Object.assign(state.dl, r);
    const auto = state.settings.downloads.auto;
    toast(
      r.newCount ? `${r.newCount} new match${r.newCount > 1 ? 'es' : ''} found${auto ? ', downloading' : ''}` : 'No new matches',
      r.newCount ? 'ok' : ''
    );
  } catch (e) {
    state.dl.error = e.message;
    const r = await api.listDownloads().catch(() => null);
    if (r) Object.assign(state.dl, { community: r.community });
  }
  state.dl.checking = false;
  renderDownloads();
}

async function steamSignIn() {
  const ok = await guard(() => api.communitySignIn());
  if (ok) {
    toast('Signed in to Steam Community', 'ok');
    checkNow();
  } else renderDownloads();
}

api.onDownloads(async e => {
  if (e.progress) {
    state.dl.progress = e.progress;
    const bar = document.querySelector(`[data-dl-progress="${e.progress.id}"]`);
    if (bar && e.progress.total) {
      bar.style.width = `${Math.round((100 * e.progress.received) / e.progress.total)}%`;
      return;
    }
  }
  if (e.done) {
    toast('Match downloaded — added to Matches', 'ok');
    state.dl.progress = null;
    loadDemos();
  }
  if (e.failed) {
    toast(`Download failed: ${e.error}`, 'error');
    state.dl.progress = null;
  }

  if (e.found) toast(`${e.found} new match${e.found > 1 ? 'es' : ''} found`, 'ok');
  if (e.autoError) state.dl.error = e.autoError;
  const r = await api.listDownloads().catch(() => null);
  if (r) Object.assign(state.dl, r);
  if (state.view === 'downloads') renderDownloads();
  else updateDlCount();
});

function updateDlCount() {
  const n = state.dl.matches.filter(m => ['available', 'queued', 'downloading'].includes(m.status)).length;
  $('#dlCount').textContent = n || '';
  $('.nav-group[data-group="matches"]')?.classList.toggle('has-new', n > 0);
}

function renderDownloads() {
  updateDlCount();
  const d = state.dl;
  const STATUS = {
    downloaded: ['', 'On your PC'],
    available: ['new', 'Not downloaded'],
    queued: ['', 'Queued'],
    downloading: ['new', 'Downloading'],
    removed: ['', 'Deleted / moved'],
    expired: ['', 'Expired']
  };
  const signedIn = d.community === 'ok';
  const hasMatches = d.matches.length > 0;
  const autoToggle = toggle('Auto-download new matches', state.settings.downloads.auto, async v => {
    await save({ downloads: { auto: v } });
  });
  const checkBtn = h(
    'button',
    { class: 'btn', disabled: d.checking, onclick: checkNow },
    d.checking
      ? h('span', { class: 'spinner' })
      : icon('<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" fill="none" stroke="currentColor" stroke-width="2"/>'),
    d.checking ? 'Checking…' : 'Check now'
  );
  const head = h(
    'div',
    { class: 'page-head' },
    h('h2', {}, 'Match downloads'),
    h('span', { class: 'dl-head-info' }, d.lastCheck ? `Last checked ${fmtDate(d.lastCheck)}` : 'Never checked'),
    h('span', { class: 'spacer' }),
    hasMatches ? [autoToggle, checkBtn] : null
  );

  const steamCard = h(
    'div',
    { class: 'info-box steam-box' },
    h(
      'div',
      { style: { flex: 1 } },
      h('b', {}, 'Steam Community match history '),
      signedIn
        ? h('span', { class: 'pill ok' }, 'Signed in')
        : d.community === 'signedOut'
          ? h('span', { class: 'pill bad' }, 'Not signed in')
          : null,
      h(
        'div',
        {},
        'Scrimmage and Rush replays are only listed on your private Steam page (Personal Game Data). DemoLab reads its Scrimmage, Rush, Premier, Competitive and Wingman tabs. Sign in once in Steam’s own login window — the app never sees your password.'
      )
    ),
    signedIn
      ? h(
          'button',
          {
            class: 'btn',
            onclick: async () => {
              await guard(() => api.communitySignOut());
              loadDownloads();
            }
          },
          'Sign out'
        )
      : h('button', { class: 'btn primary', onclick: steamSignIn }, 'Sign in to Steam')
  );

  const cap = state.env?.capabilities || {};
  const info = h(
    'div',
    { class: 'info-box' },
    h('b', { class: 'info-title' }, 'Valve match list'),
    cap.steamGc === false
      ? 'Only available on Windows. Steam Community match history still works here; ' +
          (state.settings.downloads.auto
            ? `checks run automatically every ${state.settings.downloads.intervalMin} minutes.`
            : 'automatic checking is off.')
      : [
          'Also asks Valve for your latest matches through your Steam client (like CS2’s ',
          h('b', {}, 'Watch → Your Matches'),
          ') when CS2 is closed. ',
          state.settings.downloads.auto
            ? `Checks automatically every ${state.settings.downloads.intervalMin} minutes and downloads new demos to your replays folder.`
            : 'Automatic checking is off.'
        ]
  );

  const items = d.matches.map(m => {
    const [cls, label] = STATUS[m.status] || ['', m.status];
    const prog = d.progress?.id === m.id ? d.progress : null;
    let action = null;
    if (m.status === 'available')
      action = h(
        'button',
        {
          class: 'btn',
          onclick: async () => {
            await guard(() => api.download(m.id));
            loadDownloads();
          }
        },
        'Download'
      );
    else if (m.status === 'removed')
      action = h(
        'button',
        {
          class: 'btn',
          title: 'You downloaded this before and then deleted or moved it',
          onclick: async () => {
            await guard(() => api.download(m.id));
            loadDownloads();
          }
        },
        'Download again'
      );
    else if (m.status === 'downloaded')
      action = h(
        'button',
        {
          class: 'btn',
          title: m.file || '',
          onclick: () => {
            const demo = state.demos.find(x => x.path === m.file) || state.demos.find(x => x.name === m.fileBase + '.dem');
            if (demo) openDemo(demo);
            else showView('matches');
          }
        },
        'Open'
      );
    else if (m.status === 'downloading')
      action = h(
        'div',
        { class: 'mini-progress' },
        h('div', { 'data-dl-progress': m.id, style: { width: prog?.total ? `${Math.round((100 * prog.received) / prog.total)}%` : '3%' } })
      );
    const renamed = m.status === 'downloaded' && m.file && m.fileBase && !m.file.endsWith(m.fileBase + '.dem');
    return h(
      'div',
      { class: `dl ${m.status === 'expired' ? 'stale' : ''}` },
      h(
        'div',
        { class: 'when' },
        m.time ? new Date(m.time).toLocaleDateString(UI_LOCALE, { day: 'numeric', month: 'short', year: 'numeric' }) : '?',
        h('small', {}, m.time ? new Date(m.time).toLocaleTimeString(UI_LOCALE, { hour: '2-digit', minute: '2-digit' }) : '')
      ),
      h(
        'div',
        { class: 'mode' },
        h('span', { class: 'mode-name' }, m.mode),
        m.mapLabel ? ` · ${m.mapLabel}` : '',
        m.durationMin ? ` · ${m.durationMin} min` : '',
        renamed ? h('div', { class: 'hint' }, `Already on your PC as ${m.file.split(/[\\/]/).pop()}`) : null
      ),
      h('div', { class: `sc ${m.score?.length === 2 ? '' : 'none'}` }, m.score?.length === 2 ? `${m.score[0]}:${m.score[1]}` : '—'),
      h(
        'div',
        { class: 'act' },
        m.status === 'downloaded' ? h('span', { class: 'dl-have' }, icon(ICONS.check), label) : h('span', { class: `pill ${cls}` }, label),
        action
      )
    );
  });
  // The match list, with the Steam sign-in and how checking works beside it (above it in narrow windows).
  // With no matches yet the empty state owns the page: explanation, one primary action, then secondary details.
  const emptyState = h(
    'div',
    { class: 'dl-empty-layout' },
    h(
      'div',
      { class: 'dl-empty-card' },
      icon(ICONS.demo, 'class="big"'),
      h('h2', {}, 'No matches yet'),
      h(
        'p',
        { class: 'dl-empty-sub' },
        signedIn
          ? 'Click “Check now” to look for your latest matches.'
          : 'Sign in once through Steam’s own window to load your Scrimmage, Rush, Premier, Competitive and Wingman match history. DemoLab never sees your password.'
      ),
      h(
        'div',
        { class: 'dl-empty-actions' },
        signedIn
          ? h(
              'button',
              { class: 'btn primary', disabled: d.checking, onclick: checkNow },
              d.checking
                ? h('span', { class: 'spinner' })
                : icon('<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" fill="none" stroke="currentColor" stroke-width="2"/>'),
              d.checking ? 'Checking…' : 'Check now'
            )
          : h('button', { class: 'btn primary', onclick: steamSignIn }, 'Sign in to Steam')
      ),
      h('div', { class: 'dl-empty-secondary' }, autoToggle),
      h(
        'div',
        { class: 'hint' },
        'Demos download to your CS2 replays folder. DemoLab only reads your own match history and never uploads your demos.'
      )
    ),
    info
  );
  renderContent(
    $('#view-downloads'),
    'downloads',
    h(
      'div',
      { class: 'page dl-page' },
      head,
      d.error ? h('div', { class: 'err-box' }, d.error) : null,
      d.notes?.length && !d.error ? h('div', { class: 'warn-box' }, d.notes.join('\n')) : null,
      items.length
        ? h(
            'div',
            { class: 'dl-layout' },
            h('aside', { class: 'dl-side' }, steamCard, info),
            h(
              'div',
              { class: 'dl-main' },
              h(
                'div',
                { class: 'dl-list' },
                h(
                  'div',
                  { class: 'dl dl-cols', 'aria-hidden': 'true' },
                  h('span', {}, 'Date'),
                  h('span', {}, 'Match'),
                  h('span', { class: 'sc' }, 'Score'),
                  h('span', { class: 'act' }, 'Status')
                ),
                ...items
              )
            )
          )
        : emptyState
    )
  );
}

