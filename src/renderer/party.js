// Shared party estimate for the Overview Party size card and the Highlights match stack picker.
// Demos don't say who queued together, so a teammate counts as your party when they were on your
// side in 3 or more of your matches (randoms almost never come back that often).
//
// Works in the renderer and in Node tests; no Node APIs.
const PartyEstimate = (() => {
  const THRESHOLD = 3;

  function togetherCounts(profileMatches) {
    const together = new Map();
    for (const m of profileMatches || []) for (const [id] of m.mates || []) together.set(id, (together.get(id) || 0) + 1);
    return together;
  }

  // Suggested members for a selected match: the anchor player plus same-side participants who are
  // recurring teammates in the anchor's profile. Null when the anchor is not in this match.
  function forMatch({ profileMatches, participants, anchorId, minMatches = THRESHOLD }) {
    const list = participants || [];
    const anchor = list.find(p => p.steamid === anchorId);
    if (!anchor) return null;
    const together = togetherCounts(profileMatches);
    const players = [anchor.steamid];
    for (const p of list) {
      if (p.steamid === anchor.steamid || p.team !== anchor.team) continue;
      if ((together.get(p.steamid) || 0) >= minMatches) players.push(p.steamid);
    }
    return { anchorId: anchor.steamid, players, together, minMatches };
  }

  return { THRESHOLD, togetherCounts, forMatch };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = PartyEstimate;
