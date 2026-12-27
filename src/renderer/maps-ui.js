/* global $, api, state, h, icon, ICONS, toggle, select, pickSvg, PICK_ICONS, renderContent, renderDetail, spinner, toast, guard, clamp, pct, fmtNum, fmtDate, mapName, mapColor, mapEmblem, mapThumb, mapShot, mapShotUrl, artImg, radarInfo, radarFrame, radarImage, bestRoom, roomSelect, onLower, newView, resetZoom, zoomable, heatDisplayControls, heatLayerChips, heatWeaponButton, heatWeaponCounts, mapHeatData, mapDetail, prepareHeat, drawHeat, drawHeat, positionsCard, playerDemos, aggregate, shownProfile, openMatch, openHighlightStudio, viewInCs2Button */
'use strict';

// Maps page (extracted from app.js; loaded after it): map index, per-map record summary, maps
// gallery, aggregated heatmap data and the zoomable map detail view. Keeps legacy global names.

// ---------- Maps ----------
// Every map with parsed demos; per map one big zoomable radar with kills, deaths, damage and grenades
// from all its matches, for you or for everyone.
state.mp = {
  map: null,
  who: 'me',
  side: 'both',
  layers: new Set(['kill', 'death']),
  display: 'heat',
  lines: true,
  weapon: new Set(),
  floor: 'upper',
  room: 'auto',
  data: null,
  loading: null,
  view: newView()
};

function mapsIndex() {
  const by = new Map();
  const seen = new Set();
  for (const d of playerDemos()) {
    const m = d.summary?.map;
    if (!m || seen.has(d.id)) continue;
    seen.add(d.id);
    const e = by.get(m) || by.set(m, { map: m, demos: 0, last: 0 }).get(m);
    e.demos++;
    e.last = Math.max(e.last, d.date);
  }
  const mine = aggregate(shownProfile()?.matches || []).maps;
  return [...by.values()].map(e => ({ ...e, me: mine[e.map] })).sort((a, b) => b.demos - a.demos || b.last - a.last);
}

// A win rate from one or two matches is noise; show the record and wait for a real sample.
function mapRecordSummary(me) {
  if (!me || !me.played) return null;
  const draws = me.played - me.won - me.lost;
  const enough = me.played >= 3;
  return {
    record: `${me.won} W · ${me.lost} L${draws > 0 ? ` · ${draws} D` : ''}`,
    enough,
    pct: enough ? pct(me.won, me.played) : null
  };
}

