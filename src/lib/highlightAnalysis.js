// Shared application/evaluation layer for highlight moments.
//
// Raw facts (core + events + moves + snapshots) are read once and turned into one candidate pool for
// every participant in a demo. Stack selection filters that pool; highlightRanking applies all
// thresholds/weights at read time. The CLI evaluation harness and the Electron app both call this
// module so they cannot drift into two different candidate paths.
const { VERSION: CANDIDATES_VERSION, buildCandidates, indexSnapshots } = require('./highlightCandidates');
const { VERSION: RANKING_VERSION, CONFIG, rankCandidates, selectCandidates } = require('./highlightRanking');
const { FLICK_DEG, FAST_REACTION_MS, isLucky } = require('./killMoves');
const { isKnife } = require('./weaponNames');
const ClipTiming = require('./clipTiming');

const SPECIAL_TAGS = {
  noscope: { key: 'noscope', label: 'No-scope' },
  wallbang: { key: 'wallbang', label: 'Wallbang' },
  smoke: { key: 'smoke', label: 'Through smoke' },
  blind: { key: 'blind', label: 'While blind' },
  jumpshot: { key: 'jumpshot', label: 'Jumpshot' },
  knife: { key: 'knife', label: 'Knife kill' },
  zeus: { key: 'zeus', label: 'Zeus kill' },
  flick: { key: 'flick', label: 'Flick' },
  fast_reaction: { key: 'fastReaction', label: 'Fast reaction' },
  lucky: { key: 'lucky', label: 'Lucky' },
  collateral: { key: 'collateral', label: 'Collateral' },
  he: { key: 'he', label: 'HE kill' },
  he_kill: { key: 'he', label: 'HE kill' },
  molotov: { key: 'molotov', label: 'Molotov kill' },
  molotov_kill: { key: 'molotov', label: 'Molotov kill' }
};
const INFO_TAGS = {
  retake: 'Retake',
  post_plant: 'Post-plant',
  low_hp: 'Low HP',
  critical_hp: 'Critical HP',
  bomb_pressure: 'Bomb pressure',
  opening_kill: 'Opening kill',
  closing_kill: 'Closing kill',
  round_winning_kill: 'Round-winning kill',
  flash_assist: 'Flash assist',
  blinded_kill: 'Blinded kill',
  first_shot_kill: 'First-shot kill',
  first_shot_headshot: 'First-shot headshot',
  first_shot_hit: 'First-shot hit',
  first_bullet_kill: 'First-bullet kill',
  first_bullet_headshot: 'First-bullet headshot',
  spray_transfer: 'Spray transfer',
  long_range: 'Long range',
  outnumbered: 'Outnumbered',
  last_alive: 'Last alive',
  round_won: 'Round won',
  trade_immediate: 'Immediate trade',
  trade_fast: 'Fast trade',
  trade_standard: 'Standard trade',
  fast_2k: 'Fast 2K',
  fast_3k: 'Fast 3K',
  fast_4k: 'Fast 4K',
  fast_5k: 'Fast 5K',
  review_flag: 'Review flag',
  review_fast_reaction: 'Fast reaction flag',
  review_snap: 'Snap aim flag',
  review_aim_lock: 'Aim-lock flag',
  review_mouse_mismatch: 'Mouse mismatch flag'
};
const MULTIKILL = /^(2k|3k|4k|5k|ace)$/;

function allPlayers(core) {
  const ids = new Map();
  for (const p of core.players || []) if (p.steamid) ids.set(p.steamid, p.name || p.steamid);
  for (const r of core.rounds || [])
    for (const [id, p] of Object.entries(r.roster || {})) if (id && !ids.has(id)) ids.set(id, p.name || id);
  return [...ids].map(([steamid, name]) => ({ steamid, name }));
}

// One raw candidate pool per demo, for all players. No stack filtering and no scores are stored:
// scraped/recomputed only when facts change; ranking stays a read-time operation.
function buildDemoCandidatePool({
  demoId,
  demoFile = null,
  core,
  events,
  snapshots,
  moves = null,
  reactions = null,
  rosterByAccount = null,
  options = {}
}) {
  const rows = snapshots instanceof Map ? snapshots : Array.isArray(snapshots) ? snapshots : snapshots?.rows || [];
  const indexed = snapshots instanceof Map ? snapshots : indexSnapshots(rows);
  const roster = rosterByAccount || {};
  if (!rosterByAccount) for (const p of allPlayers(core)) roster[p.steamid] = { name: p.name };
  return buildCandidates({
    demoId,
    demoFile,
    core,
    events,
    snapshots: indexed,
    rosterByAccount: roster,
    tickrate: core.tickrate || 64,
    moves,
    reactions,
    options
  });
}

