/* global $, api, state, h, icon, ICONS, clamp, pct, fmtNum, fmtDate, fmtShort, ago, UI_LOCALE, mapName, mapThumb, ratingClass, steamAvatar, spinner, toast, renderContent, showView, openDemo, openHighlightStudio, playerMenu, cmpMenu, filteredMatches, aggregate, per, TILES, statTile, histogram, RATING_LEVELS, OverviewLayout, OverviewEditor, OverviewModules, customizeOverview, openLatestDeaths */
'use strict';

// Overview dashboard page and shared card/panel building blocks (extracted from app.js; loaded after
// it): filtered match list, cards/kv/barList/avatar/big, histogram popup, score panel, module cards,
// renderOverview and match shortcuts. Keeps legacy global names used by feature modules and scripts.

// ---------- Overview (dashboard) ----------
// Everything is added up here from the per-match summaries (api.profile), so filters are instant.
state.ov = { mode: 'all', map: 'all', period: 'all' };
function filteredMatches(f = state.ov) {
  let list = (shownProfile()?.matches || []).filter(m => (f.mode === 'all' || m.mode === f.mode) && (f.map === 'all' || m.map === f.map));
  list.sort((a, b) => b.date - a.date);
  if (f.period.endsWith('d')) {
    const since = Date.now() - parseInt(f.period, 10) * 86400000;
    list = list.filter(m => m.date >= since);
  } else if (f.period !== 'all') list = list.slice(0, +f.period);
  return list;
}

// Small building blocks
function card(title, body, { span = 1, extra = null, cls = '' } = {}) {
  return h(
    'section',
    { class: `dcard span-${span} ${cls}` },
    title ? h('div', { class: 'dcard-head' }, h('h4', {}, title), h('span', { class: 'spacer' }), extra) : null,
    ...[body].flat()
  );
}
function kv(rows) {
  return h(
    'div',
    { class: 'kv' },
    ...rows.map(([k, v, cls]) => h('div', { class: 'kv-row' }, h('span', {}, k), h('b', { class: cls || '' }, v)))
  );
}
function barList(rows, { empty = 'Nothing yet' } = {}) {
  if (!rows.length) return h('div', { class: 'muted-note' }, empty);
  return h(
    'div',
    { class: 'bars' },
    ...rows.map(r =>
      h(
        'div',
        { class: `bar-row ${r.onclick ? 'clickable' : ''}`, onclick: r.onclick, title: r.title },
        h(
          'div',
          { class: 'bar-top' },
          r.lead || null,
          h('span', { class: 'bar-label' }, r.label),
          h('span', { class: 'spacer' }),
          r.note ? h('span', { class: 'bar-note' }, r.note) : null,
          h('b', { class: r.cls || '' }, r.value)
        ),
        h(
          'div',
          { class: 'bar-track' },
          h('div', { class: `bar-fill ${r.fillCls || ''}`, style: { width: `${clamp(r.frac, 0, 1) * 100}%` } })
        )
      )
    )
  );
}

// A player's Steam profile picture, showing Steam's default picture (the CSS background) until (or
// unless) theirs arrives. Pictures are fetched once by the main process and cached on disk; late arrivals
// are patched into every .avatar[data-sid] on screen, so nothing needs re-rendering.
const avatarFiles = new Map(); // steamid -> picture file
const avatarAsked = new Set();
let avatarBatch = null;
function avatar(name, steamid, cls = '') {
  const el = h('span', { class: `avatar ${cls}`, 'data-sid': steamid || null });
  if (!steamid) return el;
  if (avatarFiles.has(steamid)) setAvatarPic(el, avatarFiles.get(steamid));
  else if (!avatarAsked.has(steamid)) {
    avatarAsked.add(steamid);
    if (!avatarBatch) {
      avatarBatch = [];
      setTimeout(() => {
        const ids = avatarBatch;
        avatarBatch = null;
        api.avatars(ids).then(gotAvatars, () => {});
      });
    }
    avatarBatch.push(steamid);
  }
  return el;
}
// An avatar that opens the player's Steam profile in the browser (matches and the overview).
function steamAvatar(name, steamid, cls = '') {
  const el = avatar(name, steamid, cls);
  if (!/^7656\d{13}$/.test(steamid || '')) return el; // bots have no profile
  el.classList.add('steam-link');
  el.title = trText(`Open ${name}’s Steam profile`);
  el.onclick = e => {
    e.stopPropagation();
    api.openSteamProfile(steamid);
  };
  return el;
}
function setAvatarPic(el, file) {
  if (el.dataset.file === file) return;
  el.dataset.file = file;
  el.classList.add('pic');
  el.replaceChildren(
    h('img', {
      src: api.fileUrl(file),
      alt: '',
      draggable: 'false',
      onerror: () => {
        el.classList.remove('pic');
        el.replaceChildren();
      }
    })
  );
}
function gotAvatars(files) {
  for (const [id, file] of Object.entries(files || {})) {
    avatarFiles.set(id, file);
    for (const el of document.querySelectorAll(`.avatar[data-sid="${id}"]`)) setAvatarPic(el, file);
  }
}
api.onAvatars(gotAvatars);
const big = (value, unit, note) =>
  h(
    'div',
    { class: 'big-line' },
    h('span', { class: 'big' }, value, unit ? h('small', {}, unit) : null),
    note ? h('span', { class: 'big-note' }, note) : null
  );

