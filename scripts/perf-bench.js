#!/usr/bin/env node
// Opt-in runtime UI/UX performance benchmark for DemoLab (Electron main + renderer).
// Launches the real Electron app from source (headless via Xvfb on Linux when no DISPLAY),
// drives navigation, match tabs, Highlight studio search/filter/queue, language/theme switches,
// rapid route changes and an idle window, and records timings from:
//   - renderer Perf (page render functions, long tasks, layout shifts, JS heap)
//   - main-process perf log (IPC handler counts/timings, startup marks)
//   - CDP Performance metrics (task/script/layout/style durations, DOM node counts)
//   - process-tree RSS
// The app only enables instrumentation when DEMOLAB_PERF=1; normal runs stay silent.
//
//   node scripts/perf-bench.js --userdata ~/.config/cs2-demolab --demos /path/to/demos
//   node scripts/perf-bench.js --userdata /path/to/seed --out eval/perf/bench.json --runs 2
//   node scripts/perf-bench.js --scenarios startup
//
// Results go to gitignored eval/perf/ by default (never commit real demos/user data).
'use strict';
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const args = process.argv.slice(2);
const arg = (name, def = null) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const hasFlag = name => args.includes(name);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const timestamp = () => new Date().toISOString().replace(/[:.]/g, '-');
const usage = () => {
  console.log(`Usage: node scripts/perf-bench.js [options]
  --userdata <dir>   seed app data folder (reads settings.json + demo-data parsed caches)
  --demos <dir>      demo folder(s) to use (default: <root>/demos if present)
  --out <file>       result JSON path (default: eval/perf/bench-<timestamp>.json)
  --runs <n>         cold startup runs (default: 2)
  --scenarios <s>    all | startup | interactive (default: all)
  --electron <bin>   Electron binary override (default: require('electron'))
  --screen <WxH>     Xvfb screen size for headless Linux runs (default: 1920x1080)
  --xvfb             force Xvfb on Linux even when DISPLAY is set (reproducible screen target)
  --timeout <ms>     per-step/boot timeout (default: 30000)
  --help             show this help
Notes: needs a local Electron binary + Linux Xvfb/xvfb-run for headless runs; no app code is
committed by this script and no network/recording actions are triggered.`);
};
if (hasFlag('--help') || hasFlag('-h')) {
  usage();
  process.exit(0);
}

const outFile = path.resolve(arg('--out', path.join(root, 'eval', 'perf', `bench-${timestamp()}.json`)));
const scenarios = arg('--scenarios', 'all');
if (!['all', 'startup', 'interactive'].includes(scenarios)) {
  console.error(`Unknown --scenarios: ${scenarios}`);
  process.exit(1);
}
const runs = Math.max(1, Number(arg('--runs', 2)) || 2);
const bootTimeout = Number(arg('--timeout', 30000)) || 30000;
const screen = arg('--screen', '1920x1080');
if (!/^\d+x\d+$/.test(screen)) {
  console.error(`Unknown --screen: ${screen} (expected WxH, e.g. 1920x1080)`);
  process.exit(1);
}
const demosDir = path.resolve(
  arg('--demos') || process.env.DEMOLAB_DEMO_DIR || (fs.existsSync(path.join(root, 'demos')) ? path.join(root, 'demos') : '')
);
if (!demosDir || !fs.existsSync(demosDir)) {
  console.error('No demo folder found; pass --demos <folder> (real CS2 demos, gitignored).');
  process.exit(1);
}
let electron = arg('--electron', '') || process.env.ELECTRON_OVERRIDE_DIST_PATH || '';
if (!electron) {
  const exe = process.platform === 'win32' ? 'electron.exe' : 'electron';
  for (const candidate of [
    path.join(root, 'node_modules', 'electron', 'dist', exe),
    path.join(root, 'node_modules', '.pnpm', 'electron@44.9.1_supports-color@7.2.0', 'node_modules', 'electron', 'dist', exe),
    process.env.ELECTRON_OVERRIDE_DIST_PATH ? path.join(process.env.ELECTRON_OVERRIDE_DIST_PATH, exe) : ''
  ]) {
    if (candidate && fs.existsSync(candidate)) {
      electron = candidate;
      break;
    }
  }
}
if (!electron || !fs.existsSync(electron)) {
  console.error('Electron binary not found; install deps or pass --electron <path>.');
  process.exit(1);
}
const seedUserData = arg('--userdata', '');
let portSeq = 0;
let activeChild = null;

