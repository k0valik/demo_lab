/* global $, api, state, h, icon, ICONS, toggle, select, pickSvg, PICK_ICONS, renderContent, renderDetail, spinner, toast, guard, copyText, mapName, mapColor, mapEmblem, mapThumb, radarInfo, radarFrame, radarImage, radarName, toPx, bestRoom, roomSelect, onLower, zoomable, newView, resetZoom, applyView, drawRadar, fmtDur, fmtNum, clamp, pct, NADE_COLOR, NADE_LABEL, NADE_NAME, showInReplay, killFeedParts, weaponIcon, Scene */
'use strict';

// 2D replay page (extracted from app.js; loaded after it): replay data/cache, round/clock state,
// radar view and controls, 3D replay panel, grenade cards, player profile graph and the rAF loop.
// Keeps the legacy global names and state.radar shape used by feature modules and scripts.

// ---------- Radar (2D replay) ----------
// Positions come sampled 8 times per second (see lib/track.js) and are interpolated per frame; grenade
// flights, shots, damage and bomb events are exact to the tick.
const SMOKE_RADIUS = 144,
  MOLOTOV_RADIUS = 120;
const SMOKE_TICKS = 18 * 64,
  MOLOTOV_TICKS = 7 * 64,
  BURST_TICKS = 32,
  DECOY_TICKS = 15 * 64;
const PLANT_TICKS = 200,
  TRACER_TICKS = 8,
  TRACER_LEN = 1100,
  DMG_TICKS = 80,
  EXPLOSION_TICKS = 96,
  TRAIL_TICKS = 96;
const NADE_COLOR = { smoke: '#d9dee7', flash: '#fff59a', he: '#ff6b6b', molotov: '#ff9d2e', decoy: '#9aa6b5' };
const NADE_LABEL = { smoke: 'Smoke', flash: 'Flash', he: 'HE', molotov: 'Molotov', decoy: 'Decoy' };
const NADE_NAME = {
  smokegrenade: 'Smoke',
  flashbang: 'Flashbang',
  hegrenade: 'HE grenade',
  molotov: 'Molotov',
  incgrenade: 'Incendiary',
  decoy: 'Decoy'
};
const KEY_LETTER = { FORWARD: 'W', LEFT: 'A', BACK: 'S', RIGHT: 'D' };
const isGun = w => !!w && !/grenade|inferno|molotov|flashbang|decoy|knife|bayonet|world|c4|taser/.test(w);
state.radar = {
  data: null,
  loading: null,
  round: 1,
  tick: 0,
  playing: false,
  speed: 2,
  floor: 'upper',
  room: 'auto',
  raf: 0,
  view: newView(),
  nade: null,
  hover: null,
  paths: false,
  shots: true,
  list: 'kills',
  // 2D (radar, in the page) or 3D (the native viewer in replay/, launched at the moment shown here).
  mode: localStorage.getItem('replayMode') === '3d' ? '3d' : '2d',
  pov3d: null,
  r3: null
};

function replayData() {
  const r = state.radar,
    d = state.demo;
  if (r.data?.id === d.id) return r.data;
  if (r.loading !== d.id) {
    r.loading = d.id;
    api
      .replay(d.path)
      .then(v => {
        const data = { id: d.id, ...v };
        const bytes = v.track.data;
        data.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        data.names = Object.fromEntries(v.players.map(p => [p.steamid, p.name]));
        prepareReplay(data);
        r.data = data;
        r.nade = r.hover = null;
        setRadarRound(1, false);
        applyRadarJump();
      })
      .catch(e => {
        r.data = { id: d.id, error: e.message };
      })
      .finally(() => {
        if (r.loading === d.id) r.loading = null;
        if (state.tab === 'radar') renderDetail();
      });
  }
  return null;
}

// Sorts everything into rounds once, links each shot to the damage it did and each grenade flight to
// its detonation, so a frame only looks at the current round.
function prepareReplay(data) {
  const tr = data.tickrate;
  data.pidx = new Map(data.track.header.players.map((id, i) => [id, i]));
  const roundAt = tick => {
    for (let i = data.rounds.length - 1; i >= 0; i--) {
      const r = data.rounds[i];
      if (tick >= r.startTick) return tick < (r.nextStartTick ?? Infinity) ? r.num : null;
    }
    return null;
  };
  data.per = new Map(data.rounds.map(r => [r.num, { kills: [], shots: [], damage: [], nades: [], blinds: [], bomb: [], grenades: [] }]));
  const put = (key, tick, item) => {
    const n = roundAt(tick);
    if (n != null) data.per.get(n)[key].push(item);
  };

  for (const k of data.kills) put('kills', k.tick, k);
  for (const g of data.grenades) put('grenades', g.tick, g);
  for (const b of data.bomb) put('bomb', b.tick, b);
  for (const [tick, victim, duration] of data.blinds)
    if (duration >= 0.3) put('blinds', tick, { tick, victim, end: tick + duration * tr, duration });

  // [tick, attacker, victim, damage, hitgroup, weapon, victim x, victim y]
  const hits = new Map();
  for (const d of data.damage) {
    const dmg = {
      tick: d[0],
      attacker: d[1],
      victim: d[2],
      dmg: d[3],
      head: d[4] === 'head',
      weapon: d[5],
      x: d[6],
      y: d[7],
      gun: isGun(d[5])
    };
    put('damage', dmg.tick, dmg);
    if (!dmg.gun || !dmg.attacker) continue;
    const key = `${dmg.tick}|${dmg.attacker}`;
    if (!hits.has(key)) hits.set(key, []);
    hits.get(key).push(dmg);
  }
  const players = data.track.header.players;
  for (const [tick, p, x, y, z, yaw] of data.shots || []) {
    const id = players[p];
    let hit = null;
    for (const dt of [0, 1, -1]) {
      const list = hits.get(`${tick + dt}|${id}`);
      if (list?.length) {
        hit = list.shift();
        break;
      }
    }
    put('shots', tick, { tick, p, x, y, z, yaw, hit });
  }

  const effects = data.grenades.filter(g => !g.expire);
  (data.nades || []).forEach((n, i) => {
    n.i = i;
    n.pts = [];
    for (let k = 0; k < n.path.length; k += 4) n.pts.push([n.t0 + n.path[k], n.path[k + 1], n.path[k + 2], n.path[k + 3]]);
    n.land = n.pts.at(-1);
    n.round = roundAt(n.throw?.tick ?? n.t0);
    // Detonation: same entity, else the same player's same grenade type closest to where the flight ended.
    n.det =
      effects.find(g => g.type === n.type && g.entity === n.entity && g.tick >= n.t0 && g.tick <= n.t1 + 20 * tr) ||
      effects
        .filter(g => g.type === n.type && g.thrower === n.thrower && Math.abs(g.tick - n.t1) <= tr)
        .sort((a, b) => Math.abs(a.tick - n.t1) - Math.abs(b.tick - n.t1))[0] ||
      null;
    const at = n.det?.tick ?? n.t1;
    const expire = n.det && data.grenades.find(g => g.expire && g.type === n.type && g.entity === n.det.entity && g.tick >= at);
    n.effectEnd = expire
      ? expire.tick
      : at + (n.type === 'smoke' ? SMOKE_TICKS : n.type === 'molotov' ? MOLOTOV_TICKS : n.type === 'decoy' ? DECOY_TICKS : BURST_TICKS);
    // Bounces: where the flight turns back horizontally or starts going up again.
    n.bounces = [];
    for (let k = 1; k < n.pts.length - 1; k++) {
      const [, x0, y0, z0] = n.pts[k - 1],
        [, x1, y1, z1] = n.pts[k],
        [, x2, y2, z2] = n.pts[k + 1];
      const back = (x1 - x0) * (x2 - x1) + (y1 - y0) * (y2 - y1) < 0;
      const up = z1 - z0 < -0.5 && z2 - z1 > 0.5;
      if (back || up) n.bounces.push(n.pts[k]);
    }
    if (n.round != null) data.per.get(n.round).nades.push(n);
  });
  for (const r of data.per.values())
    for (const k of Object.keys(r))
      r[k].sort((a, b) => (a.tick !== undefined ? a.tick - b.tick : (a.throw?.tick ?? a.t0) - (b.throw?.tick ?? b.t0)));
}

