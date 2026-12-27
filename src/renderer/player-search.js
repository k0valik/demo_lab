/* global $, state, h, spinner, clamp, UI_LOCALE, PlayerRank, openPlayer */
'use strict';

// Top-bar player search (extracted from app.js; loaded after it): player search index cache,
// matching/ranking rows, result list and keyboard navigation; opens the chosen player's overview.
// Keeps legacy global names used by the top bar and scripts.

// ---------- Player search (top bar) ----------
// Anyone from my parsed demos, by any name they used, SteamID64 or Steam profile link; opens their stats
// on the overview. An empty box lists the players I met most.
state.players = null; // { self, players } from api.players(); dropped whenever the profile reloads
const ps = { input: $('#playerSearchInput'), list: $('#playerSearchList'), sel: 0, rows: [], id: null, seq: 0 };

function searchPlayers(q, idx) {
  q = q.trim();
  const id = /^(?:.*\/profiles\/)?(7656\d{13})\/?$/.exec(q)?.[1] || null;
  const s = q.toLowerCase();
  let rows;
  if (!s) {
    const me = idx.players.find(p => p.steamid === idx.self);
    rows = [
      ...(me ? [me] : []),
      ...idx.players.filter(p => p.steamid !== idx.self && PlayerRank.isRegular(p, { demos: idx.demos || 0 })).sort(PlayerRank.compare)
    ];
  } else {
    rows = idx.players
      .map(p => {
        if (id) return [p.steamid === id ? 3 : 0, p];
        const names = (p.names.length ? p.names : [p.name || '']).map(n => n.toLowerCase());
        return [
          names[0].startsWith(s) ? 3 : names[0].includes(s) ? 2 : names.some(n => n.includes(s)) || p.steamid.startsWith(s) ? 1 : 0,
          p
        ];
      })
      .filter(([score]) => score)
      .sort((a, b) => b[0] - a[0] || PlayerRank.compare(a[1], b[1]))
      .map(([, p]) => p);
  }
  return { rows, id };
}

async function renderPlayerSearch() {
  const seq = ++ps.seq;
  if (!state.players) {
    ps.list.replaceChildren(h('div', { class: 'ps-note' }, spinner(11), ' Reading players…'));
    ps.list.classList.remove('hidden');
    state.players = await api.players().catch(() => null);
  }
  if (seq !== ps.seq || document.activeElement !== ps.input) return;
  const idx = state.players;
  if (!idx) return ps.list.replaceChildren(h('div', { class: 'ps-note' }, 'Could not read the players of your demos.'));
  const q = ps.input.value.trim();
  const { rows, id } = searchPlayers(q, idx);
  ps.rows = rows.slice(0, 8);
  ps.id = id;
  ps.sel = clamp(ps.sel, 0, Math.max(0, ps.rows.length - 1));
  const short = ms => new Date(ms).toLocaleDateString(UI_LOCALE, { day: 'numeric', month: 'short', year: 'numeric' });
  const body = ps.rows.map((p, i) =>
    h(
      'button',
      {
        class: `ps-row ${i === ps.sel ? 'on' : ''}`,
        title: `SteamID ${p.steamid}${p.names.length > 1 ? `\nAlso played as: ${p.names.slice(1).join(', ')}` : ''}`,
        onmousedown: e => {
          e.preventDefault();
          choosePlayer(p.steamid);
        },
        onmousemove: () => {
          if (ps.sel !== i) {
            ps.sel = i;
            markPlayerRow();
          }
        }
      },
      avatar(p.name, p.steamid, 'sm'),
      h(
        'span',
        { class: 'ps-main' },
        h(
          'span',
          { class: 'ps-name' },
          h('b', {}, p.name || p.steamid),
          p.steamid === idx.self ? h('span', { class: 'ps-you' }, 'you') : null,
          p.names.length > 1
            ? h('span', { class: 'ps-aka' }, `aka ${p.names.slice(1, 3).join(', ')}${p.names.length > 3 ? '…' : ''}`)
            : null
        ),
        h(
          'span',
          { class: 'ps-sub' },
          p.steamid === idx.self
            ? `Your stats · ${p.matches} match${p.matches === 1 ? '' : 'es'}`
            : [
                p.with === p.matches
                  ? `${p.matches} match${p.matches === 1 ? '' : 'es'} with you`
                  : p.against === p.matches
                    ? `${p.matches} match${p.matches === 1 ? '' : 'es'} against you`
                    : `${p.matches} match${p.matches === 1 ? '' : 'es'}`,
                p.with && p.with !== p.matches ? `${p.with} with you` : null,
                p.against && p.against !== p.matches ? `${p.against} against you` : null,
                `last ${short(p.last)}`
              ]
                .filter(Boolean)
                .join(' · ')
        )
      )
    )
  );
  const title = q
    ? `${rows.length} player${rows.length === 1 ? '' : 's'}${rows.length > ps.rows.length ? ` · showing ${ps.rows.length}, type more to narrow` : ''}`
    : 'You and the players you met most';
  ps.list.replaceChildren(
    h('div', { class: 'ps-head' }, title),
    ...(body.length
      ? body
      : [
          h(
            'div',
            { class: 'ps-note' },
            id
              ? 'This SteamID is in none of your demos. Stats come from your own demos only.'
              : idx.players.length
                ? 'No player with that name in your demos.'
                : 'No demos read yet.'
          )
        ])
  );
  ps.list.classList.remove('hidden');
}
const markPlayerRow = () => ps.list.querySelectorAll('.ps-row').forEach((r, i) => r.classList.toggle('on', i === ps.sel));

function choosePlayer(steamid) {
  ps.input.value = '';
  ps.input.blur();
  openPlayer(steamid);
}

ps.input.addEventListener('focus', () => {
  ps.sel = 0;
  renderPlayerSearch();
});
ps.input.addEventListener('input', () => {
  ps.sel = 0;
  renderPlayerSearch();
});
ps.input.addEventListener('blur', () => {
  ps.seq++;
  ps.list.classList.add('hidden');
});
ps.input.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (ps.rows.length) {
      ps.sel = (ps.sel + (e.key === 'ArrowDown' ? 1 : -1) + ps.rows.length) % ps.rows.length;
      markPlayerRow();
    }
  } else if (e.key === 'Enter') {
    if (ps.rows[ps.sel]) choosePlayer(ps.rows[ps.sel].steamid);
  } else if (e.key === 'Escape') {
    ps.input.value = '';
    ps.input.blur();
  }
});
document.addEventListener('keydown', e => {
  if (e.target.closest('.cmp-menu')) return;
  if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    ps.input.focus();
    ps.input.select();
  }
});

// Maps page lives in maps-ui.js (loaded after this file).

