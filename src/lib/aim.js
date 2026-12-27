// Aim mechanics per player: counter-strafing, first-bullet and spray accuracy, crosshair placement,
// reaction time and time to damage. The facts are collected during the Integrity tab's pass over
// every tick (integrity.js calls sight() for every enemy pair it checks for line of sight, then
// finish()), stored as <id>.aim.json, and turned into numbers by summarizeAim() at read time.
//
// Visibility comes from the collision mesh (sight.js). Without a mesh the pass falls back to the
// in-game radar spotting (approximate_spotted_by), which lags behind first sight and mostly fires
// when an enemy is actually shot; aim timing/crosshair/first-bullet numbers from that fallback are
// rough and flagged as such (facts.los === false), and never raise anomaly warnings.
//
// Per player:
//  shots: [tick, weapon index, speed (u/s), flags, ticks since the previous shot (max 255), hit, target]
//         flags: 1 in the air, 2 scoped, 4 crouching, 8 an enemy was visible within 8° of the crosshair
//         hit: 0 missed, 1 hit an enemy, 2 hit an enemy in the head
//         target: steamid of the on-target enemy closest to the crosshair, or null
//  eng:   enemies coming into view: [tick, enemy steamid, crosshair distance to their head (°), distance
//         (units), ticks until this player first damaged them with a gun (-1 = not within 2 s), who
//         damaged the other first with a gun (0 nobody/tie, 1 this player, 2 the enemy), who killed
//         the other within 5 s (0, 1, 2)]
const AIM_VERSION = 3;
const SPOT_GAP_SEC = 0.5; // an enemy "comes into view" after being out of view for at least half a second
const FRESH_SEC = 0.5; // a first bullet comes after at least half a second without shooting
const SPRAY_SEC = 0.1875; // 12 ticks at 64 tick: shots this close together belong to one spray
const MAX_DIST = 3000;
const ON_TARGET = 8; // degrees: a shot "at" a visible enemy (head or upper body)
const PRE_HURT_SEC = 0.125; // enemy damage this soon before contact still makes them first
const TTD_MAX_SEC = 1.5;
const HURT_ORDER_SEC = 2;
const KILL_ORDER_SEC = 5;
const NOT_GUNS = /grenade|flashbang|molotov|incgrenade|inferno|decoy|knife|bayonet|c4|taser|world/;
// Snap / aim-lock kinematics (read-time baseline features come from these raw per-engagement facts).
const SETTLE_DEG_S = 40; // angular speed below which the view counts as settled after a shot
const STEADY_DEG_S = 40; // angular speed below which an interval counts as steady/holding
const REVERSAL_MIN_DEG = 0.25; // ignore micro jitter below this yaw step when counting direction changes
const SETTLE_MAX_SEC = 0.5; // bounded post-shot settle window

const wrap = d => ((d + 540) % 360) - 180;
const deg = r => (r * 180) / Math.PI;
const RAD = Math.PI / 180;
const viewDir = (pitch, yaw) => [
  Math.cos(pitch * RAD) * Math.cos(yaw * RAD),
  Math.cos(pitch * RAD) * Math.sin(yaw * RAD),
  -Math.sin(pitch * RAD)
];
const angleBetweenViews = (aPitch, aYaw, bPitch, bYaw) => {
  const a = viewDir(aPitch, aYaw),
    b = viewDir(bPitch, bYaw);
  return (Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * 180) / Math.PI;
};
const r1 = v => Math.round(v * 10) / 10;
const isGunWeapon = w => !!w && !NOT_GUNS.test(w);
const freshTicks = tr => Math.max(1, Math.round(FRESH_SEC * tr));
const sprayTicks = tr => Math.max(1, Math.round(SPRAY_SEC * tr));
const reactionWindowTicks = tr => Math.max(1, Math.round(TTD_MAX_SEC * tr));