// The stat tiles: one value per match (null when it doesn't apply, e.g. no opening duel) for the
// histogram, and the value of the whole selection (weighted by rounds, or pooled aim samples).
// The matches behind one histogram bar, in a popup above (or below) the bar. One shared element on
// <body> so tiles don't clip it; it stays open while the mouse moves from the bar into it.
const histPop = h('div', {
  class: 'hist-pop hidden',
  onmouseenter: () => clearTimeout(histPop.timer),
  onmouseleave: () => hideHistPopSoon()
});
document.body.append(histPop);
function showHistPop(chart, b, n, items, fmt) {
  clearTimeout(histPop.timer);
  if (histPop.chart === chart && histPop.bin === b && !histPop.classList.contains('hidden')) return;
  histPop.chart?.querySelector('rect.hl')?.classList.remove('hl');
  chart.querySelector(`rect[data-bar="${b}"]`)?.classList.add('hl');
  Object.assign(histPop, { chart, bin: b });
  const vs = items.map(it => it.v);
  const lo = fmt(Math.min(...vs)),
    hi = fmt(Math.max(...vs));
  const list = [...items].sort((x, y) => y.m.date - x.m.date);
  histPop.replaceChildren(
    h(
      'div',
      { class: 'hp-head' },
      h('span', {}, `${list.length} match${list.length === 1 ? '' : 'es'}`),
      h('span', {}, lo === hi ? lo : `${lo} – ${hi}`)
    ),
    h(
      'div',
      { class: 'hp-list' },
      ...list.map(({ v, m }) =>
        h(
          'button',
          {
            class: 'hp-row',
            title: `${fmtDate(m.date)} · open the scoreboard`,
            onclick: () => {
              hideHistPop();
              openMatch(m);
            }
          },
          mapThumb(m.map),
          h('span', { class: 'hp-t' }, h('b', {}, mapName(m.map)), h('small', {}, ago(m.date))),
          h(
            'span',
            { class: 'hp-r' },
            h('b', {}, fmt(v)),
            h('span', { class: `hp-res r-${m.result}` }, h('i', {}, m.result), `${m.score[0]}:${m.score[1]}`)
          )
        )
      )
    )
  );
  histPop.classList.remove('hidden');
  // Centered on the bar, above the chart (below it when there's no room), kept inside the window.
  const r = chart.getBoundingClientRect(),
    p = histPop.getBoundingClientRect();
  const cx = r.left + ((b + 0.5) / n) * r.width;
  const top = r.top - p.height - 8 >= 8 ? r.top - p.height - 8 : r.bottom + 8;
  histPop.style.left = `${clamp(cx - p.width / 2, 8, window.innerWidth - p.width - 8)}px`;
  histPop.style.top = `${clamp(top, 8, window.innerHeight - p.height - 8)}px`;
}
function hideHistPop() {
  clearTimeout(histPop.timer);
  histPop.classList.add('hidden');
  histPop.chart?.querySelector('rect.hl')?.classList.remove('hl');
  histPop.chart = null;
}
function hideHistPopSoon() {
  clearTimeout(histPop.timer);
  histPop.timer = setTimeout(hideHistPop, 180);
}
document.addEventListener(
  'scroll',
  e => {
    if (!histPop.contains(e.target)) hideHistPop();
  },
  true
);

