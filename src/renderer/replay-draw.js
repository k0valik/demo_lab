/* global $, api, state, h, icon, ICONS, mapName, mapColor, mapEmblem, mapThumb, radarInfo, radarFrame, radarName, toPx, onLower, clamp, fmtDur, fmtNum, pct, NADE_COLOR, NADE_LABEL, NADE_NAME, SMOKE_RADIUS, SMOKE_TICKS, PLANT_TICKS, KEY_LETTER, isGun, roundStop, playerAt */
'use strict';

// 2D replay canvas drawing (extracted from app.js; loaded after replay.js): radar/map overlays,
// players, grenades, tracers, deaths and HUD. Keeps global drawRadar/drawHud helpers.

// ---------- 2D replay drawing ----------
// Effects are timed in demo ticks, so scrubbing shows the same frame as playing; only the idle motion (smoke
// drifting, flames flickering, pulses) follows the wall clock, so a paused replay still looks alive.
const TAU = Math.PI * 2;
const easeOut = k => 1 - (1 - clamp(k, 0, 1)) ** 3;
const easeBack = k => {
  k = clamp(k, 0, 1);
  const c = 1.9;
  return 1 + (c + 1) * (k - 1) ** 3 + c * (k - 1) ** 2;
};
const rgbOf = hex => {
  const n = parseInt(hex.slice(1, 7), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
};
const rgba = (hex, a) => `rgba(${rgbOf(hex).join(',')},${clamp(a, 0, 1)})`;
const TEAM_COLOR = { CT: '#6ea8ff', T: '#e9b949' };
const DEATH_TICKS = 40,
  KILL_LINE_TICKS = 56,
  FEED_TICKS = 6 * 64,
  PLAYER_TRAIL = 18,
  TRAIL_STEP = 4;
// Deterministic random numbers per grenade, so a smoke keeps its shape while scrubbing.
function seeded(seed) {
  let s = Math.imul(seed | 0, 2654435761) >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}
function fillCircle(ctx, x, y, r) {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0, r), 0, TAU);
  ctx.fill();
}

// Smoke: blooms out in under a second, a soft cloud of drifting puffs with a team-coloured rim, thins out at the end.
function drawSmokeCloud(ctx, x, y, r, age, left, team, seed, now) {
  const grow = easeOut(age / 55),
    out = clamp(left / 96, 0, 1);
  const R = r * (0.3 + 0.7 * grow) * (1 + 0.1 * (1 - out));
  const rand = seeded(seed);
  ctx.save();
  ctx.globalAlpha *= 0.25 + 0.75 * out;
  const base = ctx.createRadialGradient(x, y, R * 0.15, x, y, R * 1.02);
  base.addColorStop(0, 'rgba(206,212,222,0.9)');
  base.addColorStop(0.72, 'rgba(184,191,203,0.78)');
  base.addColorStop(1, 'rgba(160,168,182,0)');
  ctx.fillStyle = base;
  fillCircle(ctx, x, y, R * 1.02);
  for (let i = 0; i < 10; i++) {
    const a = rand() * TAU + now * 0.06 * (rand() - 0.5),
      d = R * (0.2 + 0.55 * rand()),
      pr = R * (0.32 + 0.22 * rand());
    const wob = Math.sin(now * (0.5 + rand()) + i * 1.3) * R * 0.04;
    const px = x + Math.cos(a) * (d + wob),
      py = y + Math.sin(a) * (d + wob);
    const g = ctx.createRadialGradient(px, py, 0, px, py, pr);
    g.addColorStop(0, 'rgba(240,243,248,0.5)');
    g.addColorStop(1, 'rgba(240,243,248,0)');
    ctx.fillStyle = g;
    fillCircle(ctx, px, py, pr);
  }
  ctx.strokeStyle = rgba(TEAM_COLOR[team] || '#d9dee7', 0.6 * out);
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(x, y, R * 0.98, 0, TAU);
  ctx.stroke();
  ctx.restore();
}
// Molotov: a glowing pool of flickering flames with embers rising, and a slowly turning dashed edge.
function drawFire(ctx, x, y, r, age, left, seed, now) {
  const grow = easeOut(age / 28),
    out = clamp(left / 40, 0, 1),
    R = r * (0.35 + 0.65 * grow);
  const rand = seeded(seed);
  ctx.save();
  ctx.globalAlpha *= out;
  const glow = ctx.createRadialGradient(x, y, 0, x, y, R * 1.2);
  glow.addColorStop(0, 'rgba(255,130,40,0.42)');
  glow.addColorStop(0.7, 'rgba(230,70,20,0.25)');
  glow.addColorStop(1, 'rgba(200,40,10,0)');
  ctx.fillStyle = glow;
  fillCircle(ctx, x, y, R * 1.2);
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 16; i++) {
    const a = rand() * TAU,
      d = R * Math.sqrt(rand()) * 0.82,
      fr = R * (0.16 + 0.12 * rand());
    const flick = 0.65 + 0.35 * Math.sin(now * (7 + 4 * rand()) + i * 1.7);
    const fx = x + Math.cos(a) * d,
      fy = y + Math.sin(a) * d;
    const g = ctx.createRadialGradient(fx, fy, 0, fx, fy, fr * (0.85 + 0.3 * flick));
    g.addColorStop(0, `rgba(255,236,160,${0.75 * flick})`);
    g.addColorStop(0.4, `rgba(255,140,40,${0.55 * flick})`);
    g.addColorStop(1, 'rgba(200,40,10,0)');
    ctx.fillStyle = g;
    fillCircle(ctx, fx, fy, fr * 1.15);
  }
  for (let i = 0; i < 12; i++) {
    const a = rand() * TAU,
      d = R * Math.sqrt(rand()) * 0.8,
      phase = (now * (0.5 + 0.5 * rand()) + rand()) % 1;
    ctx.fillStyle = `rgba(255,${(180 + 60 * rand()) | 0},90,${(1 - phase) * 0.9})`;
    fillCircle(ctx, x + Math.cos(a) * d + Math.sin(now * 3 + i) * 2, y + Math.sin(a) * d - phase * R * 0.45, 1.6 + 1.2 * (1 - phase));
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.strokeStyle = 'rgba(255,150,60,0.6)';
  ctx.lineWidth = 2;
  ctx.setLineDash([7, 7]);
  ctx.lineDashOffset = -now * 14;
  ctx.beginPath();
  ctx.arc(x, y, R, 0, TAU);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}