function httpJson(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, res => {
      let s = '';
      res.on('data', d => (s += d));
      res.on('end', () => {
        try {
          resolve(JSON.parse(s));
        } catch (e) {
          reject(e);
        }
      });
    });
    req.on('error', reject);
  });
}
function psTreeRss(pid) {
  try {
    const out = execFileSync('ps', ['-eo', 'pid,ppid,rss,comm'], { encoding: 'utf8' });
    const rows = out
      .trim()
      .split('\n')
      .slice(1)
      .map(line => line.trim().split(/\s+/))
      .map(([p, ppid, rss, comm]) => ({ pid: Number(p), ppid: Number(ppid), rss: Number(rss), comm }));
    const set = new Set([pid]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const row of rows) {
        if (set.has(row.ppid) && !set.has(row.pid)) {
          set.add(row.pid);
          changed = true;
        }
      }
    }
    const mine = rows.filter(row => set.has(row.pid));
    return { count: mine.length, rssKb: mine.reduce((s, row) => s + row.rss, 0) };
  } catch {
    return null;
  }
}
function prepareUserData(runId) {
  const dir = path.join(os.tmpdir(), 'demolab-perf', runId);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  let settings = {};
  if (seedUserData && fs.existsSync(path.join(seedUserData, 'settings.json'))) {
    try {
      settings = JSON.parse(fs.readFileSync(path.join(seedUserData, 'settings.json'), 'utf8'));
    } catch {}
  }
  if (seedUserData && fs.existsSync(path.join(seedUserData, 'demo-data'))) {
    fs.cpSync(path.join(seedUserData, 'demo-data'), path.join(dir, 'demo-data'), { recursive: true });
  }
  settings = {
    ...settings,
    language: 'en',
    uiScale: 0,
    demoFolders: [demosDir],
    downloads: { ...settings.downloads, auto: false },
    updates: { ...settings.updates, auto: false },
    autoProcess: { ...settings.autoProcess, enabled: false, measure: false, notify: false }
  };
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(settings, null, 2));
  return dir;
}