// Left panel: the rating as the headline number, with what it is made of.
function scorePanel(t, last10, list, layout = OverviewLayout.normalize(state.settings?.overviewLayout)) {
  const r = t.rating;
  const editing = !!state.ovEdit;
  const level = r == null ? null : RATING_LEVELS.find(([min]) => r >= min)[1];
  const kast = per(100 * t.kastRounds, t.rounds) || 0,
    hs = per(100 * t.hs, t.kills) || 0,
    wr = pct(t.won, t.played);
  const row = (entry, label, value, frac, title) =>
    h(
      'div',
      {
        class: 'sp-row',
        title,
        'data-rating-stat': entry.id,
        style: { '--mspan': entry.span || 6, '--rh': entry.height ? `${entry.height}px` : null }
      },
      h(
        'div',
        { class: 'sp-row-top' },
        h('span', { class: 'sp-dot' }),
        label,
        h('span', { class: 'spacer' }),
        h('b', {}, value),
        editing ? OverviewEditor.hideRatingStat(entry) : null
      ),
      frac == null
        ? null
        : h('div', { class: 'bar-track' }, h('div', { class: 'bar-fill', style: { width: `${clamp(frac, 0, 1) * 100}%` } }))
    );
  const defaults = {
    winRate: ['Win rate', `${wr}%`, wr / 100, `${t.won} won · ${t.lost} lost${t.tied ? ` · ${t.tied} tied` : ''}`],
    kd: ['K/D', t.kd.toFixed(2), t.kd / 2, `${fmtNum(t.kills)} kills · ${fmtNum(t.deaths)} deaths`],
    adr: ['ADR', t.adr.toFixed(0), t.adr / 120, `${fmtNum(t.damage)} damage in ${fmtNum(t.rounds)} rounds`],
    kast: ['KAST', `${kast.toFixed(0)}%`, kast / 100, 'Rounds with a kill, regular assist, survival or traded death (flash assists count separately)'],
    headshot: ['Headshot %', `${hs.toFixed(0)}%`, hs / 100, `${fmtNum(t.hs)} headshot kills`]
  };
  const scales = { kills: 1.2, deaths: 1.2, opening: 100, multi: 100, reaction: 1000, damageTime: 1000, utility: 30, flashed: 1 };
  const rows = layout.ratingStats
    .filter(entry => !entry.hidden)
    .map(entry => {
      let node;
      if (defaults[entry.id]) node = row(entry, ...defaults[entry.id]);
      else {
        const def = TILES.find(tile => tile.id === entry.id),
          value = def.t(t);
        const available = value != null && Number.isFinite(value);
        node = row(
          entry,
          def.k,
          available ? `${value.toFixed(def.d)}${def.u || ''}` : '—',
          available ? value / scales[entry.id] : null,
          def.tip
        );
      }
      return editing ? OverviewEditor.editable(node, 'ratingStat', entry, layout.ratingStats) : node;
    });
  const breakdown = h('div', { class: 'sp-breakdown' }, ...rows);
  if (editing) OverviewEditor.sortable(breakdown, layout.ratingStats);
  const last = list.slice(0, 10);
  return h(
    'aside',
    { class: 'score-panel' },
    h(
      'div',
      { class: 'ov-score-head' },
      h(
        'div',
        { class: 'sp-k', title: 'Community reconstruction of HLTV Rating 2.0 (flashed.gg formula; 1.00 = average; current HLTV uses Rating 3.0)' },
        'Rating ≈ HLTV 2.0'
      ),
      h('div', { class: 'sp-v' }, r == null ? '—' : r.toFixed(2)),
      level ? h('div', { class: 'sp-level', title: 'Rating compared with a 1.00 typical player' }, level) : null,
      h('div', { class: 'bar-track sp-bar' }, h('div', { class: 'bar-fill', style: { width: `${clamp((r ?? 0) / 2, 0, 1) * 100}%` } })),
      list.length > 10 && last10.rating != null && r != null
        ? h(
            'div',
            { class: `sp-trend ${last10.rating > r + 0.005 ? 'up' : last10.rating < r - 0.005 ? 'down' : ''}` },
            `${last10.rating > r + 0.005 ? '▲' : last10.rating < r - 0.005 ? '▼' : '='} last 10: ${last10.rating.toFixed(2)}`
          )
        : null
    ),
    rows.length || editing ? h('div', { class: 'sp-label' }, 'Breakdown') : null,
    editing ? OverviewEditor.chips('ratingStat', layout.ratingStats) : null,
    rows.length ? breakdown : null,
    editing && !rows.length
      ? h('div', { class: 'sp-breakdown-empty muted-note' }, 'No breakdown stats. Add them with the + buttons above.')
      : null,
    h('div', { class: 'sp-label' }, 'Form'),
    h(
      'div',
      { class: 'form' },
      ...last.map(m =>
        h(
          'button',
          {
            class: `form-m r-${m.result}`,
            onclick: () => openMatch(m),
            title: `${mapName(m.map)} · ${m.score[0]}:${m.score[1]} · ${fmtDate(m.date)}${m.rating != null ? `\nRating ${m.rating.toFixed(2)}` : ''}`
          },
          m.result === 'T' ? 'D' : m.result
        )
      )
    ) // a draw is D, as on Maps (T reads as the T side)
  );
}