// "2D replay" from another tab: R.jump is the tick to show, applied once the replay is loaded.
function applyRadarJump() {
  const R = state.radar,
    data = R.data;
  if (R.jump == null || !data?.rounds?.length || data.id !== state.demo?.id) return;
  const tick = R.jump;
  R.jump = null;
  const rd = [...data.rounds].reverse().find(r => tick >= r.startTick) || data.rounds[0];
  setRadarRound(rd.num, false);
  R.tick = Math.max(rd.startTick, tick - 2 * data.tickrate);
  if (R.jumpNade != null) {
    const n = data.nades.find(x => x.throw?.tick === R.jumpNade);
    R.jumpNade = null;
    if (n) R.nade = n.i;
  }
}

const radarRound = () => state.radar.data.rounds.find(x => x.num === state.radar.round) || state.radar.data.rounds[0];
const roundStop = (data, r) => Math.min(r.nextStartTick ?? Infinity, r.endTick + 6 * data.tickrate);
function setRadarRound(num, play = state.radar.playing) {
  const r = state.radar;
  r.round = num;
  const rd = radarRound();
  r.tick = Math.max(rd.startTick, rd.freezeEndTick - 3 * r.data.tickrate);
  r.playing = play;
  if (r.nade != null && r.data.nades[r.nade]?.round !== rd.num) r.nade = null;
  r.hover = null;
}

// Where a grenade is at a (fractional) tick.
function nadePos(n, t) {
  const p = n.pts;
  if (t <= p[0][0]) return p[0];
  if (t >= n.land[0]) return n.land;
  let i = 1;
  while (p[i][0] < t) i++;
  const a = p[i - 1],
    b = p[i],
    f = (t - a[0]) / (b[0] - a[0]);
  return [t, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, a[3] + (b[3] - a[3]) * f];
}

// Bomb carrier, dropped bomb, plant, defuse and timer at tick t.
function bombState(data, rd, t) {
  const tr = data.tickrate,
    c4 = (data.timers?.c4 || 40) * tr;
  const st = { carrier: null, dropped: null, planted: null, ended: null, planting: null, defusing: null, explodeAt: null, c4 };
  for (const e of data.per.get(rd.num).bomb) {
    if (e.tick > t) break;
    if (e.type === 'pickup') {
      st.carrier = e.player;
      st.dropped = null;
    } else if (e.type === 'dropped') {
      st.carrier = null;
      st.dropped = e.pos;
    } else if (e.type === 'beginplant') st.planting = e;
    else if (e.type === 'planted') Object.assign(st, { planted: e, carrier: null, dropped: null, planting: null, explodeAt: e.tick + c4 });
    else if (e.type === 'begindefuse') st.defusing = e;
    else if (e.type === 'defused' || e.type === 'exploded') Object.assign(st, { ended: e, defusing: null });
  }
  // A plant or defuse stops early when the player moves away or dies (CS2 has no event for that).
  const going = (e, len) => {
    if (!e || t > e.tick + len) return null;
    const i = data.pidx.get(e.player);
    const p = i === undefined ? null : playerAt(data, i, t);
    if (!p?.alive || (e.pos && Math.hypot(p.x - e.pos[0], p.y - e.pos[1]) > 40)) return null;
    return { ...e, len, frac: (t - e.tick) / len };
  };
  st.planting = going(st.planting, PLANT_TICKS);
  st.defusing = st.planted && !st.ended ? going(st.defusing, (st.defusing?.kit ? 5 : 10) * tr) : null;
  if (st.defusing && t > st.explodeAt) st.defusing = null;
  return st;
}

// The in-game round clock at tick t: freeze time, round time left, or the bomb timer once planted.
function roundClock(data, rd, t, bs) {
  const tr = data.tickrate;
  if (t < rd.freezeEndTick) return { kind: 'freeze', time: (rd.freezeEndTick - t) / tr };
  if (bs?.planted && !bs.ended) return { kind: 'bomb', time: Math.max(0, (bs.explodeAt - t) / tr) };
  if (t >= rd.endTick) return { kind: 'end', time: null };
  return { kind: 'live', time: Math.max(0, (data.timers?.roundTime || 115) - (t - rd.freezeEndTick) / tr) };
}
const fmtClock = (s, tenths = false) => (tenths && s < 10 ? s.toFixed(1) : fmtDur(Math.ceil(s - 1e-6)));
// Round clock as a label for lists ("1:32", "bomb 0:21", "freeze")
function clockLabel(data, rd, tick) {
  const c = roundClock(data, rd, tick, bombState(data, rd, tick));
  return c.kind === 'freeze' ? 'freeze' : c.kind === 'bomb' ? `💣 ${fmtClock(c.time)}` : c.kind === 'end' ? 'after' : fmtClock(c.time);
}