async function launch(runId) {
  const userData = prepareUserData(runId);
  const port = 9400 + (portSeq++);
  const env = { ...process.env, DEMOLAB_USERDATA: userData, DEMOLAB_PERF: '1' };
  delete env.DEMOLAB_HIDDEN;
  const electronArgs = [electron, '.', '--no-sandbox', `--remote-debugging-port=${port}`];
  const useXvfb = process.platform === 'linux' && (hasFlag('--xvfb') || !process.env.DISPLAY);
  const cmd = useXvfb ? 'xvfb-run' : electron;
  const cmdArgs = useXvfb ? ['-a', '-s', `-screen 0 ${screen}x24`, ...electronArgs] : electronArgs.slice(1);
  const t0 = Date.now();
  const child = spawn(cmd, cmdArgs, { cwd: root, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  activeChild = child;
  let log = '';
  child.stdout.on('data', d => (log += d));
  child.stderr.on('data', d => (log += d));
  let page = null;
  const deadline = Date.now() + bootTimeout;
  while (!page) {
    if (Date.now() > deadline) {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {}
      throw new Error(`CDP page timeout: ${log.slice(-1200)}`);
    }
    try {
      const list = await httpJson(`http://127.0.0.1:${port}/json`);
      page = list.find(item => item.type === 'page');
    } catch {}
    if (!page) await sleep(50);
  }
  const wallToPageMs = Date.now() - t0;
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  let msgId = 0;
  const call = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++msgId;
      const onMsg = ev => {
        const msg = JSON.parse(ev.data);
        if (msg.id !== id) return;
        ws.removeEventListener('message', onMsg);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      };
      ws.addEventListener('message', onMsg);
      ws.send(JSON.stringify({ id, method, params }));
    });
  const js = async expr => {
    const result = await Promise.race([
      call('Runtime.evaluate', { expression: `(async()=>{${expr}})()`, returnByValue: true, awaitPromise: true }),
      new Promise((_, reject) => setTimeout(() => reject(new Error(`eval timeout: ${expr.slice(0, 100)}`)), bootTimeout))
    ]);
    if (result.exceptionDetails) {
      throw new Error(`eval error: ${result.exceptionDetails.exception?.description || result.exceptionDetails.text}`);
    }
    return result.result?.value;
  };
  await call('Performance.enable');
  await call('Runtime.enable');
  const bootDeadline = Date.now() + bootTimeout;
  let bootState = null;
  for (;;) {
    bootState = await js(
      `return JSON.stringify({ demos: state.demos?.length || 0, profile: state.profile?.matches?.length || 0 });`
    )
      .then(JSON.parse)
      .catch(() => null);
    if (bootState && bootState.demos > 0 && bootState.profile > 0) break;
    if (Date.now() > bootDeadline) throw new Error(`boot timeout ${JSON.stringify(bootState)}`);
    await sleep(50);
  }
  const wallToBootReadyMs = Date.now() - t0;
  let summariesWaitMs = 0;
  const summariesDeadline = Date.now() + bootTimeout;
  for (;;) {
    const settled = await js(
      `return JSON.stringify(state.demos.map(d => Boolean(d.summary || d.failed)));`
    )
      .then(JSON.parse)
      .catch(() => []);
    if (settled.length && settled.every(Boolean)) {
      summariesWaitMs = Date.now() - t0 - wallToBootReadyMs;
      break;
    }
    if (Date.now() > summariesDeadline) break;
    await sleep(50);
  }
  await sleep(250);
  const metrics = async () => {
    const result = await call('Performance.getMetrics');
    return Object.fromEntries(result.metrics.map(item => [item.name, item.value]));
  };
  const metricDelta = (a, b) => ({
    TaskDuration: +(((b.TaskDuration || 0) - (a.TaskDuration || 0)) * 1000).toFixed(2),
    ScriptDuration: +(((b.ScriptDuration || 0) - (a.ScriptDuration || 0)) * 1000).toFixed(2),
    LayoutDuration: +(((b.LayoutDuration || 0) - (a.LayoutDuration || 0)) * 1000).toFixed(2),
    RecalcStyleDuration: +(((b.RecalcStyleDuration || 0) - (a.RecalcStyleDuration || 0)) * 1000).toFixed(2),
    LayoutCount: (b.LayoutCount || 0) - (a.LayoutCount || 0),
    RecalcStyleCount: (b.RecalcStyleCount || 0) - (a.RecalcStyleCount || 0),
    Nodes: (b.Nodes || 0) - (a.Nodes || 0),
    JSHeapUsedSize: (b.JSHeapUsedSize || 0) - (a.JSHeapUsedSize || 0)
  });
  const perfSnapshot = async () =>
    JSON.parse(await js(`return JSON.stringify(globalThis.Perf && Perf.enabled ? Perf.snapshot() : { enabled: false });`));
  const perfReset = async () => js(`if (globalThis.Perf && Perf.enabled) Perf.reset();`);
  const frameStats = async (actionExpr, settleMs = 250) => {
    const raw = await js(`
      const intervals = [];
      let last = performance.now();
      let running = true;
      const tick = now => { intervals.push(now - last); last = now; if (running) requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
      const t0 = performance.now();
      ${actionExpr}
      const actionMs = performance.now() - t0;
      await new Promise(r => setTimeout(r, ${settleMs}));
      running = false;
      await new Promise(r => setTimeout(r, 50));
      const sorted = intervals.slice().sort((a, b) => a - b);
      return JSON.stringify({ actionMs: +actionMs.toFixed(2), frames: intervals.length, maxGapMs: +Math.max(0, ...intervals).toFixed(2), p95GapMs: +(sorted[Math.floor(sorted.length * 0.95)] || 0).toFixed(2), over50ms: intervals.filter(x => x > 50).length });
    `);
    return JSON.parse(raw);
  };
  const close = async () => {
    try {
      await Promise.race([js(`window.close();`).catch(() => {}), sleep(500)]);
    } catch {}
    await sleep(300);
    let main = null;
    try {
      main = JSON.parse(fs.readFileSync(path.join(userData, 'perf-main.json'), 'utf8'));
    } catch {}
    try {
      ws.close();
    } catch {}
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {}
    await sleep(200);
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {}
    if (activeChild === child) activeChild = null;
    return { main, log: log.slice(-2000) };
  };
  return {
    js,
    call,
    metrics,
    metricDelta,
    perfSnapshot,
    perfReset,
    frameStats,
    close,
    child,
    wallToPageMs,
    wallToBootReadyMs,
    summariesWaitMs,
    bootState
  };
}