function renderOverview() {
  const view = $('#view-overview');
  const p = shownProfile();
  const other = !!state.who;
  const editing = state.ovEdit;
  if (editing && OverviewEditor.paused()) return; // the drop re-renders
  const layout = editing ? editing.draft : OverviewLayout.normalize(state.settings?.overviewLayout);
  const page = (...body) => {
    const node = h('div', { class: `page dash-page ov-page ov-density-${layout.density}${editing ? ' ov-editing' : ''}` }, ...body);
    renderContent(view, 'overview', node);
    return node;
  };
  const back = playerMenu();
  if (!p)
    return page(
      back,
      h('div', { class: 'empty' }, spinner(28), h('h2', {}, other ? 'Loading this player’s stats…' : 'Loading your stats…'))
    );
  if (other && !p.matches.length) {
    return page(
      h(
        'div',
        { class: 'empty' },
        icon(ICONS.demo, 'class="big"'),
        h('h2', {}, p.error ? 'Could not read this player’s stats' : 'No matches with this player'),
        h('div', {}, p.error || 'Stats come from your own demos only: this player is in none of the demos read so far.'),
        h('div', { style: { marginTop: '14px' } }, back)
      )
    );
  }
  if (!p.steamid)
    return page(
      h(
        'div',
        { class: 'empty' },
        h('h2', {}, 'Which player are you?'),
        h('div', {}, 'No Steam account was found on this PC. Enter your SteamID64 in Settings → Counter-Strike 2.'),
        h('button', { class: 'btn primary', style: { marginTop: '14px' }, onclick: () => showView('settings') }, 'Open Settings')
      )
    );
  const pending = state.demos.filter(d => !d.summary && !d.failed).length;
  if (!p.matches.length) {
    return page(
      h(
        'div',
        { class: 'empty' },
        pending ? spinner(28) : icon(ICONS.demo, 'class="big"'),
        h('h2', {}, pending ? `Reading your demos… ${pending} left` : 'No matches with you yet'),
        h(
          'div',
          {},
          pending
            ? 'Your stats appear here as soon as the first demos are read. Each demo is only read once.'
            : 'Download your matches in CS2 (Watch → Your Matches) or in the Downloads tab, and they show up here.'
        )
      )
    );
  }

  const f = state.ov;
  const all = p.matches;
  const modes = [...new Set(all.map(m => m.mode))];
  const maps = [...new Set(all.map(m => m.map))].sort((a, b) => mapName(a).localeCompare(mapName(b)));
  if (f.map !== 'all' && !maps.includes(f.map)) f.map = 'all';
  const list = filteredMatches();
  const t = aggregate(list);
  const last10 = aggregate(list.slice(0, 10));
  const rerender = () => renderOverview();

  // Another player: how often they were on my team or against me (from my own summaries of the same demos).
  let together = null;
  if (other) {
    const mine = new Map((state.profile?.matches || []).map(m => [m.id, m]));
    const both = list.filter(m => mine.has(m.id));
    const withMe = both.filter(m => mine.get(m.id).mates?.some(([id]) => id === p.steamid));
    const wonWith = withMe.filter(m => m.result === 'W').length;
    together = [
      withMe.length ? `${withMe.length} with you (${pct(wonWith, withMe.length)}% won)` : null,
      both.length - withMe.length ? `${both.length - withMe.length} against you` : null
    ]
      .filter(Boolean)
      .join(' · ');
  }
  const filterMenu = (key, options) =>
    cmpMenu({
      value: f[key],
      search: key === 'map' && options.length > 10,
      noun: key === 'map' ? 'maps' : 'options',
      items: options.map(([value, label]) => ({ value, label, icon: () => cmpFilterIcon(key, value) })),
      onpick: v => {
        f[key] = v;
        rerender();
      }
    });
  const head = h(
    'div',
    { class: 'dash-head' },
    steamAvatar(p.name, p.steamid, 'large'),
    h(
      'div',
      { class: 'dash-title' },
      h(
        'div',
        { class: 'ov-title-row' },
        h(
          'h2',
          {},
          playerMenu({ trigger: p.name || 'Your stats' }),
          other ? h('span', { class: 'dash-tag', title: `SteamID ${p.steamid}` }, 'Player') : null
        ),
        editing ? null : OverviewEditor.button()
      ),
      h(
        'div',
        { class: 'sub' },
        `${t.played} match${t.played === 1 ? '' : 'es'} · ${fmtNum(t.rounds)} rounds`,
        together ? ` · ${together}` : null,
        pending ? h('span', {}, ' · ', spinner(11), ` reading ${pending} more`) : null
      )
    ),
    h('span', { class: 'spacer' }),
    h(
      'div',
      { class: 'ov-head-right' },
      h(
        'div',
        { class: 'ov-quick-links', 'aria-label': 'Demo and highlight shortcuts' },
        h('button', { class: 'btn ov-quick-hl', type: 'button', onclick: () => openHighlightStudio() }, 'Highlights'),
        h('button', { class: 'btn', type: 'button', onclick: () => showView('clips') }, 'Clips'),
        h('button', { class: 'btn', type: 'button', onclick: () => showView('matches') }, 'Matches'),
        h('button', { class: 'btn', type: 'button', onclick: () => openLatestDeaths() }, 'Review deaths')
      ),
      h(
        'div',
        { class: 'cmp-filters' },
        modes.length > 1 ? filterMenu('mode', [['all', 'All modes'], ...modes.map(m => [m, m])]) : null,
        maps.length > 1 ? filterMenu('map', [['all', 'All maps'], ...maps.map(m => [m, mapName(m)])]) : null,
        filterMenu('period', PERIODS)
      )
    )
  );
  const editBar = editing ? OverviewEditor.bar() : null;
  if (!list.length)
    return page(
      head,
      editBar,
      h('div', { class: 'empty' }, h('h2', {}, 'No matches for these filters'), h('div', {}, 'Pick another period, map or mode.'))
    );

  const statTiles = layout.stats
    .filter(entry => !entry.hidden)
    .map(entry => [entry, TILES.find(tile => tile.id === entry.id)])
    .filter(([, tile]) => tile);
  const tilesGrid = () => {
    const grid = h(
      'div',
      { class: 'tiles' },
      ...statTiles.map(([entry, d]) => {
        const tile = statTile(d, list, t, last10, layout.histograms);
        return editing ? OverviewEditor.editable(tile, 'stat', entry, layout.stats) : tile;
      })
    );
    return editing ? OverviewEditor.sortable(grid, layout.stats) : grid;
  };
  const modules = {
    rating: () => scorePanel(t, last10, list, layout),
    stats: () =>
      h(
        'div',
        { class: 'ov-stats' },
        h(
          'div',
          { class: 'sec' },
          h('h3', {}, 'Stats overview'),
          h(
            'span',
            { class: 'hint legend-inline' },
            h('span', { title: 'White dashed line: average across the selected matches' }, h('i', { class: 'lg-avg' }), 'selected average'),
            list.length > 10
              ? h('span', { title: 'Solid line: average of the last 10 matches' }, h('i', { class: 'lg-rec' }), 'last 10 average')
              : null,
            h('b', { class: 'lg-dot good' }),
            'better than a typical player',
            h('b', { class: 'lg-dot mid' }),
            'typical',
            h('b', { class: 'lg-dot bad' }),
            'worse'
          ),
          editing ? OverviewEditor.chips('stat', layout.stats) : null
        ),
        statTiles.length
          ? tilesGrid()
          : h(
              'div',
              { class: 'muted-note' },
              editing
                ? 'Every stat is hidden. Add tiles back with the + buttons above.'
                : 'No stats selected. Choose your tiles in Customize overview.'
            )
      ),
    trend: () => trendCard(list),
    recent: () => recentCard(list),
    clutches: () => clutchCard(t),
    opening: () => entryCard(t),
    sides: () => sidesCard(t),
    multi: () => multiCard(t)
  };
  const sections = layout.sections
    .filter(entry => !entry.hidden)
    .map(entry => {
      const own = layout.modules[entry.id];
      const visible = own.filter(module => !module.hidden);
      if (!visible.length) return editing ? OverviewEditor.section(entry, null) : null;
      const slot = node =>
        h(
          'div',
          {
            class: `ov-slot${entry.span === 12 ? ' ov-full' : ''}`,
            style: { '--span': entry.span, '--h': entry.height ? `${entry.height}px` : null }
          },
          node
        );
      const custom = visible.some(module => module.span) ? ' ov-mgrid' : '';
      const cards = visible.map(module => {
        const node = (modules[module.id] || (() => OverviewModules[module.id]({ t, list, last10 })))();
        node.classList.add(`ov-module-${module.id}`);
        if (custom) node.style?.setProperty('--mspan', module.span || OverviewLayout.defaultModuleSpan(module.id));
        if (module.height) node.style?.setProperty('--mh', `${module.height}px`);
        return editing ? OverviewEditor.editable(node, 'module', module, own, entry.id) : node;
      });
      // While dragging, the two-column sections swap their column widths as soon as the cards swap.
      const firstClass = (grid, id, cls) => ids => grid.classList.toggle(cls, ids[0] === id);
      let node, grid;
      if (entry.id === 'performance')
        node = grid = h(
          'section',
          {
            class: `ov-top ${visible.length === 1 ? 'ov-single' : ''} ${visible[0].id === 'stats' ? 'ov-stats-first' : ''}${custom}`
          },
          ...cards
        );
      else if (entry.id === 'history')
        node = grid = h(
          'section',
          {
            class: `ov-history ${visible.length === 1 ? 'ov-single' : ''} ${visible[0].id === 'recent' ? 'ov-recent-first' : ''}${custom}`
          },
          ...cards
        );
      else
        node = h(
          'section',
          { class: 'ov-sec' },
          editing ? null : h('div', { class: 'sec' }, h('h3', {}, OverviewLayout.sections.find(s => s.id === entry.id).label)),
          (grid = h('div', { class: `dash ov-modules ov-modules-${entry.id}${custom}` }, ...cards))
        );
      if (!editing) return slot(node);
      OverviewEditor.sortable(
        grid,
        own,
        entry.id === 'performance'
          ? firstClass(grid, 'stats', 'ov-stats-first')
          : entry.id === 'history'
            ? firstClass(grid, 'recent', 'ov-recent-first')
            : null
      );
      return OverviewEditor.section(entry, node);
    })
    .filter(Boolean);
  const emptyNote = editing
    ? h('div', { class: 'empty' }, h('h2', {}, 'Everything is hidden'), h('div', {}, 'Add sections back from the Hidden tray above.'))
    : h(
        'div',
        { class: 'empty' },
        h('h2', {}, 'Your Overview, your way'),
        h('div', {}, 'All modules are hidden. Customize overview brings them back.'),
        h('button', { class: 'btn primary', onclick: customizeOverview }, 'Choose modules')
      );
  // Sections sit on a 12-column grid by their saved width. When all are full width they stack in a column, so the
  // match history can still take the window's spare height.
  const stacked = !editing && layout.sections.every(entry => entry.hidden || entry.span === 12);
  const grid = sections.length ? h('div', { class: `ov-sections${stacked ? ' ov-stack' : ''}` }, ...sections) : emptyNote;
  page(head, editBar, grid);
  if (editing && sections.length) OverviewEditor.sortable(grid, layout.sections);
}

