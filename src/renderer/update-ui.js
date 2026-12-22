/* global $, api, state, h, icon, toast, modal, closeModal, trKey, save, row, toggle */
'use strict';
// DemoLab's updater UI: the top-bar update pill and its confirmation dialog, plus the Settings card.
// The main process (src/lib/updater.js) checks GitHub releases and verifies the installer's SHA-256;
// this module only presents the state and asks before restarting.

state.update = null; // { current, installed, status, latest, notes, progress, error, ... } (lib/updater.js)
state.updateDialog = false; // the confirmation dialog is open
let updateDialogSig = null;

const UPDATE_DOWNLOAD_ICON =
  '<path d="M12 4v11M7 10.5l5 5 5-5M5 20h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>';
const UPDATE_RESTART_ICON =
  '<path d="M20 11a8 8 0 1 0-2.35 5.65M20 5v6h-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>';

function updateSizeSuffix(u) {
  return u.size ? ` (${(u.size / 1e6).toFixed(0)} MB)` : '';
}

function updateStatusText(u = {}) {
  const version = u.latest || '?';
  const pct = Math.round((u.progress || 0) * 100);
  switch (u.status) {
    case 'idle':
      return trKey('settings.not_checked_yet');
    case 'checking':
      return trKey('common.checking');
    case 'current':
      return u.latest
        ? trKey('settings.up_to_date_latest_release_is_var', { version: u.latest })
        : trKey('settings.up_to_date_no_release_published_yet');
    case 'available':
      return trKey('settings.demolab_var_is_available', { version }) + updateSizeSuffix(u);
    case 'downloading':
      return trKey('settings.downloading_demolab_var_var', { version, percent: pct });
    case 'ready':
      return trKey('settings.demolab_var_is_downloaded_and_ready_to_install', { version });
    case 'error':
      return `✗ ${u.error || ''}`;
    default:
      return '';
  }
}

function updatePillInfo(u) {
  const version = u.latest || '';
  const pct = Math.round((u.progress || 0) * 100);
  if (u.status === 'ready')
    return {
      icon: UPDATE_RESTART_ICON,
      label: trKey('settings.restart_to_update'),
      title: trKey('settings.demolab_var_is_downloaded_click_to_restart_demolab_a', { version })
    };
  if (u.status === 'downloading')
    return {
      icon: UPDATE_DOWNLOAD_ICON,
      label: trKey('settings.update_pill_downloading', { percent: pct }),
      title: trKey('settings.update_downloading_pill_title', { version, percent: pct })
    };
  return {
    icon: UPDATE_DOWNLOAD_ICON,
    label: trKey('settings.update_to_version', { version }),
    title: trKey('settings.update_available_pill_title', { version })
  };
}

// The pill appears once a newer release is found (available → downloading → ready). Clicking it
// opens the confirmation dialog; it never installs on its own.
function renderUpdatePill() {
  const u = state.update || {};
  const pill = $('#updatePill');
  if (!pill) return;
  const show = !!u.installed && !!u.latest && ['available', 'downloading', 'ready'].includes(u.status);
  pill.classList.toggle('hidden', !show);
  if (!show) {
    pill.dataset.updateState = '';
    return;
  }
  const info = updatePillInfo(u);
  pill.dataset.updateState = u.status;
  pill.disabled = false;
  pill.replaceChildren(icon(info.icon), h('span', {}, info.label));
  pill.title = info.title;
  pill.setAttribute('aria-label', info.title);
}

// GitHub release notes are Markdown: shown as plain text, without the markup.
const plainNotes = md =>
  md
    .replace(/\r/g, '')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/^\s*[*-]\s+/gm, '• ')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

async function installUpdate(btn) {
  if (btn) btn.disabled = true;
  try {
    await api.updateInstall();
    toast(trKey('settings.installing_demolab_var_it_starts_again_in_a_few_seco', { version: state.update?.latest || '?' }), 'ok');
  } catch (e) {
    toast(e.message, 'error');
    if (btn) btn.disabled = false;
  }
}

async function downloadUpdate(btn) {
  if (btn) btn.disabled = true;
  try {
    state.update = await api.updateDownload();
    refreshUpdateViews();
  } catch (e) {
    toast(e.message, 'error');
    if (btn) btn.disabled = false;
    refreshUpdateViews();
  }
}

async function checkUpdate(btn) {
  if (btn) btn.disabled = true;
  try {
    state.update = await api.updateCheck();
    refreshUpdateViews();
  } catch (e) {
    toast(e.message, 'error');
    if (btn) btn.disabled = false;
    refreshUpdateViews();
  }
}

function refreshUpdateViews() {
  renderUpdatePill();
  paintUpdateDialog();
  if (state.view === 'settings') $('#updateCard')?.replaceWith(appUpdateCard());
}

