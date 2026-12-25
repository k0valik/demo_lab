// Slice 4A camera anchor extraction for the FragLight sidecar. This module only gathers the raw
// per-tick player state the sidecar needs to plan a deterministic camera path; it never plans or
// executes a camera itself. Pure helpers (window/sample tick resolution, sample normalization and
// cached geometry lookup) are exported for tests and reused by the parser-backed extractor, which
// goes through the existing `parserAdapter.parseTicks` seam.
const fs = require('fs');
const path = require('path');
const parserAdapter = require('./parserAdapter');
const { normalizeCamera, cameraOfPreset } = require('./recordingPresets');
const { resolvePlayerIdentity, normalizeSlot } = require('./playerIdentity');

const ANCHORS_VERSION = 1;
const STEP_TICKS = 2;
const PRE_ROLL_TICKS = 32;
const POST_ROLL_TICKS = 16;
const CAMERA_ROLES = Object.freeze(['pov', 'victim', 'killer']);
const PROP_LIST = Object.freeze(['X', 'Y', 'Z', 'pitch', 'yaw', 'is_alive', 'duck_amount', 'game_time']);
const PROP_LIST_NO_TIME = Object.freeze(['X', 'Y', 'Z', 'pitch', 'yaw', 'is_alive', 'duck_amount']);
const MAP_NAME = /^[a-z0-9_]+$/;

function toTick(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= 0xffffffff ? n : null;
}

function positiveTicksPerSecond(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 64;
}

function toSteamid(value) {
  if (value === null || value === undefined) return '';
  const raw = String(value).trim();
  return /^\d{17}$/.test(raw) ? raw : '';
}