function radarView() {
  const a = state.analysis;
  const info = radarInfo(a.map);
  if (info === null)
    return h(
      'div',
      { class: 'empty' },
      h('h2', {}, 'No radar for this map'),
      h('div', {}, `There is no radar image for ${mapName(a.map)} yet.`)
    );
  const data = info && replayData();
  if (!data)
    return h(
      'div',
      { class: 'empty' },
      h('span', { class: 'spinner', style: { width: '24px', height: '24px' } }),
      h('h2', {}, 'Reading the replay…'),
      h('div', {}, 'Player positions, grenade flights, shots and the bomb. Only the first time for each match: it takes about 20 seconds.')
    );
  if (data.error) return h('div', { class: 'empty' }, h('h2', {}, 'No replay for this demo'), h('div', { class: 'err-box' }, data.error));

  const R = state.radar;
  applyRadarJump();
  const rd = radarRound();
  const rr = data.per.get(rd.num);
  const floors = info.lowerBelow !== undefined;
  // Rush rounds each happen in one room: by default show the room where the players start.
  let room = null;
  if (info.rooms) {
    const start = data.track.header.players
      .map((id, i) => playerAt(data, i, rd.freezeEndTick))
      .filter(p => p?.alive)
      .map(p => [p.x, p.y]);
    room = R.room === 'auto' ? bestRoom(info, start) : R.room === 'overview' ? null : R.room;
  }
  const frame = radarFrame(info, a.map, { room, lower: floors && R.floor === 'lower' });
  R.info = frame;
  R.image = null;
  radarImage(frame.src).then(img => {
    if (R.info === frame) R.image = img;
  });

  const canvas = h('canvas', { width: 1400, height: 1400, class: 'radar-canvas' });
  if (R.frameSrc !== frame.src) {
    R.frameSrc = frame.src;
    resetZoom(R.view);
  }
  const stop = roundStop(data, rd);
  const slider = h('input', {
    type: 'range',
    class: 'radar-slider',
    min: rd.startTick,
    max: stop,
    step: 1,
    value: R.tick,
    oninput: e => {
      R.tick = +e.target.value;
      R.redraw = true;
    },
    // Only hold the knob still while it is being dragged: the slider keeps focus after release, so focus is no test.
    onpointerdown: () => {
      R.els.dragging = true;
      addEventListener(
        'pointerup',
        () => {
          R.els.dragging = false;
        },
        { once: true }
      );
    }
  });
  const playBtn = h('button', {
    class: 'icon-btn',
    title: 'Play / pause (Space)',
    onclick: () => {
      R.playing = !R.playing;
      if (R.tick >= stop) setRadarRound(R.round, true);
    }
  });
  const hud = h('div', { class: 'radar-hud' });
  const ro = {
    alive: h('div', { class: 'ro-alive' }),
    killfeed: h('div', { class: 'ro-feed' }),
    banner: h('div', { class: 'ro-banner-slot' })
  };
  const overlay = h('div', { class: 'radar-overlay' }, ro.alive, ro.killfeed, ro.banner);
  const card = h('div', { class: 'nade-card-slot' });
  const feed = h('div', { class: 'radar-feed' });
  const teams = h('div', { class: 'radar-teams' });
  R.els = {
    canvas,
    slider,
    playBtn,
    hud,
    card,
    feed,
    teams,
    built: null,
    hudKey: null,
    overlay,
    ...ro,
    aliveKey: null,
    feedKey: null,
    bannerKey: null,
    feedRows: null
  };

  const rounds = h(
    'div',
    { class: 'radar-rounds' },
    ...data.rounds.map(x =>
      h(
        'button',
        {
          class: `rr win-${x.winner} ${x.num === R.round ? 'on' : ''}`,
          title: `Round ${x.num}: ${x.winner} won (${(x.reason || '').replace(/_/g, ' ')})`,
          onclick: () => {
            setRadarRound(x.num);
            renderDetail();
          }
        },
        x.num
      )
    )
  );

  // Timeline marks under the slider: kills, grenades, plant, defuse/explosion. Click one to jump there.
  const span = stop - rd.startTick;
  const mark = (tick, cls, title, color, onclick) =>
    h('button', {
      class: `tl-mark ${cls}`,
      title,
      style: { left: `${clamp((tick - rd.startTick) / span, 0, 1) * 100}%`, ...(color ? { '--c': color } : {}) },
      onclick:
        onclick ||
        (() => {
          R.tick = tick - 2 * data.tickrate;
        })
    });
  const marks = h(
    'div',
    { class: 'tl-marks' },
    mark(rd.freezeEndTick, 'freeze', 'Freeze time ends'),
    ...rr.nades
      .filter(n => n.throw)
      .map(n =>
        mark(
          n.throw.tick,
          `nade ${n.i === R.nade ? 'sel' : ''}`,
          `${data.names[n.thrower] || '?'}: ${NADE_LABEL[n.type]}`,
          NADE_COLOR[n.type],
          () => selectNade(n.i, true)
        )
      ),
    ...rr.kills.map(k =>
      mark(k.tick, `kill side-${k.victimTeam}`, `${data.names[k.attacker] || 'World'} killed ${data.names[k.victim] || '?'} (${k.weapon})`)
    ),
    ...rr.bomb
      .filter(b => ['planted', 'defused', 'exploded'].includes(b.type))
      .map(b => mark(b.tick, `bomb ${b.type}`, `Bomb ${b.type}${b.player ? ` by ${data.names[b.player] || '?'}` : ''}`))
  );
  const tlLegend = h(
    'div',
    { class: 'tl-legend' },
    h('span', { title: 'Kill markers are coloured by the victim’s side' }, h('i', { class: 'tl-lg kill' }), 'Kill'),
    h('span', {}, h('i', { class: 'tl-lg nade' }), 'Grenade'),
    h('span', {}, h('i', { class: 'tl-lg bomb' }), 'Bomb'),
    h('span', {}, h('i', { class: 'tl-lg freeze' }), 'Freeze')
  );
  const timeline = h('div', { class: 'radar-timeline' }, slider, marks, tlLegend);

  const controls = h(
    'div',
    { class: 'radar-controls' },
    h(
      'button',
      {
        class: 'icon-btn',
        title: 'Previous round (↑)',
        disabled: R.round <= 1,
        onclick: () => {
          setRadarRound(R.round - 1);
          renderDetail();
        }
      },
      icon('<path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2"/>')
    ),
    playBtn,
    h(
      'button',
      {
        class: 'icon-btn',
        title: 'Next round (↓)',
        disabled: R.round >= data.rounds.length,
        onclick: () => {
          setRadarRound(R.round + 1);
          renderDetail();
        }
      },
      icon('<path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2"/>')
    ),
    timeline,
    select(
      String(R.speed),
      [
        ['0.25', '0.25×'],
        ['0.5', '0.5×'],
        ['1', '1×'],
        ['2', '2×'],
        ['4', '4×'],
        ['8', '8×']
      ],
      v => {
        R.speed = +v;
      },
      { seg: true, icon: false, title: 'Playback speed' }
    )
  );
  const options = h(
    'div',
    { class: 'radar-options' },
    toggle(
      'Shots',
      R.shots,
      v => {
        R.shots = v;
      },
      'Bullet tracers, hits and damage numbers'
    ),
    toggle(
      'Grenade paths',
      R.paths,
      v => {
        R.paths = v;
      },
      'Keep the flight path of every grenade thrown so far this round on the map'
    ),
    floors
      ? h(
          'div',
          { class: 'tabs' },
          ...[
            ['upper', 'Upper'],
            ['lower', 'Lower']
          ].map(([k, l]) =>
            h(
              'button',
              {
                class: R.floor === k ? 'on' : '',
                onclick: () => {
                  R.floor = k;
                  renderDetail();
                }
              },
              l
            )
          )
        )
      : null,
    roomSelect(info, R.room, v => {
      R.room = v;
      renderDetail();
    }),
    h('span', { class: 'spacer' }),
    h(
      'span',
      { class: 'hint', title: 'Space: play/pause · ←/→: 5 s (Shift: ⅛ s) · ↑/↓: round · Esc: close grenade' },
      'Click a grenade to see its throw · Space play/pause · ←/→ 5 s · ↑/↓ round'
    ),
    viewInCs2Button(
      'View from here',
      'btn',
      'Opens this demo in CS2 (through HLAE) 2 s before this moment, in the eyes of the point-of-view player',
      () => ({ tick: R.tick, lead: 2, name: state.analysis?.player?.name, steamid: state.analysis?.player?.steamid }),
      'The demo is playing in the CS2 window.'
    )
  );

  // Clicking a grenade (in flight, its smoke/fire, or its path) opens how it was thrown.
  const toCanvas = e => {
    const r = canvas.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * canvas.width, ((e.clientY - r.top) / r.height) * canvas.height];
  };
  let down = null;
  canvas.addEventListener('pointerdown', e => {
    down = [e.clientX, e.clientY];
  });
  canvas.addEventListener('click', e => {
    if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
    const n = nadeAt(...toCanvas(e));
    if (n || R.nade != null) selectNade(n ? n.i : null);
  });
  canvas.addEventListener('pointermove', e => {
    if (e.buttons) return;
    const n = nadeAt(...toCanvas(e));
    R.hover = n ? n.i : null;
    canvas.style.cursor = n ? 'pointer' : '';
  });
  canvas.addEventListener('pointerleave', () => {
    R.hover = null;
  });

  const wrap = zoomable(canvas, R.view, () => {});
  wrap.append(hud, overlay);
  const listTabs = h(
    'div',
    { class: 'tabs side-tabs' },
    ...[
      ['kills', 'Kills'],
      ['utility', `Utility (${rr.nades.length})`]
    ].map(([k, l]) =>
      h(
        'button',
        {
          class: R.list === k ? 'on' : '',
          onclick: () => {
            R.list = k;
            R.els.built = null;
            renderSideTabs();
          }
        },
        l
      )
    )
  );
  const renderSideTabs = () =>
    listTabs.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', ['kills', 'utility'][i] === R.list));
  renderNadeCard();
  R.redraw = true;
  startRadarLoop();
  const cap = state.env?.capabilities || {};
  if (cap.replay3d === false && R.mode === '3d') R.mode = '2d';
  const three = R.mode === '3d';
  return [
    h(
      'div',
      { class: 'section-head radar-head' },
      replayModeSwitch(a.map),
      h('h3', {}, `Round ${R.round}`),
      h('span', { class: `pill side-${rd.winner}` }, `${rd.winner} win`),
      rounds
    ),
    controls,
    options,
    h(
      'div',
      { class: `radar-layout ${three ? 'mode-3d' : ''}` },
      h(
        'div',
        { class: 'radar-main' },
        three ? h('div', { class: 'r3d-stage' }, h('div', { class: 'r3d-preview' }, wrap), replay3dPanel(data, a)) : wrap
      ),
      h('div', { class: 'radar-side' }, card, teams, h('div', { class: 'radar-list' }, listTabs, feed))
    )
  ];
}

