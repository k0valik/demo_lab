'use strict';

// Root renderer state (loaded before app.js and every page module).
// A single mutable bag kept for compatibility with feature modules, scripts and tests: each domain
// owns/attaches its own slice (state.hl, state.cmp, state.radar, ...), while the shell owns the
// fields listed here. Do not add new top-level fields without a domain owner and documented shape.

const state = {
  env: null,
  settings: null,
  demos: [],
  search: '',
  demo: null,
  analysis: null,
  analyzing: false,
  player: null,
  selected: new Set(),
  clips: [],
  clipFilter: 'all',
  montageSel: [],
  recording: null,
  view: 'overview',
  nav: { stack: [], index: -1, applying: false, suppress: 0, pendingScroll: null },
  i18n: null
};