function roundTo(value, digits) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function clampNum(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

// Normalized single-phase or multi-phase camera list for anchor extraction/role planning.
function cameraPhasesOf(camera) {
  const normalized = normalizeCamera(camera);
  if (!Object.keys(normalized).length) return [];
  return Array.isArray(normalized.phases) ? normalized.phases : [normalized];
}

// True only for valid camera modes that need world/player samples. Unknown/removed modes such as
// the deferred `post-zoom` normalize away and keep the effects-only request shape; multi-phase
// bags need anchors when at least one phase is valid.
function needsCameraAnchors(preset) {
  if (!preset || typeof preset !== 'object' || Array.isArray(preset)) return false;
  const rawCamera =
    preset.camera && typeof preset.camera === 'object' && !Array.isArray(preset.camera) ? preset.camera : preset;
  return !!cameraOfPreset({ camera: rawCamera }) && cameraPhasesOf(rawCamera).length > 0;
}

// Resolves the sample window around the selected camera anchor. `anchorTick` is the resolved anchor
// tick when the caller already picked it (e.g. the selected kill tick); otherwise clip-end/round-end
// or the next round start (respawn) is used. Round bounds keep pre-roll out of the previous round
// and (except for respawn) stop before the next round goes live.
function resolveAnchorWindow({ camera = {}, segment = {}, round = null, anchorTick = null, tickrate = 64 } = {}) {
  const tr = positiveTicksPerSecond(tickrate);
  const startTick = toTick(segment?.start);
  const endTick = toTick(segment?.end);
  if (startTick === null || endTick === null || endTick <= startTick) return null;
  const anchor = camera && typeof camera.anchor === 'string' ? camera.anchor : 'last-kill';

  let tick = toTick(anchorTick);
  if (tick === null) {
    if (anchor === 'clip-end') tick = endTick;
    else if (anchor === 'round-end') tick = toTick(round?.endTick) ?? endTick;
    else if (anchor === 'respawn') {
      tick = toTick(round?.nextStartTick);
      if (tick === null) return null;
    } else return null;
  }

  const delaySec = Number.isFinite(Number(camera?.startDelaySec)) ? Math.max(0, Number(camera.startDelaySec)) : 0;
  const durationSec = Number.isFinite(Number(camera?.durationSec)) ? Math.max(0, Number(camera.durationSec)) : 0;
  const delayTicks = Math.round(delaySec * tr);
  const durationTicks = Math.round(durationSec * tr);
  const phaseStartTick = tick + delayTicks;
  const phaseEndTick = phaseStartTick + durationTicks;

  let windowStart = Math.max(1, tick - PRE_ROLL_TICKS);
  const roundStart = toTick(round?.startTick);
  if (roundStart !== null) windowStart = Math.max(windowStart, roundStart);
  if (windowStart > tick) windowStart = tick;

  let windowEnd = Math.max(tick, phaseEndTick) + POST_ROLL_TICKS;
  const nextStart = toTick(round?.nextStartTick);
  if (nextStart !== null && anchor !== 'respawn') windowEnd = Math.min(windowEnd, nextStart);
  windowEnd = Math.max(windowEnd, tick);

  return { windowStart, windowEnd, anchorTick: tick, phaseStartTick, phaseEndTick };
}

// Deterministic 2-tick sample cadence plus guaranteed exact ticks (the anchor/kill tick). The grid is
// aligned to the first exact tick when present so the kill sample sits on the normal cadence.
function sampleTicksForWindow(windowStart, windowEnd, exactTicks = [], stepTicks = STEP_TICKS) {
  const start = toTick(windowStart);
  const end = toTick(windowEnd);
  if (start === null || end === null || end < start) return [];
  const step = Number.isInteger(Number(stepTicks)) && Number(stepTicks) >= 1 ? Math.trunc(Number(stepTicks)) : STEP_TICKS;
  const exact = [...new Set((Array.isArray(exactTicks) ? exactTicks : []).map(toTick).filter(t => t !== null && t >= start && t <= end))].sort(
    (a, b) => a - b
  );
  const primary = exact.length ? exact[0] : start;
  const phase = ((primary - start) % step + step) % step;
  const ticks = [];
  for (let t = start + phase; t <= end; t += step) ticks.push(t);
  for (const t of exact) if (!ticks.includes(t)) ticks.push(t);
  return ticks.sort((a, b) => a - b);
}

// [tick, x, y, z, yaw, pitch, alive, duck] with deterministic rounding; invalid rows are dropped.
// alive/duck are numeric so the sidecar can deserialize the sample tuple as numbers.
function normalizeCameraSample(row) {
  if (!row || typeof row !== 'object') return null;
  const tick = toTick(row.tick);
  if (tick === null) return null;
  const x = Number(row.X ?? row.x);
  const y = Number(row.Y ?? row.y);
  const z = Number(row.Z ?? row.z);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  const yawRaw = Number(row.yaw);
  const pitchRaw = Number(row.pitch);
  const yaw = Number.isFinite(yawRaw) ? roundTo(yawRaw, 1) : 0;
  const pitch = Number.isFinite(pitchRaw) ? roundTo(pitchRaw, 1) : 0;
  const alive = row.is_alive ?? row.alive;
  const duckRaw = Number(row.duck_amount ?? row.duck);
  const duck = Number.isFinite(duckRaw) ? roundTo(clampNum(duckRaw, 0, 1), 2) : 0;
  return [tick, roundTo(x, 1), roundTo(y, 1), roundTo(z, 1), yaw, pitch, alive ? 1 : 0, duck];
}

// Only returns a path for an already cached `<map>.mesh` under the userData geometry folder. This is
// deliberately a plain existence check: recording must never trigger ensureGeometry/downloads.
function geometryMeshPath(geometryDir, map, exists = fs.existsSync) {
  if (typeof geometryDir !== 'string' || !geometryDir.trim()) return null;
  const safeMap = typeof map === 'string' ? map.trim().toLowerCase() : '';
  if (!safeMap || !MAP_NAME.test(safeMap)) return null;
  const file = path.join(geometryDir, `${safeMap}.mesh`);
  try {
    return exists(file) ? file : null;
  } catch {
    return null;
  }
}

function resolveGeometryPath({ geometryDir = null, geometryPath = null, map = null, exists = fs.existsSync } = {}) {
  if (typeof geometryPath === 'string' && geometryPath.trim()) {
    try {
      if (exists(geometryPath)) return geometryPath;
    } catch {}
  }
  return geometryMeshPath(geometryDir, map, exists);
}

function roleSetForCamera(camera) {
  const roles = new Set(['pov']);
  const target = camera?.target || 'victim';
  const anchor = camera?.anchor || 'last-kill';
  const mode = camera?.mode || '';
  if (target === 'victim' || anchor === 'victim-death') roles.add('victim');
  if (target === 'killer' || mode === 'chase') roles.add('killer');
  if (target === 'world') {
    roles.add('victim');
    roles.add('killer');
  }
  if (anchor === 'target-death') {
    // The target-death anchor needs the target's own track; target:pov-player already has `pov`.
    if (target === 'victim') roles.add('victim');
    else if (target === 'killer') roles.add('killer');
  }
  if (mode === 'pan') roles.add('pov');
  return CAMERA_ROLES.filter(role => roles.has(role));
}

function roundBoundsFor(core, roundNum) {
  const rounds = Array.isArray(core?.rounds) ? core.rounds : [];
  const round = rounds.find(item => item && Number(item.num) === Number(roundNum)) || null;
  if (!round) return null;
  const startTick = toTick(round.startTick);
  const freezeEndTick = toTick(round.freezeEndTick);
  const endTick = toTick(round.endTick);
  if (startTick === null || freezeEndTick === null || endTick === null) return null;
  let nextStartTick = toTick(round.nextStartTick);
  if (nextStartTick === null) {
    const next = rounds.find(item => item && Number(item.num) === Number(round.num) + 1);
    nextStartTick = next ? toTick(next.startTick) : null;
  }
  return { startTick, freezeEndTick, endTick, nextStartTick };
}

function roundOf(core, roundNum) {
  const rounds = Array.isArray(core?.rounds) ? core.rounds : [];
  return rounds.find(item => item && Number(item.num) === Number(roundNum)) || null;
}

function findCoreKill(core, tick, roundNum, kill) {
  const kills = Array.isArray(core?.kills) ? core.kills : [];
  const victimSteamid = toSteamid(kill?.victimSteamid ?? kill?.victimSteamId);
  const victimName = typeof kill?.victim === 'string' ? kill.victim : '';
  const candidates = kills.filter(item => {
    if (!item || Number(item.tick) !== Number(tick)) return false;
    if (roundNum !== null && item.round !== null && item.round !== undefined && Number(item.round) !== Number(roundNum))
      return false;
    return true;
  });
  if (!candidates.length) return null;
  if (victimSteamid) {
    const exact = candidates.find(item => toSteamid(item.victim) === victimSteamid);
    if (exact) return exact;
  }
  if (victimName) {
    const byName = candidates.find(item => item.victimName === victimName || item.victim === victimName);
    if (byName) return byName;
  }
  return candidates[0];
}

function slotFor(core, steamid, name, roundNum, fallback = null) {
  const identity = steamid ? resolvePlayerIdentity(core, { steamid, name: name || '' }, roundNum) : null;
  return normalizeSlot(identity?.slot) ?? normalizeSlot(fallback) ?? 0;
}

function buildClipKills({ core, highlight, segment, roundNum }) {
  const startTick = toTick(segment?.start);
  const endTick = toTick(segment?.end);
  if (startTick === null || endTick === null) return [];
  const out = [];
  for (const kill of Array.isArray(highlight?.kills) ? highlight.kills : []) {
    if (!kill || !Number.isFinite(Number(kill.tick))) continue;
    const tick = Math.round(Number(kill.tick));
    if (tick < startTick || tick > endTick) continue;
    const coreKill = findCoreKill(core, tick, roundNum, kill);
    const victimSteamid = toSteamid(kill.victimSteamid ?? kill.victimSteamId ?? coreKill?.victim);
    const attackerSteamid = toSteamid(kill.attackerSteamid ?? kill.attackerSteamId ?? coreKill?.attacker);
    const victimName =
      (typeof kill.victim === 'string' && kill.victim) || coreKill?.victimName || victimSteamid || '';
    const attackerName =
      (typeof kill.attackerName === 'string' && kill.attackerName) || coreKill?.attackerName || attackerSteamid || '';
    out.push({
      index: out.length,
      tick,
      victimSteamid,
      victimName,
      attackerSteamid,
      attackerName,
      victimSlot: slotFor(core, victimSteamid, victimName, roundNum),
      attackerSlot: slotFor(core, attackerSteamid, attackerName, roundNum)
    });
  }
  return out;
}

function clipKillFromCore({ core, roundNum, coreKill, index = -1 }) {
  const tick = toTick(coreKill?.tick);
  if (tick === null) return null;
  const victimSteamid = toSteamid(coreKill?.victim ?? coreKill?.victimSteamid);
  const attackerSteamid = toSteamid(coreKill?.attacker ?? coreKill?.attackerSteamid);
  const victimName =
    (typeof coreKill?.victimName === 'string' && coreKill.victimName) || victimSteamid || '';
  const attackerName =
    (typeof coreKill?.attackerName === 'string' && coreKill.attackerName) || attackerSteamid || '';
  return {
    index,
    tick,
    victimSteamid,
    victimName,
    attackerSteamid,
    attackerName,
    victimSlot: slotFor(core, victimSteamid, victimName, roundNum),
    attackerSlot: slotFor(core, attackerSteamid, attackerName, roundNum)
  };
}

// `last-kill`/`victim-death` use the clip's last kill; `target-death` resolves the target
// identity (victim/killer/pov-player) and looks for that player's death in the clip kills or core
// kills inside the segment. Non-kill anchors keep the last kill as context if one exists.
function selectAnchor({ camera, clipKills, core, roundNum, segment, povSteamid = '' }) {
  const anchorKind = camera?.anchor || 'last-kill';
  const target = camera?.target || 'victim';
  const last = clipKills.length ? clipKills[clipKills.length - 1] : null;
  if (anchorKind === 'last-kill' || anchorKind === 'victim-death') {
    return last ? { kill: last, anchorTick: last.tick } : null;
  }
  if (anchorKind === 'target-death') {
    const targetSteamid =
      target === 'killer'
        ? last?.attackerSteamid || ''
        : target === 'victim'
          ? last?.victimSteamid || ''
          : target === 'pov-player'
            ? toSteamid(povSteamid)
            : '';
    if (!targetSteamid) {
      // Preserve the previous tolerant fallback for kill-anchored victim/killer when the kill lacks
      // SteamIDs; world/pov-player target-death needs an identity and otherwise stays absent.
      if ((target === 'victim' || target === 'killer') && last) return { kill: last, anchorTick: last.tick };
      return null;
    }
    for (let i = clipKills.length - 1; i >= 0; i--) {
      if (clipKills[i].victimSteamid === targetSteamid) return { kill: clipKills[i], anchorTick: clipKills[i].tick };
    }
    const start = toTick(segment?.start);
    const end = toTick(segment?.end);
    const coreKills = Array.isArray(core?.kills) ? core.kills : [];
    const found = coreKills.find(
      item =>
        item &&
        Number(item.round) === Number(roundNum) &&
        toSteamid(item.victim) === targetSteamid &&
        Number.isInteger(Number(item.tick)) &&
        Number(item.tick) >= start &&
        Number(item.tick) <= end
    );
    if (found) {
      const kill = clipKillFromCore({ core, roundNum, coreKill: found, index: -1 });
      if (kill) return { kill, anchorTick: kill.tick };
    }
    return null;
  }
  // clip-end / round-end / respawn: the window helper resolves the actual anchor tick.
  return { kill: last, anchorTick: null };
}

function resolveAnchorTickFallback({ anchorKind, kill, core, roundNum, segment }) {
  const round = roundOf(core, roundNum);
  if (anchorKind === 'clip-end') return toTick(segment?.end);
  if (anchorKind === 'round-end') return toTick(round?.endTick) ?? toTick(segment?.end);
  if (anchorKind === 'respawn') {
    const bounds = roundBoundsFor(core, roundNum);
    return bounds ? bounds.nextStartTick : null;
  }
  if (kill) return kill.tick;
  return null;
}

function deriveGameTimeOffset(rows, anchorTick, tickrate) {
  if (!Array.isArray(rows) || anchorTick === null) return null;
  const tr = positiveTicksPerSecond(tickrate);
  for (const row of rows) {
    if (!row || Number(row.tick) !== Number(anchorTick)) continue;
    if (row.game_time === undefined || row.game_time === null || row.game_time === '') continue;
    const gameTime = Number(row.game_time);
    if (!Number.isFinite(gameTime)) continue;
    return roundTo(gameTime - anchorTick / tr, 4);
  }
  return null;
}

function readRows({ parser, file, ticks }) {
  if (!parser || typeof parser.parseTicks !== 'function') throw new Error('parseTicks is unavailable');
  try {
    return parser.parseTicks(file, [...PROP_LIST], ticks);
  } catch (error) {
    // `game_time` may not be exposed by every parser build; retry without it and degrade by omitting
    // gameTimeOffset. If this also fails the caller leaves cameraAnchors absent (POV fallback).
    return parser.parseTicks(file, [...PROP_LIST_NO_TIME], ticks);
  }
}

// Parser-backed extraction for all segments of one highlight. Returns one anchors object per segment
// (or null when no anchor can be resolved). Never throws on parser/file failures: callers leave the
// field absent so the sidecar can fall back to POV with a warning.
function extractCameraAnchors({
  file,
  core,
  events = null,
  highlight = null,
  player = null,
  preset = null,
  camera = null,
  geometryDir = null,
  geometryPath = null,
  parser = parserAdapter,
  tickrate = null,
  exists = fs.existsSync
} = {}) {
  const segments = Array.isArray(highlight?.segments) ? highlight.segments : [];
  const noAnchors = () => segments.map(() => null);
  if (!segments.length) return [];
  const resolvedCamera = normalizeCamera(camera || preset?.camera || {});
  const phases = cameraPhasesOf(resolvedCamera);
  if (!Object.keys(resolvedCamera).length || !phases.length) return noAnchors();
  if (!core || !highlight) return noAnchors();

  try {
    const tr = positiveTicksPerSecond(tickrate ?? highlight.tickrate ?? core.tickrate);
    const roundNum = Number.isInteger(Number(highlight.round)) ? Number(highlight.round) : null;
    if (roundNum === null) return noAnchors();
    const round = roundBoundsFor(core, roundNum);
    if (!round) return noAnchors();
    const geometry = resolveGeometryPath({ geometryDir, geometryPath, map: core.map, exists });
    const povSteamid = toSteamid(player?.steamid);
    const povName = typeof player?.name === 'string' ? player.name : '';
    const povSlot = normalizeSlot(player?.slot) ?? slotFor(core, povSteamid, povName, roundNum);

    const contexts = [];
    const allTicks = new Set();
    for (let segmentIndex = 0; segmentIndex < segments.length; segmentIndex++) {
      const segment = segments[segmentIndex];
      const clipKills = buildClipKills({ core, highlight, segment, roundNum });
      const liveRound = roundOf(core, roundNum);
      const roundForWindow = {
        ...round,
        ...(liveRound?.nextStartTick != null ? { nextStartTick: toTick(liveRound.nextStartTick) } : {})
      };
      const rolesSet = new Set();
      const segmentTicks = new Set();
      const segmentPhases = [];
      for (const phase of phases) {
        for (const role of roleSetForCamera(phase)) rolesSet.add(role);
        const selected = selectAnchor({ camera: phase, clipKills, core, roundNum, segment, povSteamid });
        if (!selected) continue;
        const anchorKind = phase.anchor || 'last-kill';
        let anchorTick = selected.anchorTick;
        if (anchorTick === null) {
          anchorTick = resolveAnchorTickFallback({
            anchorKind,
            kill: selected.kill,
            core,
            roundNum,
            segment
          });
        }
        if (anchorTick === null) continue;
        const window = resolveAnchorWindow({
          camera: phase,
          segment,
          round: roundForWindow,
          anchorTick,
          tickrate: tr
        });
        if (!window) continue;
        const exact = [window.anchorTick];
        if (selected.kill) exact.push(selected.kill.tick);
        const ticks = sampleTicksForWindow(window.windowStart, window.windowEnd, exact, STEP_TICKS);
        if (!ticks.length) continue;
        for (const tick of ticks) segmentTicks.add(tick);
        segmentPhases.push({ phase, selected, anchorTick, window, ticks });
      }
      if (!segmentPhases.length) continue;
      // Deterministic primary phase metadata: the first usable phase in request order (legacy single
      // phase is identical); sample ticks/roles are the union across all phases.
      const primary = segmentPhases[0];
      const ticks = [...segmentTicks].sort((a, b) => a - b);
      for (const tick of ticks) allTicks.add(tick);
      contexts.push({
        segmentIndex,
        segment,
        clipKills,
        selected: primary.selected,
        anchorTick: primary.anchorTick,
        window: primary.window,
        ticks,
        roles: CAMERA_ROLES.filter(role => rolesSet.has(role))
      });
    }
    if (!contexts.length) return noAnchors();

    const ticks = [...allTicks].sort((a, b) => a - b);
    const rows = readRows({ parser, file, ticks });
    if (!Array.isArray(rows) || !rows.length) return noAnchors();
    const rowMap = new Map();
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const tick = toTick(row.tick);
      const steamid = toSteamid(row.steamid);
      if (tick === null || !steamid) continue;
      rowMap.set(`${tick}|${steamid}`, row);
    }

    const out = segments.map(() => null);
    for (const ctx of contexts) {
      const { selected, anchorTick, clipKills, roles } = ctx;
      const kill = selected.kill || null;
      const anchorOut = {
        killTick: kill ? kill.tick : anchorTick,
        attackerSteamid: kill?.attackerSteamid || '',
        victimSteamid: kill?.victimSteamid || '',
        attackerSlot: kill?.attackerSlot || 0,
        victimSlot: kill?.victimSlot || 0,
        killIndex: kill ? kill.index : -1
      };
      const rolePlayers = {
        pov: { steamid: povSteamid, name: povName, slot: povSlot },
        victim: kill ? { steamid: kill.victimSteamid, name: kill.victimName, slot: kill.victimSlot } : null,
        killer: kill ? { steamid: kill.attackerSteamid, name: kill.attackerName, slot: kill.attackerSlot } : null
      };
      const players = [];
      for (const role of roles) {
        const info = rolePlayers[role];
        if (!info || !info.steamid) continue;
        const samples = [];
        for (const tick of ctx.ticks) {
          const row = rowMap.get(`${tick}|${info.steamid}`);
          if (!row) continue;
          const sample = normalizeCameraSample(row);
          if (sample) samples.push(sample);
        }
        if (!samples.length) continue;
        players.push({
          steamid: info.steamid,
          slot: normalizeSlot(info.slot) || slotFor(core, info.steamid, info.name, roundNum),
          role,
          samples
        });
      }
      if (!players.length) continue;
      const gameTimeOffset = deriveGameTimeOffset(rows, anchorTick, tr);
      const anchors = {
        version: ANCHORS_VERSION,
        anchor: anchorOut,
        round: { ...round },
        ...(gameTimeOffset !== null ? { gameTimeOffset } : {}),
        stepTicks: STEP_TICKS,
        players,
        ...(geometry ? { geometryPath: geometry } : {})
      };
      out[ctx.segmentIndex] = anchors;
      void clipKills;
    }
    return out;
  } catch {
    return noAnchors();
  }
}