function clutchCard(t) {
  return card('Clutches', [
    big(`${pct(t.clutchWon, t.clutchPlayed)}`, '%', `${t.clutchWon} won of ${t.clutchPlayed}`),
    barList(
      [1, 2, 3, 4, 5].map(n => {
        const [w, p] = t.clutch[n];
        return {
          label: `1v${n}`,
          note: `${w}/${p}`,
          value: p ? `${pct(w, p)}%` : '—',
          frac: p ? w / p : 0,
          title: `1v${n}: won ${w} of ${p}`
        };
      })
    )
  ]);
}

function entryCard(t) {
  const row = (label, s, cls) => ({
    label,
    note: `${s.fk}–${s.fd}`,
    value: `${pct(s.fk, s.fk + s.fd)}%`,
    frac: s.fk + s.fd ? s.fk / (s.fk + s.fd) : 0,
    fillCls: cls,
    title: `${s.fk} opening kills, ${s.fd} opening deaths · in the opening duel in ${pct(s.fk + s.fd, s.rounds)}% of ${s.rounds} rounds`
  });
  return card('Opening duels', [
    big(`${pct(t.fk, t.fk + t.fd)}`, '%', `won · you took ${pct(t.fk + t.fd, t.rounds)}% of them`),
    barList([row('T side', t.side.T, 't'), row('CT side', t.side.CT, 'ct')])
  ]);
}

