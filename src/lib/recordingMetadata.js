// Pure derivation of the optional sidecar request metadata from parsed demo facts:
// kill victim slots, per-round roster (for voice masks), damage hits, weapon shot ticks and
// round-boundary metadata (for the voiceTail reaction window).
//
// Nothing here parses or modifies a demo, mutates candidate detection/ranking, or invents facts:
// every field is derived from the same cached `core`/`events` facts the UI already uses. Missing
// data omits the field so the sidecar can warn/fall back deterministically.
const { resolvePlayerIdentity, normalizeSlot, accountIdOf, accountIdNumber } = require('./playerIdentity');

// CS2 team_num values used by the sidecar roster entries (`T` = 2, `CT` = 3).
const TEAM_NUM = Object.freeze({ T: 2, CT: 3 });

function toTick(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= 0xffffffff ? n : null;
}

function toSteamid(value) {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  return /^\d{17}$/.test(raw) ? raw : null;
}

function roundOf(core, roundNum) {
  if (!core || !Array.isArray(core.rounds)) return null;
  const num = Number(roundNum);
  if (!Number.isInteger(num)) return null;
  return core.rounds.find(round => round && Number(round.num) === num) || null;
}

function nextRoundOf(core, round) {
  if (!core || !round || !Array.isArray(core.rounds)) return null;
  const num = Number(round.num);
  const byNum = core.rounds.find(item => item && Number(item.num) === num + 1);
  if (byNum) return byNum;
  const nextStartTick = toTick(round.nextStartTick);
  if (nextStartTick === null) return null;
  return core.rounds.find(item => item && toTick(item.startTick) === nextStartTick) || null;
}

function teamNumber(value) {
  if (typeof value === 'string') {
    const text = value.trim().toUpperCase();
    if (Object.prototype.hasOwnProperty.call(TEAM_NUM, text)) return TEAM_NUM[text];
    const n = Number(text);
    return Number.isInteger(n) ? n : null;
  }
  const n = Number(value);
  return Number.isInteger(n) ? n : null;
}

function buildRoster(core, roundNum) {
  const round = roundOf(core, roundNum);
  const source = round && round.roster && typeof round.roster === 'object' && !Array.isArray(round.roster) ? round.roster : null;
  if (!source) return [];
  const out = [];
  for (const [rawSteamid, entry] of Object.entries(source)) {
    const steamid = toSteamid(rawSteamid);
    if (!steamid || !entry || typeof entry !== 'object') continue;
    const identity = resolvePlayerIdentity(
      core,
      { steamid, name: typeof entry.name === 'string' ? entry.name : '' },
      round.num
    );
    const slot = normalizeSlot(identity?.slot);
    const team = teamNumber(entry.team);
    if (!slot || team === null) continue;
    const member = { steamid, slot, team };
    const accountId = accountIdNumber(identity?.accountId ?? accountIdOf(steamid));
    if (accountId !== null) member.accountId = accountId;
    out.push(member);
  }
  out.sort((a, b) => a.slot - b.slot || a.steamid.localeCompare(b.steamid));
  return out;
}

function buildKillMetadata({ core, kill, roundNum }) {
  if (!kill || typeof kill !== 'object') return null;
  const tick = toTick(kill.tick);
  if (tick === null) return null;
  const explicitSteamid = kill.victimSteamid ?? kill.victimSteamId;
  const victimSteamid = toSteamid(explicitSteamid) || (explicitSteamid == null ? toSteamid(kill.victim) : null);
  const explicitName = typeof kill.victimName === 'string' && kill.victimName ? kill.victimName : kill.victim;
  const victimName = typeof explicitName === 'string' && toSteamid(explicitName) !== explicitName ? explicitName : '';
  const identity = resolvePlayerIdentity(core, { steamid: victimSteamid || '', name: victimName || '' }, roundNum);
  const slot = normalizeSlot(identity?.slot);
  return {
    tick,
    ...(victimSteamid ? { victimSteamid } : {}),
    ...(victimName ? { victim: victimName } : {}),
    ...(slot ? { victimSlot: slot } : {})
  };
}