const ICON_2D =
  '<path d="M3.5 6.5 9 4.5l6 2 5.5-2v13l-5.5 2-6-2-5.5 2z M9 4.5v13 M15 6.5v13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>';
const ICON_3D =
  '<path d="M12 2.8 20 7.3v9.4L12 21.2l-8-4.5V7.3z M12 12l8-4.7 M12 12v9.2 M12 12 4 7.3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>';

// 2D or 3D: the radar drawn here, or the match on the real map in the native viewer.
function replayModeSwitch(map) {
  const R = state.radar;
  const opts = [['2d', '2D', 'Radar', ICON_2D]];
  if (state.env?.capabilities?.replay3d !== false) opts.push(['3d', '3D', 'Real map', ICON_3D]);
  return h(
    'div',
    { class: 'replay-mode', role: 'group', 'aria-label': 'Replay view' },
    ...opts.map(([k, label, sub, ic]) =>
      h(
        'button',
        {
          type: 'button',
          class: `rm-opt rm-${k} ${R.mode === k ? 'on' : ''}`,
          'aria-pressed': String(R.mode === k),
          title:
            k === '3d'
              ? "Watch this moment in 3D: the real map with its textures and lighting, through a player's eyes or a free camera"
              : 'The 2D radar replay',
          onclick: () => {
            if (R.mode === k) return;
            R.mode = k;
            localStorage.setItem('replayMode', k);
            renderDetail();
          }
        },
        h('span', { class: 'rm-ico' }, icon(ic)),
        h('span', { class: 'rm-text' }, h('b', {}, label), h('small', {}, sub))
      )
    )
  );
}

