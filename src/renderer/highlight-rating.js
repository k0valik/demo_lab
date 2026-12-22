// Star buckets for the 0–100 highlight candidate score. Calibrated against the local demo pool:
// most ordinary single kills land below 15, strong sequences/executions 30–50, and only rare
// clutches/spectacles reach 5 stars. The old score / 25 formula could never show 5 stars because
// scores are capped at 100.
const HighlightRating = (() => {
  function starsForScore(score) {
    const s = Number.isFinite(score) ? score : 0;
    if (s >= 70) return 5;
    if (s >= 50) return 4;
    if (s >= 30) return 3;
    if (s >= 15) return 2;
    return 1;
  }
  return { starsForScore };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = HighlightRating;