class AimCollector {
  // ctx from integrity.js: { ids, P, tr, los(p, q, t), F: { ALIVE, CT, T, SCOPED, DUCK, AIR, NOCMD } }
  constructor(ctx) {
    Object.assign(this, ctx);
    const N = ctx.ids.length;
    this.N = N;
    this.lastSeen = new Float64Array(N * N).fill(-1e9);
    this.spotGap = Math.max(1, Math.round(SPOT_GAP_SEC * (ctx.tr || 64)));
    this.mouseRatio = ctx.mouseRatio || null;
    this.eng = ctx.ids.map(() => []);
  }

  side(p, t) {
    return this.P[p].flags[t] & (this.F.CT | this.F.T);
  }
  alive(p, t) {
    return this.P[p].flags[t] & this.F.ALIVE;
  }

  // Where q's head (or upper body) is relative to p's crosshair at tick t.
  aimAt(p, q, t, part = 'head') {
    const a = this.P[p],
      b = this.P[q],
      F = this.F;
    const ex = a.x[t],
      ey = a.y[t],
      ez = a.z[t] + (a.flags[t] & F.DUCK ? 46 : 64);
    const dx = b.x[t] - ex,
      dy = b.y[t] - ey,
      bz = b.z[t] + (part === 'body' ? (b.flags[t] & F.DUCK ? 38 : 50) : b.flags[t] & F.DUCK ? 44 : 62);
    const dz = bz - ez;
    const dist = Math.hypot(dx, dy, dz);
    if (!Number.isFinite(dist) || dist < 1e-6) return { err: Infinity, dyaw: 0, dpitch: 0, dist: Infinity };
    const yawTo = deg(Math.atan2(dy, dx)),
      pitchTo = -deg(Math.asin(dz / dist));
    const dyaw = wrap(yawTo - a.yaw[t]),
      dpitch = pitchTo - a.pitch[t];
    return { err: Math.hypot(dyaw * Math.cos((pitchTo * Math.PI) / 180), dpitch), dyaw, dpitch, dist };
  }

  // The enemy is meaningfully in view for p at t: alive, valid view angles, in front (106° × 70°)
  // and within MAX_DIST. Returns the head aim error or null.
  seenAt(p, q, t) {
    if (!this.alive(p, t) || !this.alive(q, t)) return null;
    if (!this.side(p, t) || !this.side(q, t) || this.side(p, t) === this.side(q, t)) return null;
    const a = this.P[p];
    if (Number.isNaN(a.yaw[t]) || a.flags[t] & this.F.NOCMD) return null;
    const e = this.aimAt(p, q, t, 'head');
    if (!Number.isFinite(e.err) || !Number.isFinite(e.dist) || e.dist > MAX_DIST) return null;
    if (Math.abs(e.dyaw) > 53 || Math.abs(e.dpitch) > 35) return null;
    return e;
  }

  // Called by integrity.js every time it checks whether p can see the enemy q (every 2 ticks).
  sight(p, q, t, visible) {
    if (!visible) return;
    const e = this.seenAt(p, q, t);
    // Keep the "last in view" clock only for enemies actually in front of the player; an enemy
    // visible at the edge of the screen does not use up the edge of an enemy the player then turns to.
    if (!e) return;
    const k = p * this.N + q;
    const fresh = t - this.lastSeen[k] > this.spotGap;
    this.lastSeen[k] = t;
    if (!fresh) return;
    // Visibility is sampled every 2 ticks; when the player could also see the enemy one tick earlier,
    // start the reaction clock there so the result is not quantised up by up to a tick.
    let start = t,
      ev = e;
    if (t > 0) {
      const prev = this.seenAt(p, q, t - 1);
      if (prev && this.los(p, q, t - 1)) {
        start = t - 1;
        ev = prev;
      }
    }
    this.eng[p].push([start, q, r1(ev.err), Math.round(ev.dist)]);
  }