function rankForStack(pool, stackIds, { config = CONFIG, limit = 0, selection = {} } = {}) {
  let filtered = pool;
  if (stackIds != null) {
    const set = new Set(stackIds);
    filtered = pool.filter(c => set.has(c.player.steamid));
  }
  const ranked = rankCandidates(filtered, config);
  return limit > 0 ? selectCandidates(ranked, { ...selection, limit }) : ranked;
}

function participantsOf(core) {
  const firstTeam = new Map();
  for (const p of core.players || []) firstTeam.set(p.steamid, null);
  for (const r of core.rounds || []) {
    for (const [id, p] of Object.entries(r.roster || {})) {
      if (!firstTeam.has(id)) firstTeam.set(id, null);
      if (firstTeam.get(id) == null && p.team) firstTeam.set(id, p.team);
    }
  }
  const names = new Map(allPlayers(core).map(p => [p.steamid, p.name]));
  return [...firstTeam].map(([steamid, team]) => ({ steamid, name: names.get(steamid) || steamid, team }));
}

function matchScore(core, steamid) {
  if (!steamid || (!core.players?.some(p => p.steamid === steamid) && !core.rounds?.some(r => r.roster?.[steamid]))) return null;
  let mine = 0,
    enemy = 0;
  for (const r of core.rounds || []) {
    const me = r.roster?.[steamid];
    if (!me) continue;
    if (r.winner === me.team) mine++;
    else if (r.winner) enemy++;
  }
  return { mine, enemy };
}

function playerStats(core, steamid) {
  const kills = (core.kills || []).filter(
    k => k.attacker === steamid && k.victim !== steamid && k.attackerTeam && k.attackerTeam !== k.victimTeam
  );
  const deaths = (core.kills || []).filter(k => k.victim === steamid);
  const hs = kills.filter(k => k.headshot).length;
  const player = core.players?.find(p => p.steamid === steamid);
  return {
    player: player ? { steamid: player.steamid, name: player.name } : null,
    stats: { kills: kills.length, deaths: deaths.length, hsPct: kills.length ? Math.round((100 * hs) / kills.length) : 0 }
  };
}

function killFlags(member) {
  const flags = [];
  if (member.noscope) flags.push('No-scope');
  if (member.wallbang) flags.push('Wallbang');
  if (member.smoke) flags.push('Through smoke');
  if (member.blind) flags.push('While blind');
  if (member.inAir) flags.push('Jumpshot');
  const ex = member.execution;
  if (Number.isFinite(ex?.sweepDeg) && ex.sweepDeg >= FLICK_DEG) flags.push('Flick');
  if (Number.isFinite(ex?.reactionMs) && ex.reactionMs <= FAST_REACTION_MS) flags.push('Fast reaction');
  const c = ex?.crosshair;
  if (
    c &&
    Number.isFinite(ex?.bulletIndex) &&
    isLucky({ weapon: member.weapon, distance: member.distance }, [c.miss, c.above, c.side, c.turn, ex.bulletIndex])
  )
    flags.push('Lucky');
  return [...new Set(flags)];
}

function highlightTags(candidate) {
  const tags = [];
  const seen = new Set();
  const add = (type, label, key = null, title = null) => {
    const id = `${type}|${key || ''}|${label}`;
    if (seen.has(id)) return;
    seen.add(id);
    tags.push({ type, label, ...(key ? { key } : {}), ...(title ? { title } : {}) });
  };
  const clutch = candidate.facets?.clutch;
  if (clutch) add('clutch', `1v${clutch.initialEnemies} clutch${clutch.won ? '' : ' lost'}`);
  for (const raw of candidate.tags || []) {
    if (MULTIKILL.test(raw)) {
      const label = raw === 'ace' ? 'ACE' : raw.toUpperCase();
      add('multikill', label);
    } else if (SPECIAL_TAGS[raw]) {
      const def = SPECIAL_TAGS[raw];
      add('special', def.label, def.key);
    } else if (INFO_TAGS[raw]) {
      add('info', INFO_TAGS[raw]);
    }
  }
  // If a candidate has headshot kills but no explicit tag (older/manual fixtures), keep the feed
  // useful without inventing a duplicate tag when special/context tags already explain it.
  return tags;
}