// The 3D side of the Replay tab: what the viewer will open on (round, moment, point of view, all following
// the replay controls above) and the button that starts it. The live radar beside it is for finding the moment.
function replay3dPanel(data, a) {
  const R = state.radar,
    d = state.demo,
    map = a.map;
  const pov =
    R.pov3d && data.pidx.has(R.pov3d) ? R.pov3d : data.pidx.has(a.player?.steamid) ? a.player.steamid : data.track.header.players[0];
  const when = h('b', { class: 'r3d-when' });
  R.els.r3dWhen = when;
  const team = id => {
    const s = playerAt(data, data.pidx.get(id), radarRound().freezeEndTick);
    return s ? (s.ct ? 'CT' : 'T') : '';
  };
  const people = data.track.header.players
    .map(id => [id, data.names[id] || id, team(id)])
    .sort((x, y) => x[2].localeCompare(y[2]) || x[1].localeCompare(y[1]));
  const povPick = select(
    pov,
    people.map(([id, name, side]) => [id, `${side ? side + ' · ' : ''}${name}`]),
    v => {
      R.pov3d = v;
    },
    { title: 'Whose eyes the 3D replay opens in', seg: false, icon: v => avatar(data.names[v] || String(v), v, 'xs') }
  );
  const body = h('div', { class: 'r3d-body' });
  const fact = (label, value) => h('div', { class: 'r3d-fact' }, h('small', {}, label), value);
  const KEYS = [
    ['Space', 'play / pause'],
    ['Tab', 'next player'],
    ['F', 'free camera'],
    ['H', 'cinema'],
    ['F11', 'fullscreen']
  ];
  const st = R.r3?.map === map ? R.r3.status : null;
  if (!st && R.r3?.loading !== map) {
    R.r3 = { map, loading: map, status: null };
    api
      .replay3dStatus(map)
      .then(v => {
        R.r3 = { map, status: v };
      })
      .catch(e => {
        R.r3 = { map, status: { error: e.message } };
      })
      .finally(() => {
        if (state.tab === 'radar' && R.mode === '3d' && body.isConnected)
          body.replaceWith(replay3dPanel(data, a).querySelector('.r3d-body'));
      });
  }
  const dem = /\.dem$/i.test(d.path || '');
  const depsLabel = typeof trKey === 'function' ? trKey('dependencies.preflight_open_button') : 'Dependencies';
  const openReplayDeps = () => {
    if (globalThis.DependencyPreflight?.open) return globalThis.DependencyPreflight.open('replay3d');
    return null;
  };
  let action,
    note = null;
  if (!st) action = h('button', { class: 'btn primary r3d-go', disabled: true }, spinner(14), 'Checking the 3D viewer…');
  else if (st.error) {
    action = h(
      'button',
      { class: 'btn r3d-go', type: 'button', onclick: () => openReplayDeps() },
      icon(ICON_3D),
      depsLabel
    );
    note = st.error;
  } else if (!st.supported) {
    action = h(
      'button',
      {
        class: 'btn r3d-go',
        onclick: () => {
          R.mode = '2d';
          localStorage.setItem('replayMode', '2d');
          renderDetail();
        }
      },
      icon(ICON_2D),
      'Watch in 2D'
    );
    note = `The 3D replay builds supported maps from CS2's own files; ${mapName(map)} is not covered yet and plays in 2D.`;
  } else if (!st.ready) {
    if (st.buildable) {
      const line = h('span', { class: 'r3d-progress' }, st.building ? 'Building…' : 'About 2–5 minutes the first time, at low priority.');
      const btn = h(
        'button',
        {
          class: 'btn primary r3d-go',
          disabled: st.building,
          onclick: async () => {
            btn.disabled = true;
            btn.replaceChildren(spinner(14), 'Building the 3D viewer…');
            const off = api.onReplay3dProgress(l => {
              const m = /^(Compiling|Finished|Downloaded|Downloading)\b.*/.exec(l);
              if (m) line.textContent = m[0];
            });
            try {
              await api.replay3dBuild();
              toast('The 3D viewer is ready');
            } catch (e) {
              toast(e.message, 'err');
            } finally {
              off?.();
              R.r3 = null;
              renderDetail();
            }
          }
        },
        icon(ICON_3D),
        'Build the 3D viewer'
      );
      action = h(
        'div',
        { class: 'r3d-build' },
        btn,
        h(
          'button',
          { class: 'btn', type: 'button', onclick: () => openReplayDeps() },
          depsLabel
        ),
        line
      );
    } else {
      action = h(
        'button',
        { class: 'btn primary r3d-go', type: 'button', onclick: () => openReplayDeps() },
        icon(ICON_3D),
        depsLabel
      );
      note = 'The 3D viewer is not part of this install.';
    }
  } else if (!dem) note = "The 3D replay reads the match's .dem file, and this match has none.";
  else
    action = h(
      'button',
      {
        class: 'btn primary r3d-go',
        onclick: async () => {
          R.playing = false;
          try {
            if (globalThis.DependencyPreflight?.gate) {
              const ready = await globalThis.DependencyPreflight.gate('replay3d');
              if (!ready) return;
            }
            await api.replay3dOpen({ demo: d.path, map, tick: R.tick, steamid: R.pov3d || pov });
            toast('The 3D replay opens in its own window');
          } catch (e) {
            if (globalThis.DependencyPreflight?.openForError?.(e, { feature: 'replay3d' })) return;
            toast(e.message, 'err');
          }
        }
      },
      icon(ICON_3D),
      st.running ? 'Reopen in 3D here' : 'Open in 3D'
    );
  body.append(
    h('div', { class: 'r3d-kicker' }, icon(ICON_3D), '3D replay', h('span', { class: 'r3d-tag' }, 'Native · OpenGL')),
    h('h3', { class: 'r3d-title' }, st && !st.supported ? `${mapName(map)} in 3D: not yet` : `${mapName(map)}, as you saw it`),
    h(
      'p',
      { class: 'r3d-desc' },
      "The real map with its textures and lighting, read from your CS2 install. Watch through a player's eyes, recorded aim included, or fly a free camera."
    ),
    st && !st.supported ? null : h('div', { class: 'r3d-facts' }, fact('Opens at', when), fact('Point of view', povPick)),
    h('div', { class: 'r3d-actions' }, action, note ? h('p', { class: 'r3d-note' }, note) : null),
    st && !st.supported ? null : h('div', { class: 'r3d-keys' }, ...KEYS.map(([k, what]) => h('span', {}, h('kbd', {}, k), what)))
  );
  return h('div', { class: 'r3d-panel' }, body);
}

