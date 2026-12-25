// Opt-in runtime performance recorder for the Electron main process (DEMOLAB_PERF=1).
// Keeps a small in-memory log (startup marks, IPC handler timings/counts, memory snapshots) and
// writes it to <userData>/perf-main.json. No-op unless enabled, so normal runs stay silent.
const fs = require('fs');
const path = require('path');

function createPerfLog({ enabled = false, userData = '', file = '' } = {}) {
  if (!enabled) {
    return {
      enabled: false,
      mark() {},
      ipc() {},
      count() {},
      flush() {},
      snapshot: () => null
    };
  }
  const started = process.hrtime.bigint();
  const t0 = Number(started);
  const marks = [];
  const ipc = {};
  const counts = {};
  const mem = [];
  const target = file || path.join(userData || '.', 'perf-main.json');
  let timer = null;
  const now = () => Number(process.hrtime.bigint() - started) / 1e6;
  const snapshot = () => ({
    enabled: true,
    durationMs: +now().toFixed(2),
    marks: marks.slice(),
    ipc: Object.fromEntries(Object.entries(ipc).map(([k, v]) => [k, { ...v, ms: +v.ms.toFixed(2), maxMs: +v.maxMs.toFixed(2) }])),
    counts: { ...counts },
    memory: mem.slice()
  });
  const flush = () => {
    clearTimeout(timer);
    timer = null;
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, JSON.stringify(snapshot(), null, 2));
    } catch {}
  };
  const schedule = () => {
    if (timer) return;
    timer = setTimeout(flush, 500);
    timer.unref?.();
  };
  return {
    enabled: true,
    /** Record a named startup/runtime mark with optional extra fields. */
    mark(name, extra) {
      marks.push({ name, t: +now().toFixed(2), ...(extra || {}) });
      schedule();
    },
    /** Record one IPC handler execution; `name` is the channel. */
    ipc(name, ms, ok = true) {
      const row = (ipc[name] ||= { count: 0, ms: 0, maxMs: 0, errors: 0 });
      row.count++;
      row.ms += ms;
      if (ms > row.maxMs) row.maxMs = ms;
      if (!ok) row.errors++;
      schedule();
    },
    count(name, n = 1) {
      counts[name] = (counts[name] || 0) + n;
      schedule();
    },
    snapshot,
    flush
  };
}

module.exports = { createPerfLog };
