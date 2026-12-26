/* global module, globalThis, EconomyShapeCore, EconomyShapeLedger, EconomyShapeSuggestions, EconomyShapeOverrides, EconomyShapeSnapshot, EconomyShapeCapture */
'use strict';
// Aggregated EconomyShape API shared by the live Economy page, the compact pop-out and tests.
// Focused implementation modules: economy-shape-core.js (provenance/formatters),
// economy-shape-overrides.js (manual drafts), economy-shape-ledger.js (projection/ledger),
// economy-shape-suggestions.js (suggestions/enemy estimates), economy-shape-snapshot.js (snapshot).
const EconomyShape = (() => {
  if (typeof EconomyShapeCore !== 'undefined') {
    return {
      ...EconomyShapeCore,
      ...EconomyShapeLedger,
      ...EconomyShapeSuggestions,
      ...EconomyShapeOverrides,
      ...EconomyShapeSnapshot,
      ...EconomyShapeCapture
    };
  }
  if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
    return {
      ...require('./economy-shape-core'),
      ...require('./economy-shape-ledger'),
      ...require('./economy-shape-suggestions'),
      ...require('./economy-shape-overrides'),
      ...require('./economy-shape-snapshot'),
      ...require('./economy-shape-capture')
    };
  }
  return {};
})();

if (typeof globalThis !== 'undefined') globalThis.EconomyShape = EconomyShape;
if (typeof module !== 'undefined' && module.exports) module.exports = EconomyShape;