function diffPerf(before, after) {
  const out = { renders: {}, longTasks: {}, marks: [] };
  for (const [key, value] of Object.entries(after.renders || {})) {
    const prev = before.renders?.[key] || { count: 0, ms: 0, maxMs: 0 };
    if (value.count > prev.count) {
      out.renders[key] = { count: value.count - prev.count, ms: +(value.ms - prev.ms).toFixed(2), maxMs: value.maxMs };
    }
  }
  out.longTasks = {
    count: (after.longTasks?.count || 0) - (before.longTasks?.count || 0),
    totalMs: +((after.longTasks?.totalMs || 0) - (before.longTasks?.totalMs || 0)).toFixed(2)
  };
  const beforeT = before.now || 0;
  out.marks = (after.marks || []).filter(mark => mark.t > beforeT).map(mark => ({ name: mark.name, t: mark.t, ms: mark.ms }));
  return out;
}

async function scenarioStartup(runId) {
  const app = await launch(runId);
  const snapshot = await app.perfSnapshot();
  const nav = await app
    .js(
      `const n = performance.getEntriesByType('navigation')[0]; return JSON.stringify(n ? { domInteractive: +n.domInteractive.toFixed(1), domContentLoaded: +n.domContentLoadedEventEnd.toFixed(1), loadEvent: +n.loadEventEnd.toFixed(1) } : null);`
    )
    .then(JSON.parse);
  const rss = psTreeRss(app.child.pid);
  const windowInfo = await app
    .js(
      `return JSON.stringify({ width: innerWidth, height: innerHeight, screenWidth: screen.width, screenHeight: screen.height, dpr: devicePixelRatio });`
    )
    .then(JSON.parse)
    .catch(() => null);
  const closed = await app.close();
  return {
    window: windowInfo,
    wallToPageMs: app.wallToPageMs,
    wallToBootReadyMs: app.wallToBootReadyMs,
    summariesWaitMs: app.summariesWaitMs,
    nav,
    bootMarks: snapshot.marks.filter(mark => mark.name.startsWith('boot:')),
    rendererPerf: {
      renders: snapshot.renders,
      longTasks: snapshot.longTasks,
      shifts: snapshot.shifts,
      memory: snapshot.memory
    },
    mainMarks: closed.main?.marks || [],
    mainIpc: closed.main?.ipc || {},
    processRss: rss
  };
}

