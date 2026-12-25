/* global state */
// Opt-in renderer performance recorder (main adds ?perf=1 when DEMOLAB_PERF=1).
// Wraps page render functions to collect per-action timings/counts, long tasks, layout shifts and
// memory snapshots. IPC handler timings/counts are recorded by the main-process perf log. Exposes
// window.Perf for the CDP benchmark harness; normal runs have no wrapper, no timers and no console output.
'use strict';
(() => {
  const enabled = new URLSearchParams(location.search).get('perf') === '1';
  const blank = {
    enabled: false,
    marks: [],
    mark() {},
    snapshot: () => ({ enabled: false })
  };
  if (!enabled) {
    globalThis.Perf = blank;
    return;
  }
  const navStart = performance.now();
  const marks = [];
  const renders = {};
  const longTasks = [];
  const shifts = [];
  const now = () => +performance.now().toFixed(2);
  const mark = (name, extra) => {
    const row = { name, t: now(), ...(extra || {}) };
    if (marks.length < 500) marks.push(row);
    return row;
  };
  try {
    new PerformanceObserver(list => {
      for (const e of list.getEntries()) if (longTasks.length < 300) longTasks.push({ t: +e.startTime.toFixed(2), ms: +e.duration.toFixed(2), name: e.name });
    }).observe({ entryTypes: ['longtask'] });
  } catch {}
  try {
    new PerformanceObserver(list => {
      for (const e of list.getEntries()) {
        if (!e.hadRecentInput && shifts.length < 200) shifts.push({ t: +e.startTime.toFixed(2), ms: +e.duration.toFixed(2), value: +e.value.toFixed(4) });
      }
    }).observe({ entryTypes: ['layout-shift'] });
  } catch {}
  // Wrap page render functions (global function declarations from app.js and page modules).
  const wrap = name => {
    const fn = globalThis[name];
    if (typeof fn !== 'function' || fn.__perfWrapped) return;
    const wrapped = function (...args) {
      const started = performance.now();
      const result = fn.apply(this, args);
      const ms = performance.now() - started;
      const key = `${name}`;
      const row = (renders[key] ||= { count: 0, ms: 0, maxMs: 0 });
      row.count++;
      row.ms += ms;
      if (ms > row.maxMs) row.maxMs = ms;
      if (ms >= 8) mark(`slow:${name}`, { ms: +ms.toFixed(2) });
      return result;
    };
    wrapped.__perfWrapped = true;
    try {
      globalThis[name] = wrapped;
    } catch {}
  };
  const WRAPPED = [
    'applyPageView',
    'renderOverview',
    'renderDetail',
    'renderDemoList',
    'renderDemoFilters',
    'renderHighlights',
    'loadHighlights',
    'renderClips',
    'renderSettings',
    'renderThemes',
    'renderMaps',
    'renderAimPage',
    'renderCompare',
    'renderUtility',
    'renderTraining',
    'renderInventory',
    'renderInvestments',
    'renderDownloads',
    'renderMeCard',
    'renderStatus',
    'rerender',
    'loadProfile',
    'loadOther',
    'openDemo',
    'saveLanguage',
    'applyTheme',
    'pageBackdrop',
    'loadClips',
    'loadClipCount'
  ];
  for (const name of WRAPPED) wrap(name);
  globalThis.__perfWrapMore = () => {
    for (const name of WRAPPED) wrap(name);
  };
  const memory = () =>
    performance.memory ? { used: performance.memory.usedJSHeapSize, total: performance.memory.totalJSHeapSize } : null;
  const snapshot = () => ({
    enabled: true,
    navStart: +navStart.toFixed(2),
    now: now(),
    marks: marks.slice(),
    renders: Object.fromEntries(Object.entries(renders).map(([k, v]) => [k, { ...v, ms: +v.ms.toFixed(2), maxMs: +v.maxMs.toFixed(2) }])),
    longTasks: { count: longTasks.length, totalMs: +longTasks.reduce((s, x) => s + x.ms, 0).toFixed(2), maxMs: +Math.max(0, ...longTasks.map(x => x.ms)).toFixed(2), items: longTasks.slice(-30) },
    shifts: { count: shifts.length, total: +shifts.reduce((s, x) => s + x.value, 0).toFixed(4), items: shifts.slice(-20) },
    memory: memory()
  });
  const reset = () => {
    marks.length = 0;
    for (const k of Object.keys(renders)) delete renders[k];
    longTasks.length = 0;
    shifts.length = 0;
  };
  globalThis.Perf = { enabled: true, mark, snapshot, reset };
})();
