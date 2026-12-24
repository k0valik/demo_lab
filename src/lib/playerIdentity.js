// Stable per-demo player identity manifest.
//
// The same player is referenced by different identifiers across CS2, demos and HLAE:
//  - steamid: SteamID64 (xuid) from demo events / player info;
//  - accountId: Steam account id (SteamID32), SteamID64 - 76561197960265728;
//  - name / aliases: display names from the demo (may contain Unicode/emoji, so never use them as a
//    required console target);
//  - userId: the 0..63 userinfo-table slot exposed by demoparser's `user_id` tick property;
//  - slot: player-controller entity index (userId + 1), which CS2's `spec_player <slot>` and HLAE's
//    `mirv_script_spec_lock <slot>` expect.
//
// Raw facts (steamid, names, per-round userId) live in the demo cache; accountId and slot are derived
// here so recording, watching and diagnostics all resolve the same player the same way.

const STEAMID64_BASE = 76561197960265728n;
const USER_ID_LIMIT = 64; // userinfo slots 0..63; controller entity indices 1..64

function accountIdOf(steamid) {
  const raw = String(steamid ?? '').trim();
  if (!/^\d{17}$/.test(raw)) return null;
  try {
    const id = BigInt(raw) - STEAMID64_BASE;
    return id >= 0n && id <= 0xffffffffn ? id.toString() : null;
  } catch {
    return null;
  }
}

// The sidecar protocol carries accountId as a JSON integer; demo data keeps the decimal string.
function accountIdNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isInteger(value) && value >= 0 && value <= 0xffffffff ? value : null;
  const raw = String(value).trim();
  if (!/^\d+$/.test(raw)) return null;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed >= 0 && parsed <= 0xffffffff ? parsed : null;
}

function normalizeUserId(value) {
  if (value === null || value === undefined || value === '') return null;
  const id = Number(value);
  return Number.isInteger(id) && id >= 0 && id < USER_ID_LIMIT ? id : null;
}

function slotFromUserId(userId) {
  const id = normalizeUserId(userId);
  return id === null ? null : id + 1;
}

function normalizeSlot(value) {
  if (value === null || value === undefined || value === '') return null;
  const slot = Number(value);
  return Number.isInteger(slot) && slot >= 1 && slot <= USER_ID_LIMIT ? slot : null;
}