const PAGES = ['overview', 'matches', 'highlights', 'aim', 'maps', 'compare', 'clips', 'training', 'downloads', 'settings', 'themes'];
const PAGE_READY = {
  overview: "state.profile && document.querySelector('#view-overview .dash-page')",
  matches: "document.querySelector('#detail')",
  highlights: 'state.hl && !state.hl.loading && state.hl.items !== null',
  aim: "document.querySelector('#view-aim')?.childElementCount > 0",
  maps: "document.querySelector('#view-maps')?.childElementCount > 0",
  compare: "document.querySelector('#view-compare')?.childElementCount > 0",
  clips: "document.querySelector('#view-clips')?.childElementCount > 0",
  training: "document.querySelector('#view-training')?.childElementCount > 0",
  downloads: "document.querySelector('#view-downloads')?.childElementCount > 0",
  settings: "document.querySelector('#view-settings')?.childElementCount > 0",
  themes: "document.querySelector('#view-themes')?.childElementCount > 0"
};

async function scenarioInteractive() {
  const app = await launch('interactive');
  const windowInfo = await app
    .js(
      `return JSON.stringify({ width: innerWidth, height: innerHeight, screenWidth: screen.width, screenHeight: screen.height, dpr: devicePixelRatio });`
    )
    .then(JSON.parse)
    .catch(() => null);
  const base = await app.perfSnapshot();
  const baseMetrics = await app.metrics();
  const result = { window: windowInfo, baseMemory: { ...baseMetrics, perf: base.memory }, idleRss: psTreeRss(app.child.pid) };
  const navPass = async () => {
    const rows = [];
    for (const page of PAGES) {
      await app.perfReset();
      const beforeSnap = await app.perfSnapshot();
      const beforeM = await app.metrics();
      const frames = await app.frameStats(`showView(${JSON.stringify(page)}); await new Promise(r => setTimeout(r, 100));`, 300);
      let ready = false;
      const started = Date.now();
      while (Date.now() - started < 10000) {
        ready = await app.js(`return Boolean(${PAGE_READY[page]});`).catch(() => false);
        if (ready) break;
        await sleep(50);
      }
      await sleep(100);
      const afterM = await app.metrics();
      const afterSnap = await app.perfSnapshot();
      rows.push({
        page,
        ready,
        frames,
        metrics: app.metricDelta(beforeM, afterM),
        perf: diffPerf(beforeSnap, afterSnap),
        nodes: afterM.Nodes,
        heap: afterM.JSHeapUsedSize
      });
    }
    return rows;
  };
  result.navCold = await navPass();
  result.navWarm = await navPass();

  // Match tabs (open a dust2 match when available, else the first demo).
  await app.js(`showView('matches'); const d = state.demos.find(x => x.summary?.map === 'de_dust2') || state.demos[0]; await openDemo(d, undefined, 'scoreboard');`);
  for (;;) {
    if (await app.js(`return !state.analyzing && !!state.analysis;`)) break;
    await sleep(50);
  }
  result.matchTabs = [];
  for (const tab of ['scoreboard', 'deaths', 'duels', 'economy', 'weapons', 'heatmap', 'highlights']) {
    await app.js(`state.tab = ${JSON.stringify(tab)}; renderDetail();`);
    for (;;) {
      const ready = await app
        .js(
          `return Boolean(state.tab === ${JSON.stringify(tab)} && !document.querySelector('#detail .spinner') && document.querySelector('#detail .detail-scroll'));`
        )
        .catch(() => false);
      if (ready) break;
      await sleep(100);
      if (tab === 'heatmap' || tab === 'weapons' || tab === 'highlights') break;
    }
    await sleep(100);
    await app.js(`state.tab = 'scoreboard'; renderDetail(); await new Promise(r => setTimeout(r, 30));`);
    await app.perfReset();
    const beforeSnap = await app.perfSnapshot();
    const beforeM = await app.metrics();
    const frames = await app.frameStats(`state.tab = ${JSON.stringify(tab)}; renderDetail(); await new Promise(r => setTimeout(r, 50));`, 200);
    const afterM = await app.metrics();
    const afterSnap = await app.perfSnapshot();
    result.matchTabs.push({ tab, frames, metrics: app.metricDelta(beforeM, afterM), perf: diffPerf(beforeSnap, afterSnap) });
  }

  // Highlight studio: search debounce, filter chip, queue toggles.
  await app.js(`showView('highlights');`);
  for (;;) {
    if (await app.js(`return state.hl && !state.hl.loading && Array.isArray(state.hl.items);`)) break;
    await sleep(50);
  }
  await app.perfReset();
  let beforeSnap = await app.perfSnapshot();
  let beforeM = await app.metrics();
  const searchFrames = await app.frameStats(
    `
      for (let i = 1; i <= 4; i++) {
        const input = document.querySelector('#hlSearch');
        if (!input) break;
        input.value = 'dust'.slice(0, i);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise(r => setTimeout(r, 30));
      }
      await new Promise(r => setTimeout(r, 150));
    `,
    150
  );
  result.highlights = {
    itemCount: await app.js(`return state.hl.items.length;`),
    search: {
      frames: searchFrames,
      metrics: app.metricDelta(beforeM, await app.metrics()),
      perf: diffPerf(beforeSnap, await app.perfSnapshot())
    }
  };
  await app.js(`const el = document.querySelector('#hlSearch'); if (el) { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); } await new Promise(r => setTimeout(r, 150));`);
  await app.perfReset();
  beforeSnap = await app.perfSnapshot();
  beforeM = await app.metrics();
  const queueFrames = await app.frameStats(
    `const picks = [...document.querySelectorAll('.hl-card-pick')].slice(0, 3); for (const btn of picks) btn.click(); await new Promise(r => setTimeout(r, 100));`,
    200
  );
  result.highlights.queue = {
    frames: queueFrames,
    metrics: app.metricDelta(beforeM, await app.metrics()),
    perf: diffPerf(beforeSnap, await app.perfSnapshot()),
    queueSize: await app.js(`return state.hl.queue.size;`)
  };

  // Language switch while the Highlight studio is open: the keyed page refreshes bound nodes in place
  // instead of rebuilding the whole studio DOM.
  await app.perfReset();
  beforeSnap = await app.perfSnapshot();
  beforeM = await app.metrics();
  const highlightNodesBefore = await app.js(`return document.querySelectorAll('#view-highlights *').length;`);
  result.highlightsLanguageSwitch = {
    switches: 4,
    frames: await app.frameStats(
      `for (let i = 0; i < 4; i++) { await saveLanguage(I18n.language === 'en' ? 'hu' : 'en'); await new Promise(r => setTimeout(r, 80)); }`,
      250
    ),
    metrics: app.metricDelta(beforeM, await app.metrics()),
    perf: diffPerf(beforeSnap, await app.perfSnapshot()),
    nodesBefore: highlightNodesBefore,
    nodesAfter: await app.js(`return document.querySelectorAll('#view-highlights *').length;`),
    keyed: await app.js(`return Boolean(document.querySelector('#view-highlights')?.__i18nKeyed);`)
  };
  await app.js(`if (I18n.language !== 'en') await saveLanguage('en'); await new Promise(r => setTimeout(r, 120));`);

  // Language and theme switches.
  await app.js(`showView('settings'); await new Promise(r => setTimeout(r, 100));`);
  await app.perfReset();
  beforeSnap = await app.perfSnapshot();
  beforeM = await app.metrics();
  result.languageSwitch = {
    frames: await app.frameStats(
      `await saveLanguage(I18n.language === 'en' ? 'hu' : 'en'); await new Promise(r => setTimeout(r, 100));`,
      250
    ),
    metrics: app.metricDelta(beforeM, await app.metrics()),
    perf: diffPerf(beforeSnap, await app.perfSnapshot())
  };
  await app.js(`if (I18n.language !== 'en') await saveLanguage('en'); await new Promise(r => setTimeout(r, 100));`);
  await app.js(`showView('themes'); await new Promise(r => setTimeout(r, 150));`);
  await app.perfReset();
  beforeSnap = await app.perfSnapshot();
  beforeM = await app.metrics();
  result.themeSwitch = {
    frames: await app.frameStats(
      `applyTheme(themeById('spirit')); await new Promise(r => setTimeout(r, 50)); applyTheme(themeById('demolab')); await new Promise(r => setTimeout(r, 100));`,
      250
    ),
    metrics: app.metricDelta(beforeM, await app.metrics()),
    perf: diffPerf(beforeSnap, await app.perfSnapshot())
  };

  // Rapid route changes (40 switches, 60 ms apart).
  await app.js(`showView('overview'); await new Promise(r => setTimeout(r, 150));`);
  beforeM = await app.metrics();
  await app.perfReset();
  beforeSnap = await app.perfSnapshot();
  const rapidFrames = await app.frameStats(
    `
      const views = ['overview', 'matches', 'highlights', 'clips', 'settings', 'themes', 'aim', 'maps', 'compare'];
      for (let i = 0; i < 40; i++) {
        showView(views[i % views.length]);
        await new Promise(r => setTimeout(r, 60));
      }
    `,
    400
  );
  const rapidAfter = await app.metrics();
  result.rapidNav = {
    frames: rapidFrames,
    metrics: app.metricDelta(beforeM, rapidAfter),
    perf: diffPerf(beforeSnap, await app.perfSnapshot()),
    heapBefore: beforeM.JSHeapUsedSize,
    heapAfter: rapidAfter.JSHeapUsedSize,
    nodesBefore: beforeM.Nodes,
    nodesAfter: rapidAfter.Nodes,
    navStack: await app.js(`return state.nav.stack.length;`)
  };

  // Idle 10 s: should not poll IPC or run long tasks.
  await app.js(`showView('overview'); await new Promise(r => setTimeout(r, 150));`);
  const idleBeforeSnap = await app.perfSnapshot();
  const idleBeforeM = await app.metrics();
  const rssBefore = psTreeRss(app.child.pid);
  const idleStart = Date.now();
  await sleep(10000);
  result.idle = {
    durationMs: Date.now() - idleStart,
    perf: diffPerf(idleBeforeSnap, await app.perfSnapshot()),
    metrics: app.metricDelta(idleBeforeM, await app.metrics()),
    rssBefore,
    rssAfter: psTreeRss(app.child.pid)
  };
  const finalSnapshot = await app.perfSnapshot();
  result.final = { snapshot: { memory: finalSnapshot.memory, renders: finalSnapshot.renders, longTasks: finalSnapshot.longTasks }, rss: psTreeRss(app.child.pid) };
  const closed = await app.close();
  result.mainPerf = closed.main;
  return result;
}

(async () => {
  const results = {
    meta: {
      when: new Date().toISOString(),
      node: process.version,
      electron: JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).devDependencies.electron,
      platform: process.platform,
      xvfbScreen: process.platform === 'linux' && (hasFlag('--xvfb') || !process.env.DISPLAY) ? screen : null,
      demos: fs.readdirSync(demosDir).filter(name => /\.dem$/i.test(name)).sort()
    }
  };
  if (scenarios === 'all' || scenarios === 'startup') {
    results.startup = [];
    for (let i = 0; i < runs; i++) results.startup.push(await scenarioStartup(`startup-${i}`));
  }
  if (scenarios === 'all' || scenarios === 'interactive') {
    results.scenarios = await scenarioInteractive();
  }
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(results, null, 2));
  console.log(`Wrote ${outFile}`);
})().catch(error => {
  console.error(error);
  try {
    if (activeChild) process.kill(-activeChild.pid, 'SIGKILL');
  } catch {}
  process.exit(1);
});
