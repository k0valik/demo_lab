'use strict';

// New-match auto-processing service (extracted from main.js): watches demo folders, waits for new
// .dem files to settle, reads/measures/analyzes them serially in the background, and announces the
// result. Pure/injectable: main constructs one instance; no Electron import here.

const defaultFs = require('fs');
const defaultPath = require('path');
const defaultOs = require('os');

function createAutoProcess(ctx) {
  const {
    fs = defaultFs,
    path = defaultPath,
    os = defaultOs,
    Notification,
    getSettings: s,
    updateSettings,
    store,
    scanDemos,
    demoFolders,
    parseDemo,
    demoRounds,
    demoMoves,
    demoSnapshots,
    demoIntegrity,
    summaryOf,
    analysis,
    deathsOf,
    deathCounts,
    mySteamId,
    isCs2Running,
    send,
    log,
    trMain,
    currentCapabilities,
    getWin,
    trainingDemo: TRAINING_DEMO,
    setTimeout: setTimeoutFn = setTimeout,
    setInterval: setIntervalFn = setInterval
  } = ctx;

  // A demo that shows up while DemoLab runs (downloaded by the Downloads tab or by CS2, or copied into a demo
  // folder), or that arrived since the last time DemoLab ran, is read, measured (the tick pass behind Aim
  // and Integrity) and checked for highlights and deaths in the background, then summed up in a Windows
  // notification. While CS2 is running this runs at below-normal priority on fewer threads, so a game
  // keeps its frames. Demos that were already there when the feature first ran are left to the normal
  // background reading, without notifications.
  const auto = { known: new Set(), watchers: [], timers: new Map(), queue: Promise.resolve(), running: null, icon: null, waiting: 0 };
  const autoKey = file => file.toLowerCase();
  const prettyMap = m =>
    ({ de_dust2: 'Dust II', cs_office: 'Office', cs_italy: 'Italy' })[m] ||
    (m || '?')
      .replace(/^(de|cs|ar)_/, '')
      .replace(/_/g, ' ')
      .replace(/^\w/, c => c.toUpperCase());

  function startAutoProcessing() {
    const cfg = s().autoProcess;
    const firstRun = !cfg.lastScan;
    const since = cfg.lastScan || Date.now();
    const backlog = [];
    for (const d of scanDemos()) {
      auto.known.add(autoKey(d.path));
      // Arrived while DemoLab was closed: the newest few get the same treatment as live arrivals.
      if (!firstRun && d.mtime > since && !store.readCore(d.id) && !store.failure(d.id)) backlog.push(d.path);
    }
    updateSettings({ autoProcess: { lastScan: Date.now() } });
    setIntervalFn(() => updateSettings({ autoProcess: { lastScan: Date.now() } }), 10 * 60000);
    for (const f of backlog.slice(0, 5)) autoEnqueue(f);
    watchDemoFolders();
  }

  // fs.watch on every demo folder; a new .dem is looked at once its size has stopped changing.
  function watchDemoFolders() {
    for (const w of auto.watchers) w.close();
    auto.watchers = [];
    for (const dir of demoFolders()) {
      try {
        auto.watchers.push(
          fs.watch(dir, (_ev, name) => {
            if (name && /\.dem$/i.test(name) && !TRAINING_DEMO.test(name)) autoCandidate(path.join(dir, name));
          })
        );
      } catch (e) {
        log('auto: cannot watch', dir, e.message);
      }
    }
  }

  function autoCandidate(file) {
    const key = autoKey(file);
    if (auto.known.has(key) || auto.timers.has(key)) return;
    let last = -1,
      same = 0;
    const poll = () => {
      let size = -1;
      try {
        size = fs.statSync(file).size;
      } catch {
        auto.timers.delete(key);
        return;
      }
      same = size === last && size > 1048576 ? same + 1 : 0;
      last = size;
      if (same >= 2) {
        auto.timers.delete(key);
        auto.known.add(key);
        autoEnqueue(file);
        return;
      }
      auto.timers.set(key, setTimeoutFn(poll, 2000));
    };
    auto.timers.set(key, setTimeoutFn(poll, 1500));
  }

  function autoEnqueue(file) {
    auto.known.add(autoKey(file));
    if (!s().autoProcess.enabled) return;
    auto.waiting++;
    send('auto:update', autoStatus());
    auto.queue = auto.queue
      .then(() => autoProcess(file))
      .catch(e => log('auto:', path.basename(file), e.message))
      .finally(() => {
        auto.waiting--;
        auto.running = null;
        send('auto:update', autoStatus());
      });
  }
  const autoStatus = () => ({ running: auto.running, waiting: auto.waiting });

  async function autoProcess(file) {
    if (!fs.existsSync(file)) return;
    const cfg = s().autoProcess;
    const id = store.idOf(file);
    auto.running = { file, name: path.basename(file), step: 'reading' };
    send('auto:update', autoStatus());
    const gentle = isCs2Running();
    let before = null;
    try {
      before = os.getPriority(0);
    } catch {}
    // Priorities are niceness-like: a bigger number is lower. Never raise one the app was started with.
    if (gentle && before != null && before < os.constants.priority.PRIORITY_BELOW_NORMAL)
      try {
        os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL);
      } catch {}
    try {
      const core = await parseDemo(file);
      try {
        await demoRounds(file);
      } catch {}
      try {
        await demoMoves(file);
      } catch {}
      try {
        await demoSnapshots(file);
      } catch {}
      const me = mySteamId();
      let measured = false;
      if (cfg.measure && me && core.players.some(p => p.steamid === me)) {
        auto.running.step = 'measuring';
        send('auto:update', autoStatus());
        try {
          await demoIntegrity(file, { gentle });
          measured = true;
        } catch (e) {
          log('auto: measuring failed', path.basename(file), e.message);
        }
      }
      const sum = me ? summaryOf(id, me) : null;
      const a = await analysis(file, core, me);
      const dth = me ? deathsOf(id, me) : null;
      const result = {
        id,
        path: file,
        map: core.map,
        summary: sum,
        highlights: a.highlights?.length || 0,
        measured,
        deaths: deathCounts(dth)
      };
      log('auto: processed', path.basename(file), core.map, sum ? `${sum.kills}-${sum.deaths} ${sum.rating?.toFixed(2)}` : 'not in it');
      send('auto:done', result);
      if (cfg.notify) notifyMatch(result);
    } finally {
      if (before != null)
        try {
          if (os.getPriority(0) !== before) os.setPriority(0, before);
        } catch {}
    }
  }

  const DEATH_HINT = {
    alone: 'died alone',
    untraded: 'not traded',
    nades: 'died with grenades',
    caught: 'caught off guard',
    dry: 'entries without utility',
    lowhp: 'fought on low HP'
  };
  function notifyMatch(r) {
    if (!currentCapabilities().windows) return;
    const sm = r.summary;
    const title = sm
      ? `${prettyMap(r.map)} ${sm.score[0]}:${sm.score[1]} · ${trMain(sm.result === 'W' ? 'Win' : sm.result === 'L' ? 'Loss' : 'Draw')}`
      : `${prettyMap(r.map)} · ${trMain('new demo read')}`;
    const lines = [];
    if (sm)
      lines.push(
        `${sm.kills}–${sm.deaths}${sm.rating != null ? ` · ${trMain('rating {rating}', { rating: sm.rating.toFixed(2) })}` : ''} · ADR ${Math.round(sm.damage / Math.max(1, sm.rounds))}`
      );
    const top =
      r.deaths &&
      Object.entries(r.deaths.tags)
        .filter(([t]) => DEATH_HINT[t])
        .sort((a, b) => b[1] - a[1])[0];
    lines.push(
      [
        r.highlights ? trMain(r.highlights > 1 ? '{n} highlights to clip' : '{n} highlight to clip', { n: r.highlights }) : null,
        top && top[1] >= 2
          ? trMain('{n} of {total} deaths: {hint}', { n: top[1], total: r.deaths.n, hint: trMain(DEATH_HINT[top[0]]) })
          : null
      ]
        .filter(Boolean)
        .join(' · ') || trMain('Open it in DemoLab')
    );
    // In the app already: a toast there (sent with auto:done) is enough; just get attention otherwise.
    const win = getWin?.();
    if (win && !win.isDestroyed() && win.isFocused()) return;
    if (win && !win.isDestroyed()) win.flashFrame(true);
    if (!Notification.isSupported()) return;
    const n = new Notification({ title, body: lines.join('\n'), icon: auto.icon || undefined, silent: false });
    n.on('click', () => {
      if (!win || win.isDestroyed()) return;
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      send('auto:open', { path: r.path, id: r.id });
    });
    n.show();
  }

  return {
    startAutoProcessing,
    watchDemoFolders,
    autoCandidate,
    autoEnqueue,
    autoStatus,
    autoProcess,
    notifyMatch,
    getRunning: () => auto.running,
    getIcon: () => auto.icon,
    setIcon: img => {
      auto.icon = img;
    },
    whenIdle: () => auto.queue
  };
}

module.exports = { createAutoProcess };