function renderMaps() {
  const view = $('#view-maps');
  pageBackdrop();
  if (state.mp.map) return renderContent(view, `map:${state.mp.map}`, mapDetail());
  const maps = mapsIndex();
  const pending = state.demos.filter(d => !d.summary && !d.failed).length;
  renderContent(
    view,
    'maps:list',
    h(
      'div',
      { class: 'page' },
      h(
        'div',
        { class: 'page-head' },
        h('h2', {}, 'Maps'),
        playerMenu(),
        h(
          'span',
          { class: 'dl-head-info' },
          'Open a map to explore every kill, death, grenade and match on it — or jump to its highlights.'
        ),
        h('span', { class: 'spacer' }),
        pending ? h('span', { class: 'hint' }, spinner(11), ` reading ${pending} demos…`) : null
      ),
      maps.length
        ? h(
            'div',
            { class: 'map-grid', style: { '--map-cols': maps.length <= 3 ? Math.max(1, maps.length) : maps.length === 4 ? 2 : 3 } },
            ...maps.map(e => {
              const info = radarMaps ? radarInfo(e.map) : null;
              const me = e.me;
              const rec = mapRecordSummary(me);
              // Without CS2's screenshot, the radar stands in for it.
              const radar = img => {
                if (!info) return img.remove();
                img.classList.add('radar');
                img.src = `radar/${radarName(info, e.map)}.png`;
              };
              return h(
                'button',
                {
                  class: 'map-card',
                  style: { '--c': mapColor(e.map) },
                  onclick: () => {
                    state.mp.map = e.map;
                    resetZoom(state.mp.view);
                    renderMaps();
                  }
                },
                artImg('map-card-photo', mapShotUrl(e.map), radar),
                h('span', { class: 'map-card-go', 'aria-hidden': 'true' }, 'Open map →'),
                h(
                  'div',
                  { class: 'map-card-body' },
                  h(
                    'div',
                    { class: 'map-card-title' },
                    mapEmblem(e.map, 'map-card-icon'),
                    h(
                      'div',
                      { class: 'map-card-t' },
                      h('div', { class: 'map-card-name' }, mapName(e.map)),
                      h(
                        'div',
                        { class: 'map-card-sub' },
                        `${e.demos} demo${e.demos === 1 ? '' : 's'}${me && me.played !== e.demos ? ` · ${me.played} played` : ''} · last ${new Date(e.last).toLocaleDateString(UI_LOCALE, { day: 'numeric', month: 'short' })}`
                      )
                    )
                  ),
                  rec
                    ? h(
                        'div',
                        { class: 'map-card-rec' },
                        h('span', {}, rec.record),
                        rec.enough
                          ? h('b', { class: rec.pct >= 50 ? 'good' : 'bad' }, `${rec.pct}%`)
                          : h(
                              'small',
                              { class: 'map-card-sample' },
                              me.played === 1 ? '1 match · no win rate yet' : 'Small sample · no win rate yet'
                            ),
                        rec.enough
                          ? h(
                              'div',
                              { class: 'bar-track' },
                              h('div', {
                                class: `bar-fill ${rec.pct >= 50 ? 'good' : 'bad'}`,
                                style: { width: `${rec.pct}%` }
                              })
                            )
                          : null
                      )
                    : h(
                        'div',
                        { class: 'map-card-rec muted' },
                        state.who ? 'This player is in none of these demos' : 'You are in none of these demos'
                      ),
                  info ? null : h('div', { class: 'map-card-sub' }, 'No radar image for this map')
                )
              );
            })
          )
        : h(
            'div',
            { class: 'empty' },
            pending ? spinner(28) : icon(ICONS.demo, 'class="big"'),
            h('h2', {}, pending ? 'Reading your demos…' : 'No maps yet'),
            h('div', {}, 'Maps appear once their demos have been read.')
          )
    )
  );
}

function mapHeatData() {
  const mp = state.mp;
  const n = state.demos.filter(d => d.summary?.map === mp.map).length;
  const key = `${mp.map}|${mp.who}|${state.who}|${n}`;
  if (mp.data?.key === key) return mp.data;
  if (mp.loading !== key) {
    mp.loading = key;
    api
      .mapHeat(mp.map, mp.who === 'all' ? 'all' : state.who)
      .then(v => {
        if (mp.loading === key) mp.data = { key, ...v };
      })
      .catch(e => {
        if (mp.loading === key) mp.data = { key, error: e.message };
      })
      .finally(() => {
        if (mp.loading === key) mp.loading = null;
        if (state.view === 'maps') renderMaps();
      });
  }
  return null;
}