function steamidMetadata(value) {
  if (value === null || value === undefined) return undefined;
  const raw = String(value).trim();
  return /^\d{17}$/.test(raw) ? raw : undefined;
}

// Presentation adapter: candidate in, the highlight card/recording view the existing UI and recorder
// understand. This is only a view/recording bridge, not a second detection or ranking path.
function toHighlightView(candidate, { tickrate = 64, clipTiming = null } = {}) {
  const action = candidate.actionWindow || {};
  let win = candidate.clipWindow || {};
  if (clipTiming) {
    const computed = ClipTiming.windowFor({ actionWindow: action, clipLimits: candidate.clipLimits, tickrate }, clipTiming, tickrate);
    if (computed) win = computed;
  }
  const start = Number.isFinite(win.startTick) ? win.startTick : action.startTick || 0;
  const end = Number.isFinite(win.endTick) ? win.endTick : action.endTick || start;
  const startSec = Number.isFinite(win.startSec) ? win.startSec : start / tickrate;
  const endSec = Number.isFinite(win.endSec) ? win.endSec : end / tickrate;
  const kills = (candidate.members || []).map(k => {
    const kill = {
      tick: k.tick,
      victim: k.victimName || k.victim,
      weapon: k.weaponName || k.weapon,
      code: isKnife(k.weapon) ? 'knife' : k.weapon,
      headshot: !!k.headshot,
      flags: killFlags(k)
    };
    // Keep raw kill identity for recording metadata (victim slots/replay targets) without changing
    // candidate detection or the display-name field above.
    const victimSteamid = steamidMetadata(k.victimSteamid ?? k.victim);
    const attackerSteamid = steamidMetadata(k.attackerSteamid ?? k.attacker);
    if (victimSteamid) kill.victimSteamid = victimSteamid;
    if (attackerSteamid) kill.attackerSteamid = attackerSteamid;
    return kill;
  });
  const tags = highlightTags(candidate);
  const reviewFlags = Array.isArray(candidate.reviewFlags) ? candidate.reviewFlags : [];
  const flagged = reviewFlags.length > 0 || !!candidate.flagged;
  const score = Number.isFinite(candidate.score)
    ? candidate.score
    : Number.isFinite(candidate.scoreBreakdown?.total)
      ? candidate.scoreBreakdown.total
      : 0;
  const reasons = candidate.scoreBreakdown?.reasons || [];
  return {
    id: candidate.id,
    candidateId: candidate.id,
    demoId: candidate.demo?.id || null,
    playerSteamid: candidate.player?.steamid || null,
    playerName: candidate.player?.name || null,
    tickrate,
    round: candidate.round?.num ?? candidate.round,
    side: candidate.round?.side || null,
    tags,
    score,
    title: candidate.summary || '',
    summary: candidate.summary || '',
    primary: candidate.primary || null,
    reasons,
    evidence: candidate.evidence || null,
    confidence: candidate.confidence || null,
    flagged,
    reviewFlags,
    reviewFlag: reviewFlags[0] || null,
    weapons: [...new Set([...kills.map(k => k.weapon), ...reviewFlags.map(f => f.weapon)].filter(Boolean))],
    kills,
    actionWindow: {
      startTick: Number.isFinite(action.startTick) ? action.startTick : null,
      endTick: Number.isFinite(action.endTick) ? action.endTick : null,
      startSec: Number.isFinite(action.startSec) ? action.startSec : Number.isFinite(action.startTick) ? action.startTick / tickrate : null,
      endSec: Number.isFinite(action.endSec) ? action.endSec : Number.isFinite(action.endTick) ? action.endTick / tickrate : null
    },
    clipLimits: candidate.clipLimits
      ? { startTick: candidate.clipLimits.startTick ?? null, endTick: candidate.clipLimits.endTick ?? null }
      : null,
    segments: [{ start, end }],
    segmentCount: 1,
    duration: Math.max(0, endSec - startSec),
    time: Number.isFinite(action.startSec) ? action.startSec : startSec
  };
}

module.exports = {
  CANDIDATES_VERSION,
  RANKING_VERSION,
  buildDemoCandidatePool,
  rankForStack,
  participantsOf,
  matchScore,
  playerStats,
  toHighlightView,
  highlightTags,
  killFlags
};