  // Angular kinematics around one geometry-backed appearance and its first fresh aimed shot.
  // P stores usercmd view angles per tick; a missing/invalid view inside the window
  // invalidates kinematics rather than inventing numbers.
  kinematics(p, entry, shot) {
    if (!shot) return null;
    const [t, enemy] = entry;
    const s = shot[0];
    if (!(s >= t) || !Number.isFinite(t) || !Number.isFinite(s)) return null;
    const a = this.P[p],
      tr = this.tr || 64;
    const valid = tick => {
      if (tick < 0) return false;
      if (!Number.isFinite(a.pitch?.[tick]) || !Number.isFinite(a.yaw?.[tick])) return false;
      return !(a.flags?.[tick] & this.F.NOCMD);
    };
    const reactionMs = Math.round(((s - t) * 1000) / tr);
    const shotAim = (() => {
      const e = this.aimAt(p, enemy, s, 'head');
      return Number.isFinite(e.err) ? r1(e.err) : null;
    })();
    const base = {
      shotTick: s,
      reactionMs,
      valid: false,
      flickDeg: null,
      pathDeg: null,
      peakVelDegS: null,
      peakAccelDegS2: null,
      settleTicks: null,
      settleMs: null,
      postShotDriftDeg: null,
      steadyFraction: null,
      reversals: null,
      mouseDeg: null,
      turnToMouseRatio: null,
      shotHeadErrDeg: shotAim,
      aimErrDeltaDeg: shotAim != null && Number.isFinite(entry[2]) ? r1(entry[2] - shotAim) : null
    };
    if (!valid(t) || !valid(s)) return base;
    for (let k = t; k <= s; k++) if (!valid(k)) return base;
    base.valid = true;
    base.flickDeg = r1(angleBetweenViews(a.pitch[t], a.yaw[t], a.pitch[s], a.yaw[s]));
    const steps = [];
    let path = 0,
      mouse = 0;
    for (let k = t + 1; k <= s; k++) {
      const degStep = angleBetweenViews(a.pitch[k - 1], a.yaw[k - 1], a.pitch[k], a.yaw[k]);
      steps.push({ deg: degStep, yaw: wrap(a.yaw[k] - a.yaw[k - 1]) });
      path += degStep;
      const rawMouse = Number.isFinite(a.mouse?.[k]) ? a.mouse[k] : 0;
      mouse += rawMouse;
    }
    base.pathDeg = r1(path);
    const velocities = steps.map(x => (x.deg * tr));
    base.peakVelDegS = velocities.length ? r1(Math.max(...velocities)) : 0;
    if (velocities.length >= 2) {
      let accel = 0;
      for (let i = 1; i < velocities.length; i++) accel = Math.max(accel, Math.abs(velocities[i] - velocities[i - 1]) * tr);
      base.peakAccelDegS2 = r1(accel);
    }
    const lows = velocities.filter(v => v <= STEADY_DEG_S).length;
    base.steadyFraction = velocities.length ? r1(lows / velocities.length) : null;
    let reversals = 0,
      sign = 0;
    for (const x of steps) {
      if (Math.abs(x.yaw) < REVERSAL_MIN_DEG) continue;
      const sgn = x.yaw > 0 ? 1 : -1;
      if (sign && sgn !== sign) reversals++;
      sign = sgn;
    }
    base.reversals = reversals;
    const ratio = Array.isArray(this.mouseRatio) ? this.mouseRatio[p] || 1 : 1;
    base.mouseDeg = r1(mouse * 0.022 * ratio);
    base.turnToMouseRatio = base.mouseDeg >= 0.5 ? r1(base.pathDeg / base.mouseDeg) : null;
    // Time to settle after the shot: first interval at/below the settled speed threshold.
    const maxSettle = Math.max(1, Math.round(SETTLE_MAX_SEC * tr));
    let drift = 0;
    for (let k = s + 1; k <= Math.min(this.P[p].x?.length ? this.P[p].x.length - 1 : s, s + maxSettle); k++) {
      if (!valid(k) || !valid(k - 1)) break;
      const degStep = angleBetweenViews(a.pitch[k - 1], a.yaw[k - 1], a.pitch[k], a.yaw[k]);
      if (k - s <= 8) drift += degStep;
      if (base.settleTicks == null && degStep * tr <= SETTLE_DEG_S) base.settleTicks = k - s;
    }
    // base.settleTicks null means not settled within the bounded window
    if (base.settleTicks != null) base.settleMs = Math.round((base.settleTicks * 1000) / tr);
    base.postShotDriftDeg = r1(drift);
    return base;
  }