// Validates/clones a cameraAnchors object for the request boundary (and strips malformed metadata).
// Returns null when the required shape is not usable so the sidecar can POV-fallback.
function normalizeCameraAnchors(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const anchorInput = input.anchor && typeof input.anchor === 'object' && !Array.isArray(input.anchor) ? input.anchor : null;
  const roundInput = input.round && typeof input.round === 'object' && !Array.isArray(input.round) ? input.round : null;
  if (!anchorInput || !roundInput) return null;
  const killTick = toTick(anchorInput.killTick);
  const startTick = toTick(roundInput.startTick);
  const freezeEndTick = toTick(roundInput.freezeEndTick);
  const endTick = toTick(roundInput.endTick);
  if (killTick === null || startTick === null || freezeEndTick === null || endTick === null) return null;
  const nextStartTick = toTick(roundInput.nextStartTick);
  const killIndexRaw = Number(anchorInput.killIndex);
  const killIndex = Number.isInteger(killIndexRaw) && killIndexRaw >= -1 ? killIndexRaw : -1;
  const players = [];
  for (const entry of Array.isArray(input.players) ? input.players : []) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const steamid = toSteamid(entry.steamid);
    if (!steamid || !CAMERA_ROLES.includes(entry.role)) continue;
    const byTick = new Map();
    for (const sample of Array.isArray(entry.samples) ? entry.samples : []) {
      if (!Array.isArray(sample) || sample.length < 8) continue;
      const tick = toTick(sample[0]);
      if (tick === null) continue;
      const nums = sample.slice(1, 8).map(Number);
      if (!nums.every(Number.isFinite)) continue;
      byTick.set(tick, [
        tick,
        roundTo(nums[0], 1),
        roundTo(nums[1], 1),
        roundTo(nums[2], 1),
        roundTo(nums[3], 1),
        roundTo(nums[4], 1),
        nums[5] ? 1 : 0,
        roundTo(clampNum(nums[6], 0, 1), 2)
      ]);
    }
    if (!byTick.size) continue;
    players.push({
      steamid,
      slot: normalizeSlot(entry.slot) || 0,
      role: entry.role,
      samples: [...byTick.values()].sort((a, b) => a[0] - b[0])
    });
  }
  if (!players.length) return null;
  const hasGameTime =
    input.gameTimeOffset !== undefined && input.gameTimeOffset !== null && input.gameTimeOffset !== '';
  const gameTimeOffsetRaw = hasGameTime ? Number(input.gameTimeOffset) : NaN;
  const geometryPath = typeof input.geometryPath === 'string' && input.geometryPath.trim() ? input.geometryPath : null;
  const stepRaw = Number(input.stepTicks);
  const stepTicks = Number.isInteger(stepRaw) && stepRaw >= 1 ? stepRaw : STEP_TICKS;
  return {
    version: ANCHORS_VERSION,
    anchor: {
      killTick,
      attackerSteamid: toSteamid(anchorInput.attackerSteamid),
      victimSteamid: toSteamid(anchorInput.victimSteamid),
      attackerSlot: normalizeSlot(anchorInput.attackerSlot) || 0,
      victimSlot: normalizeSlot(anchorInput.victimSlot) || 0,
      killIndex
    },
    round: { startTick, freezeEndTick, endTick, nextStartTick },
    ...(Number.isFinite(gameTimeOffsetRaw) ? { gameTimeOffset: roundTo(gameTimeOffsetRaw, 4) } : {}),
    stepTicks,
    players,
    ...(geometryPath ? { geometryPath } : {})
  };
}

module.exports = {
  ANCHORS_VERSION,
  STEP_TICKS,
  PRE_ROLL_TICKS,
  POST_ROLL_TICKS,
  CAMERA_ROLES,
  cameraPhasesOf,
  needsCameraAnchors,
  resolveAnchorWindow,
  sampleTicksForWindow,
  normalizeCameraSample,
  geometryMeshPath,
  resolveGeometryPath,
  normalizeCameraAnchors,
  extractCameraAnchors
};