// Rating per match, oldest to newest, with the 1.00 line and a 5-match average.
// Monotone cubic interpolation rounds the joins without inventing peaks between matches.

function trendCard(list) {
  const ms = list
    .filter(m => m.rating != null)
    .slice(0, 40)
    .reverse();
  if (ms.length < 2) return card('Rating per match', h('div', { class: 'muted-note' }, 'Needs at least two matches.'));
  const el = h('div', { class: 'trend-wrap' });
  const draw = () => {
    const W = Math.max(200, el.clientWidth),
      H = Math.max(70, el.clientHeight),
      padL = 34,
      padR = 12,
      padT = 12,
      padB = 22;
    const vals = ms.map(m => m.rating);
    const rawLo = Math.min(0.4, Math.min(...vals)),
      rawHi = Math.max(1.6, Math.max(...vals));
    const step = Math.max(0.5, Math.ceil(((rawHi - rawLo) / Math.max(1, (H - padT - padB) / 18)) * 2) / 2);
    const lo = Math.floor(rawLo / step) * step,
      hi = Math.ceil(rawHi / step) * step; // grid snapped to the data so no point sits past the last line
    const x = i => padL + (W - padL - padR) * (ms.length === 1 ? 0.5 : i / (ms.length - 1));
    const y = v => padT + (H - padT - padB) * (1 - (v - lo) / (hi - lo));
    const avg = vals.map((_, i) => {
      const s = vals.slice(Math.max(0, i - 4), i + 1);
      return s.reduce((a, b) => a + b, 0) / s.length;
    });
    const grid = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step)
      grid.push(
        `<line x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}" class="${Math.abs(v - 1) < 1e-9 ? 'g-one' : 'g'}"/><text x="${padL - 6}" y="${y(v) + 4}" class="g-t">${v.toFixed(1)}</text>`
      );
    if (Math.abs(1 / step - Math.round(1 / step)) > 1e-9)
      grid.push(`<line x1="${padL}" x2="${W - padR}" y1="${y(1)}" y2="${y(1)}" class="g-one"/>`);
    const line = pts => smoothRatingPath(pts.map((v, i) => [x(i), y(v)]));
    const ratingPath = line(vals);
    const area = `${ratingPath}L${x(vals.length - 1)},${H - padB}L${x(0)},${H - padB}Z`;
    const svg = `<svg viewBox="0 0 ${W} ${H}" class="trend-svg"><defs><linearGradient id="tFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" class="t-stop-a"/><stop offset="1" class="t-stop-b"/></linearGradient></defs>${grid.join('')}
      <path d="${area}" class="t-area"/><path d="${ratingPath}" class="t-line"/><path d="${line(avg)}" class="t-avg"/>
      ${ms.map((m, i) => `<circle cx="${x(i)}" cy="${y(m.rating)}" r="4.5" class="t-pt r-${m.result}" data-i="${i}"><title>${mapName(m.map).replace(/[<&]/g, '')} ${m.score[0]}:${m.score[1]} · rating ${m.rating.toFixed(2)} · ${fmtShort(m.date)}</title></circle>`).join('')}</svg>`;
    el.innerHTML = svg;
  };
  const observer = new ResizeObserver(() => {
    if (!el.isConnected) return observer.disconnect();
    draw();
  });
  observer.observe(el);
  el.addEventListener('click', e => {
    const i = e.target.dataset?.i;
    if (i !== undefined) openMatch(ms[+i]);
  });
  return card(
    'Rating per match',
    [
      el,
      h(
        'div',
        { class: 'legend' },
        h('span', { class: 'lg l-line' }, 'Rating'),
        h('span', { class: 'lg l-avg' }, '5-match average'),
        h('span', { class: 'lg l-w' }, 'Win'),
        h('span', { class: 'lg l-l' }, 'Loss')
      )
    ],
    { extra: h('span', { class: 'hint' }, `last ${ms.length} matches · click a point to open it`) }
  );
}