  // events: the parser's weapon_fire, player_hurt and player_death events (live ticks only).
  finish(events, maxTick) {
    const { ids, P, F, tr } = this;
    const idx = new Map(ids.map((id, i) => [id, i]));
    const enemies = (p, q, t) => q !== p && this.side(q, t) && this.side(p, t) && this.side(q, t) !== this.side(p, t);

    const ev = (Array.isArray(events) ? events : [])
      .filter(e => e && Number.isFinite(e.tick) && e.tick >= 0 && e.tick < maxTick)
      .sort((a, b) => a.tick - b.tick);
    const hurts = new Map(); // `${tick}|${attacker}` -> best gun hit on an enemy (2 head, 1 body)
    const hurtVictims = new Map(); // `${tick}|${attacker}` -> Set of enemy indices hit on that tick
    const firstHurt = new Map(); // `${a}|${v}` -> ticks a gun-damaged v
    const killsBy = new Map(); // `${a}|${v}` -> ticks a killed v
    const push = (m, k, t) => (m.get(k) || m.set(k, []).get(k)).push(t);
    for (const e of ev) {
      if (e.event_name !== 'player_hurt' && e.event_name !== 'player_death') continue;
      const a = idx.get(e.attacker_steamid),
        v = idx.get(e.user_steamid);
      if (a === undefined || v === undefined || !enemies(a, v, e.tick)) continue;
      if (e.event_name === 'player_death') {
        push(killsBy, `${a}|${v}`, e.tick);
        continue;
      }
      // Aim duels are gunfights: utility/fire/knife damage cannot start a reaction or TTD sample.
      if (!isGunWeapon(e.weapon)) continue;
      push(firstHurt, `${a}|${v}`, e.tick);
      const key = `${e.tick}|${a}`;
      hurts.set(key, Math.max(hurts.get(key) || 0, e.hitgroup === 'head' ? 2 : 1));
      if (!hurtVictims.has(key)) hurtVictims.set(key, new Set());
      hurtVictims.get(key).add(v);
    }
    const firstAfter = (list, from, to) => {
      for (const t of list || []) if (t >= from && t <= to) return t;
      return null;
    };
    const preHurt = Math.max(1, Math.round(PRE_HURT_SEC * tr));
    const orderWindow = Math.round(HURT_ORDER_SEC * tr);
    const killWindow = Math.round(KILL_ORDER_SEC * tr);

    const weapons = [],
      weaponIndex = new Map();
    const players = {};
    ids.forEach((id, p) => {
      const a = P[p];
      const shots = [];
      let prev = -1e9;
      for (const e of ev) {
        if (e.event_name !== 'weapon_fire' || e.user_steamid !== id) continue;
        const w = (e.weapon || '').replace(/^weapon_/, '');
        if (!isGunWeapon(w) || !this.alive(p, e.tick)) continue;
        const t = e.tick;
        if (!weaponIndex.has(w)) {
          weaponIndex.set(w, weapons.length);
          weapons.push(w);
        }
        // True horizontal velocity from the demo's player state; fall back to a 2-tick position delta
        // only when the parser does not provide velocity (old/synthetic rows).
        let speed = Number.isFinite(a.speed?.[t]) ? a.speed[t] : NaN;
        if (!Number.isFinite(speed)) {
          const back = Number.isNaN(a.x[t - 2]) ? (Number.isNaN(a.x[t - 1]) ? 0 : 1) : 2;
          speed =
            back && Number.isFinite(a.x[t]) && Number.isFinite(a.y[t])
              ? (Math.hypot(a.x[t] - a.x[t - back], a.y[t] - a.y[t - back]) * tr) / back
              : 0;
        }
        speed = Number.isFinite(speed) ? Math.round(speed) : 0;
        let flags = (a.flags[t] & F.AIR ? 1 : 0) | (a.flags[t] & F.SCOPED ? 2 : 0) | (a.flags[t] & F.DUCK ? 4 : 0);
        let target = null;
        if (!Number.isNaN(a.yaw[t])) {
          let best = null;
          // A killing shot is recorded on the same tick as the victim's death, when the per-tick
          // alive flag is already false: include hit victims from this shot so kill bullets count
          // as aimed shots (otherwise first-bullet/spray accuracy drops all finishing hits).
          const hitNow = hurtVictims.get(`${t}|${p}`);
          for (let q = 0; q < ids.length; q++) {
            if ((!this.alive(q, t) && !hitNow?.has(q)) || !enemies(p, q, t)) continue;
            const head = this.aimAt(p, q, t, 'head');
            if (!Number.isFinite(head.err) || !Number.isFinite(head.dist) || head.dist > MAX_DIST) continue;
            if (!this.los(p, q, t)) continue;
            const body = this.aimAt(p, q, t, 'body');
            const err = Math.min(head.err, Number.isFinite(body.err) ? body.err : Infinity);
            if (err <= ON_TARGET && (!best || err < best.err)) best = { err, id: ids[q] };
          }
          if (best) {
            flags |= 8;
            target = best.id;
          }
        }
        const gap = Math.max(0, Math.min(255, Math.round(t - prev)));
        shots.push([t, weaponIndex.get(w), speed, flags, gap, hurts.get(`${t}|${p}`) || 0, target]);
        prev = t;
      }
      const eng = this.eng[p].map(([t, q, err, dist]) => {
        const mine = firstAfter(firstHurt.get(`${p}|${q}`), t, t + orderWindow);
        const theirs = firstAfter(firstHurt.get(`${q}|${p}`), Math.max(0, t - preHurt), t + orderWindow);
        // Strict first: same-tick damage is a trade / simultaneous, not "hit first".
        const first = mine != null && (theirs == null || mine < theirs) ? 1 : theirs != null && (mine == null || theirs < mine) ? 2 : 0;
        const iKilled = firstAfter(killsBy.get(`${p}|${q}`), t, t + killWindow),
          theyKilled = firstAfter(killsBy.get(`${q}|${p}`), t, t + killWindow);
        const outcome =
          iKilled != null && (theyKilled == null || iKilled < theyKilled)
            ? 1
            : theyKilled != null && (iKilled == null || theyKilled < iKilled)
              ? 2
              : 0;
        return [t, ids[q], err, dist, mine == null ? -1 : mine - t, first, outcome];
      });
      const freshGap = freshTicks(tr),
        reactionWin = reactionWindowTicks(tr);
      const kin = this.eng[p].map((entry, index) => {
        const enemyId = ids[entry[1]];
        const firstShot = shots.find(
          s => s[0] >= entry[0] && s[0] <= entry[0] + reactionWin && s[3] & 8 && s[4] >= freshGap && s[6] === enemyId
        );
        return this.kinematics(p, entry, firstShot);
      });
      players[id] = { shots, eng, kin };
    });
    return { version: AIM_VERSION, tickrate: tr, weapons, players };
  }
}