// The grenade under a canvas position, if any: in flight, its smoke/fire while it lasts, its drawn path or throw spot.
function nadeAt(mx, my) {
  const R = state.radar,
    data = R.data,
    info = R.info,
    canvas = R.els?.canvas;
  if (!data?.per || !info || !canvas) return null;
  const t = R.tick,
    tr = data.tickrate,
    v = R.view;
  const cp = (x, y) => viewPt(canvas, v, ...toPx(info, x, y));
  const reach = (14 * canvas.width) / canvas.getBoundingClientRect().width;
  const toWorld = viewScale(canvas, v) / info.scale;
  let best = null,
    bd = Infinity;
  const consider = (n, d) => {
    if (d < bd) {
      bd = d;
      best = n;
    }
  };
  const seg = (ax, ay, bx, by) => {
    const dx = bx - ax,
      dy = by - ay,
      l = dx * dx + dy * dy;
    const k = l ? clamp(((mx - ax) * dx + (my - ay) * dy) / l, 0, 1) : 0;
    return Math.hypot(mx - ax - k * dx, my - ay - k * dy);
  };
  for (const n of data.per.get(radarRound().num).nades) {
    const sel = n.i === R.nade;
    if (n.t0 > t && !sel) continue;
    if (t <= n.t1) {
      const [, x, y] = nadePos(n, t);
      consider(n, Math.hypot(mx - cp(x, y)[0], my - cp(x, y)[1]));
    } else if (t <= n.effectEnd) {
      const [x, y] = cp(n.land[1], n.land[2]);
      const radius = n.type === 'smoke' ? SMOKE_RADIUS : n.type === 'molotov' ? MOLOTOV_RADIUS : 0;
      consider(n, Math.max(0, Math.hypot(mx - x, my - y) - radius * toWorld));
    }
    if (sel || R.paths || t - n.t1 < TRAIL_TICKS) {
      const upto = sel ? n.t1 : Math.min(t, n.t1);
      let prev = null;
      for (const p of n.pts) {
        if (p[0] > upto) break;
        const c = cp(p[1], p[2]);
        if (prev) consider(n, seg(prev[0], prev[1], c[0], c[1]));
        prev = c;
      }
      if (n.throw && (sel || R.paths)) {
        const [x, y] = cp(n.throw.pos[0], n.throw.pos[1]);
        consider(n, Math.hypot(mx - x, my - y));
      }
    }
  }
  return bd <= reach ? best : null;
}

function selectNade(i, jump = false) {
  const R = state.radar;
  R.nade = i;
  if (jump && i != null) {
    const n = R.data.nades[i];
    R.tick = (n.throw?.tick ?? n.t0) - R.data.tickrate;
    R.playing = false;
  }
  R.els.built = null;
  renderNadeCard();
  R.els.slider.parentElement.querySelectorAll('.tl-mark.nade').forEach(m => m.classList.remove('sel'));
}

// Replays one throw on the map: zoomed onto its flight, from 2 s before the throw, at half speed.
function replayThrow(n) {
  const R = state.radar,
    data = R.data,
    info = R.info,
    v = R.view;
  const xy = n.pts.map(p => toPx(info, p[1], p[2]));
  if (n.throw) xy.push(toPx(info, n.throw.pos[0], n.throw.pos[1]));
  const xs = xy.map(p => p[0]),
    ys = xy.map(p => p[1]);
  const w = Math.max(...xs) - Math.min(...xs),
    hgt = Math.max(...ys) - Math.min(...ys);
  v.k = clamp((RADAR_SIZE * 0.6) / Math.max(w, hgt, 60), 1, 5);
  v.x = (Math.max(...xs) + Math.min(...xs)) / 2 - RADAR_SIZE / v.k / 2;
  v.y = (Math.max(...ys) + Math.min(...ys)) / 2 - RADAR_SIZE / v.k / 2;
  clampView(v);
  R.tick = (n.throw?.tick ?? n.t0) - 2 * data.tickrate;
  R.speed = 0.5;
  R.playing = true;
  R.nade = n.i;
  renderDetail();
}

// How a grenade was thrown, in words: movement, mouse buttons, keys.
function throwTechnique(th) {
  const keys = (th.keys || []).map(k => KEY_LETTER[k]).join(' + ');
  const moving = th.speed != null && th.speed >= 10;
  let move, kind;
  // The jump key held while already in the air also counts: the jump itself isn't always in the demo.
  if (th.air && (th.jumpAgo != null ? th.jumpAgo <= 4 : th.jumpKey)) {
    // Crouch held in the air (crouch-jump) is its own lineup technique: the grenade leaves from higher up.
    kind = th.duck ? 'crouchjump' : moving && keys ? 'runjump' : 'jump';
    const jump = th.duck ? 'crouching jump-throw' : 'jump-throw';
    move = moving && keys ? `Running ${jump}` : jump[0].toUpperCase() + jump.slice(1);
  } else if (th.air) {
    kind = 'jump';
    move = th.jumpAgo != null ? `Thrown in the air, ${Math.round((th.jumpAgo / 64) * 1000)} ms after jumping` : 'Thrown while falling';
  } else if (!moving) {
    kind = th.duck ? 'crouch' : 'stand';
    move = th.duck ? 'Crouching, standing still' : 'Standing still';
  } else if (th.duck) {
    kind = 'crouchwalk';
    move = 'Crouch-walking';
  } else if (th.walk) {
    kind = 'walk';
    move = 'Walking (Shift)';
  } else {
    kind = 'run';
    move = 'Running';
  }
  const click =
    th.left && th.right
      ? 'Left + right click · medium throw'
      : th.right
        ? 'Right click · short underhand throw'
        : 'Left click · full throw';
  return { move, kind, keys, click };
}

