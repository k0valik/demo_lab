/* global $, api, state, h, icon, ICONS, toggle, select, pickSvg, PICK_ICONS, weaponBuyButton, weaponBuyMenu, renderContent, renderDetail, renderNadeCard, viewInCs2Button, mapName, mapColor, mapEmblem, mapThumb, radarInfo, radarFrame, radarImage, bestRoom, roomSelect, onLower, zoomable, clamp, fmtNum, pct, NADE_COLOR, HEAT_WEAPON_NAMES */
'use strict';

// Match heatmap page (extracted from app.js; loaded after it): heat data cache, layer/weapon controls,
// heatmap view, Gaussian density images and canvas drawing. Keeps legacy global names.

// ---------- Heatmaps ----------
const HEAT_LAYERS = [
  ['kill', 'Kill locations', '#3ee08f'],
  ['death', 'Death locations', '#ff3d5e'],
  ['shot', 'Shots', '#ffd23f'],
  ['dealt', 'Damage dealt', '#4cc9ff'],
  ['taken', 'Damage taken', '#ff8a3d'],
  ['smoke', 'Smokes', '#d9dee7'],
  ['flash', 'Flashes', '#fff59a'],
  ['he', 'HE grenades', '#ff6b6b'],
  ['molotov', 'Molotovs', '#ff9d2e']
];
const GRENADE_KINDS = new Set(['smoke', 'flash', 'he', 'molotov']);
const WEAPON_KINDS = new Set([0, 2, 3]); // kill, shot, dealt: the weapon filter means "your weapon"
state.heat = {
  layers: new Set(['kill', 'death']),
  scope: 'match',
  weapon: new Set(),
  floor: 'upper',
  room: 'auto',
  display: 'heat',
  lines: true,
  data: null,
  loading: null,
  view: newView()
};

function heatData() {
  const steamid = state.analysis?.player?.steamid;
  const key = `${state.demo.id}|${steamid}|${state.heat.scope}`;
  const hs = state.heat;
  if (hs.data?.key === key) return hs.data;
  if (hs.loading !== key) {
    hs.loading = key;
    api
      .heat(state.demo.path, steamid, hs.scope)
      .then(v => {
        hs.data = { key, ...v };
      })
      .catch(e => {
        hs.data = { key, error: e.message };
      })
      .finally(() => {
        if (hs.loading === key) hs.loading = null;
        if (state.tab === 'heatmap') renderDetail();
      });
  }
  return null;
}

// Heat tuples store weaponName labels; damage can only identify a base weapon pair.
function heatWeaponCodes(p) {
  const name = String(p[2] || '')
    .toLowerCase()
    .replace(/^weapon_/, '');
  let code = HEAT_WEAPON_NAMES.get(name);
  if (/^(molotov|incgrenade|inferno)$/i.test(name)) code = 'inferno';
  if (/^(knife|bayonet)/i.test(name)) code = 'knife';
  if (!code) return [];
  const alias = { m4a1: 'm4a1_silencer', hkp2000: 'usp_silencer', mp7: 'mp5sd', deagle: 'revolver' };
  return p[0] === 3 && alias[code] ? [code, alias[code]] : [code];
}
function heatWeaponCounts(points, hs) {
  const counts = new Map();
  for (const p of points) if (WEAPON_KINDS.has(p[0])) for (const code of heatWeaponCodes(p)) counts.set(code, (counts.get(code) || 0) + 1);
  for (const code of hs.weapon) if (!counts.has(code)) hs.weapon.delete(code);
  return counts;
}
function heatWeaponButton(hs, counts, rerender) {
  return counts.size > 1
    ? weaponBuyButton(hs.weapon, () =>
        weaponBuyMenu({
          picked: hs.weapon,
          counts,
          unit: 'point',
          subtitle: 'Kills, shots and damage dealt; base-name damage matches either weapon in its pair',
          onDone: rerender
        })
      )
    : null;
}