function buildHits(damage, steamid, startTick, endTick) {
  if (!Array.isArray(damage) || !steamid) return [];
  const byKey = new Map();
  for (const row of damage) {
    if (!row || typeof row !== 'object') continue;
    const attacker = toSteamid(row.attacker);
    const victim = toSteamid(row.victim);
    if (attacker !== steamid) continue;
    if (victim && victim === attacker) continue;
    const tick = toTick(row.tick);
    if (tick === null || tick < startTick || tick > endTick) continue;
    const rawDmg = Math.round(Number(row.dmg));
    if (!Number.isFinite(rawDmg) || rawDmg <= 0) continue;
    const head = String(row.hitgroup ?? '').trim().toLowerCase() === 'head';
    const key = `${tick}|${victim || ''}`;
    const existing = byKey.get(key);
    if (existing) {
      existing.rawDmg += rawDmg;
      existing.head = existing.head || head;
    } else {
      byKey.set(key, { tick, rawDmg, head });
    }
  }
  return [...byKey.values()]
    .map(hit => ({ tick: hit.tick, dmg: Math.min(100, hit.rawDmg), head: hit.head }))
    .sort((a, b) => a.tick - b.tick);
}

function buildShotTicks(shots, steamid, startTick, endTick) {
  if (!Array.isArray(shots) || !steamid) return [];
  const ticks = new Set();
  for (const row of shots) {
    if (!Array.isArray(row)) continue;
    const tick = toTick(row[0]);
    if (tick === null || tick < startTick || tick > endTick) continue;
    if (toSteamid(row[2]) !== steamid) continue;
    ticks.add(tick);
  }
  return [...ticks].sort((a, b) => a - b);
}

function buildRoundMetadata({ core, round, endTick }) {
  if (!round) return {};
  const roundEnd = toTick(round.endTick);
  if (roundEnd === null) return {};
  const endsRound = endTick >= roundEnd;
  const out = { endsRound };
  if (!endsRound) return out;
  // FragLight's `respawn` is the next round's round_start tick (players at spawn during freeze-time)
  // and `nextStart` is that round's live start (DemoLab's freezeEndTick). Both are real demo facts;
  // a last-round / incomplete-next-round clip omits them and the sidecar warns/skips the tail.
  const nextRound = nextRoundOf(core, round);
  const nextStartTick = toTick(round.nextStartTick);
  const respawn = nextStartTick ?? (nextRound ? toTick(nextRound.startTick) : null);
  if (respawn === null || respawn < roundEnd || respawn < endTick) return out;
  out.respawn = respawn;
  const nextStart = nextRound ? toTick(nextRound.freezeEndTick) : null;
  if (nextStart !== null && nextStart > respawn) out.nextStart = nextStart;
  return out;
}

function buildClipMetadata({ core, events, player, round, seg }) {
  const startTick = toTick(seg?.start);
  const endTick = toTick(seg?.end);
  if (startTick === null || endTick === null || endTick <= startTick) return {};
  const out = {};
  const steamid = toSteamid(player?.steamid);
  if (steamid) {
    const hits = buildHits(events?.damage, steamid, startTick, endTick);
    if (hits.length) out.hits = hits;
    const shotTicks = buildShotTicks(events?.shots, steamid, startTick, endTick);
    if (shotTicks.length) out.shotTicks = shotTicks;
  }
  Object.assign(out, buildRoundMetadata({ core, round, endTick }));
  return out;
}

function buildRecordingMetadata({ core = null, events = null, highlight = null, player = null } = {}) {
  if (!highlight || typeof highlight !== 'object') return null;
  const roundNum = Number.isInteger(Number(highlight.round)) ? Number(highlight.round) : null;
  const round = roundNum !== null ? roundOf(core, roundNum) : null;
  const roster = roundNum !== null ? buildRoster(core, roundNum) : [];
  const kills = (Array.isArray(highlight.kills) ? highlight.kills : []).map(kill =>
    buildKillMetadata({ core, kill, roundNum })
  );
  const segments = Array.isArray(highlight.segments) ? highlight.segments : [];
  const clips = segments.map(seg => buildClipMetadata({ core, events, player, round, seg }));
  const metadata = { clips };
  if (roster.length) metadata.roster = roster;
  if (kills.length) metadata.kills = kills;
  return metadata;
}

module.exports = {
  TEAM_NUM,
  buildRecordingMetadata,
  buildRoster,
  buildHits,
  buildShotTicks,
  buildRoundMetadata
};