function multiCard(t) {
  const rounds = Object.values(t.multi).reduce((a, b) => a + b, 0);
  return card('Multi-kills', [
    big(fmtNum(rounds), null, `rounds with 2+ kills · ${pct(rounds, t.rounds)}%`),
    h(
      'div',
      { class: 'multi' },
      ...[
        [2, '2K'],
        [3, '3K'],
        [4, '4K'],
        [5, 'ACE']
      ].map(([n, l]) => h('div', { class: `multi-c m${n}` }, h('div', { class: 'v' }, t.multi[n]), h('div', { class: 'k' }, l)))
    ),
    kv([
      ['Trade kills', fmtNum(t.trades)],
      ['Flash assists', fmtNum(t.flashAssists)]
    ])
  ]);
}

function sidesCard(t) {
  const row = (s, cls) => {
    const d = t.side[s];
    return {
      label: `${s} side`,
      note: `${fmtNum(d.won)}/${fmtNum(d.rounds)}`,
      value: `${pct(d.won, d.rounds)}%`,
      frac: d.rounds ? d.won / d.rounds : 0,
      fillCls: cls,
      title: `${d.won} of ${d.rounds} rounds won`
    };
  };
  return card('Rounds won', [
    big(`${pct(t.side.T.won + t.side.CT.won, t.side.T.rounds + t.side.CT.rounds)}`, '%', `of ${fmtNum(t.rounds)} rounds`),
    barList([row('T', 't'), row('CT', 'ct')])
  ]);
}