// Display controls shared by the match heatmap and the Maps page: blobs or dots, grenade throw lines.
function heatDisplayControls(hs, rerender) {
  const grenades = [...hs.layers].some(k => GRENADE_KINDS.has(k));
  return [
    h(
      'div',
      { class: 'tabs' },
      ...[
        ['heat', 'Heat'],
        ['dots', 'Dots']
      ].map(([k, l]) =>
        h(
          'button',
          {
            class: hs.display === k ? 'on' : '',
            onclick: () => {
              hs.display = k;
              rerender();
            }
          },
          l
        )
      )
    ),
    grenades
      ? toggle(
          'Throw lines',
          hs.lines,
          v => {
            hs.lines = v;
            rerender();
          },
          'Draw a line from where each grenade was thrown to where it landed'
        )
      : null
  ];
}

// Layer toggles with the number of points each one has.
function heatLayerChips(hs, pts, rerender, available = () => true) {
  return h(
    'div',
    { class: 'chips heat-layers' },
    ...HEAT_LAYERS.map(([k, l, color], idx) => {
      if (!available(k)) return null;
      const on = hs.layers.has(k);
      const n = pts.reduce((s, p) => s + (p[0] === idx), 0);
      return h(
        'button',
        {
          class: `chip-toggle heat-chip ${on ? 'on' : ''}`,
          style: { '--c': color },
          onclick: () => {
            on ? hs.layers.delete(k) : hs.layers.add(k);
            rerender();
          }
        },
        h('span', { class: 'swatch' }),
        l,
        h('span', { class: 'n' }, fmtNum(n))
      );
    })
  );
}