// Flashbang: a white pop with rays.
function drawFlashPop(ctx, x, y, age, seed) {
  const k = clamp(age / BURST_TICKS, 0, 1),
    e = easeOut(k),
    rand = seeded(seed);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const g = ctx.createRadialGradient(x, y, 0, x, y, 16 + 70 * e);
  g.addColorStop(0, `rgba(255,255,255,${1 - k})`);
  g.addColorStop(0.35, `rgba(255,252,210,${0.7 * (1 - k)})`);
  g.addColorStop(1, 'rgba(255,250,200,0)');
  ctx.fillStyle = g;
  fillCircle(ctx, x, y, 16 + 70 * e);
  ctx.strokeStyle = `rgba(255,255,235,${0.85 * (1 - k)})`;
  ctx.lineWidth = 2.5;
  const turn = rand() * TAU;
  for (let i = 0; i < 10; i++) {
    const a = turn + (i * TAU) / 10,
      r0 = 10 + 18 * e,
      r1 = r0 + (22 + 30 * rand()) * (0.4 + e);
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(a) * r0, y + Math.sin(a) * r0);
    ctx.lineTo(x + Math.cos(a) * r1, y + Math.sin(a) * r1);
    ctx.stroke();
  }
  ctx.restore();
}
// HE: a fireball, a shockwave to its damage radius and sparks.
function drawHePop(ctx, x, y, age, blast, seed) {
  const k = clamp(age / (BURST_TICKS * 1.4), 0, 1),
    e = easeOut(k),
    rand = seeded(seed);
  ctx.save();
  ctx.strokeStyle = `rgba(255,120,80,${0.8 * (1 - k)})`;
  ctx.lineWidth = 2 + 6 * (1 - k);
  ctx.beginPath();
  ctx.arc(x, y, 8 + blast * e, 0, TAU);
  ctx.stroke();
  ctx.globalCompositeOperation = 'lighter';
  const fr = 12 + 30 * e;
  const g = ctx.createRadialGradient(x, y, 0, x, y, fr);
  g.addColorStop(0, `rgba(255,240,180,${1 - k})`);
  g.addColorStop(0.45, `rgba(255,120,40,${0.8 * (1 - k)})`);
  g.addColorStop(1, 'rgba(160,30,10,0)');
  ctx.fillStyle = g;
  fillCircle(ctx, x, y, fr);
  for (let i = 0; i < 14; i++) {
    const a = rand() * TAU,
      d = (20 + 70 * rand()) * e;
    ctx.fillStyle = `rgba(255,${(150 + 90 * rand()) | 0},80,${1 - k})`;
    fillCircle(ctx, x + Math.cos(a) * d, y + Math.sin(a) * d, 2.4 * (1 - k) + 0.6);
  }
  ctx.restore();
}
// A death: a burst in the victim's team colour, then an X that pops in and stays.
function drawDeath(ctx, x, y, age, team) {
  const c = TEAM_COLOR[team] || '#ccc';
  if (age < DEATH_TICKS) {
    const k = age / DEATH_TICKS,
      e = easeOut(k);
    ctx.save();
    const g = ctx.createRadialGradient(x, y, 0, x, y, 12 + 30 * e);
    g.addColorStop(0, `rgba(255,70,70,${0.55 * (1 - k)})`);
    g.addColorStop(1, 'rgba(255,70,70,0)');
    ctx.fillStyle = g;
    fillCircle(ctx, x, y, 12 + 30 * e);
    ctx.strokeStyle = rgba(c, 1 - k);
    ctx.lineWidth = 1 + 4 * (1 - k);
    ctx.beginPath();
    ctx.arc(x, y, 10 + 34 * e, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }
  const s = 8 * easeBack(age / 12);
  ctx.save();
  ctx.globalAlpha *= age < DEATH_TICKS ? 1 : 0.75;
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#0a0e16';
  ctx.lineWidth = 7.5;
  ctx.beginPath();
  ctx.moveTo(x - s, y - s);
  ctx.lineTo(x + s, y + s);
  ctx.moveTo(x + s, y - s);
  ctx.lineTo(x - s, y + s);
  ctx.stroke();
  ctx.strokeStyle = c;
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.restore();
}

function drawRadar() {
  const R = state.radar,
    data = R.data,
    info = R.info,
    els = R.els;
  const ctx = els.canvas.getContext('2d');
  const t = R.tick,
    tr = data.tickrate,
    rd = radarRound(),
    rr = data.per.get(rd.num);
  const now = performance.now() / 1000;
  const lowerView = R.floor === 'lower';
  const fade = z => info.lowerBelow !== undefined && onLower(info, z) !== lowerView;
  // Markers are drawn in units of u canvas pixels, so their sizes below stay readable at any zoom:
  // they grow a little when zoomed in, while smokes and fires keep their real size.
  const canvas = els.canvas,
    v = R.view;
  const u = (canvas.width / RADAR_SIZE) * Math.min(1.8, 0.8 + 0.2 * v.k);
  const px = (x, y) => {
    const [cx, cy] = viewPt(canvas, v, ...toPx(info, x, y));
    return [cx / u, cy / u];
  };
  const units = w => ((w / info.scale) * viewScale(canvas, v)) / u;
  const circle = (x, y, r) => {
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0, r), 0, TAU);
  };
  const bs = bombState(data, rd, t);
  const sel = R.nade != null ? data.nades[R.nade] : null;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (R.image) {
    applyView(ctx, canvas, v);
    ctx.drawImage(R.image, 0, 0, RADAR_SIZE, RADAR_SIZE);
    // A soft vignette: the radar picture recedes, the action stands out.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const vg = ctx.createRadialGradient(
      canvas.width / 2,
      canvas.height / 2,
      canvas.width * 0.35,
      canvas.width / 2,
      canvas.height / 2,
      canvas.width * 0.75
    );
    vg.addColorStop(0, 'rgba(6,9,14,0)');
    vg.addColorStop(1, 'rgba(6,9,14,0.45)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.setTransform(u, 0, 0, u, 0, 0);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Grenade effects: smokes and fires last until their expire event, flashes and HEs are short bursts.
  const gr = rr.grenades;
  for (const g of gr) {
    if (g.expire || g.tick > t) continue;
    const end =
      g.type === 'smoke' || g.type === 'molotov' || g.type === 'decoy'
        ? (gr.find(x => x.expire && x.type === g.type && x.entity === g.entity && x.tick >= g.tick)?.tick ??
          g.tick + (g.type === 'smoke' ? SMOKE_TICKS : g.type === 'decoy' ? DECOY_TICKS : MOLOTOV_TICKS))
        : g.tick + BURST_TICKS * 1.4;
    if (t > end) continue;
    const [x, y] = px(g.pos[0], g.pos[1]);
    const age = t - g.tick,
      left = end - t,
      seed = g.entity || g.tick;
    ctx.globalAlpha = fade(g.pos[2]) ? 0.3 : 1;
    if (g.type === 'smoke') drawSmokeCloud(ctx, x, y, units(SMOKE_RADIUS), age, left, g.team, seed, now);
    else if (g.type === 'molotov') drawFire(ctx, x, y, units(MOLOTOV_RADIUS), age, left, seed, now);
    else if (g.type === 'flash') {
      if (age <= BURST_TICKS) drawFlashPop(ctx, x, y, age, seed);
    } else if (g.type === 'he') drawHePop(ctx, x, y, age, units(350), seed);
    else if (g.type === 'decoy') {
      const k = (now * 1.6) % 1;
      ctx.strokeStyle = `rgba(190,200,215,${0.7 * (1 - k)})`;
      ctx.lineWidth = 2;
      circle(x, y, 6 + 22 * k);
      ctx.stroke();
      ctx.fillStyle = '#9aa6b5';
      circle(x, y, 4);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;

  // Grenade paths: each flight while in the air and shortly after, every flight this round with
  // "Grenade paths" on, and the selected one in full (dashed where it hasn't flown yet).
  const pathTo = (n, upto) => {
    ctx.beginPath();
    let i = 0;
    for (const p of n.pts) {
      if (p[0] > upto) break;
      const [x, y] = px(p[1], p[2]);
      i++ ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    if (upto > n.t0 && upto < n.t1) {
      const q = nadePos(n, upto);
      ctx.lineTo(...px(q[1], q[2]));
    }
  };
  for (const n of rr.nades) {
    if (n.t0 > t || n === sel) continue;
    const after = t - n.t1;
    if (!R.paths && after > TRAIL_TICKS) continue;
    const hover = R.hover === n.i;
    ctx.globalAlpha = (fade(n.land[3]) ? 0.3 : 1) * (hover ? 1 : after <= 0 ? 0.55 : R.paths ? 0.45 : 0.55 * (1 - after / TRAIL_TICKS));
    ctx.strokeStyle = NADE_COLOR[n.type];
    ctx.lineWidth = hover ? 4 : 2;
    ctx.setLineDash([3, 6]);
    pathTo(n, Math.min(t, n.t1));
    ctx.stroke();
    ctx.setLineDash([]);
    if (R.paths && n.throw && after > 0) {
      const [x, y] = px(n.throw.pos[0], n.throw.pos[1]);
      ctx.lineWidth = 2;
      circle(x, y, 5);
      ctx.stroke();
    }
  }
  if (sel) {
    const c = NADE_COLOR[sel.type];
    ctx.globalAlpha = 1;
    ctx.strokeStyle = c;
    ctx.shadowColor = c;
    ctx.shadowBlur = 12;
    ctx.lineWidth = 4;
    ctx.setLineDash([2, 9]);
    ctx.lineDashOffset = -now * 30;
    pathTo(sel, sel.t1);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineDashOffset = 0;
    if (t > sel.t0) {
      ctx.lineWidth = 5;
      pathTo(sel, Math.min(t, sel.t1));
      ctx.stroke();
    }
    ctx.shadowBlur = 0;
    ctx.fillStyle = c;
    for (const b of sel.bounces) {
      const [x, y] = px(b[1], b[2]);
      circle(x, y, 5);
      ctx.fill();
    }
    // Landing spot, with a slow ping
    const [lx, ly] = px(sel.land[1], sel.land[2]);
    const pk = (now * 0.8) % 1;
    ctx.strokeStyle = rgba(c, 0.7 * (1 - pk));
    ctx.lineWidth = 2;
    circle(lx, ly, 9 + 22 * pk);
    ctx.stroke();
    ctx.strokeStyle = '#0a0e16';
    ctx.lineWidth = 3;
    circle(lx, ly, 9);
    ctx.fill();
    ctx.stroke();
    // Throw spot with the direction they aimed
    if (sel.throw) {
      const th = sel.throw,
        [x, y] = px(th.pos[0], th.pos[1]),
        a = (-th.yaw * Math.PI) / 180;
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 3;
      circle(x, y, 16);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a) * 16, y + Math.sin(a) * 16);
      ctx.lineTo(x + Math.cos(a) * 46, y + Math.sin(a) * 46);
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a) * 54, y + Math.sin(a) * 54);
      ctx.lineTo(x + Math.cos(a + 0.35) * 40, y + Math.sin(a + 0.35) * 40);
      ctx.lineTo(x + Math.cos(a - 0.35) * 40, y + Math.sin(a - 0.35) * 40);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;

  // Bomb: dropped, planted with its countdown ring and a radar ping that beeps faster near the end, explosion
  if (bs.dropped && !bs.planted) {
    const [x, y] = px(bs.dropped[0], bs.dropped[1]);
    const pulse = (Math.sin(now * 4) + 1) / 2;
    ctx.globalAlpha = fade(bs.dropped[2]) ? 0.3 : 1;
    ctx.strokeStyle = `rgba(255,77,77,${0.3 + 0.5 * pulse})`;
    ctx.lineWidth = 3;
    circle(x, y, 13 + 4 * pulse);
    ctx.stroke();
    bombIcon(ctx, x, y, 1);
  }
  const planted = bs.planted;
  if (planted?.pos) {
    const [x, y] = px(planted.pos[0], planted.pos[1]);
    const ended = bs.ended;
    ctx.globalAlpha = fade(planted.pos[2]) ? 0.4 : 1;
    if (!ended) {
      const left = clamp((bs.explodeAt - t) / bs.c4, 0, 1);
      const period = (0.18 + 0.82 * left) * tr; // CS2's beeps speed up as the timer runs out
      const ph = ((t - planted.tick) % period) / period;
      ctx.strokeStyle = `rgba(255,77,77,${0.8 * (1 - ph)})`;
      ctx.lineWidth = 3;
      circle(x, y, 18 + 46 * easeOut(ph));
      ctx.stroke();
      ctx.fillStyle = `rgba(255,77,77,${0.12 + 0.3 * (1 - ph)})`;
      circle(x, y, 30);
      ctx.fill();
      ctx.strokeStyle = '#ffffff22';
      ctx.lineWidth = 5;
      circle(x, y, 26);
      ctx.stroke();
      ctx.strokeStyle = left < 0.25 ? '#ff4d4d' : '#ff8a5c';
      ctx.beginPath();
      ctx.arc(x, y, 26, -Math.PI / 2, -Math.PI / 2 + TAU * left);
      ctx.stroke();
    }
    if (ended?.type === 'exploded' && t - ended.tick < EXPLOSION_TICKS) {
      const k = (t - ended.tick) / EXPLOSION_TICKS;
      const g = ctx.createRadialGradient(x, y, 0, x, y, units(300 + 900 * easeOut(k)));
      g.addColorStop(0, `rgba(255,220,120,${0.9 * (1 - k)})`);
      g.addColorStop(0.5, `rgba(255,90,40,${0.6 * (1 - k)})`);
      g.addColorStop(1, 'rgba(255,60,30,0)');
      ctx.fillStyle = g;
      circle(x, y, units(300 + 900 * easeOut(k)));
      ctx.fill();
      ctx.strokeStyle = `rgba(255,200,140,${1 - k})`;
      ctx.lineWidth = 6 * (1 - k) + 1;
      circle(x, y, units(200 + 1400 * easeOut(k)));
      ctx.stroke();
    }
    if (ended?.type === 'defused' && t - ended.tick < 64) {
      const k = (t - ended.tick) / 64;
      ctx.strokeStyle = `rgba(110,168,255,${1 - k})`;
      ctx.lineWidth = 4;
      circle(x, y, 20 + 50 * easeOut(k));
      ctx.stroke();
    }
    if (ended?.type !== 'exploded' || t - ended.tick < 8) bombIcon(ctx, x, y, 1.2, ended?.type === 'defused' ? '#6ea8ff' : '#ff4d4d');
  }
  ctx.globalAlpha = 1;

  // Deaths so far this round
  for (const k of rr.kills) {
    if (k.tick > t || !k.victimPos) continue;
    const [x, y] = px(k.victimPos[0], k.victimPos[1]);
    ctx.globalAlpha = fade(k.victimPos[2]) ? 0.25 : 1;
    drawDeath(ctx, x, y, t - k.tick, k.victimTeam);
  }
  ctx.globalAlpha = 1;

  // Shots: a tracer from the shooter in the direction they fired, ending on the player when it hit.
  // Tracers stay a little longer at high playback speeds, so they don't vanish between frames.
  if (R.shots) {
    const win = TRACER_TICKS * Math.max(1, R.playing ? R.speed / 2 : 1);
    for (const s of rr.shots) {
      if (s.tick > t) break;
      const age = t - s.tick;
      if (age > win) continue;
      const k = 1 - age / win;
      const [x0, y0] = px(s.x, s.y);
      ctx.globalAlpha = fade(s.z) ? 0.3 : 1;
      if (s.hit) {
        const [x1, y1] = px(s.hit.x, s.hit.y);
        ctx.strokeStyle = `rgba(255,96,80,${k})`;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
        ctx.fillStyle = `rgba(255,140,120,${k})`;
        circle(x1, y1, 4 + 6 * (1 - k));
        ctx.fill();
      } else {
        const a = (s.yaw * Math.PI) / 180;
        const [x1, y1] = px(s.x + Math.cos(a) * TRACER_LEN, s.y + Math.sin(a) * TRACER_LEN);
        const g = ctx.createLinearGradient(x0, y0, x1, y1);
        g.addColorStop(0, `rgba(255,228,150,${0.95 * k})`);
        g.addColorStop(1, 'rgba(255,228,150,0)');
        ctx.strokeStyle = g;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      }
      if (age < 4) {
        // muzzle flash
        const a = (-s.yaw * Math.PI) / 180,
          f = 1 - age / 4;
        ctx.fillStyle = `rgba(255,214,110,${f})`;
        circle(x0 + Math.cos(a) * 12, y0 + Math.sin(a) * 12, 7 * f + 3);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  // Kill lines: killer to victim, flashing in the killer's colour for a moment.
  for (const k of rr.kills) {
    const age = t - k.tick;
    if (age < 0 || age > KILL_LINE_TICKS || !k.attackerPos || !k.victimPos || k.attacker === k.victim) continue;
    const kk = age / KILL_LINE_TICKS;
    const [x0, y0] = px(k.attackerPos[0], k.attackerPos[1]),
      [x1, y1] = px(k.victimPos[0], k.victimPos[1]);
    const c = TEAM_COLOR[k.attackerTeam] || '#fff';
    ctx.globalAlpha = fade(k.victimPos[2]) ? 0.3 : 1;
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, rgba(c, 0.15 * (1 - kk)));
    g.addColorStop(1, rgba(k.headshot ? '#ff5d5d' : c, 0.95 * (1 - kk)));
    ctx.strokeStyle = g;
    ctx.lineWidth = 3.5 * (1 - kk) + 1;
    ctx.setLineDash([10, 6]);
    ctx.lineDashOffset = -age * 1.5;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.globalAlpha = 1;

  // Players: a short motion trail, a view cone, the token with a health ring, the point-of-view player haloed.
  const pov = state.analysis?.player?.steamid;
  const players = data.track.header.players
    .map((id, i) => ({ id, i, name: data.names[id] || id, s: playerAt(data, i, t) }))
    .filter(p => p.s);
  const blind = new Map();
  for (const b of rr.blinds)
    if (b.tick <= t && t < b.end) blind.set(b.victim, Math.max(blind.get(b.victim) || 0, (b.end - t) / (b.end - b.tick)));
  ctx.textAlign = 'center';
  const labels = [];
  for (const p of players) {
    if (!p.s.alive) continue;
    const color = p.s.ct ? '#6ea8ff' : '#e9b949';
    ctx.globalAlpha = fade(p.s.z) ? 0.3 : 1;
    let prev = px(p.s.x, p.s.y);
    for (let j = 1; j <= PLAYER_TRAIL; j++) {
      const q = playerAt(data, p.i, t - j * TRAIL_STEP);
      if (!q?.alive || Math.hypot(q.x - p.s.x, q.y - p.s.y) > 900) break;
      const cur = px(q.x, q.y),
        f = 1 - j / PLAYER_TRAIL;
      ctx.strokeStyle = rgba(color, 0.4 * f);
      ctx.lineWidth = 1 + 5 * f;
      ctx.beginPath();
      ctx.moveTo(...prev);
      ctx.lineTo(...cur);
      ctx.stroke();
      prev = cur;
    }
  }
  for (const p of players) {
    if (!p.s.alive) continue;
    const [x, y] = px(p.s.x, p.s.y);
    const color = p.s.ct ? '#6ea8ff' : '#e9b949';
    const alpha = fade(p.s.z) ? 0.3 : 1;
    ctx.globalAlpha = alpha;
    const a = (-p.s.yaw * Math.PI) / 180;
    const cone = ctx.createRadialGradient(x, y, 8, x, y, 78);
    cone.addColorStop(0, rgba(color, 0.42));
    cone.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = cone;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.arc(x, y, 78, a - 0.62, a + 0.62);
    ctx.closePath();
    ctx.fill();
    const fl = blind.get(p.id);
    if (fl) {
      const g = ctx.createRadialGradient(x, y, 6, x, y, 34);
      g.addColorStop(0, `rgba(255,255,255,${0.95 * fl})`);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      circle(x, y, 34);
      ctx.fill();
    }
    if (p.id === pov) {
      const pk = (now * 1.2) % 1;
      ctx.strokeStyle = `rgba(255,255,255,${0.55 * (1 - pk)})`;
      ctx.lineWidth = 2;
      circle(x, y, 16 + 14 * pk);
      ctx.stroke();
    }
    // Token: shaded disc, a notch where they look, a health ring around it.
    ctx.shadowColor = '#000a';
    ctx.shadowBlur = 8;
    const body = ctx.createRadialGradient(x - 3, y - 4, 1, x, y, 12);
    body.addColorStop(0, rgba(color, 1));
    body.addColorStop(
      1,
      `rgba(${rgbOf(color)
        .map(c => (c * 0.6) | 0)
        .join(',')},1)`
    );
    ctx.fillStyle = body;
    circle(x, y, 11);
    ctx.fill();
    ctx.shadowBlur = 0;
    if (fl) {
      ctx.fillStyle = `rgba(255,255,255,${0.8 * fl})`;
      circle(x, y, 11);
      ctx.fill();
    }
    ctx.lineWidth = p.id === pov ? 3 : 2;
    ctx.strokeStyle = p.id === pov ? '#fff' : '#0a0e16';
    circle(x, y, 11);
    ctx.stroke();
    ctx.fillStyle = p.id === pov ? '#fff' : '#0a0e16';
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(a) * 19, y + Math.sin(a) * 19);
    ctx.lineTo(x + Math.cos(a + 0.5) * 11, y + Math.sin(a + 0.5) * 11);
    ctx.lineTo(x + Math.cos(a - 0.5) * 11, y + Math.sin(a - 0.5) * 11);
    ctx.fill();
    const hp = clamp(p.s.hp / 100, 0, 1);
    ctx.strokeStyle = '#0a0e16bb';
    ctx.lineWidth = 4;
    circle(x, y, 15);
    ctx.stroke();
    const low = hp <= 0.25 && Math.sin(now * 8) > 0;
    ctx.strokeStyle = hp > 0.6 ? '#45d483' : hp > 0.3 ? '#f5c344' : low ? '#ff9aa8' : '#ff4d63';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(x, y, 15, -Math.PI / 2, -Math.PI / 2 + TAU * hp);
    ctx.stroke();
    // Plant / defuse progress around the player
    const act =
      bs.planting?.player === p.id ? [bs.planting.frac, '#ff4d4d'] : bs.defusing?.player === p.id ? [bs.defusing.frac, '#6ea8ff'] : null;
    if (act) {
      ctx.strokeStyle = '#0a0e16aa';
      ctx.lineWidth = 6;
      circle(x, y, 22);
      ctx.stroke();
      ctx.strokeStyle = act[1];
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(x, y, 22, -Math.PI / 2, -Math.PI / 2 + TAU * clamp(act[0], 0, 1));
      ctx.stroke();
    }
    if (bs.carrier === p.id) bombIcon(ctx, x + 14, y + 12, 0.75);
    ctx.font = '600 20px "Segoe UI", sans-serif';
    const label = p.name.length > 14 ? p.name.slice(0, 13) + '…' : p.name;
    labels.push({ x, y, label, w: ctx.measureText(label).width + 10, color: p.id === pov ? '#fff' : color, alpha, pov: p.id === pov });
  }
  // Name tags go on after every marker: players standing together (spawn, a stack) get their tags
  // stacked upward with a thin leader line instead of printed on top of each other.
  ctx.font = '600 20px "Segoe UI", sans-serif';
  const placed = [];
  for (const l of labels.sort((a, b) => b.pov - a.pov || b.y - a.y)) {
    let top = l.y - 46;
    for (let i = 0; i < 6 && placed.some(r => l.x - l.w / 2 < r.x + r.w && l.x + l.w / 2 > r.x && top < r.y + 24 && top + 24 > r.y); i++)
      top -= 26;
    placed.push({ x: l.x - l.w / 2, y: top, w: l.w });
    ctx.globalAlpha = l.alpha;
    if (top < l.y - 46) {
      ctx.strokeStyle = '#0a0e16aa';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(l.x, l.y - 16);
      ctx.lineTo(l.x, top + 24);
      ctx.stroke();
    }
    ctx.fillStyle = '#0a0e16cc';
    ctx.beginPath();
    ctx.roundRect(l.x - l.w / 2, top, l.w, 24, 5);
    ctx.fill();
    ctx.fillStyle = l.color;
    ctx.fillText(l.label, l.x, top + 19);
  }
  ctx.globalAlpha = 1;

  // Grenades in the air, on top of everything: lifted by their height over a ground shadow, with a glowing tail.
  for (const n of rr.nades) {
    if (n.t0 > t || t > n.t1) continue;
    const [, wx, wy, wz] = nadePos(n, t);
    const lift = z => clamp((z - n.pts[0][3] + 40) / 9, 0, 30);
    const [x, y] = px(wx, wy);
    const c = NADE_COLOR[n.type];
    ctx.globalAlpha = fade(wz) ? 0.35 : 1;
    ctx.fillStyle = 'rgba(0,0,0,0.4)';
    ctx.beginPath();
    ctx.ellipse(x, y, 6, 4, 0, 0, TAU);
    ctx.fill();
    ctx.beginPath();
    let first = true;
    for (let tt = Math.max(n.t0, t - 24); tt <= t; tt += 2) {
      const q = nadePos(n, tt),
        [qx, qy] = px(q[1], q[2]),
        ly = qy - lift(q[3]);
      first ? ctx.moveTo(qx, ly) : ctx.lineTo(qx, ly);
      first = false;
    }
    ctx.strokeStyle = rgba(c, 0.55);
    ctx.lineWidth = 4;
    ctx.stroke();
    const ly = y - lift(wz);
    ctx.shadowColor = c;
    ctx.shadowBlur = 14;
    ctx.fillStyle = c;
    ctx.strokeStyle = '#0a0e16';
    ctx.lineWidth = 2.5;
    circle(x, ly, 6.5);
    ctx.fill();
    ctx.stroke();
    ctx.shadowBlur = 0;
  }
  ctx.globalAlpha = 1;

  // Damage numbers floating up from whoever got hit
  if (R.shots) {
    ctx.font = '800 19px "Segoe UI", sans-serif';
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#0a0e16';
    for (const d of rr.damage) {
      if (d.tick > t) break;
      const age = t - d.tick;
      if (age > DMG_TICKS || /inferno/.test(d.weapon) || !d.dmg) continue;
      const [x, y] = px(d.x, d.y);
      const pop = age < 8 ? 1 + 0.35 * (1 - age / 8) : 1;
      ctx.globalAlpha = 1 - age / DMG_TICKS;
      const yy = y - 54 - age * 0.35;
      const txt = `-${d.dmg}${d.head ? ' HS' : ''}`;
      ctx.save();
      ctx.translate(x + 18, yy);
      ctx.scale(pop, pop);
      ctx.strokeText(txt, 0, 0);
      ctx.fillStyle = d.head ? '#ff5d5d' : '#ffd0c4';
      ctx.fillText(txt, 0, 0);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  // Hover label
  const hv = R.hover != null && R.hover !== R.nade ? data.nades[R.hover] : null;
  if (hv) {
    const at = t >= hv.t0 && t <= hv.t1 ? nadePos(hv, t) : t > hv.t1 ? hv.land : hv.pts[0];
    const [x, y] = px(at[1], at[2]);
    const txt = `${NADE_LABEL[hv.type]} · ${data.names[hv.thrower] || '?'} — click for the throw`;
    ctx.font = '600 18px "Segoe UI", sans-serif';
    ctx.textAlign = 'left';
    const w = ctx.measureText(txt).width + 16;
    ctx.fillStyle = '#0a0e16e6';
    ctx.fillRect(x + 14, y + 10, w, 28);
    ctx.fillStyle = NADE_COLOR[hv.type];
    ctx.fillRect(x + 14, y + 10, 4, 28);
    ctx.fillStyle = '#e8edf6';
    ctx.fillText(txt, x + 24, y + 30);
    ctx.textAlign = 'center';
  }

  // Controls, HUD, team lists and side lists (DOM; only touched when something visible changed)
  if (!els.dragging) els.slider.value = t;
  if (els.playing !== R.playing) {
    els.playing = R.playing;
    els.playBtn.replaceChildren(icon(R.playing ? '<path d="M7 5h4v14H7zM13 5h4v14h-4z" fill="currentColor"/>' : ICONS.play));
  }
  drawHud(data, rd, t, bs);
  drawMapOverlay(data, rd, rr, t, players);
  if (els.r3dWhen) {
    const when = `Round ${rd.num} · ${clockLabel(data, rd, t)}`;
    if (els.r3dWhen.textContent !== when) els.r3dWhen.textContent = trText(when);
  }
  const sig =
    players.map(p => `${p.s.alive ? p.s.hp : 0}${p.s.weapon}${blind.has(p.id) ? 'f' : ''}`).join() +
    bs.carrier +
    !!bs.planting +
    !!bs.defusing +
    rr.kills.filter(k => k.tick <= t).length +
    '|' +
    rr.nades.filter(n => (n.throw?.tick ?? n.t0) <= t).length +
    R.list +
    R.nade;
  if (els.built !== sig) {
    els.built = sig;
    const side = ct =>
      players
        .filter(p => p.s.ct === ct)
        .sort((x, y) => x.name.localeCompare(y.name))
        .map(p =>
          h(
            'div',
            { class: `rp ${p.s.alive ? '' : 'dead'} ${p.id === pov ? 'me' : ''}` },
            h(
              'div',
              { class: 'rp-top' },
              (els.avatars ||= new Map()).get(p.id) || els.avatars.set(p.id, avatar(p.name, p.id, 'xs')).get(p.id), // reused, so animated pictures keep playing
              h('span', { class: 'rp-name' }, p.name),
              bs.carrier === p.id ? h('span', { class: 'rp-c4', title: 'Carries the bomb' }, 'C4') : null,
              blind.has(p.id) ? h('span', { class: 'rp-flash', title: 'Flashed' }, 'flashed') : null,
              h('span', { class: 'rp-hp' }, p.s.alive ? p.s.hp : '✕')
            ),
            h(
              'div',
              { class: 'rp-bar' },
              h('div', { style: { width: `${p.s.alive ? p.s.hp : 0}%`, background: ct ? 'var(--ct)' : 'var(--t)' } })
            ),
            h(
              'div',
              { class: 'rp-w' },
              !p.s.alive ? '' : bs.planting?.player === p.id ? 'Planting…' : bs.defusing?.player === p.id ? 'Defusing…' : p.s.weapon
            )
          )
        );
    els.teams.replaceChildren(
      h('div', { class: 'rt side-CT' }, sideTag('CT', 'CT')),
      ...side(true),
      h('div', { class: 'rt side-T' }, sideTag('T', 'T')),
      ...side(false)
    );
    if (R.list === 'utility') {
      els.feed.replaceChildren(
        ...(rr.nades.length
          ? rr.nades.map(n => {
              const tick = n.throw?.tick ?? n.t0;
              const tech = n.throw && throwTechnique(n.throw);
              const team = n.thrower && data.pidx.has(n.thrower) ? (playerAt(data, data.pidx.get(n.thrower), tick)?.ct ? 'CT' : 'T') : '';
              return h(
                'div',
                {
                  class: `ru ${tick <= t ? '' : 'future'} ${n.i === R.nade ? 'on' : ''}`,
                  style: { '--c': NADE_COLOR[n.type] },
                  title: 'Show how it was thrown',
                  onclick: () => selectNade(n.i, true)
                },
                h('span', { class: 'rk-t' }, clockLabel(data, rd, tick)),
                h('span', { class: 'ru-type' }, h('span', { class: 'ru-dot' }), NADE_LABEL[n.type]),
                h('span', { class: `side-${team}` }, data.names[n.thrower] || '?'),
                tech ? h('span', { class: 'rk-w' }, tech.move.toLowerCase().replace(/,.*$/, '')) : null
              );
            })
          : [h('div', { class: 'muted ru-empty' }, 'No grenades this round.')])
      );
    } else {
      els.feed.replaceChildren(
        ...(rr.kills.length
          ? rr.kills.map(k =>
              h(
                'div',
                {
                  class: `rk ${k.tick <= t ? '' : 'future'}`,
                  title: 'Jump to this kill',
                  onclick: () => {
                    R.tick = k.tick - 2 * tr;
                  }
                },
                h('span', { class: 'rk-t' }, clockLabel(data, rd, k.tick)),
                h('span', { class: `side-${k.attackerTeam}` }, data.names[k.attacker] || 'World'),
                h(
                  'span',
                  { class: 'rk-w' },
                  k.weapon,
                  k.headshot ? ' · HS' : '',
                  k.wallbang ? ' · wallbang' : '',
                  k.smoke ? ' · through smoke' : ''
                ),
                h('span', { class: `side-${k.victimTeam}` }, data.names[k.victim] || '?')
              )
            )
          : [h('div', { class: 'muted ru-empty' }, 'No kills this round.')])
      );
    }
  }
}

// Replay kills name the gun as the scoreboard shows it ("AK-47", "Kukri Knife"); the icon wants its code.
const feedWeaponCode = w => {
  const name = String(w || '').toLowerCase();
  return /knife|bayonet|karambit|daggers/.test(name) ? 'knife' : HEAT_WEAPON_NAMES.get(name) || name;
};

// Over the map (DOM): players alive per side, a CS2-style kill feed of the last seconds, and banners when a
// round goes live or ends. Rebuilt only when what they show changes; the feed rows fade by themselves.
function drawMapOverlay(data, rd, rr, t, players) {
  const els = state.radar.els;
  if (!els.overlay) return;
  const alive = side => players.filter(p => p.s.ct === (side === 'CT') && p.s.alive).length;
  const total = side => players.filter(p => p.s.ct === (side === 'CT')).length;
  const aliveKey = `${alive('CT')}/${total('CT')}|${alive('T')}/${total('T')}`;
  if (els.aliveKey !== aliveKey) {
    els.aliveKey = aliveKey;
    const pips = side =>
      h('span', { class: 'ro-pips' }, ...Array.from({ length: total(side) }, (_, i) => h('i', { class: i < alive(side) ? 'on' : '' })));
    els.alive.replaceChildren(
      h('span', { class: 'ro-side side-CT' }, h('b', {}, alive('CT')), pips('CT')),
      h('span', { class: 'ro-vs' }, 'vs'),
      h('span', { class: 'ro-side side-T' }, pips('T'), h('b', {}, alive('T')))
    );
  }
  const recent = rr.kills.filter(k => k.tick <= t && t - k.tick < FEED_TICKS).slice(-5);
  const feedKey = recent.map(k => k.tick + k.victim).join();
  if (els.feedKey !== feedKey) {
    const fresh = new Set(recent.filter(k => !els.feedRows?.has(k.tick + k.victim)).map(k => k.tick + k.victim));
    els.feedKey = feedKey;
    const rows = new Map();
    els.killfeed.replaceChildren(
      ...recent.map(k => {
        const key = k.tick + k.victim;
        const parts = typeof killFeedParts === 'function' ? killFeedParts(k) : { before: [], after: [] };
        const row =
          els.feedRows?.get(key) ||
          h(
            'div',
            {
              class: `ro-kill ${k.attacker === state.analysis?.player?.steamid || k.victim === state.analysis?.player?.steamid ? 'mine' : ''}`
            },
            h('span', { class: `side-${k.attackerTeam}` }, data.names[k.attacker] || 'World'),
            ...parts.before,
            h('span', { class: 'ro-gun', title: k.weapon || '' }, weaponIcon(feedWeaponCode(k.weapon))),
            ...parts.after,
            h('span', { class: `side-${k.victimTeam}` }, data.names[k.victim] || '?')
          );
        if (fresh.has(key) && state.radar.playing) row.classList.add('enter');
        rows.set(key, row);
        return row;
      })
    );
    els.feedRows = rows;
  }
  for (const k of recent) {
    const row = els.feedRows.get(k.tick + k.victim),
      left = FEED_TICKS - (t - k.tick);
    if (row) row.style.opacity = String(clamp(left / 48, 0, 1));
  }
  // Banners: the round going live, and who won it.
  const tr = data.tickrate;
  const live = t >= rd.freezeEndTick && t - rd.freezeEndTick < 2 * tr;
  const over = t >= rd.endTick && t - rd.endTick < 4 * tr;
  const bannerKey = over ? `end${rd.num}` : live ? `live${rd.num}` : '';
  if (els.bannerKey !== bannerKey) {
    els.bannerKey = bannerKey;
    els.banner.replaceChildren(
      ...(over
        ? [
            h(
              'div',
              { class: `ro-banner win-${rd.winner}` },
              h('b', {}, `${rd.winner === 'CT' ? 'Counter-Terrorists' : 'Terrorists'} win`),
              h('small', {}, (rd.reason || '').replace(/_/g, ' '))
            )
          ]
        : live
          ? [h('div', { class: 'ro-banner live' }, h('b', {}, `Round ${rd.num}`), h('small', {}, 'Live'))]
          : [])
    );
  }
}

// Small bomb marker: a red rounded square with "C4" written on it.
function bombIcon(ctx, x, y, s = 1, color = '#ff4d4d') {
  const w = 22 * s,
    hh = 15 * s;
  ctx.fillStyle = color;
  ctx.strokeStyle = '#0a0e16';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - hh / 2, w, hh, 3 * s);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#0a0e16';
  ctx.font = `800 ${Math.round(11 * s)}px "Segoe UI", sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText('C4', x, y + 4 * s);
}

// Round clock over the map, and once the bomb is down: its timer, and any plant or defuse in progress.
function drawHud(data, rd, t, bs) {
  const els = state.radar.els,
    tr = data.tickrate;
  const c = roundClock(data, rd, t, bs);
  const deadline = bs.defusing ? bs.defusing.tick + bs.defusing.len : 0;
  const key = [
    c.kind,
    c.time == null ? '' : fmtClock(c.time, true),
    bs.planting?.player,
    Math.round((bs.planting?.frac || 0) * 50),
    bs.defusing?.player,
    Math.round((bs.defusing?.frac || 0) * 50),
    bs.ended?.type
  ].join('|');
  if (els.hudKey === key) return;
  els.hudKey = key;
  const name = id => state.radar.data.names[id] || '?';
  const bar = (frac, cls) => h('div', { class: `hud-bar ${cls}` }, h('div', { style: { width: `${clamp(frac, 0, 1) * 100}%` } }));
  const parts = [];
  if (c.kind === 'bomb') {
    parts.push(
      h(
        'div',
        { class: `hud-bomb ${c.time < 10 ? 'late' : ''}` },
        h('span', { class: 'hud-c4' }, 'C4'),
        h('span', { class: 'hud-time' }, fmtClock(c.time, true)),
        bar(c.time / (bs.c4 / tr), 'red')
      )
    );
    if (bs.defusing) {
      const inTime = deadline <= bs.explodeAt;
      parts.push(
        h(
          'div',
          { class: 'hud-sub' },
          h(
            'span',
            {},
            h('b', { class: 'side-CT' }, name(bs.defusing.player)),
            ` defusing${bs.defusing.kit ? ' with a kit' : ', no kit'} · ${Math.max(0, (deadline - t) / tr).toFixed(1)} s`
          ),
          h('span', { class: inTime ? 'good' : 'bad' }, inTime ? 'in time' : 'too late'),
          bar(bs.defusing.frac, 'blue')
        )
      );
    }
  } else {
    const label =
      c.kind === 'freeze' ? 'Freeze time' : c.kind === 'end' ? `${rd.winner} win · ${(rd.reason || '').replace(/_/g, ' ')}` : null;
    parts.push(
      h(
        'div',
        { class: `hud-clock ${c.kind}` },
        label ? h('span', { class: 'hud-label' }, label) : null,
        c.time == null ? null : h('span', { class: 'hud-time' }, fmtClock(c.time))
      )
    );
    if (bs.ended)
      parts.push(
        h(
          'div',
          { class: 'hud-sub' },
          bs.ended.type === 'defused'
            ? h('span', { class: 'side-CT' }, `Bomb defused by ${name(bs.ended.player)}`)
            : h('span', { class: 'bad' }, 'Bomb exploded')
        )
      );
    if (bs.planting)
      parts.push(
        h(
          'div',
          { class: 'hud-sub' },
          h('span', {}, h('b', { class: 'side-T' }, name(bs.planting.player)), ' planting the bomb'),
          bar(bs.planting.frac, 'red')
        )
      );
  }
  els.hud.replaceChildren(...parts);
}

// Overview statistics live in overview-stats.js and the dashboard page in overview.js (loaded after this file).