function updateDialogNodes(u) {
  const version = u.latest || '?';
  const nodes = [
    h('h2', {}, trKey('settings.update_dialog_title', { version })),
    h('div', { class: 'hint', id: 'updateDialogStatus' }, updateStatusText(u))
  ];
  if (u.status === 'downloading') {
    const pct = Math.round((u.progress || 0) * 100);
    nodes.push(
      h('div', { class: 'progress' }, h('div', { id: 'updateDialogBar', style: { width: `${pct}%` } })),
      h('div', { class: 'hint' }, trKey('settings.update_downloading_detail'))
    );
  } else if (u.status === 'ready') {
    nodes.push(h('div', { class: 'hint' }, trKey('settings.update_ready_detail')));
  } else if (u.status === 'available') {
    if (u.error) nodes.push(h('div', { class: 'err-box' }, u.error));
    nodes.push(h('div', { class: 'desc' }, trKey('settings.update_available_detail')));
  } else if (u.status === 'error') {
    nodes.push(h('div', { class: 'desc' }, trKey('settings.update_error_detail')));
  }
  if (u.notes && ['available', 'downloading', 'ready'].includes(u.status)) {
    nodes.push(
      h('div', { class: 'sub-head' }, trKey('settings.what_s_new_in_var', { version })),
      h('div', { class: 'update-notes' }, plainNotes(u.notes))
    );
  }
  const actions = [];
  if (u.page && ['available', 'downloading', 'ready'].includes(u.status))
    actions.push(h('button', { class: 'btn', type: 'button', onclick: () => api.updatePage() }, trKey('settings.release_page')));
  actions.push(h('button', { class: 'btn', type: 'button', onclick: closeUpdateDialog }, trKey('settings.update_later')));
  if (u.status === 'ready')
    actions.push(
      h(
        'button',
        { class: 'btn primary', type: 'button', onclick: e => installUpdate(e.currentTarget) },
        trKey('settings.restart_to_update')
      )
    );
  else if (u.status === 'available')
    actions.push(
      h(
        'button',
        { class: 'btn primary', type: 'button', onclick: e => downloadUpdate(e.currentTarget) },
        trKey('settings.download_update')
      )
    );
  else if (u.status === 'error')
    actions.push(
      h('button', { class: 'btn primary', type: 'button', onclick: e => checkUpdate(e.currentTarget) }, trKey('common.try_again'))
    );
  nodes.push(h('div', { class: 'actions' }, ...actions));
  return nodes;
}

function paintUpdateDialog(force = false) {
  if (!state.updateDialog) return;
  const root = $('#updateDialog');
  if (!root) {
    state.updateDialog = false;
    return;
  }
  if (force) updateDialogSig = null;
  const u = state.update || {};
  const sig = [u.status, u.latest, u.installed, u.notes, u.page, u.size, u.error].join('|');
  if (sig !== updateDialogSig) {
    updateDialogSig = sig;
    root.replaceChildren(...updateDialogNodes(u));
  }
  if (u.status === 'downloading') {
    const pct = Math.round((u.progress || 0) * 100);
    const status = $('#updateDialogStatus');
    if (status) status.textContent = updateStatusText(u);
    const bar = $('#updateDialogBar');
    if (bar) bar.style.width = `${pct}%`;
  }
}

function openUpdateDialog() {
  const u = state.update;
  if (!u || !['available', 'downloading', 'ready'].includes(u.status)) return;
  if (state.updateDialog && $('#updateDialog')) {
    paintUpdateDialog();
    return;
  }
  state.updateDialog = true;
  updateDialogSig = null;
  modal([h('div', { id: 'updateDialog' })], {
    onClose: () => {
      state.updateDialog = false;
      updateDialogSig = null;
    }
  });
  paintUpdateDialog();
}

function closeUpdateDialog() {
  state.updateDialog = false;
  updateDialogSig = null;
  closeModal();
}

function appUpdateCard() {
  const u = state.update || {},
    auto = state.settings.updates?.auto !== false;
  const status = h(
    'span',
    { class: 'hint' },
    updateStatusText(u),
    u.error && u.status !== 'error' ? ` — ${trKey('settings.last_try_failed_var', { error: u.error })}` : ''
  );
  const buttons = [
    h(
      'button',
      {
        class: 'btn',
        disabled: u.status === 'checking' || u.status === 'downloading',
        onclick: e => checkUpdate(e.currentTarget)
      },
      'Check now'
    )
  ];
  if (u.status === 'available' && u.installed)
    buttons.push(h('button', { class: 'btn primary', onclick: e => downloadUpdate(e.currentTarget) }, `Download ${u.latest}`));
  if (u.status === 'ready')
    buttons.push(h('button', { class: 'btn primary', onclick: e => installUpdate(e.currentTarget) }, 'Restart to update'));
  if (u.page && ['available', 'downloading', 'ready'].includes(u.status))
    buttons.push(h('button', { class: 'link-btn', onclick: () => api.updatePage() }, 'Release page'));
  const fresh = ['available', 'downloading', 'ready'].includes(u.status);
  return h(
    'div',
    { class: 'card', id: 'updateCard' },
    h('h3', {}, 'Updates'),
    h(
      'div',
      { class: 'desc' },
      u.installed === false
        ? 'DemoLab runs from its source code here, so it can’t replace itself: get new versions with git pull. The check below still shows the latest release.'
        : 'New versions come from DemoLab’s GitHub releases. They download in the background; the update pill in the top bar shows when one is ready, and clicking it lets you restart, or it installs automatically when you close DemoLab. Your matches, settings and lineups are kept.'
    ),
    row('Version', h('div', { class: 'ctl' }, h('span', { class: 'pill' }, `DemoLab ${u.current || '?'}`), ...buttons, status)),
    u.installed === false
      ? null
      : row(
          'Automatic updates',
          toggle('Check and download automatically', auto, v => save({ updates: { auto: v } })),
          'Looks for a new release when DemoLab starts and every 6 hours. Turned off, use “Check now”.'
        ),
    fresh && u.notes ? row(`What’s new in ${u.latest}`, h('div', { class: 'update-notes' }, plainNotes(u.notes))) : null
  );
}

$('#updatePill')?.addEventListener('click', openUpdateDialog);

api.onUpdate(u => {
  const was = state.update?.status;
  state.update = u;
  refreshUpdateViews();
  if (u.status === 'ready' && was && was !== 'ready')
    toast(trKey('settings.demolab_var_is_ready_click_restart_to_update_in_the_', { version: u.latest || '?' }), 'ok');
});
api
  .updateState()
  .then(u => {
    state.update = u;
    refreshUpdateViews();
  })
  .catch(() => {});