function heatmapView() {
  const a = state.analysis;
  if (!a.playerFound)
    return h(
      'div',
      { class: 'empty' },
      h('h2', {}, 'Pick a player'),
      h('div', {}, 'Choose whose heatmap to show in "Point of view" above.')
    );
  const info = radarInfo(a.map);
  if (info === null)
    return h(
      'div',
      { class: 'empty' },
      h('h2', {}, 'No radar for this map'),
      h('div', {}, `There is no radar image for ${mapName(a.map)} yet. Run scripts/extract-radars.js after a CS2 update to add new maps.`)
    );
  const data = info && heatData();
  if (!data) return h('div', { class: 'empty' }, spinner(), h('h2', {}, 'Loading heatmap…'));
  if (data.error) return h('div', { class: 'empty' }, h('h2', {}, 'No heatmap for this demo'), h('div', { class: 'err-box' }, data.error));

  const hs = state.heat;
  const weaponCounts = heatWeaponCounts(data.points, hs);
  const floors = info.lowerBelow !== undefined;
  const pts = data.points.filter(
    p =>
      (!hs.weapon.size || !WEAPON_KINDS.has(p[0]) || heatWeaponCodes(p).some(code => hs.weapon.has(code))) &&
      (!floors || onLower(info, p[5]) === (hs.floor === 'lower'))
  );
  // Rush: show the room with the most points (or the one picked), points per room in the picker.
  let room = null,
    roomCounts = null;
  if (info.rooms) {
    const shown = pts.filter(p => hs.layers.has(HEAT_LAYERS[p[0]][0]));
    roomCounts = {};
    for (const p of shown) {
      const r = bestRoom(info, [[p[3], p[4]]]);
      if (r) roomCounts[r] = (roomCounts[r] || 0) + 1;
    }
    room =
      hs.room === 'auto' ? Object.entries(roomCounts).sort((x, y) => y[1] - x[1])[0]?.[0] || null : hs.room === 'overview' ? null : hs.room;
  }
  const frame = radarFrame(info, a.map, { room, lower: floors && hs.floor === 'lower' });
  if (hs.frameSrc !== frame.src) {
    hs.frameSrc = frame.src;
    resetZoom(hs.view);
  }

  const controls = h(
    'div',
    { class: 'heat-controls' },
    h(
      'div',
      { class: 'tabs' },
      ...[
        ['match', 'This match'],
        ['map', `All my ${mapName(a.map)} matches`]
      ].map(([k, l]) =>
        h(
          'button',
          {
            class: hs.scope === k ? 'on' : '',
            onclick: () => {
              hs.scope = k;
              renderDetail();
            }
          },
          l
        )
      )
    ),
    heatWeaponButton(hs, weaponCounts, renderDetail),
    floors
      ? h(
          'div',
          { class: 'tabs' },
          ...[
            ['upper', 'Upper floor'],
            ['lower', 'Lower floor']
          ].map(([k, l]) =>
            h(
              'button',
              {
                class: hs.floor === k ? 'on' : '',
                onclick: () => {
                  hs.floor = k;
                  renderDetail();
                }
              },
              l
            )
          )
        )
      : null,
    roomSelect(
      info,
      hs.room,
      v => {
        hs.room = v;
        renderDetail();
      },
      roomCounts
    ),
    ...heatDisplayControls(hs, renderDetail),
    h('span', { class: 'spacer' }),
    hs.scope === 'map'
      ? h('span', { class: 'hint' }, `${data.matches} analyzed match${data.matches === 1 ? '' : 'es'} with ${a.player.name}`)
      : null
  );
  const layers = heatLayerChips(hs, pts, renderDetail);

  // T and CT side next to each other, zooming together.
  const v = hs.view,
    opts = { dots: hs.display === 'dots', lines: hs.lines };
  const painted = [];
  const redraw = () => painted.forEach(p => p && drawHeat(p.canvas, p.img, v, p.layers, opts));
  const maps = h(
    'div',
    { class: 'heat-maps' },
    ...[
      ['T', 0],
      ['CT', 1]
    ].map(([side, si]) => {
      const canvas = h('canvas', { width: 1280, height: 1280 });
      const prepared = prepareHeat(
        frame,
        pts.filter(p => p[1] === si),
        hs.layers
      );
      radarImage(frame.src).then(img => {
        painted[si] = { canvas, img, layers: prepared };
        drawHeat(canvas, img, v, prepared, opts);
      });
      const n = pts.filter(p => p[1] === si && hs.layers.has(HEAT_LAYERS[p[0]]?.[0])).length;
      return h(
        'div',
        { class: 'heat-map' },
        h(
          'div',
          { class: `heat-side side-${side}`, title: `${side}-side events` },
          sideIcon(side),
          `${side} events`,
          h('span', {}, n ? `${fmtNum(n)} event${n === 1 ? '' : 's'} shown` : 'Nothing from the picked layers on this side')
        ),
        zoomable(canvas, v, redraw)
      );
    })
  );
  return [
    h(
      'div',
      { class: 'section-head' },
      h('h3', {}, 'Heatmap'),
      h('span', { class: 'spacer' }),
      h('span', { class: 'hint' }, 'Scroll to zoom · drag to move · double-click for the whole map')
    ),
    controls,
    layers,
    maps
  ];
}

// Each layer is a density grid (points splatted with a Gaussian), drawn as a colored, mostly
// transparent blob over the radar; with few points (or in dot mode) every position is drawn as a dot.
const HEAT_GRID = 256,
  HEAT_SIGMA = 2.6,
  HEAT_R = 7;
const HEAT_KERNEL = (() => {
  const k = [];
  for (let dy = -HEAT_R; dy <= HEAT_R; dy++)
    for (let dx = -HEAT_R; dx <= HEAT_R; dx++) {
      const v = Math.exp(-(dx * dx + dy * dy) / (2 * HEAT_SIGMA * HEAT_SIGMA));
      if (v > 0.02) k.push([dx, dy, v]);
    }
  return k;
})();

// Radar-pixel positions and density image of every visible layer; done once, redrawn on every zoom.
function prepareHeat(frame, pts, layers) {
  const out = [];
  HEAT_LAYERS.forEach(([k, , color], idx) => {
    if (!layers.has(k)) return;
    const px = [];
    for (const p of pts) {
      if (p[0] !== idx) continue;
      const [x, y] = toPx(frame, p[3], p[4]);
      px.push(p.length > 6 ? [x, y, ...toPx(frame, p[6], p[7])] : [x, y]);
    }
    if (px.length) out.push({ kind: k, color, px, density: null });
  });
  return out;
}