const setposCmd = th => {
  const p = th.air && th.jumpPos ? th.jumpPos : th.pos;
  return `setpos_exact ${p[0]} ${p[1]} ${p[2]}; setang_exact ${th.pitch} ${th.yaw} 0; noclip 0`;
};

// Button opening the current demo in CS2 at a moment (see demo:watch in main.js); opts() is read on click.
function viewInCs2Button(label, cls, title, opts, doneMsg) {
  if (state.env?.capabilities?.recording === false) return null;
  const text = h('span', {}, label);
  const btn = h('button', { class: cls, title }, icon(ICONS.screen), text);
  btn.onclick = async () => {
    const file = state.demo.path,
      o = opts();
    btn.disabled = true;
    text.textContent = trText('Opening CS2…');
    toast('Opening the demo in CS2. The first time takes a minute or two (CS2 starts, then loads the demo).');
    try {
      await api.watchDemo(file, o);
      toast(doneMsg, 'ok');
    } catch (e) {
      if (globalThis.DependencyPreflight?.openForError?.(e, { feature: 'recording' })) {
        btn.disabled = false;
        text.textContent = trText(label);
        return;
      }
      toast(e.message.replace(/^.*(HLAE_MISSING|FFMPEG_MISSING):\s*/, ''), 'error');
    }
    btn.disabled = false;
    text.textContent = trText(label);
  };
  return btn;
}

function renderNadeCard() {
  const R = state.radar,
    els = R.els;
  if (!els) return;
  const n = R.nade != null ? R.data.nades[R.nade] : null;
  els.card.replaceChildren(n ? nadeCard(n) : '');
}

function nadeCard(n) {
  const R = state.radar,
    data = R.data,
    tr = data.tickrate,
    rd = radarRound();
  const th = n.throw;
  const name = data.names[n.thrower] || 'Unknown player';
  const pi = data.pidx.get(n.thrower);
  const side = pi === undefined ? '' : playerAt(data, pi, th?.tick ?? n.t0)?.ct ? 'CT' : 'T';
  const label = (th && NADE_NAME[th.weapon]) || NADE_LABEL[n.type];
  const start = th ? th.pos : n.pts[0].slice(1);
  const dist = Math.round(Math.hypot(n.land[1] - start[0], n.land[2] - start[1]));
  const flight = (n.t1 - (th?.tick ?? n.t0)) / tr;
  const tech = th && throwTechnique(th);
  const fact = (k, v, title) => h('div', { class: 'nc-fact', title }, h('span', { class: 'k' }, k), h('span', { class: 'v' }, v));

  const profile = h('canvas', { class: 'nc-profile', width: 560, height: 170 });
  requestAnimationFrame(() => drawProfile(profile, n));

  const watchBtn = viewInCs2Button(
    'Watch in CS2',
    'btn nc-btn',
    "Opens this demo in CS2 (through HLAE) in the thrower's eyes, 5 s before the throw, and pauses at the moment the grenade leaves the hand",
    () => ({ tick: th.tick, name, steamid: n.thrower, lead: 5, pause: true }),
    'CS2 plays the throw and pauses when the grenade leaves the hand (type demo_resume in the console to continue).'
  );
  if (watchBtn) watchBtn.disabled = !th;

  return h(
    'div',
    { class: 'nade-card', style: { '--c': NADE_COLOR[n.type] } },
    h(
      'div',
      { class: 'nc-head' },
      h('span', { class: 'nc-dot' }),
      h(
        'div',
        { class: 'nc-title' },
        h('div', { class: 'nc-type' }, label),
        h(
          'div',
          { class: 'nc-who' },
          h('span', { class: `side-${side}` }, name),
          h('span', { class: 'muted' }, ` · ${clockLabel(data, rd, th?.tick ?? n.t0)}`)
        )
      ),
      h('button', { class: 'nc-close', title: 'Close (Esc)', onclick: () => selectNade(null) }, icon(ICONS.x))
    ),
    th
      ? h(
          'div',
          { class: 'nc-tech' },
          h('div', { class: 'nc-move' }, tech.move),
          h('div', { class: 'nc-click' }, tech.click),
          tech.keys
            ? h(
                'div',
                { class: 'nc-keys' },
                'Holding ',
                ...tech.keys.split(' + ').map(k => h('kbd', {}, k)),
                th.speed ? ` · ${th.speed} u/s` : ''
              )
            : null
        )
      : h('div', { class: 'nc-tech muted' }, 'The throw itself is not in the demo.'),
    h(
      'div',
      { class: 'nc-facts' },
      th ? fact('Aim', `${Math.abs(th.pitch).toFixed(1)}° ${th.pitch <= 0 ? 'up' : 'down'}`, `Pitch ${th.pitch}°, yaw ${th.yaw}°`) : null,
      fact(
        'Flight',
        `${flight.toFixed(1)} s`,
        n.type === 'smoke' || n.type === 'decoy' ? 'From the throw until it stopped rolling' : 'From the throw until it went off'
      ),
      fact('Distance', `${fmtNum(dist)} u`),
      fact('Bounces', n.bounces.length)
    ),
    profile,
    h(
      'div',
      { class: 'nc-actions' },
      h('button', { class: 'btn primary nc-btn', onclick: () => replayThrow(n) }, icon(ICONS.play), 'Replay throw'),
      watchBtn
    ),
    th
      ? h(
          'button',
          {
            class: 'nc-setpos',
            title:
              'Copy. In a private server with sv_cheats 1, paste it in the console to stand where they threw from, aiming the same way.',
            onclick: async () => {
              await copyText(setposCmd(th));
              toast('Copied. Paste it in the console of a private server with sv_cheats 1.', 'ok');
            }
          },
          h('span', { class: 'mono' }, setposCmd(th)),
          h('span', { class: 'nc-copy' }, 'Copy')
        )
      : null,
    th && n.type !== 'decoy'
      ? h(
          'button',
          {
            class: 'btn nc-btn nc-save',
            title: 'Keep this throw in your Utility lineups: position, aim and technique are filled in',
            onclick: () => editLineup(lineupFromNade(n, side, name))
          },
          icon('<path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>'),
          'Save to Utility'
        )
      : null
  );
}