// ---------- Numbers (at read time) ----------
// Max running speed per weapon (scoped where it differs); a shot is accurate below 34% of it.
const MAX_SPEED = {
  ak47: 215,
  m4a1: 225,
  m4a1_silencer: 225,
  famas: 220,
  galilar: 215,
  aug: [220, 150],
  sg556: [210, 150],
  awp: [200, 100],
  ssg08: 230,
  g3sg1: [215, 120],
  scar20: [215, 120],
  deagle: 230,
  revolver: 220,
  glock: 240,
  usp_silencer: 240,
  hkp2000: 240,
  p250: 240,
  fiveseven: 240,
  tec9: 240,
  cz75a: 240,
  elite: 240,
  mac10: 240,
  mp9: 240,
  mp7: 220,
  mp5sd: 235,
  ump45: 230,
  p90: 230,
  bizon: 240,
  nova: 220,
  xm1014: 215,
  mag7: 225,
  sawedoff: 210,
  m249: 195,
  negev: 150
};
const CLASS = w =>
  /^(ak47|m4a1|m4a1_silencer|famas|galilar|aug|sg556)$/.test(w)
    ? 'rifle'
    : /^(awp|ssg08|g3sg1|scar20)$/.test(w)
      ? 'sniper'
      : /^(mac10|mp9|mp7|mp5sd|ump45|p90|bizon)$/.test(w)
        ? 'smg'
        : /^(nova|xm1014|mag7|sawedoff)$/.test(w)
          ? 'shotgun'
          : /^(m249|negev)$/.test(w)
            ? 'heavy'
            : 'pistol';