function recentCard(list) {
  const last = list.slice(0, 8);
  return card(
    'Last matches',
    h(
      'div',
      { class: 'recent' },
      ...last.map(m =>
        h(
          'button',
          { class: `recent-m r-${m.result}`, onclick: () => openMatch(m), title: `${fmtDate(m.date)} · open the scoreboard` },
          mapThumb(m.map),
          h(
            'span',
            { class: 'recent-t' },
            h('b', {}, mapName(m.map)),
            h('small', {}, new Date(m.date).toLocaleDateString(UI_LOCALE, { day: 'numeric', month: 'short' }))
          ),
          h('span', { class: `recent-sc score-${m.result === 'W' ? 'w' : m.result === 'L' ? 'l' : 'd'}` }, `${m.score[0]}:${m.score[1]}`),
          h('span', { class: 'recent-kd' }, `${m.kills}–${m.deaths}`),
          h('span', { class: `rtg ${ratingClass(m.rating)}` }, m.rating == null ? '—' : m.rating.toFixed(2))
        )
      )
    ),
    { extra: h('button', { class: 'link-btn', onclick: () => showView('matches') }, 'All matches →') }
  );
}

// Opens a match from the dashboard or the Maps page (on its scoreboard).
function openMatch(m) {
  const d = state.demos.find(x => x.id === m.id) || state.demos.find(x => x.path === m.path);
  if (!d) return toast('This demo is no longer in your demo folders.', 'error');
  const player = state.who;
  openDemo(d, player || undefined, 'scoreboard');
}

// Quick shortcut from the player overview into the latest reviewed match's Deaths tab.
function openLatestDeaths() {
  const m = (shownProfile()?.matches || []).find(x => x.review && x.review.n);
  const d = m && (state.demos.find(x => x.id === m.id) || state.demos.find(x => x.path === m.path));
  if (!d) return showView('matches');
  openDemo(d, state.who || undefined, 'deaths');
}