// Side view of a grenade's flight: height over the distance travelled, with the bounces.
function drawProfile(canvas, n) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width,
    H = canvas.height,
    pad = 18;
  const d = [0];
  for (let k = 1; k < n.pts.length; k++) d.push(d[k - 1] + Math.hypot(n.pts[k][1] - n.pts[k - 1][1], n.pts[k][2] - n.pts[k - 1][2]));
  const zs = n.pts.map(p => p[3]);
  const zMin = Math.min(...zs),
    zMax = Math.max(...zs),
    total = Math.max(1, d.at(-1));
  const sx = (W - 2 * pad) / total,
    sz = (H - 2 * pad - 14) / Math.max(1, zMax - zMin);
  const s = Math.min(sx, sz * 3); // keep the arc's shape roughly true to scale
  const X = i => pad + d[i] * sx,
    Y = z => H - pad - (z - zMin) * Math.min(sz, s);
  ctx.clearRect(0, 0, W, H);
  ctx.strokeStyle = '#ffffff14';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(pad, Y(zMin));
  ctx.lineTo(W - pad, Y(zMin));
  ctx.stroke();
  const c = NADE_COLOR[n.type];
  ctx.strokeStyle = c;
  ctx.lineWidth = 4;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  n.pts.forEach((p, i) => (i ? ctx.lineTo(X(i), Y(p[3])) : ctx.moveTo(X(i), Y(p[3]))));
  ctx.stroke();
  ctx.fillStyle = c;
  for (const b of n.bounces) {
    const i = n.pts.indexOf(b);
    ctx.beginPath();
    ctx.arc(X(i), Y(b[3]), 6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(X(0), Y(zs[0]), 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(X(n.pts.length - 1), Y(zs.at(-1)), 7, 0, Math.PI * 2);
  ctx.fill();
  const top = zs.indexOf(zMax);
  ctx.font = '600 22px "Segoe UI", sans-serif';
  ctx.fillStyle = '#8d9ab2';
  ctx.textAlign = 'center';
  if (zMax - zs[0] > 20) ctx.fillText(`+${Math.round(zMax - zs[0])} u`, clamp(X(top), 40, W - 40), Math.max(20, Y(zMax) - 10));
}

document.addEventListener('keydown', e => {
  if (e.target.closest('.cmp-menu, .pick-btn, .pick-seg')) return;
  if (
    state.tab !== 'radar' ||
    !state.radar.data?.rounds ||
    (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName) && e.target.type !== 'range')
  )
    return;
  const R = state.radar,
    tr = R.data.tickrate;
  const step = e.shiftKey ? 8 : 5 * tr;
  if (e.key === ' ') {
    R.playing = !R.playing;
    e.preventDefault();
  } else if (e.key === 'ArrowRight') {
    R.tick += step;
    e.preventDefault();
  } else if (e.key === 'ArrowLeft') {
    R.tick -= step;
    e.preventDefault();
  } else if (e.key === 'ArrowDown' && R.round < R.data.rounds.length) {
    setRadarRound(R.round + 1);
    renderDetail();
    e.preventDefault();
  } else if (e.key === 'ArrowUp' && R.round > 1) {
    setRadarRound(R.round - 1);
    renderDetail();
    e.preventDefault();
  } else if (e.key === 'Escape' && R.nade != null) selectNade(null);
});

function startRadarLoop() {
  const R = state.radar;
  if (R.raf) return;
  let last = performance.now(),
    lastDraw = 0;
  const frame = now => {
    const dt = Math.min(100, now - last);
    last = now;
    // Stop when the replay is no longer the visible match tab. The detail view stays in the DOM when
    // another top-level page is active, so checking the tab/canvas alone would keep animating in the background.
    if (state.view !== 'matches' || state.tab !== 'radar' || !R.els?.canvas.isConnected || R.data?.id !== state.demo?.id) {
      R.raf = 0;
      R.playing = false;
      return;
    }
    const rd = radarRound(),
      stop = roundStop(R.data, rd);
    if (R.playing) R.tick += (dt / 1000) * R.data.tickrate * R.speed;
    R.tick = Math.max(rd.startTick, Math.min(stop, R.tick));
    if (R.tick >= stop) R.playing = false;
    // While paused the smoke/flame ambience still drifts, but 24 fps is indistinguishable from 60 fps
    // and avoids a full canvas redraw every frame just for a static replay. Explicit scrubbing/control
    // changes set R.redraw to paint on the next frame immediately.
    if (!R.playing && !R.redraw && now - lastDraw < 41) {
      R.raf = requestAnimationFrame(frame);
      return;
    }
    R.redraw = false;
    lastDraw = now;
    drawRadar();
    R.raf = requestAnimationFrame(frame);
  };
  R.raf = requestAnimationFrame(frame);
}

// One player's state at a (fractional) tick, interpolated between the two surrounding samples.
function playerAt(data, p, tick) {
  const { header } = data.track,
    v = data.view,
    P = header.players.length;
  const s = (tick - header.firstTick) / header.step;
  const s0 = Math.max(0, Math.min(header.samples - 1, Math.floor(s)));
  const s1 = Math.min(header.samples - 1, s0 + 1);
  const f = Math.max(0, Math.min(1, s - s0));
  const o0 = (s0 * P + p) * header.rec,
    o1 = (s1 * P + p) * header.rec;
  const flags = v.getUint8(o0 + 9);
  if (!(flags & 1)) return null;
  const lerp = (a, b) => a + (b - a) * f;
  const pres1 = v.getUint8(o1 + 9) & 1;
  const g = (o, k) => v.getInt16(o + k, true);
  let yaw0 = v.getUint8(o0 + 6),
    yaw1 = pres1 ? v.getUint8(o1 + 6) : yaw0;
  if (yaw1 - yaw0 > 128) yaw1 -= 256;
  else if (yaw0 - yaw1 > 128) yaw1 += 256;
  const w = v.getUint8(o0 + 8);
  return {
    x: pres1 ? lerp(g(o0, 0), g(o1, 0)) : g(o0, 0),
    y: pres1 ? lerp(g(o0, 2), g(o1, 2)) : g(o0, 2),
    z: g(o0, 4),
    yaw: (lerp(yaw0, yaw1) / 256) * 360,
    hp: v.getUint8(o0 + 7),
    weapon: w === 255 ? '' : header.weapons[w],
    alive: !!(flags & 2),
    ct: !!(flags & 4)
  };
}