const weaponClass = w => (w ? CLASS(w) : null);
const AUTOMATIC = new Set(['rifle', 'smg', 'heavy']);
const STOP_CLASSES = new Set(['rifle', 'sniper', 'pistol']); // run-and-gun weapons don't need a stop
const FAST_REACTION = 150; // ms: a fresh shot this soon after an enemy appeared is quicker than human visual reaction
const accurateSpeed = (w, scoped) => {
  const s = MAX_SPEED[w] ?? 230;
  return 0.34 * (Array.isArray(s) ? (scoped ? s[1] : s[0]) : s);
};

const median = a => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const ratio = (a, b) => (b ? a / b : null);

// One player's numbers in one match (plus the raw counts, so matches can be added up). With roundOf
// (tick -> round number), the same counts per round too: the Aim tab's progression over the match.
function aimNumbers(f, weapons, tr, roundOf = null) {
  const blank = () => ({ stop: [0, 0], first: [0, 0], spray: [0, 0], hits: 0, head: 0, shots: 0, ttd: [], reaction: [], xhair: [] });
  const c = { ...blank(), byClass: {} };
  const cls = k => (c.byClass[k] ||= { stop: [0, 0], first: [0, 0], shots: 0, hits: 0 });
  const perRound = new Map();
  const inRound = tick => {
    if (!roundOf) return blank();
    const r = roundOf(tick);
    return perRound.get(r) || perRound.set(r, blank()).get(r);
  };
  const tally = (pair, ok, ...more) => {
    for (const o of [c, ...more]) {
      o[pair][1]++;
      if (ok) o[pair][0]++;
    }
  };
  let sprayIdx = 0,
    prevW = -1;
  const moving = [];
  const freshGap = freshTicks(tr),
    sprayGap = sprayTicks(tr),
    reactionWin = reactionWindowTicks(tr),
    ttdWin = reactionWindowTicks(tr);
  for (const [tick, wi, speed, flags, gap, hit] of f.shots) {
    const w = weapons[wi],
      k = CLASS(w),
      x = cls(k),
      r = inRound(tick);
    sprayIdx = gap <= sprayGap && wi === prevW ? sprayIdx + 1 : 0;
    prevW = wi;
    c.shots++;
    x.shots++;
    r.shots++;
    if (hit) {
      c.hits++;
      x.hits++;
      r.hits++;
      if (hit === 2) {
        c.head++;
        r.head++;
      }
    }
    const fresh = gap >= freshGap,
      air = flags & 1,
      onTarget = flags & 8;
    if (fresh && !air && STOP_CLASSES.has(k)) {
      const ok = speed <= accurateSpeed(w, flags & 2);
      tally('stop', ok, x, r);
      if (!ok && onTarget && !hit) moving.push({ tick, weapon: w, speed });
    }
    if (fresh && onTarget && k !== 'shotgun') tally('first', hit, x, r);
    if (sprayIdx >= 3 && onTarget && AUTOMATIC.has(k)) tally('spray', hit, r);
  }
  for (const [tick, enemy, err, , ttd, first] of f.eng) {
    const r = inRound(tick);
    if (Number.isFinite(err)) {
      c.xhair.push(err);
      r.xhair.push(err);
    }
    // Reaction: the first fresh shot within 1.5 s that was aimed at this enemy (not a different one).
    const shot = f.shots.find(s => s[0] >= tick && s[0] <= tick + reactionWin && s[3] & 8 && s[4] >= freshGap && s[6] === enemy);
    if (shot) {
      const ms = Math.round(((shot[0] - tick) * 1000) / tr);
      c.reaction.push(ms);
      r.reaction.push(ms);
    }
    // Time to damage: first gun damage on this enemy, within 1.5 s, and only when the player's gun
    // damage landed strictly before the enemy's gun damage (same-tick trades count as neither).
    if (ttd >= 0 && ttd <= ttdWin && first === 1) {
      const ms = Math.round((ttd * 1000) / tr);
      c.ttd.push(ms);
      r.ttd.push(ms);
    }
  }
  return { counts: c, moving, perRound };
}

