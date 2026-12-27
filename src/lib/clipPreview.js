// Pure local clip-preview planner: turns a queued highlight + resolved preset + cached replay/track
// data into a compact camera-pose timeline, player transforms and event markers for the animated 3D
// blockout look-ahead. Browser (Electron renderer script) and Node (tests/validation) compatible.
//
// IMPORTANT: The camera math mirrors FragLight's sidecar camera planner (`sidecar/src/camera.rs`)
// using the same recordingAnchors input, but this module is preview-only and explicitly approximate:
// it is not the authoritative recording plan/planHash and does not validate actual HLAE/CS2 playback.
const ClipPreview = (() => {
  const PREVIEW_VERSION = 1;
  const DEFAULT_FPS = 12;
  const MIN_FRAMES = 8;
  const MAX_FRAMES = 48;
  const MIN_WINDOW_SECS = 0.35;
  const CHEST_HEIGHT = 46;
  const EYE_HEIGHT = 64;
  const DUCK_EYE_DROP = 18;
  const CAMERA_MODES = Object.freeze(['orbit', 'pan', 'zoom', 'static', 'chase']);
  const CAMERA_ANCHORS = Object.freeze(['last-kill', 'victim-death', 'target-death', 'clip-end', 'round-end', 'respawn']);
  const CAMERA_TARGETS = Object.freeze(['victim', 'killer', 'pov-player', 'world']);
  const CAMERA_EASINGS = Object.freeze(['linear', 'ease-in', 'ease-out', 'ease-in-out']);

  const isFiniteNumber = value => typeof value === 'number' && Number.isFinite(value);
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const roundTo = (value, digits = 1) => {
    const f = 10 ** digits;
    return Math.round(value * f) / f;
  };
  const toTick = value => {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    return Number.isInteger(n) && n >= 0 && n <= 0xffffffff ? n : null;
  };
  const positiveTickrate = value => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : 64;
  };
  const normalizeAngle = deg => {
    let d = (deg + 180) % 360;
    if (d < 0) d += 360;
    return d - 180;
  };
  const degToRad = deg => (deg * Math.PI) / 180;
  const radToDeg = rad => (rad * 180) / Math.PI;
  const lerp = (a, b, t) => a + (b - a) * t;
  const clampAngleDelta = delta => ((delta + 540) % 360) - 180;
  const warning = (code, params = null, message = code) => ({ code, ...(params ? { params } : {}), message });

  function allowedEnum(value, allowed, fallback) {
    if (typeof value !== 'string') return fallback;
    const normalized = value.trim().toLowerCase();
    return allowed.includes(normalized) ? normalized : fallback;
  }

  function clampedNumber(value, min, max, fallback) {
    const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
    if (!Number.isFinite(n)) return fallback;
    return clamp(n, min, max);
  }

  // Mirrors the sidecar camera parser defaults/clamps so the preview honours the same preset fields
  // even when a custom preset omits optional values.
  function parseCameraSpec(camera) {
    if (!camera || typeof camera !== 'object' || Array.isArray(camera)) return null;
    const mode = allowedEnum(camera.mode, CAMERA_MODES, null);
    if (!mode) return null;
    const defaultTarget = mode === 'chase' ? 'killer' : 'victim';
    return {
      mode,
      anchor: allowedEnum(camera.anchor, CAMERA_ANCHORS, 'last-kill'),
      target: allowedEnum(camera.target, CAMERA_TARGETS, defaultTarget),
      startDelaySec: clampedNumber(camera.startDelaySec, 0, 1, 0.15),
      durationSec: clampedNumber(camera.durationSec, 0.4, 3, 1.4),
      distance: clampedNumber(camera.distance, 40, 250, 140),
      height: clampedNumber(camera.height, 0, 150, 50),
      orbitDeg: clampedNumber(camera.orbitDeg, -180, 180, 120),
      yawOffsetDeg: clampedNumber(camera.yawOffsetDeg, -90, 90, 0),
      panDeg: clampedNumber(camera.panDeg, 30, 180, 90),
      fovStart: clampedNumber(camera.fovStart, 40, 110, 90),
      fovEnd: clampedNumber(camera.fovEnd, 40, 110, 70),
      easing: allowedEnum(camera.easing, CAMERA_EASINGS, 'ease-out'),
      speed: clampedNumber(camera.speed, 0.25, 1, 0.4),
      pushIn: clampedNumber(camera.pushIn, 0.7, 1, 0.88)
    };
  }

  function easingValue(easing, t) {
    const x = clamp(t, 0, 1);
    if (easing === 'linear') return x;
    if (easing === 'ease-in') return x * x;
    if (easing === 'ease-out') return 1 - (1 - x) * (1 - x);
    if (easing === 'ease-in-out') return x < 0.5 ? 2 * x * x : 1 - 2 * (1 - x) * (1 - x);
    return 1 - (1 - x) * (1 - x);
  }

  function lookAt(cam, focus) {
    const dx = focus[0] - cam[0];
    const dy = focus[1] - cam[1];
    const dz = focus[2] - cam[2];
    const yaw = radToDeg(Math.atan2(dy, dx));
    const pitch = radToDeg(Math.atan2(-dz, Math.hypot(dx, dy)));
    return { yaw: normalizeAngle(yaw), pitch };
  }

  // ---------- Anchors (cameraAnchors produced by lib/recordingAnchors.js) ----------

  function normalizeAnchors(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'anchors_missing' };
    const version = Number(raw.version);
    if (version !== 1) return { error: 'anchors_invalid' };
    const anchorRaw = raw.anchor && typeof raw.anchor === 'object' && !Array.isArray(raw.anchor) ? raw.anchor : null;
    if (!anchorRaw) return { error: 'anchors_invalid' };
    const killTick = toTick(anchorRaw.killTick);
    const roundRaw = raw.round && typeof raw.round === 'object' && !Array.isArray(raw.round) ? raw.round : null;
    let round = null;
    if (roundRaw) {
      const startTick = toTick(roundRaw.startTick);
      const freezeEndTick = toTick(roundRaw.freezeEndTick);
      const endTick = toTick(roundRaw.endTick);
      if (startTick === null || freezeEndTick === null || endTick === null) return { error: 'anchors_invalid' };
      round = { startTick, freezeEndTick, endTick, nextStartTick: toTick(roundRaw.nextStartTick) };
    }
    const hasGameTime = raw.gameTimeOffset !== undefined && raw.gameTimeOffset !== null && raw.gameTimeOffset !== '';
    const gameTimeOffset = hasGameTime ? Number(raw.gameTimeOffset) : null;
    if (hasGameTime && !Number.isFinite(gameTimeOffset)) return { error: 'anchors_invalid' };
    const stepTicks = Math.min(64, Math.max(1, Math.trunc(Number(raw.stepTicks) || 2)));
    const players = [];
    for (const entry of Array.isArray(raw.players) ? raw.players : []) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const role = typeof entry.role === 'string' ? entry.role.trim().toLowerCase() : '';
      if (!['pov', 'victim', 'killer'].includes(role)) continue;
      const samples = [];
      let lastTick = -1;
      for (const sample of Array.isArray(entry.samples) ? entry.samples : []) {
        if (!Array.isArray(sample) || sample.length < 8) return { error: 'anchors_invalid' };
        const tick = toTick(sample[0]);
        const nums = sample.slice(1, 8).map(Number);
        if (tick === null || !nums.every(Number.isFinite) || tick <= lastTick) return { error: 'anchors_invalid' };
        lastTick = tick;
        samples.push([
          tick,
          roundTo(nums[0], 1),
          roundTo(nums[1], 1),
          roundTo(nums[2], 1),
          roundTo(nums[3], 1),
          roundTo(nums[4], 1),
          nums[5] ? 1 : 0,
          roundTo(clamp(nums[6], 0, 1), 2)
        ]);
      }
      if (!samples.length) return { error: 'anchors_invalid' };
      players.push({
        steamid: typeof entry.steamid === 'string' && /^\d{17}$/.test(entry.steamid) ? entry.steamid : '',
        slot: Number.isInteger(Number(entry.slot)) ? Number(entry.slot) : 0,
        role,
        samples
      });
    }
    const attackerSteamid =
      typeof anchorRaw.attackerSteamid === 'string' && /^\d{17}$/.test(anchorRaw.attackerSteamid)
        ? anchorRaw.attackerSteamid
        : '';
    const victimSteamid =
      typeof anchorRaw.victimSteamid === 'string' && /^\d{17}$/.test(anchorRaw.victimSteamid)
        ? anchorRaw.victimSteamid
        : '';
    return {
      anchors: {
        version: 1,
        anchor: {
          killTick,
          attackerSteamid,
          victimSteamid,
          attackerSlot: Number.isInteger(Number(anchorRaw.attackerSlot)) ? Number(anchorRaw.attackerSlot) : 0,
          victimSlot: Number.isInteger(Number(anchorRaw.victimSlot)) ? Number(anchorRaw.victimSlot) : 0,
          killIndex: Number.isInteger(Number(anchorRaw.killIndex)) ? Number(anchorRaw.killIndex) : -1
        },
        round,
        gameTimeOffset,
        stepTicks,
        players,
        geometryPath: typeof raw.geometryPath === 'string' && raw.geometryPath.trim() ? raw.geometryPath : null
      }
    };
  }

  function sampleTrackAt(track, tick) {
    const samples = track.samples;
    const first = samples[0];
    const last = samples[samples.length - 1];
    if (tick <= first[0]) return sampleFromArray(first);
    if (tick >= last[0]) return sampleFromArray(last);
    let lo = 0;
    let hi = samples.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (samples[mid][0] <= tick) lo = mid;
      else hi = mid;
    }
    const a = samples[lo];
    const b = samples[hi];
    const span = b[0] - a[0];
    const t = span > 0 ? clamp((tick - a[0]) / span, 0, 1) : 0;
    const dyaw = clampAngleDelta(b[4] - a[4]);
    return {
      tick: t < 0.5 ? a[0] : b[0],
      x: lerp(a[1], b[1], t),
      y: lerp(a[2], b[2], t),
      z: lerp(a[3], b[3], t),
      yaw: normalizeAngle(a[4] + dyaw * t),
      pitch: lerp(a[5], b[5], t),
      alive: (t < 0.5 ? a[6] : b[6]) > 0.5,
      duck: clamp(lerp(a[7], b[7], t), 0, 1)
    };
  }

  function sampleFromArray(s) {
    return {
      tick: s[0],
      x: s[1],
      y: s[2],
      z: s[3],
      yaw: s[4],
      pitch: s[5],
      alive: s[6] > 0.5,
      duck: s[7]
    };
  }

  function findTrack(anchors, role, preferredSteamid, preferredSlot) {
    const matching = anchors.players.filter(track => track.role === role);
    const sid = String(preferredSteamid || '').trim();
    if (sid) {
      const byId = matching.find(track => track.steamid && track.steamid.toLowerCase() === sid.toLowerCase());
      if (byId) return byId;
    }
    if (Number.isInteger(preferredSlot) && preferredSlot >= 1 && preferredSlot <= 64) {
      const bySlot = matching.find(track => track.slot === preferredSlot);
      if (bySlot) return bySlot;
    }
    return matching[0] || null;
  }

  function playerFocus(track, role) {
    return {
      roleLabel: role,
      baseFocus(tick) {
        const s = sampleTrackAt(track, tick);
        const base = [s.x, s.y, s.z];
        const zOff = role === 'victim' ? CHEST_HEIGHT : EYE_HEIGHT - DUCK_EYE_DROP * s.duck;
        return { base, focus: [base[0], base[1], base[2] + zOff] };
      },
      yawAt(tick) {
        return sampleTrackAt(track, tick).yaw;
      },
      coverageGap(start, end, tickrate) {
        const tolerance = Math.max(2, Math.round(tickrate * 0.1));
        const first = track.samples[0][0];
        const last = track.samples[track.samples.length - 1][0];
        if (first > start + tolerance || last + tolerance < end) {
          return { label: role, first, last, start, end };
        }
        return null;
      }
    };
  }

  function worldFocus(victim, killer) {
    return {
      roleLabel: 'world',
      baseFocus(tick) {
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let count = 0;
        for (const track of [victim, killer]) {
          if (!track) continue;
          const s = sampleTrackAt(track, tick);
          sx += s.x;
          sy += s.y;
          sz += s.z;
          count++;
        }
        if (!count) return null;
        const base = [sx / count, sy / count, sz / count];
        return { base, focus: [base[0], base[1], base[2] + CHEST_HEIGHT] };
      },
      yawAt(tick) {
        if (victim && killer) {
          const v = sampleTrackAt(victim, tick);
          const k = sampleTrackAt(killer, tick);
          return radToDeg(Math.atan2(k.y - v.y, k.x - v.x));
        }
        return 0;
      },
      coverageGap(start, end, tickrate) {
        // Sidecar checks victim first, then killer; report the first insufficient track.
        const tolerance = Math.max(2, Math.round(tickrate * 0.1));
        for (const [track, label] of [
          [victim, 'victim'],
          [killer, 'killer']
        ]) {
          if (!track) continue;
          const first = track.samples[0][0];
          const last = track.samples[track.samples.length - 1][0];
          if (first > start + tolerance || last + tolerance < end) return { label, first, last, start, end };
        }
        return null;
      }
    };
  }

  function resolveFocus(spec, anchors, ctx) {
    if (spec.target === 'victim') {
      const track = findTrack(anchors, 'victim', anchors.anchor.victimSteamid, anchors.anchor.victimSlot);
      if (!track) return { error: 'focus_missing', role: 'victim' };
      return { roleLabel: 'victim', focus: playerFocus(track, 'victim') };
    }
    if (spec.target === 'killer') {
      const track = findTrack(anchors, 'killer', anchors.anchor.attackerSteamid, anchors.anchor.attackerSlot);
      if (!track) return { error: 'focus_missing', role: 'killer' };
      return { roleLabel: 'killer', focus: playerFocus(track, 'killer') };
    }
    if (spec.target === 'pov-player') {
      const track = findTrack(anchors, 'pov', ctx.povSteamid, ctx.povSlot);
      if (!track) return { error: 'focus_missing', role: 'pov' };
      return { roleLabel: 'pov', focus: playerFocus(track, 'pov') };
    }
    if (spec.mode === 'chase') {
      const track = findTrack(anchors, 'killer', anchors.anchor.attackerSteamid, anchors.anchor.attackerSlot);
      if (!track) return { error: 'focus_missing', role: 'killer' };
      return { roleLabel: 'killer', focus: playerFocus(track, 'killer') };
    }
    const victim = findTrack(anchors, 'victim', anchors.anchor.victimSteamid, anchors.anchor.victimSlot);
    const killer = findTrack(anchors, 'killer', anchors.anchor.attackerSteamid, anchors.anchor.attackerSlot);
    if (!victim && !killer) return { error: 'focus_missing', role: 'world' };
    return { roleLabel: 'world', focus: worldFocus(victim, killer) };
  }

  function deathTick(track, from) {
    for (let i = 1; i < track.samples.length; i++) {
      const a = track.samples[i - 1];
      const b = track.samples[i];
      if (b[0] >= from && a[6] > 0.5 && b[6] <= 0.5) return b[0];
    }
    return null;
  }

  function resolveAnchorTick(spec, anchors, focusInfo, ctx) {
    const killTick = anchors.anchor.killTick ?? ctx.lastKillTick;
    if (spec.anchor === 'last-kill' || spec.anchor === 'victim-death') {
      return killTick !== null && killTick !== undefined ? { tick: killTick } : { error: 'anchor_tick_missing' };
    }
    if (spec.anchor === 'target-death') {
      if (focusInfo.roleLabel === 'victim') {
        if (killTick !== null && killTick !== undefined) return { tick: killTick };
        const from = anchors.anchor.killTick ?? ctx.lastKillTick ?? 0;
        const victimTrack = focusInfo.track || null;
        const found = victimTrack ? deathTick(victimTrack, from) : null;
        return found !== null ? { tick: found } : { error: 'anchor_tick_missing' };
      }
      if (focusInfo.roleLabel === 'killer' || focusInfo.roleLabel === 'pov') {
        const from = anchors.anchor.killTick ?? ctx.lastKillTick ?? 0;
        const track = focusInfo.track;
        const found = track ? deathTick(track, from) : null;
        return found !== null ? { tick: found } : { error: 'anchor_tick_missing' };
      }
      return { error: 'anchor_tick_missing' };
    }
    if (spec.anchor === 'clip-end') return { tick: ctx.clipEnd };
    if (spec.anchor === 'round-end') {
      return anchors.round ? { tick: anchors.round.endTick } : { error: 'anchor_tick_missing' };
    }
    if (spec.anchor === 'respawn') {
      const next = anchors.round?.nextStartTick ?? null;
      return next !== null ? { tick: next } : { error: 'anchor_tick_missing' };
    }
    return { error: 'anchor_tick_missing' };
  }

  function focusWithTrack(spec, anchors, ctx) {
    const result = resolveFocus(spec, anchors, ctx);
    if (result.error) return result;
    // Attach the relevant track so target-death can inspect alive transitions.
    let track = null;
    if (spec.target === 'victim') track = findTrack(anchors, 'victim', anchors.anchor.victimSteamid, anchors.anchor.victimSlot);
    else if (spec.target === 'killer' || spec.mode === 'chase')
      track = findTrack(anchors, 'killer', anchors.anchor.attackerSteamid, anchors.anchor.attackerSlot);
    else if (spec.target === 'pov-player') track = findTrack(anchors, 'pov', ctx.povSteamid, ctx.povSlot);
    return { ...result, track };
  }

  function baseCameraMetadata(spec) {
    return {
      mode: spec.mode,
      used: false,
      fallback: false,
      anchor: spec.anchor,
      anchorTick: null,
      target: spec.target,
      role: null,
      window: null,
      fov: { start: spec.fovStart, end: spec.fovEnd },
      distance: spec.distance,
      height: spec.height,
      orbitDeg: spec.orbitDeg,
      yawOffsetDeg: spec.yawOffsetDeg,
      panDeg: spec.panDeg,
      easing: spec.easing,
      speed: spec.speed,
      pushIn: spec.pushIn,
      take: 'pov',
      geometryUsed: false,
      previewOnly: true,
      authority: 'preview-approximation',
      warnings: []
    };
  }

  function fallbackCameraPlan(spec, details = {}) {
    const metadata = baseCameraMetadata(spec);
    metadata.anchorTick = details.anchorTick ?? null;
    metadata.role = details.role ?? null;
    metadata.window = details.window ?? null;
    metadata.fallback = true;
    metadata.take = 'pov';
    metadata.warnings = details.warnings ? [...details.warnings] : [];
    return { metadata, poses: null, used: false, warnings: metadata.warnings };
  }

  function buildCameraPoses({ spec, focus, anchors, start, end }) {
    const startBase = focus.baseFocus(start);
    if (!startBase) return null;
    const startYaw = focus.yawAt(start);
    const staticCam = (() => {
      const angle = degToRad(startYaw + spec.yawOffsetDeg);
      return [
        startBase.base[0] + spec.distance * Math.cos(angle),
        startBase.base[1] + spec.distance * Math.sin(angle),
        startBase.base[2] + spec.height
      ];
    })();
    const staticLook = lookAt(staticCam, startBase.focus);
    const step = Math.max(1, anchors.stepTicks || 2);
    const ticks = [];
    let tick = start;
    while (tick < end) {
      ticks.push(tick);
      const next = tick + step;
      if (next <= tick) break;
      tick = next;
    }
    if (!ticks.length || ticks[ticks.length - 1] !== end) ticks.push(end);
    const poses = [];
    for (const t of ticks) {
      const progress = end > start ? (t - start) / (end - start) : 0;
      const e = easingValue(spec.easing, progress);
      const at = focus.baseFocus(t);
      if (!at) return null;
      const push = 1 + (spec.pushIn - 1) * e;
      let cam;
      let yaw;
      let pitch;
      if (spec.mode === 'orbit') {
        const angle = degToRad(startYaw + spec.yawOffsetDeg + spec.orbitDeg * e);
        const r = spec.distance * push;
        cam = [at.base[0] + r * Math.cos(angle), at.base[1] + r * Math.sin(angle), at.base[2] + spec.height];
        const look = lookAt(cam, at.focus);
        yaw = look.yaw;
        pitch = look.pitch;
      } else if (spec.mode === 'zoom') {
        const angle = degToRad(startYaw + spec.yawOffsetDeg);
        const r = spec.distance * push;
        cam = [at.base[0] + r * Math.cos(angle), at.base[1] + r * Math.sin(angle), at.base[2] + spec.height];
        const look = lookAt(cam, at.focus);
        yaw = look.yaw;
        pitch = look.pitch;
      } else if (spec.mode === 'pan') {
        const angle = degToRad(startYaw + spec.yawOffsetDeg);
        const r = spec.distance * push;
        cam = [at.base[0] + r * Math.cos(angle), at.base[1] + r * Math.sin(angle), at.base[2] + spec.height];
        const look = lookAt(cam, at.focus);
        yaw = normalizeAngle(look.yaw + (e - 0.5) * spec.panDeg);
        pitch = look.pitch;
      } else if (spec.mode === 'static') {
        cam = staticCam;
        yaw = staticLook.yaw;
        pitch = staticLook.pitch;
      } else {
        // chase
        const angle = degToRad(startYaw + 180 + spec.yawOffsetDeg);
        const r = spec.distance * push;
        cam = [at.base[0] + r * Math.cos(angle), at.base[1] + r * Math.sin(angle), at.base[2] + spec.height];
        const look = lookAt(cam, at.focus);
        yaw = look.yaw;
        pitch = look.pitch;
      }
      const fov = spec.fovStart + (spec.fovEnd - spec.fovStart) * e;
      poses.push({
        tick: t,
        x: roundTo(cam[0], 2),
        y: roundTo(cam[1], 2),
        z: roundTo(cam[2], 2),
        yaw: roundTo(normalizeAngle(yaw), 3),
        pitch: roundTo(pitch, 3),
        fov: roundTo(fov, 2)
      });
    }
    return poses;
  }

  function planCameraPhase({ spec, anchorsRaw, clip, tickrate, povSteamid = '', povSlot = 0, lastKillTick = null }) {
    if (!anchorsRaw) {
      return fallbackCameraPlan(spec, {
        warnings: [warning('anchors_missing', null, 'camera anchors missing; falling back to POV')]
      });
    }
    const parsed = normalizeAnchors(anchorsRaw);
    if (parsed.error) {
      return fallbackCameraPlan(spec, {
        warnings: [warning(parsed.error, null, 'invalid camera anchors; falling back to POV')]
      });
    }
    const anchors = parsed.anchors;
    if (anchors.gameTimeOffset === null) {
      return fallbackCameraPlan(spec, {
        warnings: [warning('missing_game_time_offset', null, 'cameraAnchors.gameTimeOffset is missing; falling back to POV')]
      });
    }
    const ctx = { clipStart: clip.startTick, clipEnd: clip.endTick, tickrate, povSteamid, povSlot, lastKillTick };
    const focusInfo = focusWithTrack(spec, anchors, ctx);
    if (focusInfo.error) {
      return fallbackCameraPlan(spec, {
        warnings: [warning(focusInfo.error, { role: focusInfo.role }, 'camera target track is missing; falling back to POV')]
      });
    }
    const resolved = resolveAnchorTick(spec, anchors, focusInfo, ctx);
    if (resolved.error) {
      return fallbackCameraPlan(spec, {
        role: focusInfo.roleLabel,
        warnings: [warning(resolved.error, null, 'camera anchor tick could not be resolved; falling back to POV')]
      });
    }
    const anchorTick = resolved.tick;
    const tr = positiveTickrate(tickrate);
    const delayTicks = Math.max(0, Math.round(spec.startDelaySec * tr));
    const durationTicks = Math.max(1, Math.round(spec.durationSec * tr));
    const start = anchorTick + delayTicks;
    let end = start + durationTicks;
    const nextStart = anchors.round?.nextStartTick ?? null;
    if (nextStart !== null && (nextStart > start || spec.anchor !== 'respawn')) {
      end = Math.min(end, Math.max(start, nextStart - 8));
    }
    if (spec.anchor === 'last-kill' || spec.anchor === 'victim-death' || spec.anchor === 'target-death') {
      end = Math.min(end, ctx.clipEnd);
    }
    const window = { startTick: start, endTick: end };
    if (end <= start) {
      return fallbackCameraPlan(spec, {
        anchorTick,
        role: focusInfo.roleLabel,
        window,
        warnings: [
          warning(
            'window_empty',
            { start, end },
            `camera window is empty after clamp (start ${start}, end ${end}); falling back to POV`
          )
        ]
      });
    }
    const windowSecs = (end - start) / tr;
    if (windowSecs + 1e-9 < MIN_WINDOW_SECS) {
      return fallbackCameraPlan(spec, {
        anchorTick,
        role: focusInfo.roleLabel,
        window,
        warnings: [
          warning(
            'window_short',
            { secs: roundTo(windowSecs, 2) },
            `camera window is too short after clamp (${windowSecs.toFixed(2)}s < ${MIN_WINDOW_SECS.toFixed(2)}s); falling back to POV`
          )
        ]
      });
    }
    const gap = focusInfo.focus.coverageGap(start, end, tr);
    if (gap) {
      return fallbackCameraPlan(spec, {
        anchorTick,
        role: focusInfo.roleLabel,
        window,
        warnings: [
          warning(
            'coverage_gap',
            { label: gap.label, first: gap.first, last: gap.last, start: gap.start, end: gap.end },
            `camera samples cover [${gap.first}, ${gap.last}] but the camera window is [${gap.start}, ${gap.end}]; falling back to POV`
          )
        ]
      });
    }
    const poses = buildCameraPoses({ spec, focus: focusInfo.focus, anchors, start, end });
    if (!poses || !poses.length) {
      return fallbackCameraPlan(spec, {
        anchorTick,
        role: focusInfo.roleLabel,
        window,
        warnings: [warning('path_failed', null, 'camera path planning failed; falling back to POV')]
      });
    }
    const metadata = baseCameraMetadata(spec);
    metadata.used = true;
    metadata.anchorTick = anchorTick;
    metadata.role = focusInfo.roleLabel;
    metadata.window = window;
    metadata.take = 'insert';
    metadata.fallback = false;
    metadata.poses = poses;
    return { metadata, poses, used: true, warnings: metadata.warnings };
  }

  function interpolatePose(poses, tick) {
    if (!poses || !poses.length) return null;
    const first = poses[0];
    const last = poses[poses.length - 1];
    if (tick <= first.tick) return poseFromPlan(first);
    if (tick >= last.tick) return poseFromPlan(last);
    let lo = 0;
    let hi = poses.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (poses[mid].tick <= tick) lo = mid;
      else hi = mid;
    }
    const a = poses[lo];
    const b = poses[hi];
    const span = b.tick - a.tick;
    const t = span > 0 ? clamp((tick - a.tick) / span, 0, 1) : 0;
    const dyaw = clampAngleDelta(b.yaw - a.yaw);
    return {
      position: [lerp(a.x, b.x, t), lerp(a.y, b.y, t), lerp(a.z, b.z, t)],
      yaw: normalizeAngle(a.yaw + dyaw * t),
      pitch: lerp(a.pitch, b.pitch, t),
      fov: lerp(a.fov, b.fov, t)
    };
  }

  function poseFromPlan(p) {
    return { position: [p.x, p.y, p.z], yaw: p.yaw, pitch: p.pitch, fov: p.fov };
  }

  // ---------- Packed replay track (lib/track.js v2) ----------

  function createTrackReader(track) {
    if (!track || !track.header || !track.data) return null;
    const h = track.header;
    if (h.version !== 2 || !Array.isArray(h.players) || !h.players.length) return null;
    const rec = Number.isInteger(h.rec) ? h.rec : 10;
    const step = Number.isInteger(h.step) && h.step > 0 ? h.step : 8;
    const samples = Number(h.samples) || 0;
    if (samples <= 0 || rec < 10) return null;
    const players = h.players;
    const P = players.length;
    const bytes = track.data;
    const len = bytes.byteLength ?? bytes.length ?? 0;
    if (len < samples * P * rec) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset || 0, len);
    const firstTick = Number(h.firstTick) || 0;
    const weapons = Array.isArray(h.weapons) ? h.weapons : [];
    const indexBySteamid = new Map(players.map((id, i) => [String(id), i]));

    function rawRecord(sampleIndex, playerIndex) {
      const o = (sampleIndex * P + playerIndex) * rec;
      const x = view.getInt16(o, true);
      const y = view.getInt16(o + 2, true);
      const z = view.getInt16(o + 4, true);
      const yawByte = view.getUint8(o + 6);
      const health = view.getUint8(o + 7);
      const weaponByte = view.getUint8(o + 8);
      const flags = view.getUint8(o + 9);
      return {
        x,
        y,
        z,
        yaw: (yawByte / 256) * 360,
        health,
        weapon: weaponByte < weapons.length ? weapons[weaponByte] : '',
        present: !!(flags & 1),
        alive: !!(flags & 2),
        team: flags & 4 ? 'CT' : 'T'
      };
    }

    function sampleAt(rawTick) {
      if (!Number.isFinite(rawTick)) return [];
      const clamped = Math.max(firstTick, rawTick);
      const pos = (clamped - firstTick) / step;
      const s0 = Math.max(0, Math.min(samples - 1, Math.floor(pos)));
      const s1 = Math.max(0, Math.min(samples - 1, s0 + 1));
      const t = s0 === s1 ? 0 : clamp(pos - s0, 0, 1);
      const out = [];
      for (let p = 0; p < P; p++) {
        const a = rawRecord(s0, p);
        const b = rawRecord(s1, p);
        if (!a.present && !b.present) continue;
        const dyaw = clampAngleDelta(b.yaw - a.yaw);
        out.push({
          steamid: String(players[p]),
          index: p,
          x: lerp(a.x, b.x, t),
          y: lerp(a.y, b.y, t),
          z: lerp(a.z, b.z, t),
          yaw: normalizeAngle(a.yaw + dyaw * t),
          health: Math.round(lerp(a.health, b.health, t)),
          alive: (t < 0.5 ? a.alive : b.alive) && (a.alive || b.alive),
          team: t < 0.5 ? a.team : b.team,
          weapon: t < 0.5 ? a.weapon : b.weapon
        });
      }
      return out;
    }

    function playerAt(steamid, rawTick) {
      if (!steamid || !indexBySteamid.has(String(steamid))) return null;
      const row = sampleAt(rawTick).find(p => p.steamid === String(steamid));
      return row || null;
    }

    return { header: h, players, indexBySteamid, sampleAt, playerAt, firstTick, step, samples };
  }

  function samplePathAt(path, tick) {
    if (!Array.isArray(path) || path.length < 4) return null;
    const points = [];
    for (let i = 0; i + 3 < path.length; i += 4) {
      points.push({ tick: path[i], x: path[i + 1], y: path[i + 2], z: path[i + 3] });
    }
    if (!points.length) return null;
    if (tick <= points[0].tick) return points[0];
    if (tick >= points[points.length - 1].tick) return points[points.length - 1];
    for (let i = 1; i < points.length; i++) {
      if (tick <= points[i].tick) {
        const a = points[i - 1];
        const b = points[i];
        const span = b.tick - a.tick;
        const t = span > 0 ? clamp((tick - a.tick) / span, 0, 1) : 0;
        return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) };
      }
    }
    return points[points.length - 1];
  }

  function resolveClipWindow(highlight, replay, tickrate) {
    const seg = Array.isArray(highlight?.segments) && highlight.segments[0] ? highlight.segments[0] : null;
    let start = toTick(seg?.start);
    let end = toTick(seg?.end);
    if (start === null || end === null || end <= start) {
      const action = highlight?.actionWindow || {};
      const aStart = toTick(action.startTick);
      const aEnd = toTick(action.endTick);
      const round = (replay?.rounds || []).find(r => Number(r.num) === Number(highlight?.round));
      if (aStart !== null && aEnd !== null && aEnd > aStart) {
        start = aStart;
        end = aEnd;
      } else if (round) {
        start = toTick(round.startTick) ?? 0;
        end = toTick(round.endTick) ?? start + tickrate * 2;
      } else {
        start = 0;
        end = Math.max(1, Math.round(tickrate * 2));
      }
      return { startTick: start, endTick: end, approximate: true };
    }
    return { startTick: start, endTick: end, approximate: false };
  }

  function normalizeEffects(effects) {
    if (!effects || typeof effects !== 'object' || Array.isArray(effects)) return {};
    return { ...effects };
  }

  function buildPreviewPlan({
    replay = null,
    highlight = null,
    player = null,
    recordingMetadata = null,
    preset = null,
    clipTiming = null,
    mapStatus = null,
    options = {}
  } = {}) {
    void clipTiming;
    const warnings = [];
    const notices = [];
    const tickrate = positiveTickrate(highlight?.tickrate ?? replay?.tickrate ?? 64);
    const map = typeof replay?.map === 'string' && replay.map ? replay.map : '';
    if (!map) warnings.push(warning('map_missing', null, 'map name is missing; using the synthetic blockout map'));
    const resolvedMapStatus =
      mapStatus && typeof mapStatus === 'object'
        ? mapStatus
        : options?.mapStatus && typeof options.mapStatus === 'object'
          ? options.mapStatus
          : null;
    const mapStatusKind =
      resolvedMapStatus && typeof resolvedMapStatus.status === 'string'
        ? resolvedMapStatus.status
        : resolvedMapStatus
          ? 'unknown'
          : null;
    if (mapStatusKind === 'loaded') {
      const mapStats = resolvedMapStatus.stats && typeof resolvedMapStatus.stats === 'object' ? resolvedMapStatus.stats : {};
      notices.push(
        warning(
          'local_map_loaded',
          {
            map: resolvedMapStatus.mapName || map || 'unknown',
            vertices: Number.isFinite(Number(mapStats.vertices)) ? Number(mapStats.vertices) : 0,
            triangles: Number.isFinite(Number(mapStats.renderedTriangles))
              ? Number(mapStats.renderedTriangles)
              : Number.isFinite(Number(mapStats.triangles))
                ? Number(mapStats.triangles)
                : 0
          },
          'Local cached CS2 map mesh loaded from map.bin.'
        )
      );
    } else {
      notices.push(warning('synthetic_map', null, 'Preview uses a synthetic 3D blockout map (no CS2 map mesh loaded).'));
      if (mapStatusKind === 'missing') {
        notices.push(
          warning(
            'local_map_missing',
            { map: resolvedMapStatus.mapName || map || 'unknown' },
            'No cached map.bin was found for this map; using the synthetic blockout map.'
          )
        );
      } else if (mapStatusKind) {
        warnings.push(
          warning(
            'local_map_invalid',
            { reason: resolvedMapStatus.code || mapStatusKind },
            'The cached map.bin could not be used; using the synthetic blockout map.'
          )
        );
      }
    }
    notices.push(
      warning(
        'preview_approximation',
        null,
        'Preview-only camera math mirrors the sidecar planner fields but is approximate and not the authoritative recording plan.'
      )
    );

    const clip = resolveClipWindow(highlight, replay, tickrate);
    if (clip.approximate) {
      warnings.push(warning('clip_window_approximate', null, 'clip window was missing or invalid; using a fallback window'));
    }
    const startTick = clip.startTick;
    const endTick = clip.endTick;
    const durationSec = Math.max(0.01, (endTick - startTick) / tickrate);

    const effects = normalizeEffects(preset?.effects);
    const cameraSpec = parseCameraSpec(preset?.camera);
    const nameMap = new Map();
    for (const p of Array.isArray(replay?.players) ? replay.players : []) {
      if (p && p.steamid) nameMap.set(String(p.steamid), typeof p.name === 'string' && p.name ? p.name : String(p.steamid));
    }
    const rosterMap = new Map();
    for (const member of Array.isArray(recordingMetadata?.roster) ? recordingMetadata.roster : []) {
      if (member && member.steamid) rosterMap.set(String(member.steamid), member);
    }
    const povSteamid = String(player?.steamid || highlight?.player?.steamid || '');
    const povSlot = Number.isInteger(Number(player?.slot)) ? Number(player.slot) : 0;
    const povName = (player?.name && String(player.name)) || nameMap.get(povSteamid) || povSteamid || 'POV';

    const reader = createTrackReader(replay?.track);
    if (!reader) warnings.push(warning('track_missing', null, 'player position track is missing; using anchors/fallback poses'));

    const anchorsRaw = Array.isArray(recordingMetadata?.clips)
      ? recordingMetadata.clips[0]?.cameraAnchors
      : recordingMetadata?.clips?.[0]?.cameraAnchors || null;
    const parsedAnchors = anchorsRaw ? normalizeAnchors(anchorsRaw) : null;
    const anchors = parsedAnchors?.anchors || null;

    const highlightKills = Array.isArray(highlight?.kills) ? highlight.kills : [];
    let lastKillTick = null;
    for (const k of highlightKills) {
      const t = toTick(k?.tick);
      if (t !== null && (lastKillTick === null || t > lastKillTick)) lastKillTick = t;
    }

    const cameraPlan = cameraSpec
      ? planCameraPhase({
          spec: cameraSpec,
          anchorsRaw,
          clip: { startTick, endTick },
          tickrate,
          povSteamid,
          povSlot,
          lastKillTick
        })
      : {
          metadata: {
            mode: 'pov',
            used: false,
            fallback: false,
            anchor: null,
            anchorTick: null,
            target: null,
            role: null,
            window: null,
            fov: { start: Number(effects.fov) || 90, end: Number(effects.fov) || 90 },
            easing: null,
            previewOnly: true,
            authority: 'preview-approximation',
            warnings: []
          },
          poses: null,
          used: false,
          warnings: []
        };
    for (const w of cameraPlan.warnings) warnings.push(w);
    if (cameraSpec && !cameraPlan.used) {
      warnings.push(warning('camera_fallback_pov', { mode: cameraSpec.mode }, 'camera preset fell back to POV for the preview'));
    }
    if (anchorsRaw?.geometryPath && anchors?.geometryPath) {
      notices.push(
        warning('geometry_cached', null, 'cached map geometry is present; preview still uses the synthetic blockout map.')
      );
    }

    const povFov = Number.isFinite(Number(effects.fov)) ? clamp(Number(effects.fov), 60, 120) : 90;

    function povPoseAt(tick) {
      if (reader && povSteamid) {
        const row = reader.playerAt(povSteamid, tick);
        if (row) {
          return {
            position: [row.x, row.y, row.z + EYE_HEIGHT],
            yaw: row.yaw,
            pitch: 0,
            fov: povFov
          };
        }
      }
      if (anchors) {
        const track = findTrack(anchors, 'pov', povSteamid, povSlot);
        if (track) {
          const s = sampleTrackAt(track, tick);
          return {
            position: [s.x, s.y, s.z + EYE_HEIGHT - DUCK_EYE_DROP * s.duck],
            yaw: s.yaw,
            pitch: s.pitch,
            fov: povFov
          };
        }
      }
      return { position: [0, 0, EYE_HEIGHT], yaw: 0, pitch: 0, fov: povFov };
    }

    if (!reader || !povSteamid || (reader && !reader.indexBySteamid.has(povSteamid))) {
      if (reader && povSteamid && !reader.indexBySteamid.has(povSteamid)) {
        warnings.push(warning('no_pov_track', { steamid: povSteamid }, 'POV player track is missing; using fallback POV pose'));
      } else if (!reader) {
        const hasAnchorPov = anchors && findTrack(anchors, 'pov', povSteamid, povSlot);
        if (!hasAnchorPov) warnings.push(warning('no_pov_track', null, 'no POV track available; using fallback POV pose'));
      }
    }

    // Clip-scoped events from the cached replay payload.
    const trackPosAt = (steamid, tick) => {
      if (!reader || !steamid) return null;
      const row = reader.playerAt(steamid, tick);
      return row ? [row.x, row.y, row.z] : null;
    };
    const kills = [];
    const rawKills = Array.isArray(replay?.kills) ? replay.kills : [];
    if (rawKills.length) {
      for (const k of rawKills) {
        const tick = toTick(k?.tick);
        if (tick === null || tick < startTick || tick > endTick) continue;
        if (highlight?.round != null && k.round != null && Number(k.round) !== Number(highlight.round)) continue;
        const victimSteamid = k.victim ? String(k.victim) : '';
        const attackerSteamid = k.attacker ? String(k.attacker) : '';
        const victimPos = trackPosAt(victimSteamid, tick) || (Array.isArray(k.victimPos) ? k.victimPos.slice(0, 3) : null);
        kills.push({
          tick,
          attacker: attackerSteamid,
          attackerName: (attackerSteamid && nameMap.get(attackerSteamid)) || attackerSteamid || '',
          victim: victimSteamid,
          victimName: (victimSteamid && nameMap.get(victimSteamid)) || victimSteamid || '',
          attackerTeam: k.attackerTeam || null,
          victimTeam: k.victimTeam || null,
          weapon: k.weapon || '',
          headshot: !!k.headshot,
          position: victimPos,
          attackerPosition: trackPosAt(attackerSteamid, tick)
        });
      }
    } else {
      // Fallback to the highlight kill markers when replay facts have no raw kill list.
      for (const k of highlightKills) {
        const tick = toTick(k?.tick);
        if (tick === null || tick < startTick || tick > endTick) continue;
        const victimSteamid = k.victimSteamid ? String(k.victimSteamid) : '';
        const attackerSteamid = k.attackerSteamid ? String(k.attackerSteamid) : '';
        kills.push({
          tick,
          attacker: attackerSteamid,
          attackerName: (attackerSteamid && nameMap.get(attackerSteamid)) || attackerSteamid || '',
          victim: victimSteamid,
          victimName: k.victim || (victimSteamid && nameMap.get(victimSteamid)) || victimSteamid || '',
          weapon: k.weapon || '',
          headshot: !!k.headshot,
          position: trackPosAt(victimSteamid, tick),
          attackerPosition: trackPosAt(attackerSteamid, tick)
        });
      }
    }
    kills.sort((a, b) => a.tick - b.tick);

    const shots = [];
    for (const shot of Array.isArray(replay?.shots) ? replay.shots : []) {
      if (!Array.isArray(shot) || shot.length < 6) continue;
      const tick = toTick(shot[0]);
      if (tick === null || tick < startTick || tick > endTick) continue;
      const pIndex = Number(shot[1]);
      const steamid =
        reader?.players?.[pIndex] ||
        (Array.isArray(replay?.track?.header?.players) ? replay.track.header.players[pIndex] : '');
      const x = Number(shot[2]);
      const y = Number(shot[3]);
      const z = Number(shot[4]);
      const yaw = Number(shot[5]);
      if (![x, y, z, yaw].every(Number.isFinite)) continue;
      shots.push({ tick, steamid: steamid ? String(steamid) : '', origin: [x, y, z + EYE_HEIGHT - 14], yaw });
    }

    const nades = [];
    for (const nade of Array.isArray(replay?.nades) ? replay.nades : []) {
      if (!nade || typeof nade !== 'object' || !Array.isArray(nade.path) || nade.path.length < 8) continue;
      const t0 = toTick(nade.t0);
      const t1 = toTick(nade.t1);
      if (t0 === null || t1 === null) continue;
      const effectTicks = Math.round(tickrate * (['smoke', 'molotov'].includes(nade.type) ? 2.5 : 0.6));
      if (t1 < startTick || t0 > endTick) continue;
      nades.push({
        type: nade.type || 'nade',
        thrower: nade.thrower ? String(nade.thrower) : '',
        t0,
        t1,
        effectTicks,
        path: nade.path
      });
    }

    // Timeline frames spanning the whole clip window.
    const requestedFrames = Number(options.frameCount);
    const fps = Number(options.fps) > 0 ? Number(options.fps) : DEFAULT_FPS;
    const computedFrames = Math.round(durationSec * fps);
    const frameCount = Number.isInteger(requestedFrames)
      ? Math.max(2, Math.min(MAX_FRAMES, requestedFrames))
      : Math.max(MIN_FRAMES, Math.min(MAX_FRAMES, computedFrames || MIN_FRAMES));
    const frames = [];
    for (let i = 0; i < frameCount; i++) {
      const progress = frameCount > 1 ? i / (frameCount - 1) : 0;
      const tick = Math.round(startTick + (endTick - startTick) * progress);
      const pov = povPoseAt(tick);
      let camera;
      if (cameraSpec && cameraPlan.used && cameraPlan.metadata.window) {
        const window = cameraPlan.metadata.window;
        if (tick >= window.startTick && tick <= window.endTick) {
          const pose = interpolatePose(cameraPlan.poses, tick);
          camera = {
            ...pose,
            source: 'preset',
            phase: 'preset',
            mode: cameraPlan.metadata.mode,
            requestedMode: cameraSpec.mode
          };
        } else {
          camera = {
            ...pov,
            source: 'pov',
            phase: tick < window.startTick ? 'pov-before' : 'pov-after',
            mode: 'pov',
            requestedMode: cameraSpec.mode
          };
        }
      } else if (cameraSpec) {
        camera = { ...pov, source: 'pov', phase: 'pov-fallback', mode: 'pov', requestedMode: cameraSpec.mode };
      } else {
        camera = { ...pov, source: 'pov', phase: 'pov', mode: 'pov', requestedMode: null };
      }

      const rowSamples = reader ? reader.sampleAt(tick) : [];
      const players = rowSamples.map(row => {
        const roster = rosterMap.get(row.steamid);
        const team = row.team || (roster?.team === 3 ? 'CT' : roster?.team === 2 ? 'T' : null);
        return {
          steamid: row.steamid,
          name: nameMap.get(row.steamid) || row.steamid,
          slot: roster?.slot ?? null,
          team,
          alive: row.alive,
          health: row.health,
          weapon: row.weapon,
          x: roundTo(row.x, 1),
          y: roundTo(row.y, 1),
          z: roundTo(row.z, 1),
          yaw: roundTo(row.yaw, 1),
          isPov: row.steamid === povSteamid
        };
      });
      if (!players.length && anchors) {
        // Degrade to anchor tracks when the replay track is unavailable.
        for (const track of anchors.players) {
          const s = sampleTrackAt(track, tick);
          players.push({
            steamid: track.steamid,
            name: nameMap.get(track.steamid) || track.steamid,
            slot: track.slot || null,
            team: rosterMap.get(track.steamid)?.team === 3 ? 'CT' : rosterMap.get(track.steamid)?.team === 2 ? 'T' : null,
            alive: s.alive,
            health: 100,
            weapon: '',
            x: roundTo(s.x, 1),
            y: roundTo(s.y, 1),
            z: roundTo(s.z, 1),
            yaw: roundTo(s.yaw, 1),
            isPov: track.role === 'pov' || track.steamid === povSteamid
          });
        }
      }

      // Active event markers at this frame tick.
      const killMarkers = kills
        .filter(k => Math.abs(k.tick - tick) <= Math.max(4, Math.round(tickrate * 0.35)))
        .map(k => ({ ...k }));
      const tracerWindow = Math.max(2, Math.round(tickrate * 0.12));
      const tracers = [];
      for (const shot of shots) {
        if (shot.tick > tick || tick - shot.tick > tracerWindow) continue;
        let end = [
          shot.origin[0] + Math.cos(degToRad(shot.yaw)) * 650,
          shot.origin[1] + Math.sin(degToRad(shot.yaw)) * 650,
          shot.origin[2]
        ];
        const nearKill = kills.find(
          k => k.attacker === shot.steamid && k.tick >= shot.tick && k.tick - shot.tick <= Math.round(tickrate * 0.25)
        );
        if (nearKill?.position) end = [nearKill.position[0], nearKill.position[1], nearKill.position[2] + CHEST_HEIGHT];
        tracers.push({ origin: shot.origin, end, steamid: shot.steamid });
      }
      const grenades = [];
      for (const nade of nades) {
        if (tick < nade.t0 || tick > nade.t1 + nade.effectTicks) continue;
        const at = samplePathAt(nade.path, Math.min(tick, nade.t1));
        if (!at) continue;
        grenades.push({
          type: nade.type,
          thrower: nade.thrower,
          x: at.x,
          y: at.y,
          z: at.z,
          phase: tick <= nade.t1 ? 'flight' : 'effect',
          progress: tick <= nade.t1 ? 0 : clamp((tick - nade.t1) / Math.max(1, nade.effectTicks), 0, 1)
        });
      }

      frames.push({
        index: i,
        frameCount,
        tick,
        timeSec: roundTo((tick - startTick) / tickrate, 3),
        clipTimeSec: roundTo(tick / tickrate, 3),
        progress: roundTo(progress, 4),
        camera,
        pov,
        players,
        markers: { kills: killMarkers, tracers, grenades }
      });
    }

    const presetSummary = {
      id: typeof preset?.id === 'string' ? preset.id : 'pov-only',
      nameKey: preset?.nameKey || null,
      name: preset?.name || null,
      descriptionKey: preset?.descriptionKey || null,
      description: preset?.description || null,
      effects,
      camera: preset?.camera && typeof preset.camera === 'object' ? { ...preset.camera } : null
    };

    return {
      version: PREVIEW_VERSION,
      authority: 'preview-approximation',
      previewOnly: true,
      approximate: true,
      map: map || 'unknown',
      tickrate,
      clip: {
        startTick,
        endTick,
        startSec: roundTo(startTick / tickrate, 3),
        endSec: roundTo(endTick / tickrate, 3),
        durationSec: roundTo(durationSec, 3),
        approximate: clip.approximate
      },
      fps: roundTo(frameCount / Math.max(0.01, durationSec), 2),
      frameCount,
      cameraPlan: cameraPlan.metadata,
      cameraSpec,
      preset: presetSummary,
      povPlayer: { steamid: povSteamid, name: povName, slot: povSlot || null },
      events: {
        kills,
        shots: shots.map(s => ({ ...s })),
        nades: nades.map(n => ({ ...n }))
      },
      players: [...nameMap.entries()].map(([steamid, name]) => ({
        steamid,
        name,
        slot: rosterMap.get(steamid)?.slot ?? null,
        team: rosterMap.get(steamid)?.team === 3 ? 'CT' : rosterMap.get(steamid)?.team === 2 ? 'T' : null
      })),
      frames,
      warnings,
      notices,
      summary: {
        map: map || 'unknown',
        durationSec: roundTo(durationSec, 3),
        frameCount,
        playerCount: nameMap.size,
        kills: kills.length,
        shots: shots.length,
        nades: nades.length,
        cameraMode: cameraPlan.metadata.mode,
        cameraUsed: !!cameraPlan.used,
        cameraFallback: !!cameraPlan.metadata.fallback,
        warnings: warnings.length,
        notices: notices.length
      }
    };
  }

  return {
    PREVIEW_VERSION,
    DEFAULT_FPS,
    MIN_FRAMES,
    MAX_FRAMES,
    MIN_WINDOW_SECS,
    CAMERA_MODES,
    CAMERA_ANCHORS,
    CAMERA_TARGETS,
    CAMERA_EASINGS,
    normalizeAngle,
    easingValue,
    parseCameraSpec,
    normalizeAnchors,
    planCameraPhase,
    createTrackReader,
    interpolatePose,
    buildPreviewPlan
  };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = ClipPreview;