function densityImage(px, color) {
  const cell = RADAR_SIZE / HEAT_GRID;
  const grid = new Float32Array(HEAT_GRID * HEAT_GRID);
  for (const [x0, y0] of px) {
    const cx = Math.round(x0 / cell),
      cy = Math.round(y0 / cell);
    for (const [dx, dy, v] of HEAT_KERNEL) {
      const x = cx + dx,
        y = cy + dy;
      if (x >= 0 && y >= 0 && x < HEAT_GRID && y < HEAT_GRID) grid[y * HEAT_GRID + x] += v;
    }
  }
  let max = 0;
  for (const v of grid) if (v > max) max = v;
  const norm = Math.max(1, max * 0.75);
  const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
  const tmp = document.createElement('canvas');
  tmp.width = tmp.height = HEAT_GRID;
  const tctx = tmp.getContext('2d');
  const img = tctx.createImageData(HEAT_GRID, HEAT_GRID);
  for (let i = 0; i < grid.length; i++) {
    const a = Math.min(1, grid[i] / norm);
    if (a < 0.05) continue;
    img.data[i * 4] = r;
    img.data[i * 4 + 1] = g;
    img.data[i * 4 + 2] = b;
    img.data[i * 4 + 3] = Math.round(255 * Math.min(0.9, 0.25 + 0.7 * Math.pow(a, 0.8)));
  }
  tctx.putImageData(img, 0, 0);
  return tmp;
}

function drawHeat(canvas, img, v, layers, { dots = false, lines = false } = {}) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, W, W);
  applyView(ctx, canvas, v);
  if (img) {
    ctx.globalAlpha = 0.85;
    ctx.drawImage(img, 0, 0, RADAR_SIZE, RADAR_SIZE);
    ctx.globalAlpha = 1;
  }
  ctx.imageSmoothingEnabled = true;
  if (!dots) for (const l of layers) ctx.drawImage((l.density ||= densityImage(l.px, l.color)), 0, 0, RADAR_SIZE, RADAR_SIZE);
  ctx.setTransform(1, 0, 0, 1, 0, 0);

  // Dots and lines are drawn in canvas pixels so they stay sharp (and grow only a little) when zoomed.
  const base = W / RADAR_SIZE;
  const grow = Math.min(2.2, 0.8 + v.k * 0.2);
  const r = base * (dots ? 3.2 : 4) * grow;
  const pt = (x, y) => viewPt(canvas, v, x, y);
  const inside = (x, y) => x > -20 && y > -20 && x < W + 20 && y < W + 20;
  for (const l of layers) {
    if (!dots && l.px.length > 400) continue;
    if (lines && GRENADE_KINDS.has(l.kind)) {
      ctx.strokeStyle = l.color;
      ctx.lineWidth = Math.max(1, base * 1.3 * grow * 0.7);
      ctx.globalAlpha = 0.4;
      ctx.beginPath();
      for (const p of l.px) {
        if (p.length < 4) continue;
        const [x0, y0] = pt(p[2], p[3]),
          [x1, y1] = pt(p[0], p[1]);
        if (!inside(x0, y0) && !inside(x1, y1)) continue;
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
      }
      ctx.stroke();
      // Throw spots: small rings
      ctx.globalAlpha = 0.9;
      ctx.beginPath();
      for (const p of l.px) {
        if (p.length < 4) continue;
        const [x0, y0] = pt(p[2], p[3]);
        if (!inside(x0, y0)) continue;
        ctx.moveTo(x0 + r * 0.8, y0);
        ctx.arc(x0, y0, r * 0.8, 0, Math.PI * 2);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = l.color;
    ctx.strokeStyle = 'rgba(5,8,14,.75)';
    ctx.lineWidth = Math.max(1, base);
    ctx.beginPath();
    for (const p of l.px) {
      const [x, y] = pt(p[0], p[1]);
      if (!inside(x, y)) continue;
      ctx.moveTo(x + r, y);
      ctx.arc(x, y, r, 0, Math.PI * 2);
    }
    ctx.fill();
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