function finalNumbers(c) {
  return {
    counterStrafe: ratio(c.stop[0], c.stop[1]),
    counterStrafeN: c.stop[1],
    firstBullet: ratio(c.first[0], c.first[1]),
    firstBulletN: c.first[1],
    spray: ratio(c.spray[0], c.spray[1]),
    sprayN: c.spray[1],
    headHits: ratio(c.head, c.hits),
    hits: c.hits,
    shots: c.shots,
    timeToDamage: median(c.ttd),
    timeToDamageN: c.ttd.length,
    crosshair: median(c.xhair),
    crosshairN: c.xhair.length,
    reaction: median(c.reaction),
    reactionN: c.reaction.length,
    fastReactions: ratio(c.reaction.filter(ms => ms <= FAST_REACTION).length, c.reaction.length)
  };
}

// Numbers sharper than legit players usually get. From 1,300+ player-matches in 231 Premier and
// matchmaking demos (November 2026): "unusual" is past what about 1 in 100 reached, "very" about
// 1 in 1000. With fewer samples than `min`, one lucky streak would decide, so nothing is flagged.
const AIM_ODD = [
  { k: 'reaction', n: 'reactionN', min: 15, low: true, unusual: 340, very: 310 },
  { k: 'fastReactions', n: 'reactionN', min: 15, unusual: 0.18, very: 0.23 },
  { k: 'timeToDamage', n: 'timeToDamageN', min: 10, low: true, unusual: 360, very: 330 },
  { k: 'crosshair', n: 'crosshairN', min: 15, low: true, unusual: 2.2, very: 1.7 },
  { k: 'firstBullet', n: 'firstBulletN', min: 15, unusual: 0.52, very: 0.62 }
];
// { stat key: 'unusual' | 'very' } for the flagged stats of one player's finalNumbers().
function aimOddity(x) {
  const out = {};
  for (const o of AIM_ODD) {
    const v = x[o.k];
    if (v == null || !(x[o.n] >= o.min)) continue;
    const past = t => (o.low ? v <= t : v >= t);
    if (past(o.very)) out[o.k] = 'very';
    else if (past(o.unusual)) out[o.k] = 'unusual';
  }
  return out;
}

