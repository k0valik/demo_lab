// Shared ranking and visibility for the player pickers (top bar search + page POV selectors).
// Players are ranked by matches actually shared with the user (same or enemy team), then by all
// matches they appear in, then by how recently they were seen. With more than one parsed demo
// available, players seen in fewer than two shared matches are hidden from the default list so a
// large library doesn't bury regular teammates and opponents; searching still finds everyone.
// With only one parsed demo, every player in it stays visible.
const PlayerRank = (() => {
  const shared = p => (Number(p?.with) || 0) + (Number(p?.against) || 0);
  const matches = p => Number(p?.matches) || 0;
  const last = p => Number(p?.last) || 0;
  const minShared = demos => (Number(demos) > 1 ? 2 : 0);

  function compare(a, b) {
    const x = a || {};
    const y = b || {};
    return (
      shared(y) - shared(x) ||
      (Number(y.with) || 0) - (Number(x.with) || 0) ||
      matches(y) - matches(x) ||
      last(y) - last(x) ||
      String(x.name || '').localeCompare(String(y.name || ''))
    );
  }

  function isRegular(p, { demos = 0, current = null } = {}) {
    return p?.steamid === current || shared(p) >= minShared(demos);
  }

  return { compare, isRegular, shared, minShared };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = PlayerRank;
