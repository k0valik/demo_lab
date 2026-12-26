'use strict';

// Match downloads / auto-check service (extracted from main.js): existing-demo matching, manual and
// scheduled match checks, updater/download timers. Pure/injectable: main constructs one instance;
// no Electron import here.

const defaultFs = require('fs');
const defaultPath = require('path');

function createDownloadsService(ctx) {
  const {
    fs = defaultFs,
    path = defaultPath,
    getSettings: s,
    log,
    send,
    getEnv,
    isCs2Running,
    currentCapabilities,
    getDownloader,
    community,
    fetchGcMatches,
    getUpdater,
    demoFolders,
    readCache,
    trainingDemo: TRAINING_DEMO,
    getCommunityState,
    setCommunityState,
    getRecorder,
    setTimeout: setTimeoutFn = setTimeout,
    setInterval: setIntervalFn = setInterval
  } = ctx;

  // Two sources:
  //  - Steam Community match history pages (Scrimmage, Rush, Premier, Wingman…): needs a one-time sign-in.
  //  - Valve's recent-match list through the Steam client (gcWorker). Only while CS2 is closed: the
  //    helper identifies itself to Steam as CS2, and two CS2 sessions would fight over the GC.
  async function checkMatches(manual) {
    const env = getEnv();
    if (!env.cs2Dir) throw new Error('CS2 installation not found. Set it in Settings.');
    const cs2Open = isCs2Running();
    const r = await getDownloader().check({
      autoDownload: s().downloads.auto,
      sources: {
        community: async () => {
          try {
            const entries = await community.fetchAll();
            setCommunityState('ok');
            return entries;
          } catch (e) {
            if (e.signedOut) setCommunityState('signedOut');
            throw e;
          }
        },
        gc: currentCapabilities().steamGc && !cs2Open && !getRecorder() ? () => fetchGcMatches(env) : null
      }
    });
    if (cs2Open) r.notes.push('Valve match list skipped while CS2 is open.');
    log(
      `check: ${r.matches.length} matches, ${r.newCount} new, community=${getCommunityState()}${r.notes.length ? ', notes: ' + r.notes.join(' | ') : ''}`
    );
    existingCache.clear();
    if (!manual && r.newCount) send('downloads:update', { found: r.newCount });
    return { ...r, community: getCommunityState() };
  }
  // Recording assets (HLAE/FFmpeg) are checked/updated only on explicit user action through the
  // FragLight sidecar asset manager; DemoLab keeps the bundled pinned baseline for offline/repair.
  function scheduleAutoCheck() {
    // DemoLab itself: found releases are downloaded right away, installed on "Restart to update" or on quit.
    if (currentCapabilities().updater) {
      const updateTick = async () => {
        if (!s().updates.auto) return;
        const r = await getUpdater().check();
        if (r.status === 'error') log('update check failed:', r.error);
        if (r.status === 'available' && r.installed) await getUpdater().download().catch(() => {});
      };
      setTimeoutFn(updateTick, 15000);
      setIntervalFn(updateTick, 6 * 3600 * 1000);
    }
    let last = 0;
    setIntervalFn(() => {
      const d = s().downloads;
      if (!d.auto || getDownloader().checking || getRecorder()) return;
      if (Date.now() - last < d.intervalMin * 60000) return;
      last = Date.now();
      checkMatches(false).catch(e => send('downloads:update', { autoError: e.message }));
    }, 20000);
  }

  // Matches you already have under another name (e.g. renamed to "Jonas1.dem") are recognised by
  // map + number of rounds + players, using demos the app has already analysed.
  const normMap = m =>
    (m || '')
      .toLowerCase()
      .replace(/^(de|cs|ar)_/, '')
      .replace(/[^a-z0-9]/g, '')
      .replace(/ii$/, '2');
  const existingCache = new Map();
  function findExisting(m) {
    if (!m.players?.length || !m.rounds) return null;
    const hit = existingCache.get(m.id);
    if (hit && Date.now() - hit.t < 15000) return hit.file;
    const names = new Set(m.players.map(n => n.toLowerCase()));
    const map = normMap(m.mapLabel);
    let found = null;
    outer: for (const dir of demoFolders()) {
      for (const name of fs.readdirSync(dir)) {
        if (!/\.dem$/i.test(name) || TRAINING_DEMO.test(name)) continue;
        const file = path.join(dir, name);
        let data = null;
        try {
          data = readCache(file);
        } catch {}
        if (!data || data.rounds.length !== m.rounds || (map && normMap(data.map) !== map)) continue;
        const overlap = data.players.filter(p => names.has((p.name || '').toLowerCase())).length;
        if (overlap >= Math.min(6, names.size)) {
          found = file;
          break outer;
        }
      }
    }
    existingCache.set(m.id, { t: Date.now(), file: found });
    return found;
  }

  return { normMap, findExisting, checkMatches, scheduleAutoCheck };
}

module.exports = { createDownloadsService };