// Player names are inserted into CS2 console commands only as a fallback when no numeric slot exists.
// Strip command delimiters/quotes/control characters so a name can never break out of the quoted token.
function safeConsoleName(name) {
  return String(name ?? '')
    .replace(/[\\";]/g, '')
    .replace(/\p{Cc}+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function addAlias(record, name) {
  if (typeof name !== 'string' || !name) return;
  record.aliases.add(name);
  const trimmed = name.trim();
  if (trimmed) record.aliases.add(trimmed);
}

// core.players carries the manifest raw fields from demo.js; rounds' rosters keep per-round userIds
// because a player who reconnects can receive a different userinfo slot.
function buildPlayerManifest(core) {
  const records = new Map();
  const get = steamid => {
    const id = String(steamid || '');
    if (!id) return null;
    let record = records.get(id);
    if (!record) {
      record = {
        steamid: id,
        name: null,
        aliases: new Set(),
        userIds: new Set(),
        roundUserIds: new Map()
      };
      records.set(id, record);
    }
    return record;
  };

  for (const p of Array.isArray(core?.players) ? core.players : []) {
    if (!p?.steamid) continue;
    const record = get(p.steamid);
    if (!record) continue;
    if (!record.name && typeof p.name === 'string' && p.name) record.name = p.name;
    addAlias(record, p.name);
    for (const alias of Array.isArray(p.aliases) ? p.aliases : []) addAlias(record, alias);
    for (const raw of [p.userId, ...(Array.isArray(p.userIds) ? p.userIds : [])]) {
      const id = normalizeUserId(raw);
      if (id !== null) record.userIds.add(id);
    }
  }

  for (const round of Array.isArray(core?.rounds) ? core.rounds : []) {
    if (!round?.roster) continue;
    for (const [steamid, entry] of Object.entries(round.roster)) {
      if (!steamid || !entry) continue;
      const record = get(steamid);
      if (!record) continue;
      if (!record.name && typeof entry.name === 'string' && entry.name) record.name = entry.name;
      addAlias(record, entry.name);
      const id = normalizeUserId(entry.userId);
      if (id !== null) {
        record.userIds.add(id);
        record.roundUserIds.set(round.num, id);
      }
    }
  }

  return [...records.values()].map(record => {
    const rounds = [...record.roundUserIds.entries()].sort((a, b) => a[0] - b[0]);
    const userIds = [...record.userIds];
    const userId = rounds.length ? rounds[rounds.length - 1][1] : userIds.length ? userIds[userIds.length - 1] : null;
    const aliases = [...record.aliases];
    return {
      steamid: record.steamid,
      name: record.name || aliases[0] || record.steamid,
      aliases,
      accountId: accountIdOf(record.steamid),
      userId,
      userIds,
      slot: slotFromUserId(userId)
    };
  });
}

// Resolve by SteamID64 first (exact, safe for any name), then by exact demo name/alias for legacy
// callers without a SteamID. roundNum selects the userId observed in that round when available.
function resolvePlayerIdentity(core, selector = {}, roundNum = null) {
  const manifest = buildPlayerManifest(core);
  const wantedSteamid = String(selector?.steamid ?? '').trim();
  const wantedName = typeof selector?.name === 'string' ? selector.name : '';
  const wantedTrimmed = wantedName.trim();

  let entry = wantedSteamid ? manifest.find(player => player.steamid === wantedSteamid) : null;
  if (!entry && (wantedName || wantedTrimmed)) {
    const matches = manifest.filter(
      player =>
        player.name === wantedName ||
        player.name === wantedTrimmed ||
        player.aliases.includes(wantedName) ||
        (wantedTrimmed && player.aliases.includes(wantedTrimmed))
    );
    entry = matches.length === 1 ? matches[0] : matches.find(player => player.name === wantedName || player.name === wantedTrimmed) || null;
  }

  if (!entry) {
    if (!wantedSteamid && !wantedName) return null;
    const fallbackName = wantedName || wantedSteamid;
    return {
      steamid: wantedSteamid,
      name: fallbackName,
      aliases: fallbackName ? [fallbackName] : [],
      accountId: accountIdOf(wantedSteamid),
      userId: null,
      slot: null
    };
  }

  const rounds = Array.isArray(core?.rounds) ? core.rounds : [];
  const roundMatches = [];
  for (const round of rounds) {
    const rosterEntry = round?.roster?.[entry.steamid];
    const userId = normalizeUserId(rosterEntry?.userId);
    if (userId !== null) roundMatches.push({ num: round.num, userId, name: rosterEntry.name });
  }
  if (Number.isFinite(roundNum) && roundMatches.length) {
    roundMatches.sort((a, b) => Math.abs(a.num - roundNum) - Math.abs(b.num - roundNum) || b.num - a.num);
  } else {
    roundMatches.sort((a, b) => a.num - b.num);
  }
  const pickedRound = Number.isFinite(roundNum) ? roundMatches[0] || null : roundMatches[roundMatches.length - 1] || null;
  const exactRound = Number.isFinite(roundNum) ? rounds.find(round => round.num === roundNum) : null;
  const exactRoster = exactRound?.roster?.[entry.steamid];
  const userId = pickedRound ? pickedRound.userId : entry.userId;

  return {
    steamid: entry.steamid,
    name: exactRoster?.name || entry.name || wantedName || entry.steamid,
    aliases: entry.aliases,
    accountId: entry.accountId,
    userId,
    slot: slotFromUserId(userId)
  };
}

module.exports = {
  STEAMID64_BASE,
  accountIdOf,
  accountIdNumber,
  normalizeUserId,
  slotFromUserId,
  normalizeSlot,
  safeConsoleName,
  buildPlayerManifest,
  resolvePlayerIdentity
};