// The Aim tab: every player of the match, with the moments worth a look for each.
function summarizeAim(facts, core, mySteamId) {
  const { assignTeams } = require('./stats');
  const tr = facts.tickrate || 64;
  const names = Object.fromEntries(core.players.map(p => [p.steamid, p.name]));
  const { team, sideOfA } = assignTeams(core.rounds);
  const roundOf = tick => {
    for (let i = core.rounds.length - 1; i >= 0; i--) if (tick >= core.rounds[i].startTick) return core.rounds[i];
    return core.rounds[0];
  };
  const when = tick => {
    const r = roundOf(tick);
    return { round: r.num, clock: Math.max(0, Math.round((tick - r.freezeEndTick) / tr)) };
  };
  const hasLos = !!facts.los;
  const players = Object.entries(facts.players)
    .filter(([id, f]) => names[id] && f.shots.length + f.eng.length > 0)
    .map(([id, f]) => {
      const { counts, moving, perRound } = aimNumbers(f, facts.weapons, tr, tick => roundOf(tick).num);
      // Raw counts per round ([round, stop, first, spray, hits, head, shots, ttd, xhair, reaction]), pooled by the renderer.
      const rounds = [...perRound]
        .sort((a, b) => a[0] - b[0])
        .map(([num, x]) => [num, x.stop, x.first, x.spray, x.hits, x.head, x.shots, x.ttd, x.xhair, x.reaction]);
      const byClass = Object.fromEntries(
        Object.entries(counts.byClass).map(([k, x]) => [
          k,
          {
            shots: x.shots,
            accuracy: ratio(x.hits, x.shots),
            counterStrafe: ratio(x.stop[0], x.stop[1]),
            counterStrafeN: x.stop[1],
            firstBullet: ratio(x.first[0], x.first[1]),
            firstBulletN: x.first[1]
          }
        ])
      );
      // Engagements lost while moving: first bullets at a visible enemy, too fast to be accurate, that missed.
      const moments = moving.map(m => ({ ...m, ...when(m.tick) }));
      const slow = f.eng
        .filter(e => e[5] === 2 && e[6] === 2)
        .map(e => ({ tick: e[0], enemy: names[e[1]] || 'an enemy', err: e[2], dist: e[3], ...when(e[0]) }));
      const numbers = finalNumbers(counts);
      return {
        steamid: id,
        name: names[id],
        team: team[id] || null,
        mine: id === mySteamId,
        ...numbers,
        // Radar fallback visibility is too coarse for anomaly thresholds; only geometry-backed facts flag.
        odd: hasLos ? aimOddity(numbers) : {},
        byClass,
        rounds,
        moving: moments.slice(0, 40),
        caught: slow.slice(0, 40)
      };
    });
  players.sort((a, b) => b.mine - a.mine || (team[a.steamid] || '').localeCompare(team[b.steamid] || '') || a.name.localeCompare(b.name));
  // First round of each half after the first (sides switch): markers on the progression chart.
  const halves = core.rounds.filter((r, i) => i && sideOfA[r.num] !== sideOfA[core.rounds[i - 1].num]).map(r => r.num);
  return {
    players,
    tickrate: tr,
    myTeam: team[mySteamId] || null,
    lineOfSight: hasLos,
    visibility: hasLos ? 'geometry' : 'radar',
    roundNums: core.rounds.map(r => r.num),
    halves
  };
}

// Raw counts for the overview, so matches can be added up exactly.
function aimTotals(facts, steamid) {
  const f = facts.players[steamid];
  if (!f) return null;
  const { counts } = aimNumbers(f, facts.weapons, facts.tickrate || 64);
  return {
    stop: counts.stop,
    first: counts.first,
    spray: counts.spray,
    hits: counts.hits,
    head: counts.head,
    shots: counts.shots,
    ttd: counts.ttd,
    reaction: counts.reaction,
    xhair: counts.xhair.map(v => Math.round(v * 10) / 10),
    los: !!facts.los
  };
}

module.exports = {
  AimCollector,
  AIM_VERSION,
  summarizeAim,
  aimTotals,
  accurateSpeed,
  aimOddity,
  AIM_ODD,
  FAST_REACTION,
  isGunWeapon,
  freshTicks,
  sprayTicks,
  reactionWindowTicks,
  weaponClass,
  SETTLE_DEG_S,
  STEADY_DEG_S,
  REVERSAL_MIN_DEG,
  SETTLE_MAX_SEC,
  angleBetweenViews
};
