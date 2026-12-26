// Shared compact payload for the 2D replay and the local clip-preview look-ahead. Both consume the
// same cached demo facts/events and the packed track file (lib/track.js); nothing here parses a demo
// or downloads assets.
const { weaponName } = require('./weaponNames');

function dedupeBomb(...lists) {
  const seen = new Set();
  const out = [];
  for (const item of lists.flatMap(list => (Array.isArray(list) ? list : [])).sort((a, b) => a.tick - b.tick)) {
    const key = `${item.tick}|${item.type || ''}|${item.player || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function buildReplayPayload({ core, events, track }) {
  if (!core || typeof core !== 'object') throw new Error('Demo facts are required.');
  if (!events || typeof events !== 'object') throw new Error('Demo events are required.');
  if (!track || !track.header || !track.data) throw new Error('Demo track data is required.');
  const { extra, ...header } = track.header;
  const bytes = track.data;
  return {
    map: core.map,
    tickrate: core.tickrate,
    players: core.players,
    rounds: (core.rounds || []).map(({ roster, ...r }) => r),
    kills: (core.kills || []).map(k => ({
      tick: k.tick,
      round: k.round,
      attacker: k.attacker,
      victim: k.victim,
      attackerTeam: k.attackerTeam,
      victimTeam: k.victimTeam,
      weapon: weaponName(k.weapon),
      headshot: k.headshot,
      wallbang: k.wallbang,
      smoke: k.smoke,
      victimPos: k.victimPos
    })),
    // [tick, attacker, victim, damage, hitgroup, weapon, victim x, victim y]
    damage: (events.damage || [])
      .filter(d => d.victimPos)
      .map(d => [d.tick, d.attacker, d.victim, d.dmg, d.hitgroup, d.weapon || '', d.victimPos[0], d.victimPos[1]]),
    blinds: (events.blinds || []).map(b => [b.tick, b.victim, b.duration, b.attacker]),
    grenades: events.grenades || [],
    nades: extra?.nades || [],
    shots: extra?.shots || [],
    timers: extra?.timers || {},
    // demo.events.bomb and track.extra.bomb both carry bomb_pickup/bomb_dropped (and defuse starts on
    // demos that emit them); merge by tick/type/player so the replay timeline does not list duplicates.
    bomb: dedupeBomb(events.bomb, extra?.bomb),
    track: { header, data: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) }
  };
}

module.exports = { buildReplayPayload };