function mapDetail() {
  const mp = state.mp,
    map = mp.map;
  const info = radarInfo(map);
  const rerender = () => renderMaps();
  const maps = mapsIndex();
  const head = h(
    'div',
    { class: 'page-head map-head' },
    h(
      'button',
      {
        class: 'btn ghost',
        onclick: () => {
          mp.map = null;
          rerender();
        }
      },
      icon('<path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2"/>'),
      'All maps'
    ),
    h('h2', { class: 'map-title' }, mapEmblem(map, 'map-title-icon'), mapName(map)),
    maps.length > 1
      ? select(
          map,
          maps.map(e => [e.map, `${mapName(e.map)} (${e.demos})`]),
          v => {
            mp.map = v;
            resetZoom(mp.view);
            rerender();
          },
          { seg: false, icon: pickMap, noun: 'maps' }
        )
      : null,
    h(
      'button',
      { class: 'btn primary map-hl-open', type: 'button', onclick: () => openHighlightStudio({ map }) },
      pickSvg(PICK_ICONS.star),
      'Highlights on this map'
    ),
    h('span', { class: 'spacer' }),
    playerMenu(),
    h(
      'div',
      { class: 'tabs' },
      ...[
        ['me', state.who ? 'Player' : 'Me'],
        ['all', 'Everyone']
      ].map(([k, l]) =>
        h(
          'button',
          {
            class: mp.who === k ? 'on' : '',
            onclick: () => {
              mp.who = k;
              if (k === 'all') mp.layers.delete('shot');
              rerender();
            }
          },
          l
        )
      )
    )
  );
  const wrap = (...body) => h('div', { class: 'page map-page' }, head, ...body);
  if (info === null)
    return wrap(
      h(
        'div',
        { class: 'empty' },
        h('h2', {}, 'No radar for this map'),
        h('div', {}, `There is no radar image for ${mapName(map)} yet. Run scripts/extract-radars.js after a CS2 update to add new maps.`)
      )
    );
  const data = info && mapHeatData();
  if (!data) return wrap(h('div', { class: 'empty' }, spinner(28), h('h2', {}, 'Collecting every match on this map…')));
  if (data.error) return wrap(h('div', { class: 'err-box' }, data.error));

  const weaponCounts = heatWeaponCounts(data.points, mp);
  const floors = info.lowerBelow !== undefined;
  const pts = data.points.filter(
    p =>
      (mp.side === 'both' || p[1] === (mp.side === 'T' ? 0 : 1)) &&
      (!mp.weapon.size || !WEAPON_KINDS.has(p[0]) || heatWeaponCodes(p).some(code => mp.weapon.has(code))) &&
      (!floors || onLower(info, p[5]) === (mp.floor === 'lower'))
  );
  let room = null,
    roomCounts = null;
  if (info.rooms) {
    roomCounts = {};
    for (const p of pts)
      if (mp.layers.has(HEAT_LAYERS[p[0]][0])) {
        const r = bestRoom(info, [[p[3], p[4]]]);
        if (r) roomCounts[r] = (roomCounts[r] || 0) + 1;
      }
    room =
      mp.room === 'auto' ? Object.entries(roomCounts).sort((x, y) => y[1] - x[1])[0]?.[0] || null : mp.room === 'overview' ? null : mp.room;
  }
  const frame = radarFrame(info, map, { room, lower: floors && mp.floor === 'lower' });
  if (mp.frameSrc !== frame.src) {
    mp.frameSrc = frame.src;
    resetZoom(mp.view);
  }

  const canvas = h('canvas', { width: 1800, height: 1800 });
  const prepared = prepareHeat(frame, pts, mp.layers);
  const opts = { dots: mp.display === 'dots', lines: mp.lines };
  let img = null;
  const redraw = () => drawHeat(canvas, img, mp.view, prepared, opts);
  radarImage(frame.src).then(i => {
    img = i;
    redraw();
  });

  const controls = card(
    'Show',
    [
      h(
        'div',
        { class: 'ctl-row' },
        h('label', {}, 'Side'),
        h(
          'div',
          { class: 'tabs' },
          ...[
            ['both', 'Both'],
            ['T', 'T'],
            ['CT', 'CT']
          ].map(([k, l]) =>
            h(
              'button',
              {
                class: `${mp.side === k ? 'on' : ''} ${k !== 'both' ? 'side-' + k : ''}`,
                'aria-pressed': String(mp.side === k),
                title: k === 'both' ? 'Both sides' : `${k} side`,
                'aria-label': k === 'both' ? 'Both sides' : `${k} side`,
                onclick: () => {
                  mp.side = k;
                  rerender();
                }
              },
              sideIcon(k)
            )
          )
        )
      ),
      h('div', { class: 'ctl-row' }, h('label', {}, 'Display'), ...heatDisplayControls(mp, rerender)),
      weaponCounts.size > 1 ? h('div', { class: 'ctl-row' }, h('label', {}, 'Weapon'), heatWeaponButton(mp, weaponCounts, rerender)) : null,
      floors
        ? h(
            'div',
            { class: 'ctl-row' },
            h('label', {}, 'Floor'),
            h(
              'div',
              { class: 'tabs' },
              ...[
                ['upper', 'Upper'],
                ['lower', 'Lower']
              ].map(([k, l]) =>
                h(
                  'button',
                  {
                    class: mp.floor === k ? 'on' : '',
                    onclick: () => {
                      mp.floor = k;
                      rerender();
                    }
                  },
                  l
                )
              )
            )
          )
        : null,
      info.rooms
        ? h(
            'div',
            { class: 'ctl-row' },
            h('label', {}, 'Room'),
            roomSelect(
              info,
              mp.room,
              v => {
                mp.room = v;
                rerender();
              },
              roomCounts
            )
          )
        : null,
      h('div', { class: 'sub-head' }, 'Layers'),
      heatLayerChips(mp, pts, rerender, k => !(mp.who === 'all' && k === 'shot')),
      h(
        'div',
        { class: 'hint' },
        `${data.matches} match${data.matches === 1 ? '' : 'es'} · ${mp.who === 'all' ? 'all players' : state.who ? 'selected player' : 'only you'}${mp.display === 'dots' ? '' : ' · switch to Dots to see single positions'}`
      )
    ],
    { cls: 'map-controls' }
  );

  const me = aggregate((shownProfile()?.matches || []).filter(m => m.map === map));
  const rec = mapRecordSummary(me);
  const mine = (shownProfile()?.matches || []).filter(m => m.map === map).sort((a, b) => b.date - a.date);
  const stats = me.played
    ? card(
        (state.who ? state.other?.name || 'Player' : 'You') + ' on ' + mapName(map),
        [
          h(
            'div',
            { class: 'mini-stats' },
            ...[
              ['Win rate', rec?.enough ? `${rec.pct}%` : '—', rec?.enough ? (rec.pct >= 50 ? 'good' : 'bad') : ''],
              ['Rating', me.rating == null ? '—' : me.rating.toFixed(2), me.rating == null ? '' : ratingClass(me.rating)],
              ['K/D', me.kd.toFixed(2), qualityClass(me.kd, 1.05, 0.95)],
              ['ADR', me.adr.toFixed(0)]
            ].map(([k, v, cls]) => h('div', { class: 'mini-stat' }, h('div', { class: 'k' }, k), h('div', { class: `v ${cls || ''}` }, v)))
          ),
          !rec?.enough
            ? h(
                'div',
                { class: 'hint map-sample-note' },
                trText('Record {record} · win rate is shown from 3 matches on.', { record: rec?.record || '—' })
              )
            : null,
          barList([
            {
              label: 'T rounds won',
              value: `${pct(me.side.T.won, me.side.T.rounds)}%`,
              frac: me.side.T.rounds ? me.side.T.won / me.side.T.rounds : 0,
              fillCls: 't'
            },
            {
              label: 'CT rounds won',
              value: `${pct(me.side.CT.won, me.side.CT.rounds)}%`,
              frac: me.side.CT.rounds ? me.side.CT.won / me.side.CT.rounds : 0,
              fillCls: 'ct'
            }
          ]),
          h(
            'div',
            { class: 'sub-head' },
            trText(me.played > me.won + me.lost ? 'Matches ({won}W – {lost}L – {tied}D)' : 'Matches ({won}W – {lost}L)', {
              won: me.won,
              lost: me.lost,
              tied: me.played - me.won - me.lost
            })
          ),
          h(
            'div',
            { class: 'map-matches' },
            ...mine
              .slice(0, 8)
              .map(m =>
                h(
                  'button',
                  { class: `mm r-${m.result}`, onclick: () => openMatch(m) },
                  h('span', { class: 'rdot' }),
                  h('span', { class: 'mm-date' }, new Date(m.date).toLocaleDateString(UI_LOCALE, { day: '2-digit', month: 'short' })),
                  h('b', {}, `${m.score[0]}:${m.score[1]}`),
                  h('span', { class: 'mm-kd' }, `${m.kills}–${m.deaths}`),
                  h('span', { class: `rtg ${m.rating == null ? '' : ratingClass(m.rating)}` }, m.rating == null ? '' : m.rating.toFixed(2))
                )
              )
          )
        ],
        { cls: 'map-stats' }
      )
    : null;

  return wrap(
    h(
      'div',
      { class: 'map-layout' },
      h(
        'div',
        { class: 'map-stage' },
        zoomable(canvas, mp.view, redraw),
        h('div', { class: 'stage-hint' }, 'Scroll to zoom · drag to move · double-click for the whole map')
      ),
      h('div', { class: 'map-side' }, controls, stats, positionsCard(map))
    )
  );
}

